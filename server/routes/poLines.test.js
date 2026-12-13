// Step po-lines (ADR-120, ADR-143): the real po-lines router and currentUser
// over HTTP on an ephemeral port, against a throwaway DB file (DB_PATH set
// before the connection opens) - the same harness as suppliers.test.js.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const TEST_DB = path.join(os.tmpdir(), `po-lines-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
const db = require('../db/connection.js');
const { currentUser, cookieFor } = require('./auth.js');
const { ensureRoleDefaults } = require('../db/permissions.js');
const { businessDate } = require('../businessDay.js');
const router = require('./poLines.js');

console.log('PO Lines Route Tests (po-lines)\n');

db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
  ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
ensureRoleDefaults(db); // po-switches: write_po for head-chef and supervisor
const roleId = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
const person = (name, role, sites) => {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId(role)).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  return id;
};
db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Food Court', 'FC')").run();
const users = {
  admin: person('U admin', 'admin', []),
  chefRA: person('U head chef RA', 'head-chef', ['RA']),
  checkerRA: person('U checker RA', 'checker', ['RA']),
  supervisor: person('U supervisor', 'supervisor', ['RA', 'FC']),
  management: person('U management', 'management', []),
};
// Even with the switch turned on for management, a read-only login may not write (ADR-084).
db.prepare("INSERT INTO role_capabilities (role_id, capability) VALUES (?, 'write_po')").run(roleId('management'));

const onion = Number(db.prepare("INSERT INTO side_items (name, main_unit, cost_per_unit) VALUES ('Onion', 'kg', 80)").run().lastInsertRowid);
const farm = Number(db.prepare("INSERT INTO suppliers (name, kind) VALUES ('Farm Co', 'DELIVERS')").run().lastInsertRowid);
db.prepare('INSERT INTO side_item_suppliers (side_item_id, main_supplier_id) VALUES (?, ?)').run(onion, farm);
const veg = Number(db.prepare("INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', 'Vegetables', 'SIDE')").run().lastInsertRowid);
db.prepare('INSERT INTO side_item_sheets (sheet_id, side_item_id) VALUES (?, ?)').run(veg, onion);

const app = express();
app.use(express.json());
app.use('/api', currentUser);
app.use('/api', router);

let base;
const call = async (method, url, as, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(as ? { Cookie: cookieFor(users[as]) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const DATE = '2026-12-15';
const catalogLine = (extra = {}) => ({ site: 'RA', for_date: DATE, side_item_id: onion, qty_ordered: 2, unit: 'kg', ...extra });

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const ids = {};

test('writes are refused logged out (401), without the switch (403) and for a read-only login (403)', async () => {
  const before = [count('po_lines'), count('activity_log')];
  const out = await call('POST', '/api/po-lines', null, catalogLine());
  assert.deepStrictEqual([out.status, out.body.error], [401, 'Log in first.']);
  for (const as of ['checkerRA', 'management']) {
    const r = await call('POST', '/api/po-lines', as, catalogLine());
    assert.deepStrictEqual([r.status, r.body.error], [403, 'You need the Write the order switch.'], as);
  }
  assert.strictEqual((await call('PUT', '/api/po-lines/1', null, { qty_ordered: 1 })).status, 401);
  assert.strictEqual((await call('POST', '/api/po-lines/1/cancel', null)).status, 401);
  assert.deepStrictEqual([count('po_lines'), count('activity_log')], before);
});

test('the head chef (write_po by default) adds a catalog line and a typed Meat line at RA, as themself', async () => {
  const a = await call('POST', '/api/po-lines', 'chefRA', catalogLine());
  assert.strictEqual(a.status, 200, JSON.stringify(a.body));
  assert.deepStrictEqual([a.body.line.supplier_id, a.body.line.created_by_user_id], [farm, users.chefRA]);
  ids.onionLine = a.body.line.id;
  const b = await call('POST', '/api/po-lines', 'chefRA', { site: 'RA', for_date: DATE, item_name: 'Pork belly', qty_ordered: 3, unit: 'kg', block: 'Meat' });
  assert.strictEqual(b.status, 200, JSON.stringify(b.body));
  assert.strictEqual(b.body.line.block, 'Meat');
  ids.porkLine = b.body.line.id;
  const actor = db.prepare('SELECT actor FROM activity_log ORDER BY id DESC LIMIT 1').get().actor;
  assert.strictEqual(actor, 'U head chef RA');
});

test('write_po at RA is refused at FC (403); an admin and the supervisor may write at FC', async () => {
  const r = await call('POST', '/api/po-lines', 'chefRA', catalogLine({ site: 'FC' }));
  assert.deepStrictEqual([r.status, r.body.error], [403, 'You need the Write the order switch.']);
  assert.strictEqual((await call('POST', '/api/po-lines', 'admin', catalogLine({ site: 'FC' }))).status, 200);
  const s = await call('POST', '/api/po-lines', 'supervisor', catalogLine({ site: 'FC' }));
  assert.strictEqual(s.status, 200);
  ids.fcLine = s.body.line.id;
  const edit = await call('PUT', `/api/po-lines/${ids.fcLine}`, 'chefRA', { qty_ordered: 9 });
  assert.deepStrictEqual([edit.status, edit.body.error], [403, 'You need the Write the order switch.']);
  assert.strictEqual((await call('POST', `/api/po-lines/${ids.fcLine}/cancel`, 'chefRA')).status, 403);
});

test('bad input is 400 with a plain message: a bad site or date, a block off the list, both item and name', async () => {
  const cases = [
    [catalogLine({ site: 'XX' }), 'Pick a restaurant.'],
    [catalogLine({ for_date: '2026-02-30' }), 'Pick a real date.'],
    [{ site: 'RA', for_date: DATE, item_name: 'Kangkong', qty_ordered: 1, unit: 'bundle', block: 'Snacks' }, 'Pick the block.'],
    [catalogLine({ item_name: 'Onion' }), 'Pick an item from the list or type a name, not both.'],
    [catalogLine({ qty_ordered: 0 }), 'The amount must be a number above 0.'],
    [catalogLine({ qty_ordered: 100001 }), 'The amount is too large - check it.'],
    [catalogLine({ on_hand: 100001 }), 'On hand is too large - check it.'],
    [catalogLine({ unit: 'pcs' }), "Pick one of this item's units: kg."],
  ];
  for (const [body, error] of cases) {
    const r = await call('POST', '/api/po-lines', 'chefRA', body);
    assert.deepStrictEqual([r.status, r.body.error], [400, error], JSON.stringify(body));
  }
  for (const q of ['site=XX&date=2026-12-15', 'site=RA&date=2026-02-30', 'date=2026-12-15']) {
    assert.strictEqual((await call('GET', `/api/po-lines?${q}`, 'chefRA')).status, 400, q);
  }
  assert.strictEqual((await call('PUT', '/api/po-lines/abc', 'chefRA', { qty_ordered: 1 })).status, 400);
  // A path id must be a safe whole number: hundreds of digits, 0 and 2^53 are refused, not rounded.
  for (const id of ['1'.repeat(300), '0', '9007199254740993']) {
    assert.strictEqual((await call('PUT', `/api/po-lines/${id}`, 'chefRA', { qty_ordered: 1 })).status, 400, id.slice(0, 20));
    assert.strictEqual((await call('POST', `/api/po-lines/${id}/cancel`, 'chefRA')).status, 400, id.slice(0, 20));
  }
  assert.strictEqual((await call('PUT', '/api/po-lines/9999', 'chefRA', { qty_ordered: 1 })).status, 404);
});

test('edit: change the supplier to Any shop; remove keeps the line struck with who; a removed line is 409', async () => {
  const e = await call('PUT', `/api/po-lines/${ids.onionLine}`, 'chefRA', { supplier_id: null });
  assert.deepStrictEqual([e.status, e.body.changed, e.body.line.supplier_id], [200, true, null]);
  const c = await call('POST', `/api/po-lines/${ids.porkLine}/cancel`, 'chefRA');
  assert.deepStrictEqual([c.status, c.body.line.status], [200, 'CANCELLED']);
  const again = await call('PUT', `/api/po-lines/${ids.porkLine}`, 'chefRA', { qty_ordered: 4 });
  assert.deepStrictEqual([again.status, again.body.error], [409, 'This line was removed.']);
});

test('GET: reads for anyone who may use the site, no costs, the removed line struck with who; can_write per person', async () => {
  const r = await call('GET', `/api/po-lines?site=RA&date=${DATE}`, 'checkerRA');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.can_write, false);
  assert.deepStrictEqual(r.body.lines.map(l => [l.name, l.block, l.status]), [
    ['Onion', 'Vegetables', 'ORDERED'], ['Pork belly', 'Meat', 'CANCELLED'],
  ]);
  assert.strictEqual(r.body.lines[1].removed_by, 'U head chef RA');
  assert.deepStrictEqual(r.body.by_supplier, [{ name: 'Any shop', count: 1 }]);
  assert.deepStrictEqual(r.body.block_choices, ['Vegetables', 'Meat', 'Other']);
  assert.deepStrictEqual(r.body.catalog, [{ id: onion, name: 'Onion', units: ['kg'], main_supplier_id: farm }]);
  assert.ok(!JSON.stringify(r.body).includes('cost_per_unit'));
  assert.strictEqual((await call('GET', `/api/po-lines?site=RA&date=${DATE}`, 'chefRA')).body.can_write, true);
  assert.strictEqual((await call('GET', `/api/po-lines?site=RA&date=${DATE}`, 'management')).body.can_write, false);
  const other = await call('GET', `/api/po-lines?site=FC&date=${DATE}`, 'chefRA');
  assert.deepStrictEqual([other.status, other.body.error], [403, "This restaurant isn't one of yours."]);
  const out = await call('GET', `/api/po-lines?site=RA&date=${DATE}`, null);
  assert.deepStrictEqual([out.status, out.body.can_write], [200, false]);
});

test('GET without a date opens on the next business day', async () => {
  const r = await call('GET', '/api/po-lines?site=RA', 'chefRA');
  const today = businessDate(new Date());
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  assert.deepStrictEqual([r.status, r.body.today, r.body.date], [200, today, next.toISOString().slice(0, 10)]);
});

const server = app.listen(0, async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  let passed = 0, failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`  PASS: ${name}`);
      passed++;
    } catch (err) {
      console.log(`  FAIL: ${name}`);
      console.log(`    ${err.message}`);
      failed++;
    }
  }
  server.close();
  db.close();
  for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) fs.rmSync(f, { force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});

// Step suppliers (ADR-119, ADR-143): the real suppliers router and currentUser
// over HTTP on an ephemeral port, against a throwaway DB file (DB_PATH set
// before the connection opens) - the same harness as staff.test.js.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const TEST_DB = path.join(os.tmpdir(), `suppliers-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
const db = require('../db/connection.js');
const { currentUser, cookieFor } = require('./auth.js');
const { ensureRoleDefaults } = require('../db/permissions.js');
const router = require('./suppliers.js');

console.log('Suppliers Route Tests (suppliers)\n');

db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
  ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
ensureRoleDefaults(db); // supplier-switches: edit_suppliers for supervisor and head-chef
const roleId = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
const person = (name, role, sites) => {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId(role)).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  return id;
};
db.prepare("INSERT INTO restaurants (name, code) VALUES ('Silingan', 'SIL'), ('Restaurant A', 'RA')").run();
const users = {
  admin: person('U admin', 'admin', []),
  supervisor: person('U supervisor', 'supervisor', ['SIL']),
  chefRA: person('U head chef RA', 'head-chef', ['RA']),
  checker: person('U checker', 'checker', ['SIL', 'RA']),
  management: person('U management', 'management', []),
};
// Even with the switch turned on for management, a read-only login may not write (ADR-084).
db.prepare("INSERT INTO role_capabilities (role_id, capability) VALUES (?, 'edit_suppliers')").run(roleId('management'));

const item = (name, howBought = null) => Number(db.prepare(
  'INSERT INTO side_items (name, main_unit, how_bought, cost_per_unit) VALUES (?, ?, ?, 12.5)'
).run(name, 'kg', howBought).lastInsertRowid);
const rice = item('Rice');
const egg = item('Egg');
const pork = item('Pork belly', 'COMMI');
const sheet = Number(db.prepare("INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', 'Pantry', 'SIDE')").run().lastInsertRowid);
db.prepare('INSERT INTO side_item_sheets (sheet_id, side_item_id) VALUES (?, ?)').run(sheet, rice);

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
const howBought = id => db.prepare('SELECT how_bought FROM side_items WHERE id = ?').get(id).how_bought;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const ids = {};

test('writes are refused logged out (401), for a checker without the switch (403) and a read-only login (403)', async () => {
  const before = count('activity_log');
  const out = await call('POST', '/api/suppliers', null, { name: 'Truck Co', kind: 'DELIVERS' });
  assert.deepStrictEqual([out.status, out.body.error], [401, 'Log in first.']);
  for (const as of ['checker', 'management']) {
    const r = await call('POST', '/api/suppliers', as, { name: 'Truck Co', kind: 'DELIVERS' });
    assert.deepStrictEqual([r.status, r.body.error], [403, 'You need the Edit suppliers switch.'], as);
  }
  assert.strictEqual((await call('PUT', `/api/side-items/${rice}/suppliers`, 'checker', { main_supplier_id: null })).status, 403);
  assert.strictEqual((await call('PUT', '/api/suppliers/1', null, { name: 'X' })).status, 401);
  assert.strictEqual(count('suppliers'), 0);
  assert.strictEqual(count('activity_log'), before);
});

test('a head-chef with one site may add suppliers (canAnySite); a duplicate in other capitals and a bad kind are refused', async () => {
  const a = await call('POST', '/api/suppliers', 'chefRA', { name: ' Truck  Co ', kind: 'DELIVERS' });
  assert.strictEqual(a.status, 200);
  assert.strictEqual(a.body.supplier.name, 'Truck Co');
  ids.truck = a.body.supplier.id;
  const b = await call('POST', '/api/suppliers', 'supervisor', { name: 'Market', kind: 'PICKUP' });
  assert.strictEqual(b.status, 200);
  ids.market = b.body.supplier.id;
  const dup = await call('POST', '/api/suppliers', 'chefRA', { name: 'TRUCK co', kind: 'PICKUP' });
  assert.deepStrictEqual([dup.status, dup.body.error], [400, 'There is already a supplier called Truck Co.']);
  const kind = await call('POST', '/api/suppliers', 'chefRA', { name: 'Other', kind: 'SOMETIMES' });
  assert.strictEqual(kind.status, 400);
  const log = db.prepare("SELECT actor, source FROM activity_log WHERE entity_type = 'suppliers' ORDER BY id").all();
  assert.deepStrictEqual(log.map(r => [r.actor, r.source]), [['U head chef RA', 'MANUAL'], ['U supervisor', 'MANUAL']]);
});

test('a bad id is 400; an unknown supplier or item is 404; a rename and a switch-off log one row each', async () => {
  for (const bad of ['0', '-1', '1.5', 'abc']) {
    assert.strictEqual((await call('PUT', `/api/suppliers/${bad}`, 'chefRA', { name: 'Y' })).status, 400, bad);
    assert.strictEqual((await call('PUT', `/api/side-items/${bad}/suppliers`, 'chefRA', { main_supplier_id: null })).status, 400, bad);
  }
  assert.strictEqual((await call('PUT', '/api/suppliers/9999', 'chefRA', { name: 'Y' })).status, 404);
  assert.strictEqual((await call('PUT', '/api/side-items/9999/suppliers', 'chefRA', { main_supplier_id: ids.truck })).status, 404);
  const n = count('activity_log');
  const r = await call('PUT', `/api/suppliers/${ids.market}`, 'chefRA', { name: 'Public Market' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.supplier.name, 'Public Market');
  assert.strictEqual(count('activity_log'), n + 1);
});

test('the dropdowns: a main, a backup, a move and Any shop; how_bought follows the main\'s kind', async () => {
  const set = body => call('PUT', `/api/side-items/${rice}/suppliers`, 'chefRA', body);
  let r = await set({ main_supplier_id: ids.truck, backup_supplier_id: null });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(howBought(rice), 'SUPPLIER');
  r = await set({ main_supplier_id: ids.truck, backup_supplier_id: ids.market });
  assert.strictEqual(r.status, 200);
  r = await set({ main_supplier_id: ids.truck, backup_supplier_id: ids.truck });
  assert.deepStrictEqual([r.status, r.body.error], [400, 'The backup must be another supplier.']);
  r = await set({ main_supplier_id: null, backup_supplier_id: ids.market });
  assert.deepStrictEqual([r.status, r.body.error], [400, 'Set a main supplier first.']);
  r = await set({ main_supplier_id: ids.market, backup_supplier_id: null });
  assert.strictEqual(howBought(rice), 'BUYER');
  r = await set({ main_supplier_id: null, backup_supplier_id: null });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(howBought(rice), 'BUYER');
  // A body without main_supplier_id is refused, never read as Any shop.
  await set({ main_supplier_id: ids.truck, backup_supplier_id: null });
  for (const body of [{}, { backup_supplier_id: null }, []]) {
    r = await set(body);
    assert.strictEqual(r.status, 400, JSON.stringify(body));
  }
  assert.strictEqual(db.prepare('SELECT main_supplier_id FROM side_item_suppliers WHERE side_item_id = ?').get(rice).main_supplier_id, ids.truck);
  await set({ main_supplier_id: null, backup_supplier_id: null });
  const commi = await call('PUT', `/api/side-items/${pork}/suppliers`, 'chefRA', { main_supplier_id: ids.truck, backup_supplier_id: null });
  assert.deepStrictEqual([commi.status, commi.body.error], [400, 'This item comes from the commi.']);
});

test('a switched-off supplier takes no new items', async () => {
  assert.strictEqual((await call('PUT', `/api/suppliers/${ids.truck}`, 'supervisor', { active: false })).status, 200);
  const r = await call('PUT', `/api/side-items/${egg}/suppliers`, 'supervisor', { main_supplier_id: ids.truck, backup_supplier_id: null });
  assert.deepStrictEqual([r.status, r.body.error], [400, 'That supplier is switched off.']);
  assert.strictEqual((await call('PUT', `/api/suppliers/${ids.truck}`, 'supervisor', { active: true })).status, 200);
});

test('the board and the list are open reads with no costs; can_edit follows the switch', async () => {
  await call('PUT', `/api/side-items/${egg}/suppliers`, 'chefRA', { main_supplier_id: ids.truck, backup_supplier_id: null });
  const expect = { null: false, checker: false, management: false, chefRA: true, supervisor: true, admin: true };
  for (const [as, canEdit] of Object.entries(expect)) {
    const r = await call('GET', '/api/suppliers/board', as === 'null' ? null : as);
    assert.strictEqual(r.status, 200, as);
    assert.strictEqual(r.body.can_edit, canEdit, as);
    assert.ok(!/cost/i.test(JSON.stringify(r.body)), as);
  }
  const board = (await call('GET', '/api/suppliers/board', null)).body;
  assert.deepStrictEqual(board.items.map(i => i.name), ['Egg', 'Rice']);
  assert.deepStrictEqual(board.items.find(i => i.id === rice).categories, ['Pantry']);
  assert.strictEqual(board.items.find(i => i.id === egg).main_supplier_id, ids.truck);
  assert.deepStrictEqual(board.suppliers.map(x => [x.name, x.main_count]), [['Public Market', 0], ['Truck Co', 1]]);
  const list = await call('GET', '/api/suppliers', null);
  assert.strictEqual(list.status, 200);
  assert.deepStrictEqual(list.body.suppliers.map(x => x.name), ['Public Market', 'Truck Co']);
});

test('each item write logs one side_item_suppliers row', async () => {
  const n = count('activity_log');
  await call('PUT', `/api/side-items/${egg}/suppliers`, 'chefRA', { main_supplier_id: ids.market, backup_supplier_id: ids.truck });
  assert.strictEqual(count('activity_log'), n + 1);
  const row = db.prepare('SELECT entity_type, entity_id, actor FROM activity_log ORDER BY id DESC LIMIT 1').get();
  assert.deepStrictEqual({ ...row }, { entity_type: 'side_item_suppliers', entity_id: egg, actor: 'U head chef RA' });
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

// Step side-items: the real side-items router and currentUser over HTTP on an
// ephemeral port, against a throwaway DB file (DB_PATH set before the
// connection opens) - the same harness as settings.test.js's guard tests.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const TEST_DB = path.join(os.tmpdir(), `side-items-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
const db = require('../db/connection.js');
const { currentUser, cookieFor } = require('./auth.js');
const router = require('./sideItems.js');

console.log('Side Items Route Tests\n');

const roleUser = (name, flags) => {
  const role = Number(db.prepare(
    'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)'
  ).run(name, ...flags).lastInsertRowid);
  return Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(`U ${name}`, role).lastInsertRowid);
};
const users = {
  admin: roleUser('admin', [1, 1, 1, 0]),
  management: roleUser('management', [0, 0, 0, 1]),
  'head-chef': roleUser('head-chef', [1, 1, 0, 0]),
  checker: roleUser('checker', [1, 0, 0, 0]),
};
// Step cost-guard: the switches as the server applies them (head-chef gets
// see_costs and edit_side_items; supervisor and management see_costs), and
// the non-bypass people belong to RA.
const { ensureRoleDefaults } = require('../db/permissions.js');
ensureRoleDefaults(db);
users.supervisor = Number(db.prepare(
  "INSERT INTO users (name, default_role_id) VALUES ('U supervisor', (SELECT id FROM roles WHERE name = 'supervisor'))"
).run().lastInsertRowid);
db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Restaurant B', 'RB')").run();
for (const as of ['head-chef', 'checker', 'supervisor']) {
  db.prepare("INSERT INTO user_sites (user_id, site_code) VALUES (?, 'RA')").run(users[as]);
}
const sheetId = Number(db.prepare(
  "INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', 'Bar Sides', 'SIDE')"
).run().lastInsertRowid);
// A second RA sheet, so the tests below keep Bar Sides' items to themselves.
const kitchenSheetId = Number(db.prepare(
  "INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', 'Kitchen Sides', 'SIDE')"
).run().lastInsertRowid);
const otherSheetId = Number(db.prepare(
  "INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RB', 'Bar Sides', 'SIDE')"
).run().lastInsertRowid);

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

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

let itemId;
test('admin creates an item, adds a conversion and puts it on a sheet; each is logged', async () => {
  const created = await call('POST', '/api/side-items', 'admin', { name: 'Test Rice', main_unit: 'kg', cost_per_unit: 50, how_bought: 'supplier' });
  assert.strictEqual(created.status, 200, JSON.stringify(created.body));
  itemId = created.body.item.id;
  assert.strictEqual((await call('POST', `/api/side-items/${itemId}/units`, 'admin', { unit: 'Sack', per_main: 25 })).status, 200);
  assert.strictEqual((await call('POST', '/api/side-item-links', 'admin', { sheet_id: sheetId, side_item_id: itemId, sort_order: 0 })).status, 200);
  const log = db.prepare("SELECT actor, source FROM activity_log WHERE entity_type LIKE 'side_item%'").all();
  assert.strictEqual(log.length, 3);
  assert.ok(log.every(l => l.actor === 'U admin' && l.source === 'MANUAL'));
});

test('cost-guard: GET shows the cost to an admin, head chef, supervisor and management; a checker and logged out get none', async () => {
  const asAdmin = await call('GET', '/api/side-items?site=RA', 'admin');
  assert.strictEqual(asAdmin.body.sheets[0].items[0].cost_per_unit, 50);
  assert.deepStrictEqual(asAdmin.body.sheets[0].items[0].units, [{ unit: 'sack', per_main: 25 }]);
  for (const as of ['head-chef', 'supervisor', 'management']) {
    const res = await call('GET', '/api/side-items?site=RA', as);
    assert.strictEqual(res.body.sheets[0].items[0].cost_per_unit, 50, `${as} sees the cost`);
  }
  for (const as of ['checker', null]) {
    const res = await call('GET', '/api/side-items?site=RA', as);
    assert.strictEqual(res.status, 200);
    assert.ok(!('cost_per_unit' in res.body.sheets[0].items[0]), `${as} sees no cost`);
  }
});

test('non-admin writes -> 403 (logged out -> 401), nothing written', async () => {
  const writes = [
    ['POST', '/api/side-items', { name: 'Test X', main_unit: 'kg' }],
    ['PUT', `/api/side-items/${itemId}`, { name: 'Renamed' }],
    ['POST', `/api/side-items/${itemId}/units`, { unit: 'tray', per_main: 2 }],
    ['PUT', `/api/side-items/${itemId}/units`, { unit: 'tray', per_main: 2 }],
    ['PUT', '/api/side-item-links', { sheet_id: sheetId, side_item_id: itemId, active: false }],
  ];
  const logs = db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n;
  // A head chef's conversion writes are allowed (edit_side_items): the next test.
  const unitWrite = url => url.endsWith('/units');
  for (const as of ['checker', 'head-chef', 'management']) {
    for (const [m, url, body] of writes) {
      if (as === 'head-chef' && unitWrite(url)) continue;
      const res = await call(m, url, as, body);
      assert.strictEqual(res.status, 403, `${as} ${m} ${url}`);
      assert.deepStrictEqual(res.body, { error: 'Only an admin can change settings' });
    }
  }
  for (const [m, url, body] of writes) assert.strictEqual((await call(m, url, null, body)).status, 401);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n, logs);
});

test('cost-guard-ii: GET says can_edit_units - true to a head chef at their site; false to a checker, logged out and another site', async () => {
  assert.strictEqual((await call('GET', '/api/side-items?site=RA', 'head-chef')).body.can_edit_units, true);
  assert.strictEqual((await call('GET', '/api/side-items?site=RB', 'head-chef')).body.can_edit_units, false);
  for (const as of ['checker', null]) {
    const res = await call('GET', '/api/side-items?site=RA', as);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.can_edit_units, false, `${as} cannot edit units`);
  }
});

test('cost-guard-ii: a head chef adds a conversion only on an on link on an on sheet; the item save stays admin-only; "1,5" is refused', async () => {
  const peas = (await call('POST', '/api/side-items', 'admin', { name: 'Test Peas', main_unit: 'kg' })).body.item.id;
  assert.strictEqual((await call('POST', '/api/side-item-links', 'admin', { sheet_id: kitchenSheetId, side_item_id: peas })).status, 200);
  const units = () => db.prepare('SELECT unit, per_main FROM side_item_units WHERE side_item_id = ? ORDER BY unit').all(peas).map(r => ({ ...r }));

  const added = await call('POST', `/api/side-items/${peas}/units`, 'head-chef', { unit: 'tray', per_main: '2' });
  assert.strictEqual(added.status, 200, JSON.stringify(added.body));
  const itemSave = await call('PUT', `/api/side-items/${peas}`, 'head-chef', { name: 'Test Peas Renamed' });
  assert.strictEqual(itemSave.status, 403);
  assert.strictEqual(db.prepare('SELECT name FROM side_items WHERE id = ?').get(peas).name, 'Test Peas');

  const comma = await call('POST', `/api/side-items/${peas}/units`, 'head-chef', { unit: 'cup', per_main: '1,5' });
  assert.ok(comma.status >= 400 && comma.status < 500, `"1,5" refused (${comma.status})`);
  assert.deepStrictEqual(units(), [{ unit: 'tray', per_main: 2 }], 'nothing saved for "1,5"');

  assert.strictEqual((await call('POST', `/api/side-items/${peas}/units`, 'checker', { unit: 'box', per_main: 3 })).status, 403);

  assert.strictEqual((await call('PUT', '/api/side-item-links', 'admin', { sheet_id: kitchenSheetId, side_item_id: peas, active: false })).status, 200);
  const offLink = await call('POST', `/api/side-items/${peas}/units`, 'head-chef', { unit: 'box', per_main: 3 });
  assert.strictEqual(offLink.status, 403, 'refused on an off link');
  assert.deepStrictEqual(offLink.body, { error: 'Only an admin can change settings' });
  const byAdmin = await call('POST', `/api/side-items/${peas}/units`, 'admin', { unit: 'box', per_main: 3 });
  assert.strictEqual(byAdmin.status, 200, 'an admin always passes');

  const offSheetId = Number(db.prepare(
    "INSERT INTO sheet_definitions (site_code, category, engine_type, active) VALUES ('RA', 'Zz Old Sides', 'SIDE', 0)"
  ).run().lastInsertRowid);
  const corn = (await call('POST', '/api/side-items', 'admin', { name: 'Test Corn', main_unit: 'kg' })).body.item.id;
  assert.strictEqual((await call('POST', '/api/side-item-links', 'admin', { sheet_id: offSheetId, side_item_id: corn })).status, 200);
  assert.strictEqual((await call('POST', `/api/side-items/${corn}/units`, 'head-chef', { unit: 'box', per_main: 3 })).status, 403, 'refused on an off sheet');
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM side_item_units WHERE side_item_id = ?').get(corn).n, 0);
});

test("cost-guard: a head chef adds a conversion on an item of their site's sheet; not elsewhere, not without the switch; removal stays admin-only", async () => {
  const item = (await call('POST', '/api/side-items', 'admin', { name: 'Test Beans', main_unit: 'kg' })).body.item.id;
  const away = (await call('POST', '/api/side-items', 'admin', { name: 'Test Away', main_unit: 'kg' })).body.item.id;
  assert.strictEqual((await call('POST', '/api/side-item-links', 'admin', { sheet_id: kitchenSheetId, side_item_id: item })).status, 200);
  assert.strictEqual((await call('POST', '/api/side-item-links', 'admin', { sheet_id: otherSheetId, side_item_id: away })).status, 200);

  const added = await call('POST', `/api/side-items/${item}/units`, 'head-chef', { unit: 'Can', per_main: 0.4 });
  assert.strictEqual(added.status, 200, JSON.stringify(added.body));
  const changed = await call('PUT', `/api/side-items/${item}/units`, 'head-chef', { unit: 'can', per_main: 0.5 });
  assert.strictEqual(changed.status, 200, JSON.stringify(changed.body));
  const log = db.prepare("SELECT actor FROM activity_log WHERE entity_type = 'side_item_units' ORDER BY id DESC LIMIT 1").get();
  assert.strictEqual(log.actor, 'U head-chef');
  assert.deepStrictEqual(db.prepare('SELECT unit, per_main FROM side_item_units WHERE side_item_id = ?').all(item).map(r => ({ ...r })), [{ unit: 'can', per_main: 0.5 }]);

  const elsewhere = await call('POST', `/api/side-items/${away}/units`, 'head-chef', { unit: 'can', per_main: 0.4 });
  assert.strictEqual(elsewhere.status, 403, 'only on a sheet at a site of theirs');
  assert.strictEqual((await call('DELETE', `/api/side-items/${item}/units/can`, 'head-chef')).status, 403);
  for (const as of ['supervisor', 'checker']) {
    assert.strictEqual((await call('POST', `/api/side-items/${item}/units`, as, { unit: 'box', per_main: 2 })).status, 403, as);
  }

  db.prepare("DELETE FROM role_capabilities WHERE capability = 'edit_side_items' AND role_id = (SELECT id FROM roles WHERE name = 'head-chef')").run();
  const off = await call('POST', `/api/side-items/${item}/units`, 'head-chef', { unit: 'box', per_main: 2 });
  assert.strictEqual(off.status, 403, 'the switch off grants nothing');
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM side_item_units WHERE side_item_id = ?').get(item).n, 1);
});

test('a bad save answers 400 with the message; switching off keeps the link', async () => {
  const bad = await call('PUT', `/api/side-items/${itemId}`, 'admin', { how_bought: 'friend' });
  assert.strictEqual(bad.status, 400);
  assert.match(bad.body.error, /supplier, buyer, commi/);
  const off = await call('PUT', '/api/side-item-links', 'admin', { sheet_id: sheetId, side_item_id: itemId, active: false });
  assert.strictEqual(off.status, 200);
  const items = (await call('GET', '/api/side-items?site=RA', 'admin')).body.sheets[0].items;
  assert.strictEqual(items[0].link_active, 0);
});

test('a main unit change with a conversion -> 409; removing the conversion -> logged, then the change saves', async () => {
  const refused = await call('PUT', `/api/side-items/${itemId}`, 'admin', { main_unit: 'g' });
  assert.strictEqual(refused.status, 409);
  assert.deepStrictEqual(refused.body, { error: 'This item has conversions. Make a new item instead.' });
  assert.strictEqual((await call('DELETE', `/api/side-items/${itemId}/units/sack`, 'checker')).status, 403);
  const removed = await call('DELETE', `/api/side-items/${itemId}/units/sack`, 'admin');
  assert.strictEqual(removed.status, 200, JSON.stringify(removed.body));
  const log = db.prepare("SELECT action, actor FROM activity_log WHERE entity_type = 'side_item_units' ORDER BY id DESC LIMIT 1").get();
  assert.deepStrictEqual({ ...log }, { action: 'DELETE', actor: 'U admin' });
  assert.strictEqual((await call('DELETE', `/api/side-items/${itemId}/units/sack`, 'admin')).status, 404);
  const saved = await call('PUT', `/api/side-items/${itemId}`, 'admin', { main_unit: 'g' });
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(saved.body.item.main_unit, 'g');
});

test("the item's own switch turns it off and the list shows it", async () => {
  assert.strictEqual((await call('PUT', `/api/side-items/${itemId}`, 'admin', { active: false })).status, 200);
  const items = (await call('GET', '/api/side-items?site=RA', 'admin')).body.sheets[0].items;
  assert.strictEqual(items[0].item_active, 0);
});

test('an empty site lists no sheets; a missing site is a 400', async () => {
  assert.deepStrictEqual((await call('GET', '/api/side-items?site=ZZ', 'admin')).body.sheets, []);
  assert.strictEqual((await call('GET', '/api/side-items', 'admin')).status, 400);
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

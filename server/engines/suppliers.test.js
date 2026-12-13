// Step suppliers (ADR-119, ADR-143): the supplier list, each item's main and
// backup supplier, how_bought following the main's kind, and one log row per
// write. In-memory DB from schema.sql.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const s = require('./suppliers.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.log(`  FAIL: ${name}`);
    console.log(`    ${err.message}`);
    failed++;
  }
}

console.log('Suppliers Engine Tests (suppliers)\n');

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA')").run();
  return db;
}
const logCount = db => db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n;
const lastLog = db => db.prepare('SELECT entity_type, entity_id, action, actor, source, before, after FROM activity_log ORDER BY id DESC LIMIT 1').get();
const item = (db, name, howBought = null, active = 1) => Number(db.prepare(
  'INSERT INTO side_items (name, main_unit, how_bought, active) VALUES (?, ?, ?, ?)'
).run(name, 'kg', howBought, active).lastInsertRowid);
const howBought = (db, id) => db.prepare('SELECT how_bought FROM side_items WHERE id = ?').get(id).how_bought;
const ctx = { actor: 'Kim', source: 'MANUAL' };
const status = code => e => e.status === code;

test('create and rename: the name is trimmed and single-spaced; each write logs one row', () => {
  const db = freshDb();
  const a = s.createSupplier(db, { name: '  Fresh   Farms ', kind: 'DELIVERS' }, ctx);
  assert.strictEqual(a.name, 'Fresh Farms');
  assert.strictEqual(a.kind, 'DELIVERS');
  assert.strictEqual(a.active, 1);
  assert.strictEqual(logCount(db), 1);
  let log = lastLog(db);
  assert.deepStrictEqual([log.entity_type, log.entity_id, log.action, log.actor, log.source, log.before],
    ['suppliers', a.id, 'CREATE', 'Kim', 'MANUAL', null]);
  const r = s.updateSupplier(db, a.id, { name: 'Fresh Farm Co', kind: 'PICKUP' }, ctx);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.supplier.name, 'Fresh Farm Co');
  assert.strictEqual(r.supplier.kind, 'PICKUP');
  assert.strictEqual(logCount(db), 2);
  log = lastLog(db);
  assert.strictEqual(log.action, 'UPDATE');
  assert.strictEqual(JSON.parse(log.before).name, 'Fresh Farms');
  assert.strictEqual(JSON.parse(log.after).name, 'Fresh Farm Co');
  assert.strictEqual(s.updateSupplier(db, a.id, { name: 'Fresh Farm Co' }, ctx).changed, false);
  assert.strictEqual(logCount(db), 2);
});

test('a duplicate name in other capitals is refused, on create and on rename', () => {
  const db = freshDb();
  s.createSupplier(db, { name: 'Fresh Farms', kind: 'DELIVERS' }, ctx);
  const b = s.createSupplier(db, { name: 'Market Stall', kind: 'PICKUP' }, ctx);
  assert.throws(() => s.createSupplier(db, { name: 'fresh  FARMS', kind: 'PICKUP' }, ctx),
    e => e.status === 400 && e.message === 'There is already a supplier called Fresh Farms.');
  assert.throws(() => s.updateSupplier(db, b.id, { name: 'FRESH FARMS' }, ctx),
    e => e.status === 400 && e.message === 'There is already a supplier called Fresh Farms.');
  // Its own name in other capitals is fine.
  assert.strictEqual(s.updateSupplier(db, b.id, { name: 'market stall' }, ctx).changed, true);
  assert.throws(() => s.createSupplier(db, { name: '   ', kind: 'PICKUP' }, ctx), status(400));
  assert.strictEqual(logCount(db), 3);
});

test('a bad kind is refused', () => {
  const db = freshDb();
  for (const kind of ['', 'COMMI', 'SUPPLIER', null, undefined, 'delivery']) {
    assert.throws(() => s.createSupplier(db, { name: 'X', kind }, ctx),
      e => e.status === 400 && e.message === 'The kind must be DELIVERS or PICKUP.', String(kind));
  }
  const a = s.createSupplier(db, { name: 'A', kind: 'PICKUP' }, ctx);
  assert.throws(() => s.updateSupplier(db, a.id, { kind: 'BUYER' }, ctx), status(400));
  assert.throws(() => s.updateSupplier(db, 999, { name: 'Y' }, ctx), status(404));
  assert.strictEqual(logCount(db), 1);
});

test('a main, then a backup; how_bought follows DELIVERS -> SUPPLIER and PICKUP -> BUYER', () => {
  const db = freshDb();
  const delivers = s.createSupplier(db, { name: 'Truck Co', kind: 'DELIVERS' }, ctx);
  const pickup = s.createSupplier(db, { name: 'Market', kind: 'PICKUP' }, ctx);
  const rice = item(db, 'Rice');
  const before = logCount(db);
  const r1 = s.setItemSuppliers(db, rice, { main: delivers.id }, ctx);
  assert.strictEqual(r1.changed, true);
  assert.strictEqual(howBought(db, rice), 'SUPPLIER');
  assert.strictEqual(logCount(db), before + 1);
  let log = lastLog(db);
  assert.deepStrictEqual([log.entity_type, log.entity_id, log.action], ['side_item_suppliers', rice, 'CREATE']);
  assert.deepStrictEqual(JSON.parse(log.after), { main_supplier_id: delivers.id, backup_supplier_id: null, how_bought: 'SUPPLIER' });
  s.setItemSuppliers(db, rice, { main: delivers.id, backup: pickup.id }, ctx);
  assert.deepStrictEqual({ ...db.prepare('SELECT main_supplier_id, backup_supplier_id FROM side_item_suppliers WHERE side_item_id = ?').get(rice) },
    { main_supplier_id: delivers.id, backup_supplier_id: pickup.id });
  assert.strictEqual(logCount(db), before + 2);
  assert.strictEqual(lastLog(db).action, 'UPDATE');
  // Move: the pickup supplier becomes the main.
  s.setItemSuppliers(db, rice, { main: pickup.id }, ctx);
  assert.strictEqual(howBought(db, rice), 'BUYER');
  assert.strictEqual(logCount(db), before + 3);
  // The same again writes nothing.
  assert.strictEqual(s.setItemSuppliers(db, rice, { main: pickup.id }, ctx).changed, false);
  assert.strictEqual(logCount(db), before + 3);
});

test('Any shop (main null) clears main and backup and leaves how_bought as it was', () => {
  const db = freshDb();
  const a = s.createSupplier(db, { name: 'A', kind: 'PICKUP' }, ctx);
  const b = s.createSupplier(db, { name: 'B', kind: 'DELIVERS' }, ctx);
  const egg = item(db, 'Egg');
  s.setItemSuppliers(db, egg, { main: a.id, backup: b.id }, ctx);
  assert.strictEqual(howBought(db, egg), 'BUYER');
  const n = logCount(db);
  s.setItemSuppliers(db, egg, { main: null }, ctx);
  assert.deepStrictEqual({ ...db.prepare('SELECT main_supplier_id, backup_supplier_id FROM side_item_suppliers WHERE side_item_id = ?').get(egg) },
    { main_supplier_id: null, backup_supplier_id: null });
  assert.strictEqual(howBought(db, egg), 'BUYER');
  assert.strictEqual(logCount(db), n + 1);
});

test('a backup equal to the main, or without a main, is refused and writes nothing', () => {
  const db = freshDb();
  const a = s.createSupplier(db, { name: 'A', kind: 'PICKUP' }, ctx);
  const egg = item(db, 'Egg');
  const n = logCount(db);
  assert.throws(() => s.setItemSuppliers(db, egg, { main: null, backup: a.id }, ctx),
    e => e.status === 400 && e.message === 'Set a main supplier first.');
  assert.throws(() => s.setItemSuppliers(db, egg, { main: a.id, backup: a.id }, ctx),
    e => e.status === 400 && e.message === 'The backup must be another supplier.');
  assert.throws(() => s.setItemSuppliers(db, egg, { main: 999 }, ctx), status(400));
  assert.throws(() => s.setItemSuppliers(db, egg, { main: '1' }, ctx), status(400));
  assert.throws(() => s.setItemSuppliers(db, 999, { main: a.id }, ctx), status(404));
  assert.strictEqual(logCount(db), n);
  assert.strictEqual(howBought(db, egg), null);
});

test('a switched-off supplier is refused as a new main or backup, keeps the items it has, and lists last', () => {
  const db = freshDb();
  const off = s.createSupplier(db, { name: 'Aardvark Foods', kind: 'DELIVERS' }, ctx);
  const on = s.createSupplier(db, { name: 'Zed Market', kind: 'PICKUP' }, ctx);
  const rice = item(db, 'Rice');
  const egg = item(db, 'Egg');
  s.setItemSuppliers(db, rice, { main: off.id }, ctx);
  s.updateSupplier(db, off.id, { active: false }, ctx);
  assert.throws(() => s.setItemSuppliers(db, egg, { main: off.id }, ctx),
    e => e.status === 400 && e.message === 'That supplier is switched off.');
  assert.throws(() => s.setItemSuppliers(db, egg, { main: on.id, backup: off.id }, ctx),
    e => e.status === 400 && e.message === 'That supplier is switched off.');
  // Rice keeps it, and may still take a backup.
  assert.strictEqual(s.setItemSuppliers(db, rice, { main: off.id, backup: on.id }, ctx).changed, true);
  const list = s.listSuppliers(db);
  assert.deepStrictEqual(list.map(x => [x.name, x.active, x.main_count]), [['Zed Market', 1, 0], ['Aardvark Foods', 0, 1]]);
  assert.throws(() => s.updateSupplier(db, off.id, { active: 'false' }, ctx), status(400));
});

test('a COMMI item is refused and absent from the board', () => {
  const db = freshDb();
  const a = s.createSupplier(db, { name: 'A', kind: 'PICKUP' }, ctx);
  const pork = item(db, 'Pork belly', 'COMMI');
  item(db, 'Rice');
  const n = logCount(db);
  assert.throws(() => s.setItemSuppliers(db, pork, { main: a.id }, ctx),
    e => e.status === 400 && e.message === 'This item comes from the commi.');
  assert.strictEqual(logCount(db), n);
  assert.deepStrictEqual(s.board(db).items.map(i => i.name), ['Rice']);
});

test('the board: active items by name, categories from active links only, no costs', () => {
  const db = freshDb();
  const a = s.createSupplier(db, { name: 'A', kind: 'DELIVERS' }, ctx);
  const rice = item(db, 'rice');
  const bread = item(db, 'Bread');
  item(db, 'Old item', null, 0);
  db.prepare('UPDATE side_items SET cost_per_unit = 55 WHERE id = ?').run(rice);
  const sheet = cat => Number(db.prepare("INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', ?, 'SIDE')").run(cat).lastInsertRowid);
  const pantry = sheet('Pantry');
  const bar = sheet('Bar');
  const veg = sheet('Veg');
  const link = (sheetId, itemId, active = 1) => db.prepare('INSERT INTO side_item_sheets (sheet_id, side_item_id, active) VALUES (?, ?, ?)').run(sheetId, itemId, active);
  link(pantry, rice);
  link(bar, rice);
  link(veg, rice, 0);
  link(pantry, bread);
  s.setItemSuppliers(db, rice, { main: a.id }, ctx);
  const b = s.board(db);
  assert.deepStrictEqual(b.items.map(i => i.name), ['Bread', 'rice']);
  const r = b.items.find(i => i.id === rice);
  assert.deepStrictEqual(r, {
    id: rice, name: 'rice', main_unit: 'kg', categories: ['Bar', 'Pantry'],
    main_supplier_id: a.id, backup_supplier_id: null,
  });
  assert.deepStrictEqual(b.items.find(i => i.id === bread).categories, ['Pantry']);
  assert.deepStrictEqual(b.suppliers.map(x => [x.name, x.kind, x.active, x.main_count]), [['A', 'DELIVERS', 1, 1]]);
  assert.ok(!/cost/i.test(JSON.stringify(b)));
});

test('a kind change moves its main items\' tags, leaves backup-only and other suppliers\' items alone, and logs', () => {
  const db = freshDb();
  const a = s.createSupplier(db, { name: 'A', kind: 'DELIVERS' }, ctx);
  const b = s.createSupplier(db, { name: 'B', kind: 'DELIVERS' }, ctx);
  const rice = item(db, 'Rice');
  const salt = item(db, 'Salt');
  const oil = item(db, 'Oil');
  const fish = item(db, 'Fish');
  s.setItemSuppliers(db, rice, { main: a.id }, ctx);
  s.setItemSuppliers(db, salt, { main: a.id }, ctx);
  s.setItemSuppliers(db, oil, { main: b.id, backup: a.id }, ctx);
  s.setItemSuppliers(db, fish, { main: b.id }, ctx);
  // Salt's tag was moved by hand already, so the change does not log it.
  db.prepare("UPDATE side_items SET how_bought = 'BUYER' WHERE id = ?").run(salt);
  const before = logCount(db);
  s.updateSupplier(db, a.id, { kind: 'PICKUP' }, ctx);
  assert.deepStrictEqual([rice, salt, oil, fish].map(id => howBought(db, id)), ['BUYER', 'BUYER', 'SUPPLIER', 'SUPPLIER']);
  const rows = db.prepare('SELECT entity_type, entity_id, action, before, after FROM activity_log ORDER BY id DESC LIMIT ?')
    .all(logCount(db) - before).reverse();
  assert.deepStrictEqual(rows.map(r => [r.entity_type, r.entity_id, r.action]),
    [['suppliers', a.id, 'UPDATE'], ['side_item_suppliers', rice, 'UPDATE']]);
  assert.deepStrictEqual([JSON.parse(rows[1].before).how_bought, JSON.parse(rows[1].after).how_bought], ['SUPPLIER', 'BUYER']);
  assert.strictEqual(JSON.parse(rows[1].after).main_supplier_id, a.id);
  // Back to DELIVERS moves both of A's main items; a rename and a switch-off move none.
  s.updateSupplier(db, a.id, { kind: 'DELIVERS' }, ctx);
  assert.deepStrictEqual([rice, salt, oil].map(id => howBought(db, id)), ['SUPPLIER', 'SUPPLIER', 'SUPPLIER']);
  const n = logCount(db);
  db.prepare("UPDATE side_items SET how_bought = 'BUYER' WHERE id = ?").run(rice);
  s.updateSupplier(db, a.id, { name: 'A2' }, ctx);
  s.updateSupplier(db, a.id, { active: false }, ctx);
  assert.strictEqual(howBought(db, rice), 'BUYER');
  assert.strictEqual(logCount(db), n + 2);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

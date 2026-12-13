// Step po-lines (ADR-120, ADR-143): a day's order per restaurant - catalog and
// typed lines, their checks, the supplier default, blocks, cancel, and one log
// row per write. In-memory DB from schema.sql.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const po = require('./poLines.js');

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

console.log('PO Lines Engine Tests (po-lines)\n');

const DATE = '2026-12-15';
const ctx = { actor: 'Kim', userId: null, source: 'MANUAL' };
const status = (code, message) => e => e.status === code && (message === undefined || e.message === message);

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Food Court', 'FC')").run();
  db.prepare("INSERT INTO restaurants (name, code, active) VALUES ('Closed', 'OLD', 0)").run();
  const ids = {};
  const item = (name, unit) => Number(db.prepare('INSERT INTO side_items (name, main_unit) VALUES (?, ?)').run(name, unit).lastInsertRowid);
  ids.onion = item('Onion', 'kg');
  ids.egg = item('Egg', 'pcs');
  ids.salt = item('Salt', 'kg');
  db.prepare("INSERT INTO side_item_units (side_item_id, unit, per_main) VALUES (?, 'sack', 25)").run(ids.onion);
  const sheet = (site, cat) => Number(db.prepare("INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES (?, ?, 'SIDE')").run(site, cat).lastInsertRowid);
  ids.veg = sheet('RA', 'Vegetables');
  ids.dairy = sheet('RA', 'Dairy');
  ids.fcPantry = sheet('FC', 'Pantry');
  db.prepare("INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', 'Pork', 'MEAT')").run();
  const link = (s, i) => db.prepare('INSERT INTO side_item_sheets (sheet_id, side_item_id) VALUES (?, ?)').run(s, i);
  link(ids.veg, ids.onion);
  link(ids.dairy, ids.egg);
  link(ids.fcPantry, ids.salt);
  const supplier = (name, active = 1) => Number(db.prepare("INSERT INTO suppliers (name, kind, active) VALUES (?, 'DELIVERS', ?)").run(name, active).lastInsertRowid);
  ids.farm = supplier('Farm Co');
  ids.market = supplier('Market');
  ids.gone = supplier('Gone Co', 0);
  db.prepare('INSERT INTO side_item_suppliers (side_item_id, main_supplier_id) VALUES (?, ?)').run(ids.onion, ids.farm);
  db.prepare('INSERT INTO side_item_suppliers (side_item_id, main_supplier_id) VALUES (?, ?)').run(ids.salt, ids.gone);
  return { db, ids };
}
const logCount = db => db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE entity_type = 'po_lines'").get().n;
const lastLog = db => db.prepare('SELECT entity_type, entity_id, action, actor, source, before, after FROM activity_log ORDER BY id DESC LIMIT 1').get();
const lineCount = db => db.prepare('SELECT COUNT(*) AS n FROM po_lines').get().n;
const catalogLine = (ids, extra = {}) => ({ site: 'RA', for_date: DATE, side_item_id: ids.onion, qty_ordered: 2, unit: 'kg', ...extra });
const typedLine = (extra = {}) => ({ site: 'RA', for_date: DATE, item_name: 'Banana leaves', qty_ordered: 10, unit: 'pcs', ...extra });

test('a catalog line: its main supplier, status ORDERED, one CREATE log row with the after', () => {
  const { db, ids } = freshDb();
  const line = po.addLine(db, catalogLine(ids, { on_hand: 1.5 }), ctx);
  assert.deepStrictEqual([line.site_code, line.for_date, line.side_item_id, line.item_name, line.block, line.qty_ordered, line.unit, line.on_hand, line.supplier_id, line.status],
    ['RA', DATE, ids.onion, null, null, 2, 'kg', 1.5, ids.farm, 'ORDERED']);
  assert.strictEqual(logCount(db), 1);
  const log = lastLog(db);
  assert.deepStrictEqual([log.entity_type, log.entity_id, log.action, log.actor, log.source, log.before],
    ['po_lines', line.id, 'CREATE', 'Kim', 'MANUAL', null]);
  assert.strictEqual(JSON.parse(log.after).qty_ordered, 2);
});

test('a typed line in pcs: Any shop, block Other to start; a typed line in block Meat', () => {
  const { db } = freshDb();
  const line = po.addLine(db, typedLine(), ctx);
  assert.deepStrictEqual([line.side_item_id, line.item_name, line.unit, line.supplier_id, line.block], [null, 'Banana leaves', 'pcs', null, 'Other']);
  const meat = po.addLine(db, typedLine({ item_name: 'Pork belly', unit: 'kg', block: 'Meat' }), ctx);
  assert.strictEqual(meat.block, 'Meat');
  const veg = po.addLine(db, typedLine({ item_name: 'Kangkong', block: 'Vegetables' }), ctx);
  assert.strictEqual(veg.block, 'Vegetables');
});

test('a block off the list is refused: "Pick the block." (another restaurant\'s, a MEAT sheet\'s, made up)', () => {
  const { db } = freshDb();
  for (const block of ['Pantry', 'Pork', 'Snacks', 7]) {
    assert.throws(() => po.addLine(db, typedLine({ block }), ctx), status(400, 'Pick the block.'), String(block));
  }
  assert.strictEqual(lineCount(db), 0);
});

test('a catalog line\'s block is ignored if sent', () => {
  const { db, ids } = freshDb();
  const line = po.addLine(db, catalogLine(ids, { block: 'Meat' }), ctx);
  assert.strictEqual(line.block, null);
  assert.strictEqual(po.linesFor(db, 'RA', DATE).lines[0].block, 'Vegetables');
});

test('both or neither of item and name refused', () => {
  const { db, ids } = freshDb();
  assert.throws(() => po.addLine(db, catalogLine(ids, { item_name: 'Onion' }), ctx), status(400));
  assert.throws(() => po.addLine(db, { site: 'RA', for_date: DATE, qty_ordered: 1, unit: 'kg' }), status(400));
  assert.throws(() => po.addLine(db, typedLine({ item_name: '   ' }), ctx), status(400));
  assert.throws(() => po.addLine(db, typedLine({ item_name: 'x'.repeat(61) }), ctx), status(400));
  assert.strictEqual(po.addLine(db, typedLine({ item_name: 'x'.repeat(60) }), ctx).item_name.length, 60);
  assert.throws(() => po.addLine(db, catalogLine(ids, { side_item_id: 999 }), ctx), status(400, 'Pick an item from the list.'));
  db.prepare('UPDATE side_items SET active = 0 WHERE id = ?').run(ids.egg);
  assert.throws(() => po.addLine(db, catalogLine(ids, { side_item_id: ids.egg, unit: 'pcs' }), ctx), status(400, 'Pick an item from the list.'));
  assert.strictEqual(lineCount(db), 1);
});

test('0, a negative or four decimals refused; three decimals pass; on hand 0 or more', () => {
  const { db, ids } = freshDb();
  for (const qty of [0, -1, 1.2345, '', 'two', null]) {
    assert.throws(() => po.addLine(db, catalogLine(ids, { qty_ordered: qty }), ctx), status(400), String(qty));
  }
  assert.strictEqual(po.addLine(db, catalogLine(ids, { qty_ordered: 1.125 }), ctx).qty_ordered, 1.125);
  assert.strictEqual(po.addLine(db, catalogLine(ids, { qty_ordered: '0.5' }), ctx).qty_ordered, 0.5);
  assert.throws(() => po.addLine(db, catalogLine(ids, { on_hand: -1 }), ctx), status(400, 'On hand must be a number, 0 or more.'));
  assert.strictEqual(po.addLine(db, catalogLine(ids, { on_hand: 0 }), ctx).on_hand, 0);
  assert.strictEqual(po.addLine(db, catalogLine(ids, { on_hand: '' }), ctx).on_hand, null);
});

test('an amount or on hand over 100000 says it is too large; 100000 passes', () => {
  const { db, ids } = freshDb();
  assert.throws(() => po.addLine(db, catalogLine(ids, { qty_ordered: 100001 }), ctx), status(400, 'The amount is too large - check it.'));
  assert.throws(() => po.addLine(db, catalogLine(ids, { on_hand: '100000.5' }), ctx), status(400, 'On hand is too large - check it.'));
  const line = po.addLine(db, catalogLine(ids, { qty_ordered: 100000, on_hand: 100000 }), ctx);
  assert.deepStrictEqual([line.qty_ordered, line.on_hand], [100000, 100000]);
  assert.throws(() => po.updateLine(db, line.id, { qty_ordered: 250000 }, ctx), status(400, 'The amount is too large - check it.'));
  assert.strictEqual(db.prepare('SELECT qty_ordered FROM po_lines WHERE id = ?').get(line.id).qty_ordered, 100000);
  assert.strictEqual(lineCount(db), 1);
});

test('a typed line keeps its block after that category is switched off; another off-list block is still refused', () => {
  const { db, ids } = freshDb();
  const typed = po.addLine(db, typedLine({ block: 'Dairy' }), ctx);
  db.prepare('UPDATE sheet_definitions SET active = 0 WHERE id = ?').run(ids.dairy);
  const r = po.updateLine(db, typed.id, { qty_ordered: 12, block: 'Dairy' }, ctx);
  assert.deepStrictEqual([r.changed, r.line.qty_ordered, r.line.block], [true, 12, 'Dairy']);
  assert.strictEqual(po.updateLine(db, typed.id, { block: ' Dairy ' }, ctx).line.block, 'Dairy');
  assert.throws(() => po.updateLine(db, typed.id, { block: 'Pantry' }, ctx), status(400, 'Pick the block.'));
  const moved = po.updateLine(db, typed.id, { block: 'Vegetables' }, ctx);
  assert.strictEqual(moved.line.block, 'Vegetables');
  assert.throws(() => po.updateLine(db, typed.id, { block: 'Dairy' }, ctx), status(400, 'Pick the block.'));
});

test('a unit that is not the item\'s refused; the item\'s other unit passes; a typed name takes any short text', () => {
  const { db, ids } = freshDb();
  assert.throws(() => po.addLine(db, catalogLine(ids, { unit: 'pcs' }), ctx), status(400, "Pick one of this item's units: kg, sack."));
  assert.strictEqual(po.addLine(db, catalogLine(ids, { unit: ' Sack ' }), ctx).unit, 'sack');
  assert.strictEqual(po.addLine(db, typedLine({ unit: 'bundles' }), ctx).unit, 'bundles');
  assert.throws(() => po.addLine(db, typedLine({ unit: '' }), ctx), status(400, 'Type the unit.'));
  assert.throws(() => po.addLine(db, typedLine({ unit: 'u'.repeat(21) }), ctx), status(400));
});

test('the supplier defaults to the item\'s main and can be given, cleared or changed; a switched-off main is Any shop', () => {
  const { db, ids } = freshDb();
  assert.strictEqual(po.addLine(db, catalogLine(ids, { supplier_id: ids.market }), ctx).supplier_id, ids.market);
  assert.strictEqual(po.addLine(db, catalogLine(ids, { supplier_id: null }), ctx).supplier_id, null);
  assert.strictEqual(po.addLine(db, catalogLine(ids, { side_item_id: ids.egg, unit: 'pcs' }), ctx).supplier_id, null);
  assert.strictEqual(po.addLine(db, catalogLine(ids, { side_item_id: ids.salt }), ctx).supplier_id, null);
  assert.throws(() => po.addLine(db, catalogLine(ids, { supplier_id: ids.gone }), ctx), status(400, 'That supplier is switched off.'));
  assert.throws(() => po.addLine(db, catalogLine(ids, { supplier_id: 999 }), ctx), status(400, 'No such supplier.'));
  assert.throws(() => po.addLine(db, catalogLine(ids, { supplier_id: String(ids.market) }), ctx), status(400, 'No such supplier.'));
  assert.throws(() => po.addLine(db, catalogLine(ids, { side_item_id: String(ids.onion) }), ctx), status(400, 'Pick an item from the list.'));
  const line = po.addLine(db, catalogLine(ids), ctx);
  let r = po.updateLine(db, line.id, { supplier_id: ids.market }, ctx);
  assert.deepStrictEqual([r.changed, r.line.supplier_id], [true, ids.market]);
  r = po.updateLine(db, line.id, { supplier_id: null }, ctx);
  assert.strictEqual(r.line.supplier_id, null);
});

test('an edit logs before and after; no change writes nothing; the item and day stay', () => {
  const { db, ids } = freshDb();
  const line = po.addLine(db, catalogLine(ids), ctx);
  const r = po.updateLine(db, line.id, { qty_ordered: 3, unit: 'sack', on_hand: 4, site: 'FC', for_date: '2026-12-20', side_item_id: ids.egg }, ctx);
  assert.deepStrictEqual([r.line.qty_ordered, r.line.unit, r.line.on_hand, r.line.site_code, r.line.for_date, r.line.side_item_id],
    [3, 'sack', 4, 'RA', DATE, ids.onion]);
  assert.ok(r.line.updated_at);
  const log = lastLog(db);
  assert.strictEqual(log.action, 'UPDATE');
  assert.strictEqual(JSON.parse(log.before).qty_ordered, 2);
  assert.strictEqual(JSON.parse(log.after).qty_ordered, 3);
  const n = logCount(db);
  assert.strictEqual(po.updateLine(db, line.id, { qty_ordered: 3 }, ctx).changed, false);
  assert.strictEqual(logCount(db), n);
  const typed = po.addLine(db, typedLine(), ctx);
  const t = po.updateLine(db, typed.id, { item_name: 'Banana leaf', block: 'Meat' }, ctx);
  assert.deepStrictEqual([t.line.item_name, t.line.block], ['Banana leaf', 'Meat']);
  assert.throws(() => po.updateLine(db, typed.id, { block: 'Pantry' }, ctx), status(400, 'Pick the block.'));
  assert.throws(() => po.updateLine(db, 999, { qty_ordered: 1 }, ctx), status(404));
});

test('cancel keeps the row (CANCELLED) and logs; a removed or received line refuses edits (409)', () => {
  const { db, ids } = freshDb();
  const line = po.addLine(db, catalogLine(ids), ctx);
  const r = po.cancelLine(db, line.id, { actor: 'Ana', source: 'MANUAL' });
  assert.strictEqual(r.line.status, 'CANCELLED');
  assert.strictEqual(lineCount(db), 1);
  const log = lastLog(db);
  assert.deepStrictEqual([log.action, log.actor, JSON.parse(log.before).status, JSON.parse(log.after).status], ['UPDATE', 'Ana', 'ORDERED', 'CANCELLED']);
  assert.throws(() => po.updateLine(db, line.id, { qty_ordered: 5 }, ctx), status(409, 'This line was removed.'));
  assert.throws(() => po.cancelLine(db, line.id, ctx), status(409, 'This line was removed.'));
  const got = po.addLine(db, catalogLine(ids), ctx);
  db.prepare("UPDATE po_lines SET status = 'RECEIVED' WHERE id = ?").run(got.id);
  assert.throws(() => po.updateLine(db, got.id, { qty_ordered: 5 }, ctx), status(409, 'This line is already received.'));
  assert.throws(() => po.cancelLine(db, got.id, ctx), status(409, 'This line is already received.'));
});

test('linesFor: blocks in order, typed names in Other, cancelled left out unless asked (with who and when)', () => {
  const { db, ids } = freshDb();
  const typed = po.addLine(db, typedLine(), ctx);
  const egg = po.addLine(db, catalogLine(ids, { side_item_id: ids.egg, unit: 'pcs' }), ctx);
  const onion = po.addLine(db, catalogLine(ids), ctx);
  const meat = po.addLine(db, typedLine({ item_name: 'Pork belly', unit: 'kg', block: 'Meat' }), ctx);
  const salt = po.addLine(db, catalogLine(ids, { side_item_id: ids.salt }), ctx);
  po.addLine(db, typedLine({ for_date: '2026-12-16' }), ctx);
  po.addLine(db, typedLine({ site: 'FC' }), ctx);
  po.cancelLine(db, egg.id, { actor: 'Ana', source: 'MANUAL' });

  const day = po.linesFor(db, 'RA', DATE);
  assert.deepStrictEqual(day.blocks, ['Vegetables', 'Dairy', 'Meat', 'Other', 'Pantry']);
  assert.deepStrictEqual(day.lines.map(l => [l.id, l.block, l.name]), [
    [onion.id, 'Vegetables', 'Onion'],
    [meat.id, 'Meat', 'Pork belly'],
    [typed.id, 'Other', 'Banana leaves'],
    [salt.id, 'Pantry', 'Salt'],
  ]);
  assert.strictEqual(day.lines[0].supplier_name, 'Farm Co');
  const all = po.linesFor(db, 'RA', DATE, { withCancelled: true }).lines;
  const removed = all.find(l => l.id === egg.id);
  assert.deepStrictEqual([removed.status, removed.block, removed.removed_by, Boolean(removed.removed_at)], ['CANCELLED', 'Dairy', 'Ana', true]);
  assert.ok(!('cost_per_unit' in removed));
  assert.deepStrictEqual(po.countsBySupplier(all), [{ name: 'Farm Co', count: 1 }, { name: 'Any shop', count: 3 }]);
  assert.deepStrictEqual(po.linesFor(db, 'RA', '2026-12-20').lines, []);
});

test('a bad site or date refused (400): unknown, switched off, blank, 2026-02-30', () => {
  const { db, ids } = freshDb();
  for (const site of ['XX', 'OLD', '', undefined, 3]) {
    assert.throws(() => po.addLine(db, catalogLine(ids, { site }), ctx), status(400, 'Pick a restaurant.'), String(site));
    assert.throws(() => po.linesFor(db, site, DATE), status(400), String(site));
  }
  for (const date of ['2026-02-30', '15/12/2026', '', undefined]) {
    assert.throws(() => po.addLine(db, catalogLine(ids, { for_date: date }), ctx), status(400, 'Pick a real date.'), String(date));
    assert.throws(() => po.linesFor(db, 'RA', date), status(400), String(date));
  }
  assert.strictEqual(lineCount(db), 0);
  assert.strictEqual(logCount(db), 0);
});

test('blockChoices: the restaurant\'s SIDE categories in sheet order, then Meat and Other', () => {
  const { db } = freshDb();
  assert.deepStrictEqual(po.blockChoices(db, 'RA'), ['Vegetables', 'Dairy', 'Meat', 'Other']);
  assert.deepStrictEqual(po.blockChoices(db, 'FC'), ['Pantry', 'Meat', 'Other']);
});

test('catalog: active items with their units, main first, and the main supplier if it is on; no costs', () => {
  const { db, ids } = freshDb();
  db.prepare('UPDATE side_items SET cost_per_unit = 9 WHERE id = ?').run(ids.onion);
  const list = po.catalog(db);
  assert.deepStrictEqual(list.map(i => i.name), ['Egg', 'Onion', 'Salt']);
  const onion = list.find(i => i.id === ids.onion);
  assert.deepStrictEqual([onion.units, onion.main_supplier_id], [['kg', 'sack'], ids.farm]);
  assert.strictEqual(list.find(i => i.id === ids.salt).main_supplier_id, null);
  assert.ok(!('cost_per_unit' in onion));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

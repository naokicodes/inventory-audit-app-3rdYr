// Step purchaser-run (ADR-122, ADR-126, ADR-153): the run's sums and its checks,
// on an in-memory database made from schema.sql.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const runs = require('./purchaseRuns.js');

console.log('Purchase Runs Engine Tests (purchaser-run)\n');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
const DATE = '2027-01-04';
const BAD_AMOUNT = 'Type an amount like 1250 or 1250.50.';

function fresh() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  db.exec(`
    INSERT INTO roles (id, name) VALUES (1, 'checker');
    INSERT INTO users (id, name, default_role_id, active) VALUES (1, 'Pat', 1, 1), (2, 'Sam', 1, 1), (3, 'Gone', 1, 0);
    INSERT INTO restaurants (name, code, active) VALUES ('Restaurant A', 'RA', 1), ('Food Court', 'FC', 1), ('Third', 'RC', 1), ('Closed', 'XX', 0);
    INSERT INTO suppliers (id, name, kind, active) VALUES (1, 'Farm Co', 'PICKUP', 1), (2, 'Market', 'PICKUP', 1), (3, 'Old Shop', 'PICKUP', 0);
  `);
  return db;
}
const by = { actor: 'Pat', userId: 1, source: 'MANUAL' };
const mine = { userId: 1, date: DATE };
const receipt = (extra = {}) => ({ ...mine, supplier_id: 1, for_site: 'RA', total: '100', ...extra });
const line = (extra = {}) => ({ ...mine, kind: 'FARE', for_site: 'RA', amount: '20', ...extra });
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const refused = (fn, status, message) => assert.throws(fn, err => {
  assert.deepStrictEqual([err.status, err.message], [status, message]);
  return true;
});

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

test('toCents: pesos with at most two decimals to whole centavos', () => {
  for (const [typed, cents] of [['1250', 125000], ['1250.50', 125050], ['1250.5', 125050], [' 0.07 ', 7], ['0', 0],
    [19.99, 1999], [1250, 125000], ['1000000', 100000000], ['1000000.00', 100000000]]) {
    assert.strictEqual(runs.toCents(typed), cents, String(typed));
  }
});

test('toCents: three decimals, a comma, a negative, too big, text and blanks are refused', () => {
  for (const typed of ['1.234', 1.234, '1,250', '1250,50', '-5', -5, '1000000.01', '10000000', '1e5', 1e21, 'abc', '', ' ', '5.', '.5',
    null, undefined, NaN, Infinity, [], {}, true]) {
    refused(() => runs.toCents(typed), 400, BAD_AMOUNT);
  }
});

test('the summary of a run for three restaurants: subtotals, spent, cash left and the short, in centavos', () => {
  const db = fresh();
  runs.setCash(db, { ...mine, cash_given: '5000' }, by);
  runs.addReceipt(db, receipt({ total: '1250.50' }), by);
  runs.addReceipt(db, receipt({ total: '0.10' }), by);
  runs.addReceipt(db, receipt({ supplier_id: null, store_name: 'P.O', for_site: 'FC', total: '300.20' }), by);
  runs.addReceipt(db, receipt({ supplier_id: 2, for_site: 'RC', total: '700' }), by);
  runs.addLine(db, line({ amount: '40' }), by);
  runs.addLine(db, line({ kind: 'TIP', for_site: 'FC', amount: '20' }), by);
  runs.addLine(db, line({ kind: 'OTHER', for_site: 'RC', amount: '15.25', note: 'ice' }), by);
  runs.addLine(db, line({ kind: 'CASH_OUT', for_site: 'RA', person: 'Sam', amount: '50', note: 'tape' }), by);
  let s = runs.runOf(db, 1, DATE).summary;
  assert.deepStrictEqual(s.sites, {
    RA: { receipts: 125060, fares: 4000, tips: 0, other: 0, subtotal: 129060 },
    FC: { receipts: 30020, fares: 0, tips: 2000, other: 0, subtotal: 32020 },
    RC: { receipts: 70000, fares: 0, tips: 0, other: 1525, subtotal: 71525 },
  });
  // The cash out counts in Spent and in no restaurant's subtotal.
  assert.deepStrictEqual([s.cash_out_cents, s.spent_cents, s.left_cents], [5000, 237605, 262395]);
  assert.deepStrictEqual([s.counted_cents, s.short_cents, s.no_photo], [null, null, 4]);

  for (const [counted, short] of [['2600', 2395], ['2623.95', 0], ['2700', -7605]]) {
    runs.setCash(db, { ...mine, cash_counted: counted }, by);
    s = runs.runOf(db, 1, DATE).summary;
    assert.strictEqual(s.short_cents, short, counted);
  }
});

test('no cash given yet: no cash left and no short, whatever was counted', () => {
  const db = fresh();
  runs.addReceipt(db, receipt(), by);
  runs.setCash(db, { ...mine, cash_counted: '10' }, by);
  const s = runs.runOf(db, 1, DATE).summary;
  assert.deepStrictEqual([s.spent_cents, s.left_cents, s.short_cents], [10000, null, null]);
});

test('one run per person and day, made by the first write and never by a read', () => {
  const db = fresh();
  assert.strictEqual(runs.runOf(db, 1, DATE), null);
  assert.deepStrictEqual(runs.runsOn(db, DATE), []);
  assert.strictEqual(count(db, 'purchase_runs'), 0);
  runs.addReceipt(db, receipt(), by);
  runs.addLine(db, line(), by);
  runs.setCash(db, { ...mine, cash_given: '1' }, by);
  assert.strictEqual(count(db, 'purchase_runs'), 1);
  runs.addReceipt(db, receipt({ userId: 2 }), by);
  runs.addReceipt(db, receipt({ date: '2027-01-05' }), by);
  assert.strictEqual(count(db, 'purchase_runs'), 3);
  assert.deepStrictEqual(runs.runsOn(db, DATE).map(r => r.user_name), ['Pat', 'Sam']);
  refused(() => runs.addReceipt(db, receipt({ userId: 3 }), by), 400, 'Pick a person from the list.');
  refused(() => runs.addReceipt(db, receipt({ date: '2027-02-30' }), by), 400, 'Pick a real date.');
});

test('a refused first line makes no run and no log row', () => {
  const db = fresh();
  refused(() => runs.addReceipt(db, receipt({ total: '1,250' }), by), 400, BAD_AMOUNT);
  refused(() => runs.addLine(db, line({ amount: '' }), by), 400, BAD_AMOUNT);
  refused(() => runs.setCash(db, { ...mine, cash_given: '-1' }, by), 400, BAD_AMOUNT);
  refused(() => runs.setCash(db, mine, by), 400, BAD_AMOUNT);
  assert.deepStrictEqual([count(db, 'purchase_runs'), count(db, 'activity_log')], [0, 0]);
});

test('a store needs a supplier that is on or a typed name of 1 to 60 characters, never both', () => {
  const db = fresh();
  const pick = 'Pick or type the store.';
  for (const store of [{ supplier_id: null }, { supplier_id: null, store_name: '   ' }, { supplier_id: 99 }, { supplier_id: 3 },
    { supplier_id: 1, store_name: 'Both' }]) {
    refused(() => runs.addReceipt(db, receipt(store), by), 400, pick);
  }
  refused(() => runs.addReceipt(db, receipt({ supplier_id: null, store_name: 'x'.repeat(61) }), by), 400, 'Keep the store name to 60 characters.');
  const typed = runs.addReceipt(db, receipt({ supplier_id: null, store_name: `  Corner   ${'x'.repeat(53)} ` }), by);
  assert.deepStrictEqual([typed.supplier_id, typed.store_name], [null, `Corner ${'x'.repeat(53)}`]);
});

test('an unknown or switched-off restaurant is refused; an edit keeps the one a receipt already has', () => {
  const db = fresh();
  for (const for_site of ['ZZ', 'XX', '', null, undefined, 5]) {
    refused(() => runs.addReceipt(db, receipt({ for_site }), by), 400, 'Pick the restaurant.');
    refused(() => runs.addLine(db, line({ for_site }), by), 400, 'Pick the restaurant.');
  }
  const r = runs.addReceipt(db, receipt({ for_site: 'FC' }), by);
  db.exec("UPDATE restaurants SET active = 0 WHERE code = 'FC'; UPDATE suppliers SET active = 0 WHERE id = 1");
  assert.strictEqual(runs.updateReceipt(db, r.id, { supplier_id: 1, for_site: 'FC', total: '7' }, by).total_cents, 700);
  const other = runs.addReceipt(db, receipt({ supplier_id: 2 }), by);
  refused(() => runs.updateReceipt(db, other.id, { for_site: 'FC' }, by), 400, 'Pick the restaurant.');
  refused(() => runs.updateReceipt(db, other.id, { supplier_id: 1 }, by), 400, 'Pick or type the store.');
});

test('a cash out needs a person of 1 to 40 characters and stores no restaurant; a fare needs its restaurant', () => {
  const db = fresh();
  for (const person of ['', '  ', undefined, 'x'.repeat(41)]) {
    refused(() => runs.addLine(db, line({ kind: 'CASH_OUT', person }), by), 400, 'Type who took the cash.');
  }
  const out = runs.addLine(db, line({ kind: 'CASH_OUT', person: ' Sam ', for_site: 'RA' }), by);
  assert.deepStrictEqual([out.person, out.for_site, out.note], ['Sam', null, null]);
  assert.strictEqual(runs.updateLine(db, out.id, { for_site: 'RA', note: 'tape' }, by).for_site, null);
  refused(() => runs.updateLine(db, out.id, { person: '' }, by), 400, 'Type who took the cash.');
  const fare = runs.addLine(db, line({ person: 'Sam' }), by);
  assert.strictEqual(fare.person, null);
  refused(() => runs.addLine(db, line({ kind: 'SNACK' }), by), 400, 'Pick fare, tip, other or cash out.');
});

test('a removed receipt or line leaves the sums, stays in the table and cannot be changed', () => {
  const db = fresh();
  const r = runs.addReceipt(db, receipt(), by);
  const l = runs.addLine(db, line(), by);
  runs.addReceipt(db, receipt({ total: '5' }), by);
  runs.removeReceipt(db, r.id, by);
  runs.removeLine(db, l.id, by);
  assert.strictEqual(runs.runOf(db, 1, DATE).summary.spent_cents, 500);
  assert.deepStrictEqual([count(db, 'purchase_receipts'), count(db, 'purchase_run_lines')], [2, 1]);
  refused(() => runs.updateReceipt(db, r.id, { total: '1' }, by), 404, 'No such receipt.');
  refused(() => runs.removeLine(db, l.id, by), 404, 'No such line.');
});

test('every write logs its row; a save that changes nothing logs nothing', () => {
  const db = fresh();
  const last = () => ({ ...db.prepare('SELECT actor, entity_type, action, before, after, source FROM activity_log ORDER BY id DESC').get() });
  const r = runs.addReceipt(db, receipt(), by);
  assert.deepStrictEqual([last().actor, last().entity_type, last().action, last().source], ['Pat', 'purchase_receipts', 'CREATE', 'MANUAL']);
  runs.updateReceipt(db, r.id, { total: '101' }, by);
  assert.deepStrictEqual([JSON.parse(last().before).total_cents, JSON.parse(last().after).total_cents], [10000, 10100]);
  const n = count(db, 'activity_log');
  runs.updateReceipt(db, r.id, { supplier_id: 1, for_site: 'RA', total: '101.00' }, by);
  assert.strictEqual(count(db, 'activity_log'), n);
  runs.removeReceipt(db, r.id, by);
  assert.deepStrictEqual([last().action, last().after], ['DELETE', null]);
});

test('a checked run refuses every write until it is unchecked; a second check keeps the first', () => {
  const db = fresh();
  const r = runs.addReceipt(db, receipt(), by);
  const l = runs.addLine(db, line(), by);
  const run = runs.runOf(db, 1, DATE);
  runs.check(db, run.id, { actor: 'Sam', userId: 2 });
  const again = runs.check(db, run.id, by);
  assert.strictEqual(again.checked_by_name, 'Sam');
  assert.ok(again.checked_at);
  const message = 'Checked by Sam. Ask Sam to uncheck it.';
  for (const change of [
    () => runs.setCash(db, { ...mine, cash_given: '1' }, by),
    () => runs.addReceipt(db, receipt(), by),
    // A bad amount is no way past the check.
    () => runs.setCash(db, { ...mine, cash_given: '1,0' }, by),
    () => runs.addReceipt(db, receipt({ total: '' }), by),
    () => runs.addLine(db, line({ for_site: null }), by),
    () => runs.updateReceipt(db, r.id, { total: '1' }, by),
    () => runs.removeReceipt(db, r.id, by),
    () => runs.addLine(db, line(), by),
    () => runs.updateLine(db, l.id, { amount: '1' }, by),
    () => runs.removeLine(db, l.id, by),
    () => runs.setPhoto(db, r.id, Buffer.from([0xff, 0xd8, 0xff]), '/nowhere', by),
  ]) refused(change, 409, message);
  const open = runs.uncheck(db, run.id, by);
  assert.deepStrictEqual([open.checked_by_user_id, open.checked_at, open.checked_by_name], [null, null, null]);
  runs.removeReceipt(db, r.id, by);
  refused(() => runs.check(db, 99, by), 404, 'No such run.');
});

test('a new receipt is not paid from the till, and the engine takes no such field', () => {
  const db = fresh();
  const r = runs.addReceipt(db, receipt({ paid_from_till: 1 }), by);
  assert.strictEqual(r.paid_from_till, 0);
  assert.strictEqual(runs.updateReceipt(db, r.id, { paid_from_till: 1 }, by).paid_from_till, 0);
});

test('stores: the suppliers that are on, the most used first', () => {
  const db = fresh();
  assert.deepStrictEqual(runs.stores(db).map(s => s.name), ['Farm Co', 'Market']);
  const r = runs.addReceipt(db, receipt({ supplier_id: 2 }), by);
  assert.deepStrictEqual(runs.stores(db).map(s => s.name), ['Market', 'Farm Co']);
  runs.removeReceipt(db, r.id, by);
  assert.deepStrictEqual(runs.stores(db).map(s => s.name), ['Farm Co', 'Market']);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

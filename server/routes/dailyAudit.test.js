// Tests for step 12 (session-status.md): the opening_stock write path
// added to POST /api/daily-audit. Same approach as stockReceipts.test.js/
// settings.test.js - a real in-memory node:sqlite DB, real schema, plain
// assertions, no framework - a small helper mirrors the exact new bit of
// route logic (not the whole POST handler, which is already exercised
// implicitly by the app; this file is scoped to what step 12 added).
//
// Only the write side is covered here. getBeginningStock (the read side
// that decides whether a row's Beginning is null and therefore editable)
// already existed before this step and is covered by
// auditEngine.test.js - not duplicated here.
//
// Also covers, added 2026-08-29: POST /api/daily-audit/portions - the
// prepped/portion_ending_actual write path that's been missing since
// step 11 (BATCH_PREPPED dish rows were display-only until now).

const { DatabaseSync } = require('node:sqlite');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { getBeginningStock } = require('../engines/auditEngine.js');
const { withTransaction, logActivity } = require('../db/activityLog.js');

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

console.log('Daily Audit Route Tests (step 12: opening-stock fix)\n');

const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(schema);

// ---- seed fixtures ----
db.prepare(`INSERT INTO restaurants (id, name, code) VALUES (1, 'Restaurant A', 'A')`).run();
db.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (1, 1, 'M01', 'Whole Chicken', 'kg')`).run();
db.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (2, 1, 'M02', 'Pork Belly', 'kg')`).run();
db.prepare(`INSERT INTO dishes (id, restaurant_id, dish_code, name, prep_type) VALUES (1, 1, 'D01', 'Mozzarella Sticks', 'BATCH_PREPPED')`).run();
db.prepare(`INSERT INTO dishes (id, restaurant_id, dish_code, name, prep_type) VALUES (2, 1, 'D02', 'Chicken Skewers', 'BATCH_PREPPED')`).run();
db.prepare(`INSERT INTO dishes (id, restaurant_id, dish_code, name, prep_type) VALUES (3, 1, 'D03', 'Beef Tapa', 'BATCH_PREPPED')`).run();

// Step 26a-ii: openings are declared through the Month opening panel's
// shared code path (server/engines/monthOpening.js), called directly here -
// the real function, not a mirror. POST /api/daily-audit no longer accepts
// opening_stock at all.
const { recordRecount, copyAll, isBlocked } = require('../engines/monthOpening.js');

// Mirrors POST /api/daily-audit (step 26a-ii shape): ending_actual only, and
// a row carrying a non-empty ending for a month-blocked meat is refused,
// not written, while every other row is saved.
const upsertEndingActual = db.prepare(`
  INSERT INTO ending_actual (restaurant_id, meat_id, business_date, quantity, notes)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(restaurant_id, meat_id, business_date) DO UPDATE SET quantity = excluded.quantity, notes = excluded.notes
`);
function postDailyAudit(restaurantId, businessDate, rows) {
  let saved = 0;
  const refused = [];
  for (const row of rows) {
    if (row.ending_actual !== null && row.ending_actual !== undefined && row.ending_actual !== '') {
      if (isBlocked(db, 'restaurant', restaurantId, row.meat_id, businessDate)) {
        refused.push(row.meat_id);
        continue;
      }
      upsertEndingActual.run(restaurantId, row.meat_id, businessDate, Number(row.ending_actual), row.remarks || null);
    }
    saved++;
  }
  return { ok: true, saved, refused };
}

test('Before any write, beginning stock is null (nothing to carry forward, no opening count yet)', () => {
  assert.strictEqual(getBeginningStock(db, 1, 1, '2026-08-29').value, null);
});

test('A recount opening is written with source RECOUNT and becomes the beginning stock', () => {
  const r = recordRecount(db, 'restaurant', 1, 1, '2026-08-29', '12.5');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(getBeginningStock(db, 1, 1, '2026-08-29').value, 12.5);
  const row = db.prepare(`SELECT opening_source FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 1 AND business_date = '2026-08-29'`).get();
  assert.strictEqual(row.opening_source, 'RECOUNT');
});

test('A second recount on the SAME date overwrites that opening (step 26a-iii upsert), no second row', () => {
  const r = recordRecount(db, 'restaurant', 1, 1, '2026-08-29', '12.75');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(getBeginningStock(db, 1, 1, '2026-08-29').value, 12.75);
  const rows = db.prepare(`SELECT COUNT(*) as c FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 1`).get();
  assert.strictEqual(rows.c, 1);
});

test('A recount in a DIFFERENT month for the same meat is a genuine new opening (step 26a: date-scoped)', () => {
  const r = recordRecount(db, 'restaurant', 1, 1, '2026-09-01', '40');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(getBeginningStock(db, 1, 1, '2026-09-01').value, 40);
  const rows = db.prepare(`SELECT COUNT(*) as c FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 1`).get();
  assert.strictEqual(rows.c, 2, 'meat 1 must now have two declared openings - 08-29 and 09-01');
});

test('recordRecount rejects a blank or non-numeric quantity (400) and an unknown meat (404), writing nothing', () => {
  assert.strictEqual(recordRecount(db, 'restaurant', 1, 2, '2026-08-29', '').status, 400);
  assert.strictEqual(recordRecount(db, 'restaurant', 1, 2, '2026-08-29', 'abc').status, 400);
  assert.strictEqual(recordRecount(db, 'restaurant', 1, 999, '2026-08-29', '5').status, 404);
  const row = db.prepare(`SELECT * FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 2`).get();
  assert.strictEqual(row, undefined);
});

test('POST /daily-audit no longer writes an opening_stock field, even if a stale page sends one', () => {
  postDailyAudit(1, '2026-08-29', [{ meat_id: 2, opening_stock: '3' }]);
  const row = db.prepare(`SELECT * FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 2`).get();
  assert.strictEqual(row, undefined);
});

test('POST /daily-audit refuses an ending for a month-blocked meat and saves the other rows (every row is posted on every save)', () => {
  // Meat 1 has an August opening; meat 2 has none -> blocked all August.
  const r = postDailyAudit(1, '2026-08-29', [
    { meat_id: 1, ending_actual: '11', remarks: 'counted' },
    { meat_id: 2, ending_actual: '7' }
  ]);
  assert.deepStrictEqual(r.refused, [2]);
  assert.strictEqual(r.saved, 1);
  assert.strictEqual(db.prepare(`SELECT quantity FROM ending_actual WHERE meat_id = 1 AND business_date = '2026-08-29'`).get().quantity, 11);
  assert.strictEqual(db.prepare(`SELECT * FROM ending_actual WHERE meat_id = 2 AND business_date = '2026-08-29'`).get(), undefined);
});

test('a blocked meat posted with a BLANK ending is not refused - only rows carrying a count are', () => {
  const r = postDailyAudit(1, '2026-08-29', [{ meat_id: 2, ending_actual: '' }, { meat_id: 2 }]);
  assert.deepStrictEqual(r.refused, []);
  assert.strictEqual(r.saved, 2);
});

test('once the blocked meat gets an opening in the month, its ending saves, and the next day carries from it', () => {
  assert.strictEqual(recordRecount(db, 'restaurant', 1, 2, '2026-08-29', '3').ok, true);
  const r = postDailyAudit(1, '2026-08-29', [{ meat_id: 2, ending_actual: '7' }]);
  assert.deepStrictEqual(r.refused, []);
  assert.strictEqual(getBeginningStock(db, 1, 2, '2026-08-30').value, 7);
});

test('copyAll through the same shared path: a meat counted on the last day of last month is copied to the 1st', () => {
  // Meat 2's last August count is on Aug 31 -> copyable for September.
  postDailyAudit(1, '2026-08-31', [{ meat_id: 2, ending_actual: '6' }]);
  const copied = copyAll(db, 'restaurant', 1, '2026-09-14');
  assert.deepStrictEqual(copied, [2], 'meat 1 already has a September opening, so only meat 2');
  const row = db.prepare(`SELECT business_date, quantity, opening_source FROM opening_stock WHERE meat_id = 2 AND business_date LIKE '2026-09-%'`).get();
  assert.deepStrictEqual({ ...row }, { business_date: '2026-09-01', quantity: 6, opening_source: 'COPY' });
});

// Mirrors POST /api/daily-audit/portions. Step stale-saves (ADR-104, U-04):
// prepped is written only for a row marked touched.
const getPrepped = db.prepare(`
  SELECT * FROM prepped WHERE restaurant_id = ? AND dish_id = ? AND business_date = ?
`);
const insertPrepped = db.prepare(`
  INSERT INTO prepped (restaurant_id, dish_id, business_date, portions_produced, created_by)
  VALUES (?, ?, ?, ?, NULL)
`);
const updatePrepped = db.prepare(`
  UPDATE prepped SET portions_produced = ?, created_by = NULL
  WHERE restaurant_id = ? AND dish_id = ? AND business_date = ?
`);
const upsertPortionActual = db.prepare(`
  INSERT INTO portion_ending_actual (restaurant_id, dish_id, business_date, portions_counted)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(restaurant_id, dish_id, business_date) DO UPDATE SET portions_counted = excluded.portions_counted
`);
function savePortions(restaurantId, businessDate, rows) {
  let saved = 0;
  for (const row of rows) {
    let wrote = false;

    if (row.touched === true && row.prepped !== null && row.prepped !== undefined && row.prepped !== '') {
      const value = Number(row.prepped);
      const existing = getPrepped.get(restaurantId, row.dish_id, businessDate);
      if (!existing || existing.portions_produced !== value) {
        withTransaction(db, () => {
          if (existing) {
            updatePrepped.run(value, restaurantId, row.dish_id, businessDate);
          } else {
            insertPrepped.run(restaurantId, row.dish_id, businessDate, value);
          }
          const after = getPrepped.get(restaurantId, row.dish_id, businessDate);
          logActivity(db, {
            actor: null,
            entityType: 'prepped',
            entityId: after.id,
            action: existing ? 'UPDATE' : 'CREATE',
            before: existing || null,
            after,
            source: 'MANUAL'
          });
        });
        wrote = true;
      }
    }

    if (row.portion_actual !== null && row.portion_actual !== undefined && row.portion_actual !== '') {
      upsertPortionActual.run(restaurantId, row.dish_id, businessDate, Number(row.portion_actual));
      wrote = true;
    }

    if (wrote) saved++;
  }
  return saved;
}

test('a fresh prepped write creates one row', () => {
  savePortions(1, '2026-08-29', [{ dish_id: 1, prepped: 20, touched: true }]);
  const row = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-08-29'`).get();
  assert.strictEqual(row.portions_produced, 20);
});

test('a second prepped write for the same dish/date with a DIFFERENT value REPLACES it (upsert, not a duplicate row) - this is the sync-batch-stock override case', () => {
  savePortions(1, '2026-08-29', [{ dish_id: 1, prepped: 18, touched: true }]);
  const rows = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-08-29'`).all();
  assert.strictEqual(rows.length, 1, 'must still be exactly one row, not two');
  assert.strictEqual(rows[0].portions_produced, 18, 'must be the new value, manual entry wins');
});

test('a no-op prepped save (same value reposted) writes nothing, logs nothing, and does not count toward saved', () => {
  const before = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-08-29'`).get();
  const logCountBefore = db.prepare(`SELECT COUNT(*) as c FROM activity_log WHERE entity_type = 'prepped'`).get().c;

  const saved = savePortions(1, '2026-08-29', [{ dish_id: 1, prepped: 18, touched: true }]);

  const after = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-08-29'`).get();
  const logCountAfter = db.prepare(`SELECT COUNT(*) as c FROM activity_log WHERE entity_type = 'prepped'`).get().c;
  assert.deepStrictEqual(after, before, 'row must be byte-for-byte unchanged, including created_by');
  assert.strictEqual(logCountAfter, logCountBefore, 'no activity_log entry for a no-op save');
  assert.strictEqual(saved, 0, 'saved must not count an untouched row');
});

test('a real prepped correction clears a SYSTEM stamp to NULL and logs one UPDATE with the SYSTEM value visible in before', () => {
  db.prepare(`
    INSERT INTO prepped (restaurant_id, dish_id, business_date, portions_produced, created_by)
    VALUES (1, 3, '2026-09-05', 12, 'SYSTEM:sync-batch-stock')
  `).run();

  const saved = savePortions(1, '2026-09-05', [{ dish_id: 3, prepped: 9, touched: true }]);

  const row = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 3 AND business_date = '2026-09-05'`).get();
  assert.strictEqual(row.portions_produced, 9, 'manual entry wins over the inferred value');
  assert.strictEqual(row.created_by, null, 'SYSTEM stamp must be cleared, not kept');
  assert.strictEqual(saved, 1);

  const entry = db.prepare(`
    SELECT * FROM activity_log WHERE entity_type = 'prepped' AND entity_id = ? ORDER BY id DESC LIMIT 1
  `).get(row.id);
  assert.strictEqual(entry.action, 'UPDATE');
  const loggedBefore = JSON.parse(entry.before);
  assert.strictEqual(loggedBefore.created_by, 'SYSTEM:sync-batch-stock', 'the overwritten SYSTEM stamp must be visible in before');
});

test('a fresh prepped write (no existing row) logs a CREATE with before: null', () => {
  savePortions(1, '2026-09-06', [{ dish_id: 3, prepped: 7, touched: true }]);
  const row = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 3 AND business_date = '2026-09-06'`).get();
  const entry = db.prepare(`
    SELECT * FROM activity_log WHERE entity_type = 'prepped' AND entity_id = ? ORDER BY id DESC LIMIT 1
  `).get(row.id);
  assert.strictEqual(entry.action, 'CREATE');
  assert.strictEqual(entry.before, null);
});

test('a multi-row payload where only one row changed touches only that row', () => {
  savePortions(1, '2026-09-07', [{ dish_id: 1, prepped: 50, touched: true }, { dish_id: 3, prepped: 60, touched: true }]);
  const logCountBefore = db.prepare(`SELECT COUNT(*) as c FROM activity_log WHERE entity_type = 'prepped'`).get().c;

  const saved = savePortions(1, '2026-09-07', [
    { dish_id: 1, prepped: 50 },  // unchanged - resave
    { dish_id: 3, prepped: 65, touched: true }   // changed
  ]);

  const dish1 = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-09-07'`).get();
  const dish3 = db.prepare(`SELECT * FROM prepped WHERE restaurant_id = 1 AND dish_id = 3 AND business_date = '2026-09-07'`).get();
  const logCountAfter = db.prepare(`SELECT COUNT(*) as c FROM activity_log WHERE entity_type = 'prepped'`).get().c;

  assert.strictEqual(dish1.portions_produced, 50, 'untouched row keeps its value');
  assert.strictEqual(dish3.portions_produced, 65, 'changed row gets the new value');
  assert.strictEqual(saved, 1, 'only the changed row counts');
  assert.strictEqual(logCountAfter, logCountBefore + 1, 'only the changed row logs an entry');
});

test('stale-saves: an untouched row whose prepped differs from the stored one leaves it; a touched one writes it', () => {
  savePortions(1, '2026-09-08', [{ dish_id: 1, prepped: 40, touched: true }]);
  const logCountBefore = db.prepare(`SELECT COUNT(*) as c FROM activity_log WHERE entity_type = 'prepped'`).get().c;
  const prepped = () => db.prepare(`SELECT portions_produced FROM prepped WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-09-08'`).get().portions_produced;

  assert.strictEqual(savePortions(1, '2026-09-08', [{ dish_id: 1, prepped: 35, touched: false }]), 0);
  assert.strictEqual(prepped(), 40, 'an untouched phone must not put back its older number');
  assert.strictEqual(db.prepare(`SELECT COUNT(*) as c FROM activity_log WHERE entity_type = 'prepped'`).get().c, logCountBefore);

  assert.strictEqual(savePortions(1, '2026-09-08', [{ dish_id: 1, prepped: 35, touched: true }]), 1);
  assert.strictEqual(prepped(), 35);
});

test('a fresh portion_actual write creates one row', () => {
  savePortions(1, '2026-08-29', [{ dish_id: 1, portion_actual: 15 }]);
  const row = db.prepare(`SELECT * FROM portion_ending_actual WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-08-29'`).get();
  assert.strictEqual(row.portions_counted, 15);
});

test('a second portion_actual write for the same dish/date replaces it, same upsert behavior as prepped', () => {
  savePortions(1, '2026-08-29', [{ dish_id: 1, portion_actual: 13 }]);
  const rows = db.prepare(`SELECT * FROM portion_ending_actual WHERE restaurant_id = 1 AND dish_id = 1 AND business_date = '2026-08-29'`).all();
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].portions_counted, 13);
});

test('rows with no prepped/portion_actual fields write nothing for those fields', () => {
  savePortions(1, '2026-08-29', [{ dish_id: 2 }, { dish_id: 2, prepped: null }, { dish_id: 2, portion_actual: '' }]);
  const prepped = db.prepare(`SELECT * FROM prepped WHERE dish_id = 2`).get();
  const actual = db.prepare(`SELECT * FROM portion_ending_actual WHERE dish_id = 2`).get();
  assert.strictEqual(prepped, undefined);
  assert.strictEqual(actual, undefined);
});

test('prepped/portion_actual are per (restaurant, dish, date) - writing dish 2 does not touch dish 1', () => {
  savePortions(1, '2026-08-29', [{ dish_id: 2, prepped: 5, portion_actual: 4, touched: true }]);
  const dish1 = db.prepare(`SELECT portions_produced FROM prepped WHERE dish_id = 1 AND business_date = '2026-08-29'`).get();
  const dish2 = db.prepare(`SELECT portions_produced FROM prepped WHERE dish_id = 2 AND business_date = '2026-08-29'`).get();
  assert.strictEqual(dish1.portions_produced, 18, 'dish 1 unaffected');
  assert.strictEqual(dish2.portions_produced, 5);
});

test('this write path feeds computeDishAudit correctly end to end - the read side already existed, this confirms the write side actually connects to it', () => {
  const { computeDishAudit } = require('../engines/auditEngine.js');
  // Fresh dish/date so there's no "yesterday" portion_ending_actual -
  // portionBeginning is null on day one, same documented shape as
  // getPortionBeginning's own comment describes, not a bug.
  savePortions(1, '2026-09-01', [{ dish_id: 1, prepped: 30, portion_actual: 28, touched: true }]);
  const result = computeDishAudit(db, 1, 1, '2026-09-01');
  assert.strictEqual(result.prepped, 30);
  assert.strictEqual(result.portionActual, 28);
  assert.strictEqual(result.status, 'MISSING_BEGINNING_STOCK', 'no prior day actual exists yet for this dish');

  // Day two: portionBeginning should now resolve from day one's actual (28).
  savePortions(1, '2026-09-02', [{ dish_id: 1, prepped: 10, portion_actual: 25, touched: true }]);
  const day2 = computeDishAudit(db, 1, 1, '2026-09-02');
  assert.strictEqual(day2.portionBeginning, 28, "day two's beginning must be day one's actual count");
  assert.strictEqual(day2.portionEndingCalculated, 28 + 10 - 0, 'sold is 0, no sales rows seeded for this dish/date');
});

// Mirrors PATCH /api/daily-audit/opening-stock (step 26a) - same
// mirrored-function convention as patchSales in sales.test.js.
function patchOpeningStock(restaurantId, meatId, businessDate, quantity) {
  const existing = db.prepare(
    `SELECT id FROM opening_stock WHERE restaurant_id = ? AND meat_id = ? AND business_date = ?`
  ).get(restaurantId, meatId, businessDate);
  if (!existing) return { status: 404, body: { error: 'No declared opening exists for this restaurant/meat/date to correct' } };

  const isClearing = quantity === null || quantity === undefined || quantity === '';
  if (!isClearing && (typeof quantity !== 'number' && isNaN(Number(quantity)))) {
    return { status: 400, body: { error: 'quantity must be a number, or null/omitted to clear the declared opening' } };
  }
  if (!isClearing && Number(quantity) < 0) {
    return { status: 400, body: { error: 'quantity cannot be negative - an opening count is never below zero' } };
  }

  if (isClearing) {
    db.prepare(`DELETE FROM opening_stock WHERE id = ?`).run(existing.id);
    return { status: 200, body: { ok: true, cleared: true } };
  }

  db.prepare(`UPDATE opening_stock SET quantity = ? WHERE id = ?`).run(Number(quantity), existing.id);
  return { status: 200, body: { ok: true, cleared: false, quantity: Number(quantity) } };
}

// Meat 4: its own fixture, with no September opening before these tests.
db.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (4, 1, 'M04', 'PATCH Test Meat', 'kg')`).run();

test('PATCH opening-stock: correcting an already-declared value overwrites it, one row, source unchanged', () => {
  assert.strictEqual(recordRecount(db, 'restaurant', 1, 4, '2026-09-10', '20').ok, true);
  const result = patchOpeningStock(1, 4, '2026-09-10', 35);
  assert.strictEqual(result.status, 200);
  assert.strictEqual(result.body.quantity, 35);
  assert.strictEqual(getBeginningStock(db, 1, 4, '2026-09-10').value, 35);
  const rows = db.prepare(`SELECT * FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 4 AND business_date = '2026-09-10'`).all();
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].opening_source, 'RECOUNT', 'an edit corrects the number, not how the opening was entered');
});

test('PATCH opening-stock: quantity null clears (deletes) the declared opening, and clearing the month\'s only opening blocks it again (26a-ii)', () => {
  assert.strictEqual(isBlocked(db, 'restaurant', 1, 4, '2026-09-20'), false);
  const result = patchOpeningStock(1, 4, '2026-09-10', null);
  assert.strictEqual(result.status, 200);
  assert.strictEqual(result.body.cleared, true);
  const row = db.prepare(`SELECT * FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 4 AND business_date = '2026-09-10'`).get();
  assert.strictEqual(row, undefined);
  assert.strictEqual(isBlocked(db, 'restaurant', 1, 4, '2026-09-20'), true);
});

test('PATCH opening-stock: correcting a date with no declared opening at all is a 404, not a silent create', () => {
  const result = patchOpeningStock(1, 4, '2026-09-11', 50);
  assert.strictEqual(result.status, 404);
  const row = db.prepare(`SELECT * FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 4 AND business_date = '2026-09-11'`).get();
  assert.strictEqual(row, undefined, 'must not have been created as a side effect of the failed correction');
});

test('PATCH opening-stock: a negative quantity is refused (400) and the declared value is unchanged (26a-ii review)', () => {
  assert.strictEqual(recordRecount(db, 'restaurant', 1, 4, '2026-09-15', 20).ok, true);
  const result = patchOpeningStock(1, 4, '2026-09-15', -5);
  assert.strictEqual(result.status, 400);
  assert.strictEqual(getBeginningStock(db, 1, 4, '2026-09-15').value, 20);
  assert.strictEqual(patchOpeningStock(1, 4, '2026-09-15', 0).status, 200, 'zero is a real count, not refused');
});

test('PATCH opening-stock on a COPY opening corrects the number and keeps COPY; a recount on that date flips it (26a-iii)', () => {
  db.prepare(`INSERT INTO opening_stock (restaurant_id, meat_id, business_date, quantity, opening_source) VALUES (1, 4, '2026-10-01', 9, 'COPY')`).run();
  assert.strictEqual(patchOpeningStock(1, 4, '2026-10-01', 8).status, 200);
  const source = () => db.prepare(`SELECT opening_source FROM opening_stock WHERE restaurant_id = 1 AND meat_id = 4 AND business_date = '2026-10-01'`).get().opening_source;
  assert.strictEqual(source(), 'COPY', 'a typo fix on a copy stays COPY');
  assert.strictEqual(recordRecount(db, 'restaurant', 1, 4, '2026-10-01', 8).ok, true);
  assert.strictEqual(source(), 'RECOUNT');
});

// ---------- Step save-safety-i: the real landing routes over HTTP ----------
// The real dailyAudit router and currentUser on an ephemeral port, against a
// throwaway database file in the OS temp dir - never the live inventory.db.
// Rows are posted the way public/daily-audit.html posts them: every row, the
// input's text value, touched where the person typed.
async function saveSafetyOverHttp() {
  console.log('\nDaily Audit Route Tests (step save-safety-i: real POST /daily-audit and /daily-audit/portions)\n');
  const os = require('os');
  const express = require('express');
  const { spawn } = require('child_process');
  const DB_FILE = path.join(os.tmpdir(), `daily-audit-save-safety-test-${process.pid}-${Date.now()}.db`);
  process.env.DB_PATH = DB_FILE;
  const liveDb = require('../db/connection.js');
  const { currentUser, cookieFor } = require('./auth.js');
  const app = express();
  app.use(express.json());
  app.use('/api', currentUser);
  app.use('/api', require('./dailyAudit.js'));

  const DATE = '2026-11-12';
  liveDb.prepare(`INSERT INTO restaurants (id, name, code) VALUES (1, 'Restaurant A', 'RA')`).run();
  const meats = [[1, 'M01', 'Whole Chicken'], [2, 'M02', 'Ground Beef'], [3, 'M03', 'Pork Belly']];
  for (const [id, code, name] of meats) {
    liveDb.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (?, 1, ?, ?, 'kg')`).run(id, code, name);
    recordRecount(liveDb, 'restaurant', 1, id, '2026-11-01', 10);
  }
  const dishes = [[1, 'D01', 'Mozzarella Sticks'], [2, 'D02', 'Chicken Skewers'], [3, 'D03', 'Beef Tapa']];
  for (const [id, code, name] of dishes) {
    liveDb.prepare(`INSERT INTO dishes (id, restaurant_id, dish_code, name, prep_type) VALUES (?, 1, ?, ?, 'BATCH_PREPPED')`).run(id, code, name);
  }
  const roleId = Number(liveDb.prepare(
    'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, 1, 0, 0, 0)'
  ).run('test-counter').lastInsertRowid);
  const counter = Number(liveDb.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run('Test Counter RA', roleId).lastInsertRowid);
  liveDb.prepare(`INSERT INTO user_sites (user_id, site_code) VALUES (?, 'RA')`).run(counter);

  const server = await new Promise(resolve => { const srv = app.listen(0, () => resolve(srv)); });
  const base = `http://localhost:${server.address().port}`;
  const post = async (url, body) => {
    const res = await fetch(base + url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieFor(counter) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const meatRows = values => values.map((v, i) => ({ meat_id: i + 1, ending_actual: v, remarks: '', touched: true }));
  const dishRows = values => values.map((v, i) => ({ dish_id: i + 1, prepped: '0', portion_actual: v, touched: true }));
  const count = (table, date = DATE) => liveDb.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE business_date = ?`).get(date).n;

  const httpTests = [
    ['landing: three rows with the middle one "abc" give 400 naming the middle meat and save none of them', async () => {
      const r = await post('/api/daily-audit', { restaurant_id: 1, business_date: DATE, rows: meatRows(['4', 'abc', '6']) });
      assert.strictEqual(r.status, 400, JSON.stringify(r.body));
      assert.deepStrictEqual(r.body, { error: 'Ground Beef: the count must be a number, 0 or more. Nothing was saved.', row: 2 });
      assert.strictEqual(count('ending_actual'), 0);
      assert.strictEqual(count('count_entries'), 0);
    }],
    ['landing: "-7", " ", "1,5", "1e308" and 100001 in a row are each refused, and nothing is saved', async () => {
      for (const bad of ['-7', ' ', '1,5', '1e308', 100001]) {
        const r = await post('/api/daily-audit', { restaurant_id: 1, business_date: DATE, rows: meatRows(['4', '5', bad]) });
        assert.strictEqual(r.status, 400, `${JSON.stringify(bad)}: ${JSON.stringify(r.body)}`);
        assert.strictEqual(r.body.row, 3);
        assert.ok(r.body.error.startsWith('Pork Belly: '), r.body.error);
      }
      assert.strictEqual(count('ending_actual'), 0);
    }],
    ['landing (Claude check): "1,5" in the second row gives 400 naming that meat; the same Save with "1.5" saves all three', async () => {
      const refused = await post('/api/daily-audit', { restaurant_id: 1, business_date: DATE, rows: meatRows(['4', '1,5', '0']) });
      assert.strictEqual(refused.status, 400);
      assert.strictEqual(refused.body.error, 'Ground Beef: the count must be a number, 0 or more. Nothing was saved.');
      assert.strictEqual(count('ending_actual'), 0);
      const ok = await post('/api/daily-audit', { restaurant_id: 1, business_date: DATE, rows: meatRows(['4', '1.5', '0']) });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
      assert.deepStrictEqual(ok.body, { ok: true, saved: 3, refused: [] });
      const stored = liveDb.prepare('SELECT meat_id, quantity FROM ending_actual WHERE business_date = ? ORDER BY meat_id').all(DATE).map(r => [r.meat_id, r.quantity]);
      assert.deepStrictEqual(stored, [[1, 4], [2, 1.5], [3, 0]]);
    }],
    ['landing: a too-large count reads "is too large - check it"', async () => {
      const r = await post('/api/daily-audit', { restaurant_id: 1, business_date: DATE, rows: meatRows(['4', '100001', '']) });
      assert.strictEqual(r.body.error, 'Ground Beef: the count is too large - check it. Nothing was saved.');
    }],
    ['portions: three rows with the middle one "abc" give 400 naming the middle dish and save none of them', async () => {
      const r = await post('/api/daily-audit/portions', { restaurant_id: 1, business_date: DATE, rows: dishRows(['4', 'abc', '6']) });
      assert.strictEqual(r.status, 400, JSON.stringify(r.body));
      assert.deepStrictEqual(r.body, { error: 'Chicken Skewers: the count must be a number, 0 or more. Nothing was saved.', row: 2 });
      assert.strictEqual(count('portion_ending_actual'), 0);
      assert.strictEqual(count('prepped'), 0);
    }],
    ['portions: a bad prepped number is refused too, naming the dish; good rows then save', async () => {
      const rows = dishRows(['4', '5', '6']);
      rows[0].prepped = '-2';
      const r = await post('/api/daily-audit/portions', { restaurant_id: 1, business_date: DATE, rows });
      assert.strictEqual(r.status, 400);
      assert.strictEqual(r.body.error, 'Mozzarella Sticks: the prepped number must be a number, 0 or more. Nothing was saved.');
      assert.strictEqual(count('portion_ending_actual'), 0);
      rows[0].prepped = '12';
      const ok = await post('/api/daily-audit/portions', { restaurant_id: 1, business_date: DATE, rows });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
      assert.strictEqual(ok.body.saved, 3);
      assert.strictEqual(count('portion_ending_actual'), 3);
    }],
    // Decision (b), issue #103: only the rows the Save will write are checked.
    ['landing: a touched row with -3 is refused, naming it; untouched, a saved -3 neither blocks the Save nor is written', async () => {
      const day = '2026-11-14';
      liveDb.prepare('INSERT INTO ending_actual (restaurant_id, meat_id, business_date, quantity) VALUES (1, 2, ?, -3)').run(day);
      const rows = meatRows(['4', '-3', '6']);
      const refused = await post('/api/daily-audit', { restaurant_id: 1, business_date: day, rows });
      assert.strictEqual(refused.status, 400);
      assert.deepStrictEqual(refused.body, { error: 'Ground Beef: the count must be a number, 0 or more. Nothing was saved.', row: 2 });
      assert.strictEqual(count('ending_actual', day), 1);
      assert.strictEqual(count('count_entries', day), 0);
      rows[1].touched = false;
      const ok = await post('/api/daily-audit', { restaurant_id: 1, business_date: day, rows });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
      assert.deepStrictEqual(ok.body, { ok: true, saved: 2, refused: [] });
      const stored = liveDb.prepare('SELECT meat_id, quantity FROM ending_actual WHERE business_date = ? ORDER BY meat_id').all(day).map(r => [r.meat_id, r.quantity]);
      assert.deepStrictEqual(stored, [[1, 4], [2, -3], [3, 6]]);
      assert.strictEqual(liveDb.prepare('SELECT COUNT(*) AS n FROM count_entries WHERE business_date = ? AND item_id = 2').get(day).n, 0);
    }],
    ['portions: a touched row with -3 is refused, naming it; untouched, a saved -3 (and its prepped) neither blocks the Save nor is written', async () => {
      const day = '2026-11-14';
      liveDb.prepare('INSERT INTO portion_ending_actual (restaurant_id, dish_id, business_date, portions_counted) VALUES (1, 2, ?, -3)').run(day);
      const rows = dishRows(['4', '-3', '6']);
      const refused = await post('/api/daily-audit/portions', { restaurant_id: 1, business_date: day, rows });
      assert.strictEqual(refused.status, 400);
      assert.deepStrictEqual(refused.body, { error: 'Chicken Skewers: the count must be a number, 0 or more. Nothing was saved.', row: 2 });
      assert.strictEqual(count('portion_ending_actual', day), 1);
      assert.strictEqual(count('prepped', day), 0);
      rows[1].touched = false;
      rows[1].prepped = '-1';
      const ok = await post('/api/daily-audit/portions', { restaurant_id: 1, business_date: day, rows });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
      assert.strictEqual(ok.body.saved, 2);
      const stored = liveDb.prepare('SELECT dish_id, portions_counted FROM portion_ending_actual WHERE business_date = ? ORDER BY dish_id').all(day).map(r => [r.dish_id, r.portions_counted]);
      assert.deepStrictEqual(stored, [[1, 4], [2, -3], [3, 6]]);
      assert.strictEqual(liveDb.prepare('SELECT COUNT(*) AS n FROM prepped WHERE business_date = ? AND dish_id = 2').get(day).n, 0);
    }],
    ['two devices: with a second connection holding the write lock for 2 s, a landing Save waits and succeeds', async () => {
      // A separate process: this one blocks in BEGIN IMMEDIATE while it waits.
      const holder = spawn(process.execPath, ['-e', `
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(process.argv[1]);
        db.exec('BEGIN IMMEDIATE');
        process.stdout.write('locked\\n');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.argv[2]));
        db.exec('COMMIT');
        db.close();
      `, DB_FILE, '2000']);
      const exited = new Promise(resolve => holder.on('exit', resolve));
      await new Promise((resolve, reject) => {
        holder.stdout.on('data', d => { if (String(d).includes('locked')) resolve(); });
        holder.on('error', reject);
        holder.on('exit', code => reject(new Error(`lock holder exited early (${code})`)));
      });
      const started = Date.now();
      const r = await post('/api/daily-audit', { restaurant_id: 1, business_date: '2026-11-13', rows: meatRows(['7', '8', '9']) });
      const waited = Date.now() - started;
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.saved, 3);
      assert.ok(waited >= 1000, `the Save waited for the lock (${waited} ms)`);
      assert.strictEqual(count('ending_actual', '2026-11-13'), 3);
      assert.strictEqual(await exited, 0);
    }],
    // Step allocations-filter (number-boxes-ii): the month-opening box sends
    // what was typed; "1,5" is refused naming the meat, and the opening is
    // neither changed nor cleared.
    ['allocations-filter: "1,5" in the month-opening box (recount or Correct) is refused by name; nothing is saved', async () => {
      const adminRole = Number(liveDb.prepare(
        'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, 1, 1, 1, 0)'
      ).run('test-admin').lastInsertRowid);
      const admin = Number(liveDb.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run('Test Admin', adminRole).lastInsertRowid);
      const send = async (method, url, body) => {
        const res = await fetch(base + url, {
          method, headers: { 'Content-Type': 'application/json', Cookie: cookieFor(admin) }, body: JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
      };
      const openings = () => liveDb.prepare('SELECT meat_id, business_date, quantity, opening_source FROM opening_stock WHERE meat_id = 2 ORDER BY business_date').all().map(r => ({ ...r }));
      const before = openings();
      assert.deepStrictEqual(await send('POST', '/api/daily-audit/month-opening', { restaurant_id: 1, meat_id: 2, business_date: '2026-11-14', quantity: '1,5' }),
        { status: 400, body: { error: 'Ground Beef: the recount must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(await send('PATCH', '/api/daily-audit/opening-stock', { restaurant_id: 1, meat_id: 2, business_date: '2026-11-01', quantity: '1,5' }),
        { status: 400, body: { error: 'Ground Beef: the opening must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(await send('PATCH', '/api/daily-audit/opening-stock', { restaurant_id: 1, meat_id: 2, business_date: '2026-11-01', quantity: '-1' }),
        { status: 400, body: { error: 'Ground Beef: the opening must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(openings(), before);
      assert.strictEqual((await send('POST', '/api/daily-audit/month-opening', { restaurant_id: 1, meat_id: 2, business_date: '2026-11-14', quantity: '1.5' })).status, 200);
      assert.strictEqual(liveDb.prepare("SELECT quantity FROM opening_stock WHERE meat_id = 2 AND business_date = '2026-11-14'").get().quantity, 1.5);
    }],
  ];
  try {
    for (const [name, fn] of httpTests) {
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
  } finally {
    // Close the kept-alive fetch sockets and wait, so the process never
    // exits while a handle is closing (a libuv assertion on Windows).
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    liveDb.close();
    for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) fs.rmSync(f, { force: true });
  }
}

saveSafetyOverHttp().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
});

// API for the Daily Audit Grid - the single spreadsheet-style screen that
// replaces separate New Stock / Ending Actual / Adjustments screens.
// See docs/daily-workflow.md - this is the consolidated version of that flow.

const express = require('express');
const db = require('../db/connection.js');
const { computeMeatAudit, computeMixedDailyAudit } = require('../engines/auditEngine.js');
const { withTransaction, logActivity } = require('../db/activityLog.js');
const { isIsoDate, isBlocked, getMonthOpeningStatus, recordRecount, copyAll } = require('../engines/monthOpening.js');
const { listSiteCodes } = require('../db/siteAccess.js');
const { isBlind, canOrderRecount, blindView, saveCount, createRecountOrders, cancelRecountOrder, countHistory } = require('../engines/blindCount.js');
const { isBlank, firstBadCount } = require('../validate.js');

const router = express.Router();

// Step save-safety-i: names for a refused row's message.
const nameIn = (table, fallback) => id => ((typeof id === 'number' || typeof id === 'string')
  && db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id)?.name) || `${fallback} ${id}`;
const meatName = nameIn('meats', 'Meat');
const dishName = nameIn('dishes', 'Dish');

// Step blind-count: the restaurant's code, the siteCode isBlind takes.
function siteCodeOf(restaurantId) {
  const row = db.prepare(`SELECT code FROM restaurants WHERE id = ?`).get(restaurantId);
  return row ? row.code : null;
}

// Step site-filter-ii (issue #81, ADR-091): every active restaurant, never
// trimmed (the shipment page, the terminal and Settings use this list), each
// with can_use for the requester - true on every row when logged out or for
// a bypass role.
router.get('/restaurants', (req, res) => {
  const restaurants = db.prepare(`SELECT id, name, code FROM restaurants WHERE active = 1 ORDER BY name`).all();
  const codes = listSiteCodes(db, req.user);
  res.json(restaurants.map(r => ({ ...r, can_use: codes === null || codes.includes(r.code) })));
});

// Shared by both GET routes below: looks up the existing ending_actual
// remarks for one meat/date, so a meat row can show what's already been
// typed for it (not just the calculated columns). Kept as a helper so
// the two routes can't drift out of sync.
//
// Step 22 (session-status.md): used to also look up in_house/wastage/
// other adjustment amounts for the three input boxes Landing had - those
// are gone now. Landing shows one read-only `adjustments` cell instead,
// already computed by computeMeatAudit (SUM(quantity) FROM adjustments -
// see auditEngine.js) and returned as part of the audit object below, no
// separate lookup needed. Entering an adjustment now happens on the
// dedicated Allocations page (server/routes/allocations.js) instead of
// here.
function getMeatInputDecoration(restaurantId, date) {
  const getRemarks = db.prepare(
    `SELECT notes FROM ending_actual WHERE restaurant_id = ? AND meat_id = ? AND business_date = ?`
  );

  return (meatId) => {
    const remarksRow = getRemarks.get(restaurantId, meatId, date);
    return {
      remarks: remarksRow ? remarksRow.notes : ''
    };
  };
}

// GET /api/daily-audit?restaurant_id=1&date=2026-08-25
// One row per active meat, with every column the grid needs - calculated
// values from the audit engine, plus existing input values if already
// entered for this date.
router.get('/daily-audit', (req, res) => {
  const restaurantId = Number(req.query.restaurant_id);
  const date = req.query.date;
  if (!restaurantId || !date) {
    return res.status(400).json({ error: 'restaurant_id and date are required' });
  }

  const meats = db.prepare(
    `SELECT id, meat_code, name, unit FROM meats WHERE restaurant_id = ? AND active = 1 ORDER BY meat_code`
  ).all(restaurantId);

  const decorate = getMeatInputDecoration(restaurantId, date);

  const rows = meats.map(meat => {
    const audit = computeMeatAudit(db, restaurantId, meat.id, date);
    const inputs = decorate(meat.id);

    return {
      meat_id: meat.id,
      meat_code: meat.meat_code,
      name: meat.name,
      unit: meat.unit,
      beginning: audit.beginning,
      // new_stock is now read-only here - calculated by the audit engine
      // as SUM(stock_receipts), entered on the Stock Receipts page, not
      // this screen. See docs/commissary-and-stock-receipts.md Part 2.
      new_stock: audit.newStock,
      usage: audit.usage,
      // Step 22: adjustments is now a single read-only sum (entered on
      // the Allocations page), not three separate editable boxes.
      adjustments: audit.adjustments,
      ending_calculated: audit.endingCalculated,
      ending_actual: audit.actual,
      variance: audit.variance,
      unexplained_variance: audit.unexplainedVariance,
      status: audit.status,
      // Step 26a: how stale/derived the figures above are, and what a
      // same-date recount changed - see session-status.md "What the
      // auditor sees".
      days_covered: audit.daysCovered,
      beginning_carried: audit.beginningCarried,
      recount_difference: audit.recountDifference,
      window_adjustments: audit.windowAdjustments,
      // Step 26a-ii: RECOUNT/COPY on the opening's own day, else null.
      opening_source: audit.openingSource,
      remarks: inputs.remarks
    };
  });

  // Step blind-count: a blind counter gets the stripped rows only.
  if (isBlind(req.user, siteCodeOf(restaurantId))) return res.json(blindView(db, restaurantId, date, req.user, rows));
  res.json(rows);
});

// GET /api/daily-audit/mixed?restaurant_id=1&date=2026-08-25
// Step 11 (session-status.md): backs the Landing mixed grid - meats and
// BATCH_PREPPED dishes together in one array, each row tagged `type`
// ('MEAT' or 'DISH'). MEAT rows are decorated with the remarks lookup
// GET /api/daily-audit uses, via the shared helper above - the Landing
// UI keeps editing meat rows in place (opening_stock/ending_actual/
// remarks), so it needs to see what's already been typed, same as
// before. `adjustments` doesn't need separate decoration - it's already
// part of the raw computeMixedDailyAudit/computeMeatAudit spread below
// (step 22, session-status.md), a single read-only sum fed by the
// Allocations page instead of Landing's old three input boxes.
// DISH rows carry only what computeDishAudit already returns (prepped,
// sold, portion beginning/ending/actual, status) - read-only for this
// step, per session-status.md; there's no write path for prepped/
// portion_ending_actual yet, so nothing to decorate there.
// GET /api/daily-audit above is untouched and still works standalone.
router.get('/daily-audit/mixed', (req, res) => {
  const restaurantId = Number(req.query.restaurant_id);
  const date = req.query.date;
  if (!restaurantId || !date) {
    return res.status(400).json({ error: 'restaurant_id and date are required' });
  }

  const decorate = getMeatInputDecoration(restaurantId, date);
  const rows = computeMixedDailyAudit(db, restaurantId, date).map(row => {
    if (row.type !== 'MEAT') return row;
    return { ...row, ...decorate(row.item_id) };
  });

  // Step blind-count: a blind counter gets the stripped rows only.
  if (isBlind(req.user, siteCodeOf(restaurantId))) return res.json(blindView(db, restaurantId, date, req.user, rows));
  res.json(rows);
});

// POST /api/daily-audit
// Body: { restaurant_id, business_date, rows: [{ meat_id, ending_actual, remarks, touched }] }
// touched (step blind-count): the user typed in this row - see saveCount.
// Routes each field to its correct table. Only writes fields that were
// actually provided (not null/empty) - leaves everything else untouched.
// Note: new_stock is no longer accepted here - it's entered on the Stock
// Receipts page now (see docs/commissary-and-stock-receipts.md Part 2).
// Step 22 (session-status.md): in_house/wastage/other are no longer
// accepted here either - adjustments are now entered on the dedicated
// Allocations page (server/routes/allocations.js) instead of Landing's
// old three hardcoded per-type boxes.
//
// Step 26a-ii (session-status.md, "The block"): opening_stock is no longer
// accepted here - the Month opening panel (POST /daily-audit/month-opening
// and .../copy-all below) is the single way to declare an opening, so every
// new opening carries its RECOUNT/COPY source. And a meat with no opening
// dated in business_date's month is blocked: a row carrying a non-empty
// ending_actual for it is refused (not written) and its meat_id returned in
// `refused`. The page posts every row on every save (the 25d-ii lesson), so
// only rows that actually carry an ending are refused - the other rows,
// blocked or not, are saved normally and the request still succeeds.
router.post('/daily-audit', (req, res) => {
  const { restaurant_id, business_date, rows } = req.body;
  if (!restaurant_id || !business_date || !Array.isArray(rows)) {
    return res.status(400).json({ error: 'restaurant_id, business_date, and rows[] are required' });
  }

  const upsertEndingActual = db.prepare(`
    INSERT INTO ending_actual (restaurant_id, meat_id, business_date, quantity, notes, created_by, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(restaurant_id, meat_id, business_date) DO UPDATE SET quantity = excluded.quantity, notes = excluded.notes, created_by = excluded.created_by, created_by_user_id = excluded.created_by_user_id
  `);

  // Step save-safety-i (rule 2): every row is checked first; one bad number
  // refuses the whole Save, naming the meat, and nothing is written. Only
  // the rows saveCount will write are checked (decision (b), issue #103):
  // touched, or no saved count yet.
  const hasEnding = db.prepare(`SELECT 1 FROM ending_actual WHERE restaurant_id = ? AND meat_id = ? AND business_date = ?`);
  const writesEnding = row => row.touched === true || !hasEnding.get(Number(restaurant_id), Number(row.meat_id), business_date);
  const bad = firstBadCount(rows, 'meat_id', [['ending_actual', 'the count', writesEnding]], meatName);
  if (bad) return res.status(400).json(bad);

  // Then the whole Save is one transaction (saveCount's own nests inside).
  const { saved, refused } = withTransaction(db, () => {
    let saved = 0;
    const refused = [];
    for (const row of rows) {
      if (!isBlank(row.ending_actual)) {
        if (isBlocked(db, 'restaurant', restaurant_id, row.meat_id, business_date)) {
          refused.push(row.meat_id);
          continue;
        }
        // Step blind-count: the upsert and its count_entries row together.
        // Step stale-saves: `saved` counts only the rows saveCount wrote.
        const quantity = Number(row.ending_actual);
        const wrote = saveCount(db, {
          restaurantId: Number(restaurant_id), date: business_date, kind: 'MEAT', itemId: Number(row.meat_id),
          quantity, remark: row.remarks || null, touched: row.touched === true, user: req.user
        }, remark => upsertEndingActual.run(restaurant_id, row.meat_id, business_date, quantity, remark, req.user?.name ?? null, req.user?.id ?? null));
        if (wrote) saved++;
      }
    }
    return { saved, refused };
  });

  res.json({ ok: true, saved, refused });
});

// GET /api/daily-audit/month-opening?restaurant_id=1&date=2026-10-02
// Step 26a-ii: the Month opening panel's data for the month containing
// `date` - one row per active meat with its opening in that month (null =
// blocked), must-count/copyable, reason tags, and the copy quantity. See
// server/engines/monthOpening.js, shared with the commissary route and the
// planned Terminal shortcut.
router.get('/daily-audit/month-opening', (req, res) => {
  const restaurantId = Number(req.query.restaurant_id);
  const date = req.query.date;
  if (!restaurantId || !isIsoDate(date)) {
    return res.status(400).json({ error: 'restaurant_id and date (YYYY-MM-DD) are required' });
  }
  // Step blind-count: openings and copy quantities are beginning numbers.
  if (isBlind(req.user, siteCodeOf(restaurantId))) return res.status(403).json({ error: 'Counters do not see month openings.' });
  res.json(getMonthOpeningStatus(db, 'restaurant', restaurantId, date));
});

// POST /api/daily-audit/month-opening
// Body: { restaurant_id, meat_id, business_date, quantity }
// Step 26a-ii: records a RECOUNT opening dated business_date (the page's
// selected date - the day the recount happens). Step 26a-iii: an upsert -
// an opening already on that date is overwritten as RECOUNT, otherwise a new
// one is added and any earlier opening in the month stays. A typo fix that
// keeps the source is PATCH /daily-audit/opening-stock. Not
// activity_log-scoped, same rule-9 reasoning as every other opening_stock write.
router.post('/daily-audit/month-opening', (req, res) => {
  const { restaurant_id, meat_id, business_date, quantity } = req.body || {};
  if (!restaurant_id || !meat_id || !isIsoDate(business_date)) {
    return res.status(400).json({ error: 'restaurant_id, meat_id, and business_date (YYYY-MM-DD) are required' });
  }
  const result = recordRecount(db, 'restaurant', Number(restaurant_id), Number(meat_id), business_date, quantity);
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.json({ ok: true });
});

// POST /api/daily-audit/month-opening/copy-all
// Body: { restaurant_id, business_date }
// Step 26a-ii: Copy all - every copyable meat with no opening in
// business_date's month gets an opening dated the 1st, quantity = last
// month's final real count, source COPY. Must-count meats are never
// copied. Returns the meat ids copied; repeating it is a no-op.
router.post('/daily-audit/month-opening/copy-all', (req, res) => {
  const { restaurant_id, business_date } = req.body || {};
  if (!restaurant_id || !isIsoDate(business_date)) {
    return res.status(400).json({ error: 'restaurant_id and business_date (YYYY-MM-DD) are required' });
  }
  const copied = copyAll(db, 'restaurant', Number(restaurant_id), business_date);
  res.json({ ok: true, copied });
});

// POST /api/daily-audit/portions
// Body: { restaurant_id, business_date, rows: [{ dish_id, prepped, portion_actual, remark, touched }] }
//
// The write path for BATCH_PREPPED dish rows that's been missing since
// step 11 (session-status.md) - dish rows on Landing have been
// display-only until now. Same "only write fields actually provided"
// convention as POST /api/daily-audit. portion_ending_actual keeps the
// original ON CONFLICT ... DO UPDATE upsert - unconditional, every post
// overwrites it, no history to protect.
//
// prepped is different (session-status.md "25d-ii", third half): the
// page posts every dish row on every save, touched or not, so the route
// reads the existing row first and only writes when portions_produced
// actually differs. A manual write still always wins over whatever's
// already in `prepped` for that dish/date - including a SYSTEM row from
// step 15's "Sync batch stock" command (created_by =
// 'SYSTEM:sync-batch-stock') - but only when the value actually changed;
// a repost of the same number must not clear that stamp or log a no-op
// "correction". `created_by` on `prepped` is provenance (NULL = human),
// not identity, so a real change always clears it to NULL and logs the
// correction to activity_log - unlike ending_actual/portion_ending_actual
// where the same column name means the auditor's identity instead.
//
// Neither table has a notes/remarks column (unlike ending_actual) -
// not inventing one here, matches the schema exactly as it exists.
router.post('/daily-audit/portions', (req, res) => {
  const { restaurant_id, business_date, rows } = req.body;
  if (!restaurant_id || !business_date || !Array.isArray(rows)) {
    return res.status(400).json({ error: 'restaurant_id, business_date, and rows[] are required' });
  }

  const getPrepped = db.prepare(`
    SELECT * FROM prepped WHERE restaurant_id = ? AND dish_id = ? AND business_date = ?
  `);
  const insertPrepped = db.prepare(`
    INSERT INTO prepped (restaurant_id, dish_id, business_date, portions_produced, created_by, created_by_user_id)
    VALUES (?, ?, ?, ?, NULL, ?)
  `);
  const updatePrepped = db.prepare(`
    UPDATE prepped SET portions_produced = ?, created_by = NULL, created_by_user_id = ?
    WHERE restaurant_id = ? AND dish_id = ? AND business_date = ?
  `);

  const upsertPortionActual = db.prepare(`
    INSERT INTO portion_ending_actual (restaurant_id, dish_id, business_date, portions_counted, created_by, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(restaurant_id, dish_id, business_date) DO UPDATE SET portions_counted = excluded.portions_counted, created_by = excluded.created_by, created_by_user_id = excluded.created_by_user_id
  `);

  // Step save-safety-i (rule 2): every row is checked first (count and
  // prepped); one bad number refuses the whole Save, naming the dish. Only
  // what will be written is checked (decision (b), issue #103): prepped on a
  // touched row; the count on a touched row or one with no saved count yet.
  const hasPortionCount = db.prepare(`SELECT 1 FROM portion_ending_actual WHERE restaurant_id = ? AND dish_id = ? AND business_date = ?`);
  const touched = row => row.touched === true;
  const writesPortion = row => touched(row) || !hasPortionCount.get(Number(restaurant_id), Number(row.dish_id), business_date);
  const bad = firstBadCount(rows, 'dish_id', [['prepped', 'the prepped number', touched], ['portion_actual', 'the count', writesPortion]], dishName);
  if (bad) return res.status(400).json(bad);

  // Then the whole Save is one transaction (the inner ones nest).
  const saved = withTransaction(db, () => {
    let saved = 0;
    for (const row of rows) {
      let wrote = false;

      // Step stale-saves (ADR-104, U-04): prepped is written only for a row
      // marked touched. The page shows 0 for "no prepped row" and posts it
      // back on every save; storing that 0 made "Sync batch stock" skip every
      // dish, and an untouched phone put back an older number.
      if (row.touched === true && !isBlank(row.prepped)) {
        const value = Number(row.prepped);
        const existing = getPrepped.get(restaurant_id, row.dish_id, business_date);
        // A repost of the same value must not clear an inferred SYSTEM stamp
        // or log a no-op correction (session-status.md "25d-ii", third half).
        // Only a genuine change to portions_produced counts as a correction.
        if (!existing || existing.portions_produced !== value) {
          withTransaction(db, () => {
            if (existing) {
              updatePrepped.run(value, req.user?.id ?? null, restaurant_id, row.dish_id, business_date);
            } else {
              insertPrepped.run(restaurant_id, row.dish_id, business_date, value, req.user?.id ?? null);
            }
            const after = getPrepped.get(restaurant_id, row.dish_id, business_date);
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

      if (!isBlank(row.portion_actual)) {
        // Step blind-count: the upsert and its count_entries row together.
        // remark is new for portions and lives in count_entries only;
        // omitted = keep the current one.
        const quantity = Number(row.portion_actual);
        const entryType = saveCount(db, {
          restaurantId: Number(restaurant_id), date: business_date, kind: 'PORTION', itemId: Number(row.dish_id),
          quantity, remark: row.remark, touched: row.touched === true, user: req.user
        }, () => upsertPortionActual.run(restaurant_id, row.dish_id, business_date, quantity, req.user?.name ?? null, req.user?.id ?? null));
        if (entryType) wrote = true;
      }

      if (wrote) saved++;
    }
    return saved;
  });

  res.json({ ok: true, saved });
});

// GET /api/daily-audit/count-history?restaurant_id=1&date=2026-11-01
// Step blind-count: the landing person's view - who counted, who recounted
// and the first value, recount orders, and who can be picked. Blind users
// never see it (it holds other people's counts).
router.get('/daily-audit/count-history', (req, res) => {
  const restaurantId = Number(req.query.restaurant_id);
  const date = req.query.date;
  if (!restaurantId || !isIsoDate(date)) {
    return res.status(400).json({ error: 'restaurant_id and date (YYYY-MM-DD) are required' });
  }
  const siteCode = siteCodeOf(restaurantId);
  if (isBlind(req.user, siteCode)) return res.status(403).json({ error: 'Counters do not see count history.' });
  res.json(countHistory(db, restaurantId, siteCode, date, req.user));
});

// POST /api/daily-audit/recount-orders
// Body: { restaurant_id, business_date, assigned_user_id, items: [{ kind, item_id }] }
// Step blind-count: head chef / admin only (403 otherwise). warnings lists
// items the picked person counted first - the order is still created.
router.post('/daily-audit/recount-orders', (req, res) => {
  const { restaurant_id, business_date, assigned_user_id, items } = req.body || {};
  if (!restaurant_id || !isIsoDate(business_date)) {
    return res.status(400).json({ error: 'restaurant_id and business_date (YYYY-MM-DD) are required' });
  }
  const restaurantId = Number(restaurant_id);
  const siteCode = siteCodeOf(restaurantId);
  if (!canOrderRecount(req.user, siteCode)) return res.status(403).json({ error: 'Only a head chef or admin can order a recount.' });
  const result = createRecountOrders(db, {
    restaurantId, siteCode, date: business_date, items, assignedUserId: assigned_user_id, user: req.user
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

// POST /api/daily-audit/recount-orders/:id/cancel
// Body: { restaurant_id }. Same 403 rule as ordering.
router.post('/daily-audit/recount-orders/:id/cancel', (req, res) => {
  const restaurantId = Number(req.body && req.body.restaurant_id);
  if (!restaurantId) return res.status(400).json({ error: 'restaurant_id is required' });
  if (!canOrderRecount(req.user, siteCodeOf(restaurantId))) return res.status(403).json({ error: 'Only a head chef or admin can cancel a recount.' });
  const result = cancelRecountOrder(db, restaurantId, Number(req.params.id));
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

// PATCH /api/daily-audit/opening-stock
// Body: { restaurant_id, meat_id, business_date, quantity }
// Step 26a (session-status.md): corrects an ALREADY-declared opening for
// this exact date - finding 4 ("write-once and cannot be corrected").
// Follows PATCH /sales' edit-and-clear model: quantity null/undefined/''
// clears (deletes) the declared opening for this date; otherwise it
// overwrites the existing value. Both require a row to already exist for
// this exact (restaurant, meat, date) - this route corrects a declared
// opening, it does not create a new one (that's POST /daily-audit/month-
// opening and .../copy-all above - step 26a-ii). Clearing a meat's only
// opening in a month blocks that month again. opening_source is left as it
// was - an edit corrects the number, not how the opening was entered.
router.patch('/daily-audit/opening-stock', (req, res) => {
  const { restaurant_id, meat_id, business_date, quantity } = req.body || {};

  if (!restaurant_id || !meat_id || !business_date) {
    return res.status(400).json({ error: 'restaurant_id, meat_id, and business_date are required' });
  }

  const existing = db.prepare(
    `SELECT id FROM opening_stock WHERE restaurant_id = ? AND meat_id = ? AND business_date = ?`
  ).get(restaurant_id, meat_id, business_date);
  if (!existing) {
    return res.status(404).json({ error: 'No declared opening exists for this restaurant/meat/date to correct' });
  }

  const isClearing = quantity === null || quantity === undefined || quantity === '';
  if (!isClearing && (typeof quantity !== 'number' && isNaN(Number(quantity)))) {
    return res.status(400).json({ error: 'quantity must be a number, or null/omitted to clear the declared opening' });
  }
  // Step 26a-ii review: an opening count is never below zero.
  if (!isClearing && Number(quantity) < 0) {
    return res.status(400).json({ error: 'quantity cannot be negative - an opening count is never below zero' });
  }

  if (isClearing) {
    db.prepare(`DELETE FROM opening_stock WHERE id = ?`).run(existing.id);
    return res.json({ ok: true, cleared: true });
  }

  db.prepare(`UPDATE opening_stock SET quantity = ? WHERE id = ?`).run(Number(quantity), existing.id);
  res.json({ ok: true, cleared: false, quantity: Number(quantity) });
});

module.exports = router;

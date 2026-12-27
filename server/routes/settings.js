// Settings API - admin management of meats, dishes, and recipes.
// This is where restaurant setup happens (occasional use, not daily) -
// see docs/daily-workflow.md, this is deliberately separate from the
// auditor's daily screens.

const express = require('express');
const db = require('../db/connection.js');
const { withTransaction } = require('../db/activityLog.js');
const { businessDate } = require('../businessDay.js');
const { addDays } = require('../engines/auditEngine.js');
const requireAdmin = require('../middleware/requireAdmin.js');

const router = express.Router();

// Step settings-guard (ADR-042): every Settings write needs an admin; reads
// stay open (other pages fill dropdowns from them). Scoped to /settings, never
// a bare router.use: this router is mounted at /api ahead of the others.
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
router.use('/settings', (req, res, next) => (WRITES.has(req.method) ? requireAdmin(req, res, next) : next()));

// Step 26a-ii: a 0/1 flag from a checkbox-style body value, or null when the
// field was not sent at all (the meat UPDATEs COALESCE null away).
function toFlagOrNull(value) {
  if (value === undefined || value === null) return null;
  return value ? 1 : 0;
}

// Step cost-guard (ADR-060, ADR-100): money fields only for someone with
// see_costs at the row's site; logged out never.
const { costFilter } = require('../db/permissions.js');
const siteCodeOf = (table, id) => db.prepare(`SELECT code FROM ${table} WHERE id = ?`).get(id)?.code ?? null;
const guardRows = (req, rows, siteCode) => {
  const guard = costFilter(db, req.user);
  return rows.map(row => guard(row, siteCode));
};

// Step cost-guard (I-11 item 4): a save that leaves a key out keeps the
// stored value, so a form that never saw the cost cannot erase it. A key sent
// as null or '' still clears a cost or a meat type. Gives [sent?, value]
// for `CASE WHEN ? THEN ? ELSE <column> END`.
const keepIfAbsent = (body, key, toValue) => (key in body ? [1, toValue(body[key])] : [0, null]);
const orNull = value => value || null;
const toFlag = value => (value ? 1 : 0);

// Step shipments-error (ADR-100): on the meat, dish and commissary-meat edits
// a missing name, unit, leeway or prep type keeps the stored value too; one
// that is sent is checked here, so a bad save gets a plain 400, never a 500
// from the database. Each check gives the message, or null when it is fine.
const isBlank = value => typeof value !== 'string' || value.trim() === '';
const SENT_CHECKS = {
  name: value => (isBlank(value) ? 'Name cannot be blank.' : null),
  unit: value => (isBlank(value) ? 'Unit cannot be blank.'
    : (['kg', 'unit'].includes(value) ? null : 'Unit must be "kg" or "unit".')),
  prep_type: value => (isBlank(value) ? 'Prep type cannot be blank.'
    : (['DIRECT', 'BATCH_PREPPED'].includes(value) ? null : 'Prep type must be DIRECT or BATCH_PREPPED.')),
  allowed_leeway_pct: value => {
    const ok = (typeof value === 'number' || (typeof value === 'string' && value.trim() !== ''))
      && Number.isFinite(Number(value)) && Number(value) >= 0;
    return ok ? null : 'Leeway must be a number, 0 or more.';
  },
};
const sentProblem = (body, keys) => {
  for (const key of keys) {
    const problem = key in body ? SENT_CHECKS[key](body[key]) : null;
    if (problem) return problem;
  }
  return null;
};
const asIs = value => value;

// ---------- RESTAURANTS ----------
// Round 2 findings item 1 (session-status.md): until now, restaurants
// rows only ever came from seed.js reading a JSON file - no in-app way
// to create one. Deliberately kept separate from the Commissary-creation
// work (item 3's design), same kind of gap but a different step. Same
// shape as Meats below: GET returns every row (not just active) so the
// admin table can list and reactivate, POST creates, PUT edits name/
// active only - code is set once at creation and not editable in place,
// matching how meat_code/dish_code work elsewhere on this page. Not
// wired into activity_log - config data, not a daily transactional log,
// same reasoning already given for Adjustment Types/Locations above.

router.get('/settings/restaurants', (req, res) => {
  const rows = db.prepare(`SELECT id, name, code, active FROM restaurants ORDER BY name`).all();
  res.json(rows);
});

router.post('/settings/restaurants', (req, res) => {
  const { name, code } = req.body;
  if (!name || !code) {
    return res.status(400).json({ error: 'name and code are required' });
  }
  try {
    const result = db.prepare(
      `INSERT INTO restaurants (name, code) VALUES (?, ?)`
    ).run(name, code.toUpperCase());
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That restaurant code already exists.' : err.message });
  }
});

router.put('/settings/restaurants/:id', (req, res) => {
  const { name, active } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  db.prepare(
    `UPDATE restaurants SET name = ?, active = ? WHERE id = ?`
  ).run(name.trim(), active ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

// ---------- COMMISSARIES ----------
// Step 23b (2026-08-31): item 3's multi-Commissary generalization
// (data-model.md section 10b) - until now there was exactly one implicit
// commissary, backfilled by 23a's migration. Exact mirror of Restaurants
// above: GET returns every row (active or not, so the admin table can
// list and reactivate), POST creates, PUT edits name/active only - code
// is set once at creation, matching restaurants/meats/dishes convention.
// Not wired into activity_log - config data, not a daily transactional
// log, same reasoning as every other admin CRUD section on this page.

router.get('/settings/commissaries', (req, res) => {
  const rows = db.prepare(`SELECT id, name, code, active FROM commissaries ORDER BY name`).all();
  res.json(rows);
});

router.post('/settings/commissaries', (req, res) => {
  const { name, code } = req.body;
  if (!name || !code) {
    return res.status(400).json({ error: 'name and code are required' });
  }
  try {
    const result = db.prepare(
      `INSERT INTO commissaries (name, code) VALUES (?, ?)`
    ).run(name, code.toUpperCase());
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That commissary code already exists.' : err.message });
  }
});

router.put('/settings/commissaries/:id', (req, res) => {
  const { name, active } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  db.prepare(
    `UPDATE commissaries SET name = ?, active = ? WHERE id = ?`
  ).run(name.trim(), active ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

// ---------- MEAT TYPES ----------
// Step 23b (2026-08-31): the admin-managed reference table item 3's
// design introduced (data-model.md section 10b) so two different
// commissaries' independently-cataloged meats (e.g. both have their own
// "Jowl" row) can share one Conversion Standard. Exact mirror of
// Adjustment Types above: global list, name + active, edit-in-place.

router.get('/settings/meat-types', (req, res) => {
  const rows = db.prepare(`SELECT id, name, active FROM meat_types ORDER BY name`).all();
  res.json(rows);
});

router.post('/settings/meat-types', (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  try {
    const result = db.prepare(
      `INSERT INTO meat_types (name) VALUES (?)`
    ).run(name.trim());
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That meat type name already exists.' : err.message });
  }
});

router.put('/settings/meat-types/:id', (req, res) => {
  const { name, active } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  db.prepare(
    `UPDATE meat_types SET name = ?, active = ? WHERE id = ?`
  ).run(name.trim(), active ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

// ---------- COMMISSARY MEATS ----------
// Step 23b (2026-08-31): absorbs the "no commissary-meat-creation UI" gap
// from the Round 2 findings list - blocked until 23a gave commissary_meats
// a commissary_id to create against. Scoped by commissary_id, same shape
// Meats above is scoped by restaurant_id. meat_type_id is optional and
// editable via PUT (it's a tag, not an identity field, unlike code).
// UNIQUE(commissary_id, code) in the schema is the real guarantee of
// "unique within one commissary's own catalog" - the friendly error below
// is just a clearer message before hitting it. Deliberately separate from
// the existing GET /api/commissary/meats in commissary.js, which is a
// different, already-working active-only read route feeding the Shipment
// form's dropdown - not touched here.

router.get('/settings/commissary-meats', (req, res) => {
  const commissaryId = Number(req.query.commissary_id);
  if (!commissaryId) return res.status(400).json({ error: 'commissary_id required' });
  const rows = db.prepare(
    `SELECT id, code, name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id, active, recount_required
     FROM commissary_meats WHERE commissary_id = ? ORDER BY code`
  ).all(commissaryId);
  res.json(guardRows(req, rows, siteCodeOf('commissaries', commissaryId)));
});

router.post('/settings/commissary-meats', (req, res) => {
  const { commissary_id, code, name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id } = req.body;
  if (!commissary_id || !code || !name || !unit
      || allowed_leeway_pct === undefined || allowed_leeway_pct === null || allowed_leeway_pct === '') {
    return res.status(400).json({ error: 'commissary_id, code, name, unit, and allowed_leeway_pct are required' });
  }
  if (!['kg', 'unit'].includes(unit)) {
    return res.status(400).json({ error: 'unit must be "kg" or "unit"' });
  }
  try {
    const result = db.prepare(
      `INSERT INTO commissary_meats (commissary_id, code, name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(commissary_id, code.toUpperCase(), name, unit, Number(allowed_leeway_pct), cost_per_unit || null, meat_type_id || null);
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That code already exists for this commissary.' : err.message });
  }
});

// Step 26a-ii: recount_required ("Recount at month start") is optional in
// the body - omitted keeps the stored value, so a caller that predates the
// column cannot silently clear it. Same on PUT /settings/meats/:id below.
router.put('/settings/commissary-meats/:id', (req, res) => {
  const body = req.body || {};
  const problem = sentProblem(body, ['name', 'unit', 'allowed_leeway_pct']);
  if (problem) return res.status(400).json({ error: problem });
  const { recount_required } = body;
  db.prepare(
    `UPDATE commissary_meats
     SET name = CASE WHEN ? THEN ? ELSE name END,
         unit = CASE WHEN ? THEN ? ELSE unit END,
         allowed_leeway_pct = CASE WHEN ? THEN ? ELSE allowed_leeway_pct END,
         cost_per_unit = CASE WHEN ? THEN ? ELSE cost_per_unit END,
         meat_type_id = CASE WHEN ? THEN ? ELSE meat_type_id END,
         active = CASE WHEN ? THEN ? ELSE active END,
         recount_required = COALESCE(?, recount_required)
     WHERE id = ?`
  ).run(...keepIfAbsent(body, 'name', asIs), ...keepIfAbsent(body, 'unit', asIs),
    ...keepIfAbsent(body, 'allowed_leeway_pct', Number),
    ...keepIfAbsent(body, 'cost_per_unit', orNull), ...keepIfAbsent(body, 'meat_type_id', orNull),
    ...keepIfAbsent(body, 'active', toFlag), toFlagOrNull(recount_required), req.params.id);
  res.json({ ok: true });
});

// ---------- MEATS ----------

router.get('/settings/meats', (req, res) => {
  const restaurantId = Number(req.query.restaurant_id);
  if (!restaurantId) return res.status(400).json({ error: 'restaurant_id required' });
  const meats = db.prepare(
    `SELECT id, meat_code, name, unit, cost_per_unit, active, recount_required FROM meats WHERE restaurant_id = ? ORDER BY meat_code`
  ).all(restaurantId);
  res.json(guardRows(req, meats, siteCodeOf('restaurants', restaurantId)));
});

router.post('/settings/meats', (req, res) => {
  const { restaurant_id, meat_code, name, unit, cost_per_unit } = req.body;
  if (!restaurant_id || !meat_code || !name || !unit) {
    return res.status(400).json({ error: 'restaurant_id, meat_code, name, and unit are required' });
  }
  if (!['kg', 'unit'].includes(unit)) {
    return res.status(400).json({ error: 'unit must be "kg" or "unit"' });
  }
  try {
    const result = db.prepare(
      `INSERT INTO meats (restaurant_id, meat_code, name, unit, cost_per_unit) VALUES (?, ?, ?, ?, ?)`
    ).run(restaurant_id, meat_code.toUpperCase(), name, unit, cost_per_unit || null);
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That meat code already exists.' : err.message });
  }
});

router.put('/settings/meats/:id', (req, res) => {
  const body = req.body || {};
  const problem = sentProblem(body, ['name', 'unit']);
  if (problem) return res.status(400).json({ error: problem });
  const { recount_required } = body;
  db.prepare(
    `UPDATE meats SET name = CASE WHEN ? THEN ? ELSE name END,
       unit = CASE WHEN ? THEN ? ELSE unit END,
       cost_per_unit = CASE WHEN ? THEN ? ELSE cost_per_unit END,
       active = CASE WHEN ? THEN ? ELSE active END,
       recount_required = COALESCE(?, recount_required) WHERE id = ?`
  ).run(...keepIfAbsent(body, 'name', asIs), ...keepIfAbsent(body, 'unit', asIs),
    ...keepIfAbsent(body, 'cost_per_unit', orNull), ...keepIfAbsent(body, 'active', toFlag),
    toFlagOrNull(recount_required), req.params.id);
  res.json({ ok: true });
});

// ---------- DISHES ----------

router.get('/settings/dishes', (req, res) => {
  const restaurantId = Number(req.query.restaurant_id);
  if (!restaurantId) return res.status(400).json({ error: 'restaurant_id required' });
  const dishes = db.prepare(
    `SELECT id, dish_code, name, prep_type, cost_per_portion, active FROM dishes WHERE restaurant_id = ? ORDER BY dish_code`
  ).all(restaurantId);
  res.json(guardRows(req, dishes, siteCodeOf('restaurants', restaurantId)));
});

router.post('/settings/dishes', (req, res) => {
  const { restaurant_id, dish_code, name, prep_type, cost_per_portion } = req.body;
  if (!restaurant_id || !dish_code || !name || !prep_type) {
    return res.status(400).json({ error: 'restaurant_id, dish_code, name, and prep_type are required' });
  }
  if (!['DIRECT', 'BATCH_PREPPED'].includes(prep_type)) {
    return res.status(400).json({ error: 'prep_type must be DIRECT or BATCH_PREPPED' });
  }
  try {
    const result = db.prepare(
      `INSERT INTO dishes (restaurant_id, dish_code, name, prep_type, cost_per_portion) VALUES (?, ?, ?, ?, ?)`
    ).run(restaurant_id, dish_code.toUpperCase(), name, prep_type, cost_per_portion || null);
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That dish code already exists.' : err.message });
  }
});

router.put('/settings/dishes/:id', (req, res) => {
  const body = req.body || {};
  const problem = sentProblem(body, ['name', 'prep_type']);
  if (problem) return res.status(400).json({ error: problem });
  db.prepare(
    `UPDATE dishes SET name = CASE WHEN ? THEN ? ELSE name END,
       prep_type = CASE WHEN ? THEN ? ELSE prep_type END,
       cost_per_portion = CASE WHEN ? THEN ? ELSE cost_per_portion END,
       active = CASE WHEN ? THEN ? ELSE active END WHERE id = ?`
  ).run(...keepIfAbsent(body, 'name', asIs), ...keepIfAbsent(body, 'prep_type', asIs),
    ...keepIfAbsent(body, 'cost_per_portion', orNull), ...keepIfAbsent(body, 'active', toFlag),
    req.params.id);
  res.json({ ok: true });
});

// ---------- RECIPE_BOM ----------
// Returns recipe rows joined with dish/meat names for readability, plus
// the full meat/dish lists separately so the frontend can build "add a
// new ingredient line" dropdowns.

router.get('/settings/recipes', (req, res) => {
  const restaurantId = Number(req.query.restaurant_id);
  if (!restaurantId) return res.status(400).json({ error: 'restaurant_id required' });

  const rows = db.prepare(`
    SELECT r.id, r.dish_id, d.name as dish_name, r.meat_id, m.name as meat_name,
           m.unit, r.quantity, r.effective_from, r.effective_until
    FROM recipe_bom r
    JOIN dishes d ON d.id = r.dish_id
    JOIN meats m ON m.id = r.meat_id
    WHERE d.restaurant_id = ?
      AND (r.effective_until IS NULL OR r.effective_until >= date('now'))
    ORDER BY d.name, m.name
  `).all(restaurantId);

  res.json(rows);
});

// Recipe versioning: don't destroy history, close out the old row and
// open a new one - matches data-model.md's recipe versioning rule.
//
// Step recipe-change-day: getUsage counts every line whose dates cover the
// day, so a change counts for the whole business day it is made, and once: the
// line that ends stops the business day before, the new one starts today. A
// line made and removed on one day ends before it starts and never counts.
const RECIPE_LINE_EXISTS = 'This dish already has a line for that meat - change that line instead.';
const RECIPE_LINE_CHANGED = 'This recipe line was changed already - reload Settings.';

// Both take the day from the caller, read once: a change that runs across 8 AM
// never leaves a day with no line.
const recipeToday = () => businessDate(new Date());

function openRecipeLine(dishId, meatId, quantity, today) {
  return db.prepare(
    `INSERT INTO recipe_bom (dish_id, meat_id, quantity, effective_from) VALUES (?, ?, ?, ?)`
  ).run(dishId, meatId, Number(quantity), today).lastInsertRowid;
}

// Ends the open line with this id: { line } (as it was), or { status, error }.
function endRecipeLine(id, today) {
  const line = db.prepare(`SELECT * FROM recipe_bom WHERE id = ?`).get(id);
  if (!line) return { status: 404, error: 'Recipe row not found' };
  if (line.effective_until !== null) return { status: 409, error: RECIPE_LINE_CHANGED };
  db.prepare(`UPDATE recipe_bom SET effective_until = ? WHERE id = ?`).run(addDays(today, -1), id);
  return { line };
}

const recipeAnswer = (res, out) => (out.error ? res.status(out.status).json({ error: out.error }) : res.json({ ok: true, ...out }));

router.post('/settings/recipes', (req, res) => {
  const { dish_id, meat_id, quantity } = req.body;
  if (!dish_id || !meat_id || quantity === undefined || quantity === null) {
    return res.status(400).json({ error: 'dish_id, meat_id, and quantity are required' });
  }
  recipeAnswer(res, withTransaction(db, () => {
    const open = db.prepare(`SELECT id FROM recipe_bom WHERE dish_id = ? AND meat_id = ? AND effective_until IS NULL`).get(dish_id, meat_id);
    return open ? { status: 409, error: RECIPE_LINE_EXISTS } : { id: openRecipeLine(dish_id, meat_id, quantity, recipeToday()) };
  }));
});

router.put('/settings/recipes/:id', (req, res) => {
  recipeAnswer(res, withTransaction(db, () => {
    const today = recipeToday();
    const ended = endRecipeLine(req.params.id, today);
    return ended.error ? ended : { id: openRecipeLine(ended.line.dish_id, ended.line.meat_id, req.body.quantity, today) };
  }));
});

router.delete('/settings/recipes/:id', (req, res) => {
  recipeAnswer(res, withTransaction(db, () => {
    const ended = endRecipeLine(req.params.id, recipeToday());
    return ended.error ? ended : {};
  }));
});

// ---------- COMMISSARY MAPPING ----------
// RETIRED 2026-08-29 (item 4 cleanup pass) - see
// server/routes/stockReceipts.js's module-level note and
// session-status.md's "commissary_meat_map's fate" entry for the full
// reasoning. This admin screen (step 8) had no remaining consumer once
// stockReceipts.js stopped needing a mapping to resolve - nothing
// creates rows here anymore, so nothing needs a UI to create them. The
// commissary_meat_map TABLE itself is untouched.

// ---------- ADJUSTMENT TYPES ----------
// Step 22 (session-status.md): minimal admin CRUD for adjustment_types,
// built alongside the new Allocations page since one of the six real
// types ("Allocation / Transfer") needs a way to exist beyond hand-
// editing schema.sql's seed rows. Global list - not restaurant-scoped
// (adjustment_types has no restaurant_id column). Same pattern as
// Meats/Dishes above (name + a flag + active, edit-in-place). Not wired
// into activity_log - config data, not a daily transactional log, same
// reasoning as Commissary Mapping above.

router.get('/settings/adjustment-types', (req, res) => {
  const rows = db.prepare(
    `SELECT id, name, requires_transfer_locations, requires_conversion_target, active FROM adjustment_types ORDER BY name`
  ).all();
  res.json(rows);
});

router.post('/settings/adjustment-types', (req, res) => {
  const { name, requires_transfer_locations } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  try {
    const result = db.prepare(
      `INSERT INTO adjustment_types (name, requires_transfer_locations) VALUES (?, ?)`
    ).run(name.trim(), requires_transfer_locations ? 1 : 0);
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That adjustment type name already exists.' : err.message });
  }
});

router.put('/settings/adjustment-types/:id', (req, res) => {
  const { name, requires_transfer_locations, active } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  try {
    db.prepare(
      `UPDATE adjustment_types SET name = ?, requires_transfer_locations = ?, active = ? WHERE id = ?`
    ).run(name.trim(), requires_transfer_locations ? 1 : 0, active ? 1 : 0, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'That adjustment type name already exists.' : err.message });
  }
});

// ---------- LOCATIONS ----------
// Step 22: minimal admin CRUD for locations, the from/to picklist for
// any adjustment type with requires_transfer_locations = 1. Global list
// spanning every restaurant plus shared/central locations
// (restaurant_id = null, e.g. the commissary) - deliberately not
// filtered by whichever restaurant is selected elsewhere on the
// Settings page, since a transfer can span two different restaurants
// and the picklist needs to offer all of them. Not wired into
// activity_log - same reasoning as Commissary Mapping/Adjustment Types.

router.get('/settings/locations', (req, res) => {
  const rows = db.prepare(`
    SELECT l.id, l.name, l.restaurant_id, r.name as restaurant_name, l.is_restaurant_level, l.active
    FROM locations l
    LEFT JOIN restaurants r ON r.id = l.restaurant_id
    ORDER BY r.name IS NULL DESC, r.name, l.name
  `).all();
  res.json(rows);
});

router.post('/settings/locations', (req, res) => {
  const { name, restaurant_id, is_restaurant_level } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  const result = db.prepare(
    `INSERT INTO locations (name, restaurant_id, is_restaurant_level) VALUES (?, ?, ?)`
  ).run(name.trim(), restaurant_id || null, is_restaurant_level ? 1 : 0);
  res.json({ ok: true, id: result.lastInsertRowid });
});

router.put('/settings/locations/:id', (req, res) => {
  const { name, restaurant_id, is_restaurant_level, active } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  db.prepare(
    `UPDATE locations SET name = ?, restaurant_id = ?, is_restaurant_level = ?, active = ? WHERE id = ?`
  ).run(name.trim(), restaurant_id || null, is_restaurant_level ? 1 : 0, active ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

// ---------- STAFF MEALS ----------
// Step staff-meal-settings (ADR-027, ADR-044): slots per restaurant and the
// group-wide rice rates. The engine owns the checks, the transaction and the
// activity_log row; the guard above makes every write admin-only.
const staffMeals = require('../engines/staffMealSettings.js');
const SLOT_FIELDS = ['site_code', 'name', 'sort_order', 'fixed_budget', 'per_head_rate', 'active'];
const pick = (body, keys) => Object.fromEntries(keys.filter(k => k in (body || {})).map(k => [k, body[k]]));
function answer(res, fn) {
  try {
    res.json({ ok: true, ...fn() });
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
}

router.get('/settings/staff-meal-slots', (req, res) => {
  if (!req.query.site) return res.status(400).json({ error: 'site is required' });
  res.json(guardRows(req, staffMeals.listSlots(db, String(req.query.site)), String(req.query.site)));
});

router.post('/settings/staff-meal-slots', (req, res) => answer(res, () => ({
  slot: staffMeals.createSlot(db, pick(req.body, SLOT_FIELDS), req.user),
})));

router.put('/settings/staff-meal-slots/:id', (req, res) => answer(res, () =>
  staffMeals.updateSlot(db, Number(req.params.id), pick(req.body, SLOT_FIELDS.filter(k => k !== 'site_code')), req.user)));

router.get('/settings/staff-rice-rates', (req, res) => {
  // Group-wide, not per site: see_costs from the base role or an every-site role.
  res.json(guardRows(req, staffMeals.listRiceRates(db), null));
});

router.post('/settings/staff-rice-rates', (req, res) => answer(res, () => ({
  rate: staffMeals.addRiceRate(db, pick(req.body, ['effective_from', 'cups_per_head', 'grams_per_cup', 'price_per_kg']), req.user),
})));

module.exports = router;

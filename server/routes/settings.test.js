// Tests for the Restaurants section of server/routes/settings.js
// (Round 2 findings item 1, session-status.md): until this step,
// `restaurants` rows only ever came from seed.js reading a JSON file -
// no in-app way to create one. This file is a fresh settings.test.js -
// the old one was deleted during item 4's cleanup pass because it only
// covered the retired commissary-mapping routes, which no longer exist.
//
// Same approach as dailyAudit.test.js/stockReceipts.test.js: a real
// in-memory node:sqlite DB, real schema, plain assertions, no test
// framework - small helpers mirror the exact GET/POST/PUT
// /api/settings/restaurants logic (not a full Express app/HTTP layer).

const { DatabaseSync } = require('node:sqlite');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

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

console.log('Settings Route Tests (Restaurants CRUD)\n');

const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(schema);

// Mirrors GET /api/settings/restaurants
function listRestaurants() {
  return db.prepare(`SELECT id, name, code, active FROM restaurants ORDER BY name`).all();
}

// Mirrors POST /api/settings/restaurants
function createRestaurant({ name, code }) {
  if (!name || !code) {
    return { status: 400, body: { error: 'name and code are required' } };
  }
  try {
    const result = db.prepare(
      `INSERT INTO restaurants (name, code) VALUES (?, ?)`
    ).run(name, code.toUpperCase());
    return { status: 200, body: { ok: true, id: Number(result.lastInsertRowid) } };
  } catch (err) {
    return { status: 400, body: { error: err.message.includes('UNIQUE') ? 'That restaurant code already exists.' : err.message } };
  }
}

// Mirrors PUT /api/settings/restaurants/:id
function updateRestaurant(id, { name, active }) {
  if (!name || !name.trim()) {
    return { status: 400, body: { error: 'name is required' } };
  }
  db.prepare(
    `UPDATE restaurants SET name = ?, active = ? WHERE id = ?`
  ).run(name.trim(), active ? 1 : 0, id);
  return { status: 200, body: { ok: true } };
}

test('a fresh restaurant list is empty', () => {
  assert.deepStrictEqual(listRestaurants(), []);
});

test('creating a restaurant requires both name and code', () => {
  assert.strictEqual(createRestaurant({ name: '', code: 'RC' }).status, 400);
  assert.strictEqual(createRestaurant({ name: 'Restaurant C', code: '' }).status, 400);
});

test('creating a restaurant with name and code succeeds and defaults active to 1', () => {
  const result = createRestaurant({ name: 'Restaurant C', code: 'rc' });
  assert.strictEqual(result.status, 200);
  assert.ok(result.body.id);
  const row = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(result.body.id);
  assert.strictEqual(row.name, 'Restaurant C');
  assert.strictEqual(row.code, 'RC', 'code should be uppercased, same convention as meat_code/dish_code');
  assert.strictEqual(row.active, 1);
});

test('the new restaurant shows up in the list', () => {
  const rows = listRestaurants();
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].name, 'Restaurant C');
});

test('a duplicate code is rejected with a friendly error, same pattern as Meats/Dishes', () => {
  const result = createRestaurant({ name: 'Restaurant C Duplicate', code: 'RC' });
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.body.error, 'That restaurant code already exists.');
  assert.strictEqual(listRestaurants().length, 1, 'the failed insert must not leave a row behind');
});

let secondId;
test('a second, distinct restaurant can be created', () => {
  const result = createRestaurant({ name: 'Restaurant D', code: 'RD' });
  assert.strictEqual(result.status, 200);
  secondId = result.body.id;
  assert.strictEqual(listRestaurants().length, 2);
});

test('editing requires a non-empty name', () => {
  const result = updateRestaurant(secondId, { name: '   ', active: true });
  assert.strictEqual(result.status, 400);
  const row = db.prepare(`SELECT name FROM restaurants WHERE id = ?`).get(secondId);
  assert.strictEqual(row.name, 'Restaurant D', 'the bad edit must not have touched the row');
});

test('editing updates name and active, but leaves code untouched (not part of the edit shape)', () => {
  const result = updateRestaurant(secondId, { name: 'Restaurant D Renamed', active: false });
  assert.strictEqual(result.status, 200);
  const row = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(secondId);
  assert.strictEqual(row.name, 'Restaurant D Renamed');
  assert.strictEqual(row.active, 0);
  assert.strictEqual(row.code, 'RD', 'code is set once at creation and is not part of the PUT body');
});

test('an inactive restaurant still appears in the settings list (unlike the active-only GET /api/restaurants used elsewhere)', () => {
  const rows = listRestaurants();
  assert.strictEqual(rows.length, 2, 'both rows, active and inactive, must still be listed here');
  const renamed = rows.find(r => r.id === secondId);
  assert.strictEqual(renamed.active, 0);
});

test('re-activating via the same PUT works (active is just a normal field, not a one-way flag)', () => {
  updateRestaurant(secondId, { name: 'Restaurant D Renamed', active: true });
  const row = db.prepare(`SELECT active FROM restaurants WHERE id = ?`).get(secondId);
  assert.strictEqual(row.active, 1);
});

// ---- Commissaries CRUD (step 23b, 2026-08-31) - exact mirror of
// Restaurants above, see settings.js's own comment for the reasoning.

console.log('\nSettings Route Tests (Commissaries CRUD)\n');

function listCommissaries() {
  return db.prepare(`SELECT id, name, code, active FROM commissaries ORDER BY name`).all();
}

function createCommissary({ name, code }) {
  if (!name || !code) {
    return { status: 400, body: { error: 'name and code are required' } };
  }
  try {
    const result = db.prepare(
      `INSERT INTO commissaries (name, code) VALUES (?, ?)`
    ).run(name, code.toUpperCase());
    return { status: 200, body: { ok: true, id: Number(result.lastInsertRowid) } };
  } catch (err) {
    return { status: 400, body: { error: err.message.includes('UNIQUE') ? 'That commissary code already exists.' : err.message } };
  }
}

function updateCommissary(id, { name, active }) {
  if (!name || !name.trim()) {
    return { status: 400, body: { error: 'name is required' } };
  }
  db.prepare(
    `UPDATE commissaries SET name = ?, active = ? WHERE id = ?`
  ).run(name.trim(), active ? 1 : 0, id);
  return { status: 200, body: { ok: true } };
}

test('a fresh commissaries list is empty', () => {
  assert.deepStrictEqual(listCommissaries(), []);
});

test('creating a commissary requires both name and code', () => {
  assert.strictEqual(createCommissary({ name: '', code: 'COM-A' }).status, 400);
  assert.strictEqual(createCommissary({ name: 'Commissary A', code: '' }).status, 400);
});

let commissaryAId;
test('creating a commissary with name and code succeeds, code uppercased, active defaults to 1', () => {
  const result = createCommissary({ name: 'Commissary A', code: 'com-a' });
  assert.strictEqual(result.status, 200);
  commissaryAId = result.body.id;
  const row = db.prepare(`SELECT * FROM commissaries WHERE id = ?`).get(commissaryAId);
  assert.strictEqual(row.code, 'COM-A');
  assert.strictEqual(row.active, 1);
});

test('a duplicate commissary code is rejected with a friendly error', () => {
  const result = createCommissary({ name: 'Commissary A Duplicate', code: 'COM-A' });
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.body.error, 'That commissary code already exists.');
});

test('editing a commissary updates name/active but leaves code untouched', () => {
  const result = updateCommissary(commissaryAId, { name: 'Commissary A Renamed', active: false });
  assert.strictEqual(result.status, 200);
  const row = db.prepare(`SELECT * FROM commissaries WHERE id = ?`).get(commissaryAId);
  assert.strictEqual(row.name, 'Commissary A Renamed');
  assert.strictEqual(row.active, 0);
  assert.strictEqual(row.code, 'COM-A');
});

test('an inactive commissary still appears in the settings list', () => {
  const rows = listCommissaries();
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].active, 0);
});

// reactivate for the fixtures the commissary-meats section below needs
updateCommissary(commissaryAId, { name: 'Commissary A', active: true });

// ---- Meat Types CRUD (step 23b, 2026-08-31) - exact mirror of
// Adjustment Types, see settings.js's own comment for the reasoning.

console.log('\nSettings Route Tests (Meat Types CRUD)\n');

function listMeatTypes() {
  return db.prepare(`SELECT id, name, active FROM meat_types ORDER BY name`).all();
}

function createMeatType({ name }) {
  if (!name || !name.trim()) {
    return { status: 400, body: { error: 'name is required' } };
  }
  try {
    const result = db.prepare(`INSERT INTO meat_types (name) VALUES (?)`).run(name.trim());
    return { status: 200, body: { ok: true, id: Number(result.lastInsertRowid) } };
  } catch (err) {
    return { status: 400, body: { error: err.message.includes('UNIQUE') ? 'That meat type name already exists.' : err.message } };
  }
}

function updateMeatType(id, { name, active }) {
  if (!name || !name.trim()) {
    return { status: 400, body: { error: 'name is required' } };
  }
  db.prepare(`UPDATE meat_types SET name = ?, active = ? WHERE id = ?`).run(name.trim(), active ? 1 : 0, id);
  return { status: 200, body: { ok: true } };
}

test('a fresh meat types list is empty', () => {
  assert.deepStrictEqual(listMeatTypes(), []);
});

test('creating a meat type requires a name', () => {
  assert.strictEqual(createMeatType({ name: '' }).status, 400);
});

let jowlTypeId;
test('creating a meat type with a name succeeds, active defaults to 1', () => {
  const result = createMeatType({ name: 'Jowl' });
  assert.strictEqual(result.status, 200);
  jowlTypeId = result.body.id;
  const row = db.prepare(`SELECT * FROM meat_types WHERE id = ?`).get(jowlTypeId);
  assert.strictEqual(row.name, 'Jowl');
  assert.strictEqual(row.active, 1);
});

test('a meat type name is NOT required to be unique at the schema level, but this endpoint has no duplicate check either - matches Adjustment Types having a real UNIQUE constraint while meat_types does not', () => {
  // meat_types has no UNIQUE(name) in schema.sql (unlike adjustment_types) -
  // two commissaries could plausibly want independently-created rows that
  // happen to share a name before an admin realizes they should be merged.
  // Confirming this is the real, current schema behavior, not assumed.
  const result = createMeatType({ name: 'Jowl' });
  assert.strictEqual(result.status, 200, 'no UNIQUE constraint on meat_types.name - a duplicate name is currently allowed');
});

test('deactivating a meat type via PUT works', () => {
  const result = updateMeatType(jowlTypeId, { name: 'Jowl', active: false });
  assert.strictEqual(result.status, 200);
  const row = db.prepare(`SELECT active FROM meat_types WHERE id = ?`).get(jowlTypeId);
  assert.strictEqual(row.active, 0);
});

// reactivate for the commissary-meats section below
updateMeatType(jowlTypeId, { name: 'Jowl', active: true });

// ---- Commissary Meats CRUD (step 23b, 2026-08-31) - mirrors Meats
// above but scoped by commissary_id, see settings.js's own comment.

console.log('\nSettings Route Tests (Commissary Meats CRUD)\n');

function listCommissaryMeats(commissaryId) {
  if (!commissaryId) return { status: 400, body: { error: 'commissary_id required' } };
  const rows = db.prepare(
    `SELECT id, code, name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id, active, recount_required
     FROM commissary_meats WHERE commissary_id = ? ORDER BY code`
  ).all(commissaryId);
  return { status: 200, body: rows };
}

function createCommissaryMeat({ commissary_id, code, name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id }) {
  if (!commissary_id || !code || !name || !unit
      || allowed_leeway_pct === undefined || allowed_leeway_pct === null || allowed_leeway_pct === '') {
    return { status: 400, body: { error: 'commissary_id, code, name, unit, and allowed_leeway_pct are required' } };
  }
  if (!['kg', 'unit'].includes(unit)) {
    return { status: 400, body: { error: 'unit must be "kg" or "unit"' } };
  }
  try {
    const result = db.prepare(
      `INSERT INTO commissary_meats (commissary_id, code, name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(commissary_id, code.toUpperCase(), name, unit, Number(allowed_leeway_pct), cost_per_unit || null, meat_type_id || null);
    return { status: 200, body: { ok: true, id: Number(result.lastInsertRowid) } };
  } catch (err) {
    return { status: 400, body: { error: err.message.includes('UNIQUE') ? 'That code already exists for this commissary.' : err.message } };
  }
}

// Mirrors settings.js's toFlagOrNull (step 26a-ii).
function toFlagOrNull(value) {
  if (value === undefined || value === null) return null;
  return value ? 1 : 0;
}

function updateCommissaryMeat(id, { name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id, active, recount_required }) {
  db.prepare(
    `UPDATE commissary_meats
     SET name = ?, unit = ?, allowed_leeway_pct = ?, cost_per_unit = ?, meat_type_id = ?, active = ?,
         recount_required = COALESCE(?, recount_required)
     WHERE id = ?`
  ).run(name, unit, Number(allowed_leeway_pct), cost_per_unit || null, meat_type_id || null, active ? 1 : 0, toFlagOrNull(recount_required), id);
  return { status: 200, body: { ok: true } };
}

test('listing commissary meats requires commissary_id', () => {
  assert.strictEqual(listCommissaryMeats(null).status, 400);
});

test('a fresh commissary meats list for Commissary A is empty', () => {
  assert.deepStrictEqual(listCommissaryMeats(commissaryAId).body, []);
});

test('creating a commissary meat requires code, name, unit, and allowed_leeway_pct', () => {
  assert.strictEqual(createCommissaryMeat({ commissary_id: commissaryAId, name: 'Jowl', unit: 'kg' }).status, 400);
});

test('creating a commissary meat with an invalid unit is rejected', () => {
  const result = createCommissaryMeat({ commissary_id: commissaryAId, code: 'M05', name: 'Jowl', unit: 'lbs', allowed_leeway_pct: 0.2 });
  assert.strictEqual(result.status, 400);
});

let jowlMeatId;
test('a valid commissary meat is created, tagged with a meat_type_id', () => {
  const result = createCommissaryMeat({
    commissary_id: commissaryAId, code: 'm05', name: 'Jowl', unit: 'kg',
    allowed_leeway_pct: 0.2, meat_type_id: jowlTypeId
  });
  assert.strictEqual(result.status, 200);
  jowlMeatId = result.body.id;
  const row = db.prepare(`SELECT * FROM commissary_meats WHERE id = ?`).get(jowlMeatId);
  assert.strictEqual(row.code, 'M05', 'code should be uppercased, same convention as meats/dishes/restaurants');
  assert.strictEqual(row.commissary_id, commissaryAId);
  assert.strictEqual(row.meat_type_id, jowlTypeId);
  assert.strictEqual(row.active, 1);
});

test('the new commissary meat shows up in the Commissary A list', () => {
  const rows = listCommissaryMeats(commissaryAId).body;
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].code, 'M05');
});

test('a duplicate code under the SAME commissary is rejected', () => {
  const result = createCommissaryMeat({ commissary_id: commissaryAId, code: 'M05', name: 'Dup', unit: 'kg', allowed_leeway_pct: 0.1 });
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.body.error, 'That code already exists for this commissary.');
});

test('the SAME code under a DIFFERENT commissary is allowed - codes are unique per commissary, not globally', () => {
  const commissaryB = createCommissary({ name: 'Commissary B', code: 'COM-B' });
  const result = createCommissaryMeat({ commissary_id: commissaryB.body.id, code: 'M05', name: 'Jowl (Commissary B)', unit: 'kg', allowed_leeway_pct: 0.2 });
  assert.strictEqual(result.status, 200);
  assert.strictEqual(listCommissaryMeats(commissaryB.body.id).body.length, 1);
  assert.strictEqual(listCommissaryMeats(commissaryAId).body.length, 1, 'Commissary A\'s own list is unaffected');
});

test('editing a commissary meat updates its fields including meat_type_id, but not code/commissary_id', () => {
  const result = updateCommissaryMeat(jowlMeatId, {
    name: 'Jowl Renamed', unit: 'kg', allowed_leeway_pct: 0.25, cost_per_unit: 10, meat_type_id: null, active: true
  });
  assert.strictEqual(result.status, 200);
  const row = db.prepare(`SELECT * FROM commissary_meats WHERE id = ?`).get(jowlMeatId);
  assert.strictEqual(row.name, 'Jowl Renamed');
  assert.strictEqual(row.allowed_leeway_pct, 0.25);
  assert.strictEqual(row.cost_per_unit, 10);
  assert.strictEqual(row.meat_type_id, null, 'meat_type_id is editable - can be untagged again');
  assert.strictEqual(row.code, 'M05', 'code is set once at creation, not part of the PUT body');
  assert.strictEqual(row.commissary_id, commissaryAId, 'commissary_id is not part of the PUT body');
});

test('deactivating a commissary meat via PUT still leaves it listed (inactive included, same as Meats)', () => {
  updateCommissaryMeat(jowlMeatId, { name: 'Jowl Renamed', unit: 'kg', allowed_leeway_pct: 0.25, active: false });
  const rows = listCommissaryMeats(commissaryAId).body;
  const row = rows.find(r => r.id === jowlMeatId);
  assert.ok(row, 'inactive rows must still appear in the admin list');
  assert.strictEqual(row.active, 0);
});

console.log('\nSettings Route Tests (26a-ii: Recount at month start)\n');

// Mirrors PUT /settings/meats/:id (step 26a-ii shape).
function updateMeat(id, { name, unit, cost_per_unit, active, recount_required }) {
  db.prepare(
    `UPDATE meats SET name = ?, unit = ?, cost_per_unit = ?, active = ?, recount_required = COALESCE(?, recount_required) WHERE id = ?`
  ).run(name, unit, cost_per_unit || null, active ? 1 : 0, toFlagOrNull(recount_required), id);
  return { status: 200, body: { ok: true } };
}

test('a new commissary meat defaults to recount_required = 0, and the list returns the flag', () => {
  const created = createCommissaryMeat({ commissary_id: commissaryAId, code: 'RC1', name: 'Recount Meat', unit: 'kg', allowed_leeway_pct: 0.1 });
  const row = listCommissaryMeats(commissaryAId).body.find(m => m.id === created.body.id);
  assert.strictEqual(row.recount_required, 0);
});

test('ticking Recount at month start sets the flag; a PUT that omits the field keeps it; unticking clears it', () => {
  const id = listCommissaryMeats(commissaryAId).body.find(m => m.code === 'RC1').id;
  const base = { name: 'Recount Meat', unit: 'kg', allowed_leeway_pct: 0.1, active: true };
  const flag = () => db.prepare('SELECT recount_required FROM commissary_meats WHERE id = ?').get(id).recount_required;
  updateCommissaryMeat(id, { ...base, recount_required: true });
  assert.strictEqual(flag(), 1);
  updateCommissaryMeat(id, base);
  assert.strictEqual(flag(), 1, 'an older caller without the field must not clear it');
  updateCommissaryMeat(id, { ...base, recount_required: false });
  assert.strictEqual(flag(), 0);
});

test('restaurant meats: the same default / set / keep-when-omitted / clear behaviour', () => {
  const restaurantId = db.prepare('SELECT id FROM restaurants LIMIT 1').get().id;
  db.prepare(`INSERT INTO meats (restaurant_id, meat_code, name, unit) VALUES (?, 'RCM', 'Recount Rest Meat', 'kg')`).run(restaurantId);
  const id = db.prepare(`SELECT id FROM meats WHERE meat_code = 'RCM'`).get().id;
  const flag = () => db.prepare('SELECT recount_required FROM meats WHERE id = ?').get(id).recount_required;
  assert.strictEqual(flag(), 0);
  const base = { name: 'Recount Rest Meat', unit: 'kg', active: true };
  updateMeat(id, { ...base, recount_required: true });
  assert.strictEqual(flag(), 1);
  updateMeat(id, base);
  assert.strictEqual(flag(), 1);
  updateMeat(id, { ...base, recount_required: false });
  assert.strictEqual(flag(), 0);
});

// ---------- Step settings-guard (ADR-042): writes need an admin ----------
// The real settings router and currentUser over HTTP on an ephemeral port,
// against a throwaway DB file (DB_PATH set before the connection opens) - the
// same harness as auth.test.js. The mirror tests above need no login: they
// call SQL directly, not the HTTP layer.
console.log('\nSettings Route Tests (settings-guard)\n');

const os = require('os');
const express = require('express');
const GUARD_DB = path.join(os.tmpdir(), `settings-guard-test-${process.pid}.db`);
process.env.DB_PATH = GUARD_DB;
const liveDb = require('../db/connection.js');
const { currentUser, cookieFor } = require('./auth.js');
const settingsRouter = require('./settings.js');

const roleUser = (name, flags) => {
  const role = Number(liveDb.prepare(
    'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)'
  ).run(name, ...flags).lastInsertRowid);
  return Number(liveDb.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(`U ${name}`, role).lastInsertRowid);
};
// Flags as seed.js gives each role: can_enter_counts, can_finalize, can_admin, read_only.
const users = {
  'super-admin': roleUser('super-admin', [1, 1, 1, 0]),
  admin: roleUser('admin', [1, 1, 1, 0]),
  management: roleUser('management', [0, 0, 0, 1]),
  'head-chef': roleUser('head-chef', [1, 1, 0, 0]),
  checker: roleUser('checker', [1, 0, 0, 0]),
};

const app = express();
app.use(express.json());
app.use('/api', currentUser);
app.use('/api', settingsRouter);
// Stands in for the routers mounted after settings: reached only if the guard lets it through.
app.post('/api/stock-receipts', (req, res) => res.json({ ok: true }));

let base;
const call = (method, url, as, body = {}) => fetch(base + url, {
  method,
  headers: { 'Content-Type': 'application/json', ...(as ? { Cookie: cookieFor(users[as]) } : {}) },
  body: method === 'GET' ? undefined : JSON.stringify(body),
});

// One write per Settings resource (ids need not exist: the guard runs first).
const WRITES = [
  ['POST', '/api/settings/restaurants'], ['PUT', '/api/settings/commissaries/1'],
  ['POST', '/api/settings/meat-types'], ['POST', '/api/settings/commissary-meats'],
  ['POST', '/api/settings/meats'], ['POST', '/api/settings/dishes'],
  ['POST', '/api/settings/recipes'], ['DELETE', '/api/settings/recipes/1'],
  ['PUT', '/api/settings/adjustment-types/1'], ['POST', '/api/settings/locations'],
  ['POST', '/api/settings/staff-meal-slots'], ['PUT', '/api/settings/staff-meal-slots/1'],
  ['POST', '/api/settings/staff-rice-rates'],
];
const READS = ['restaurants', 'commissaries', 'meat-types', 'commissary-meats?commissary_id=1',
  'meats?restaurant_id=1', 'dishes?restaurant_id=1', 'recipes?restaurant_id=1', 'adjustment-types',
  'locations', 'staff-meal-slots?site=RA', 'staff-rice-rates'].map(r => `/api/settings/${r}`);

const httpTests = [];
const httpTest = (name, fn) => httpTests.push({ name, fn });

httpTest('logged out: every Settings write -> 401 "Log in first"', async () => {
  for (const [m, url] of WRITES) {
    const res = await call(m, url, null);
    assert.strictEqual(res.status, 401, `${m} ${url}`);
    assert.deepStrictEqual(await res.json(), { error: 'Log in first' });
  }
});

httpTest('checker, head-chef and management: every Settings write -> 403', async () => {
  for (const as of ['checker', 'head-chef', 'management']) {
    for (const [m, url] of WRITES) {
      const res = await call(m, url, as);
      assert.strictEqual(res.status, 403, `${as} ${m} ${url}`);
      assert.deepStrictEqual(await res.json(), { error: 'Only an admin can change settings' });
    }
  }
});

httpTest('admin and super-admin pass the guard and the write lands', async () => {
  for (const as of ['admin', 'super-admin']) {
    for (const [m, url] of WRITES) {
      const res = await call(m, url, as);
      assert.ok(![401, 403].includes(res.status), `${as} ${m} ${url} got ${res.status}`);
    }
    const code = as === 'admin' ? 'GA' : 'GS';
    const res = await call('POST', '/api/settings/restaurants', as, { name: `Guard ${code}`, code });
    assert.strictEqual(res.status, 200, as);
  }
  assert.strictEqual(liveDb.prepare(`SELECT COUNT(*) AS n FROM restaurants WHERE code IN ('GA', 'GS')`).get().n, 2);
});

httpTest('logged out: every Settings GET still answers 200', async () => {
  for (const url of READS) assert.strictEqual((await call('GET', url, null)).status, 200, url);
});

httpTest('a write outside Settings (POST /stock-receipts) is not caught by the guard', async () => {
  assert.strictEqual((await call('POST', '/api/stock-receipts', null)).status, 200);
});

// ---------- Step cost-guard (ADR-060, ADR-100): money fields need see_costs ----------
// The defaults as the server applies them (head-chef, supervisor and
// management get see_costs; admin has it through admin), one restaurant and
// one commissary the non-admins belong to, and one row of each kind.
const { ensureRoleDefaults } = require('../db/permissions.js');
ensureRoleDefaults(liveDb);
users.supervisor = Number(liveDb.prepare(
  "INSERT INTO users (name, default_role_id) VALUES ('U supervisor', (SELECT id FROM roles WHERE name = 'supervisor'))"
).run().lastInsertRowid);
const costRestaurant = Number(liveDb.prepare("INSERT INTO restaurants (name, code) VALUES ('Cost R', 'CR')").run().lastInsertRowid);
const otherRestaurant = Number(liveDb.prepare("INSERT INTO restaurants (name, code) VALUES ('Other R', 'CX')").run().lastInsertRowid);
const costCommissary = Number(liveDb.prepare("INSERT INTO commissaries (name, code) VALUES ('Cost C', 'CC')").run().lastInsertRowid);
for (const as of ['head-chef', 'checker', 'supervisor']) {
  for (const code of ['CR', 'CC']) liveDb.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(users[as], code);
}
const meatTypeId = Number(liveDb.prepare("INSERT INTO meat_types (name) VALUES ('Cost type')").run().lastInsertRowid);
const costMeat = Number(liveDb.prepare(
  "INSERT INTO meats (restaurant_id, meat_code, name, unit, cost_per_unit) VALUES (?, 'CM1', 'Cost meat', 'kg', 120)"
).run(costRestaurant).lastInsertRowid);
liveDb.prepare("INSERT INTO meats (restaurant_id, meat_code, name, unit, cost_per_unit) VALUES (?, 'CX1', 'Other meat', 'kg', 99)").run(otherRestaurant);
const costDish = Number(liveDb.prepare(
  "INSERT INTO dishes (restaurant_id, dish_code, name, prep_type, cost_per_portion) VALUES (?, 'CD1', 'Cost dish', 'DIRECT', 80)"
).run(costRestaurant).lastInsertRowid);
const costCmeat = Number(liveDb.prepare(
  `INSERT INTO commissary_meats (commissary_id, code, name, unit, allowed_leeway_pct, cost_per_unit, meat_type_id)
   VALUES (?, 'CCM1', 'Cost jowl', 'kg', 5, 210, ?)`
).run(costCommissary, meatTypeId).lastInsertRowid);
const costSlot = Number(liveDb.prepare(
  "INSERT INTO staff_meal_slots (site_code, name, sort_order, fixed_budget, per_head_rate) VALUES ('CR', 'Lunch', 1, 900, 60)"
).run().lastInsertRowid);
liveDb.prepare("INSERT INTO staff_rice_rates (effective_from, cups_per_head, grams_per_cup, price_per_kg) VALUES ('2026-01-01', 1, 180, 55)").run();

const COST_READS = [
  [`/api/settings/meats?restaurant_id=${costRestaurant}`, 'cost_per_unit'],
  [`/api/settings/dishes?restaurant_id=${costRestaurant}`, 'cost_per_portion'],
  [`/api/settings/commissary-meats?commissary_id=${costCommissary}`, 'cost_per_unit'],
  ['/api/settings/staff-meal-slots?site=CR', 'fixed_budget'],
  ['/api/settings/staff-meal-slots?site=CR', 'per_head_rate'],
  ['/api/settings/staff-rice-rates', 'price_per_kg'],
];
const MONEY = ['cost_per_unit', 'cost_per_portion', 'price_per_kg', 'fixed_budget', 'per_head_rate'];
const getJson = async (url, as) => {
  const res = await call('GET', url, as);
  assert.strictEqual(res.status, 200, `${as} ${url}`);
  return res.json();
};

httpTest('cost-guard: logged out and a checker get no money field on any of the five reads; leeway stays', async () => {
  for (const as of [null, 'checker']) {
    for (const [url] of COST_READS) {
      const rows = await getJson(url, as);
      assert.ok(rows.length > 0, `${as} ${url} has rows`);
      for (const row of rows) {
        for (const key of MONEY) assert.ok(!(key in row), `${as || 'logged out'} ${url} has ${key}`);
      }
    }
    const [cmeat] = await getJson(`/api/settings/commissary-meats?commissary_id=${costCommissary}`, as);
    assert.strictEqual(cmeat.allowed_leeway_pct, 5, 'leeway is not money');
    assert.strictEqual(cmeat.name, 'Cost jowl');
  }
});

httpTest('cost-guard: head-chef, supervisor, management, admin and super-admin get every money field', async () => {
  for (const as of ['head-chef', 'supervisor', 'management', 'admin', 'super-admin']) {
    for (const [url, key] of COST_READS) {
      const rows = await getJson(url, as);
      assert.ok(rows.some(row => row[key] !== undefined && row[key] !== null), `${as} ${url} lacks ${key}`);
    }
    const [cmeat] = await getJson(`/api/settings/commissary-meats?commissary_id=${costCommissary}`, as);
    assert.strictEqual(cmeat.allowed_leeway_pct, 5);
  }
});

httpTest("cost-guard: costs follow the row's site - a head chef sees none at a restaurant they do not belong to", async () => {
  const [meat] = await getJson(`/api/settings/meats?restaurant_id=${otherRestaurant}`, 'head-chef');
  assert.strictEqual(meat.name, 'Other meat');
  assert.ok(!('cost_per_unit' in meat));
  const [same] = await getJson(`/api/settings/meats?restaurant_id=${otherRestaurant}`, 'admin');
  assert.strictEqual(same.cost_per_unit, 99);
});

const stored = (table, id) => ({ ...liveDb.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) });
const put = async (url, body) => {
  const res = await call('PUT', url, 'admin', body);
  assert.strictEqual(res.status, 200, `${url} ${res.status}`);
};

httpTest("cost-guard: a save without the cost, meat type or active key keeps each; cost null or meat type '' clears it", async () => {
  await put(`/api/settings/meats/${costMeat}`, { name: 'Cost meat 2', unit: 'kg' });
  let meat = stored('meats', costMeat);
  assert.deepStrictEqual([meat.name, meat.cost_per_unit, meat.active], ['Cost meat 2', 120, 1]);
  await put(`/api/settings/meats/${costMeat}`, { name: 'Cost meat 2', unit: 'kg', cost_per_unit: null, active: false });
  meat = stored('meats', costMeat);
  assert.deepStrictEqual([meat.cost_per_unit, meat.active], [null, 0]);

  await put(`/api/settings/dishes/${costDish}`, { name: 'Cost dish 2', prep_type: 'DIRECT' });
  let dish = stored('dishes', costDish);
  assert.deepStrictEqual([dish.name, dish.cost_per_portion, dish.active], ['Cost dish 2', 80, 1]);
  await put(`/api/settings/dishes/${costDish}`, { name: 'Cost dish 2', prep_type: 'DIRECT', cost_per_portion: null });
  dish = stored('dishes', costDish);
  assert.deepStrictEqual([dish.cost_per_portion, dish.active], [null, 1]);

  await put(`/api/settings/commissary-meats/${costCmeat}`, { name: 'Cost jowl', unit: 'kg', allowed_leeway_pct: 6 });
  let cmeat = stored('commissary_meats', costCmeat);
  assert.deepStrictEqual([cmeat.allowed_leeway_pct, cmeat.cost_per_unit, cmeat.meat_type_id, cmeat.active], [6, 210, meatTypeId, 1]);
  await put(`/api/settings/commissary-meats/${costCmeat}`, { name: 'Cost jowl', unit: 'kg', allowed_leeway_pct: 6, cost_per_unit: null, meat_type_id: '' });
  cmeat = stored('commissary_meats', costCmeat);
  assert.deepStrictEqual([cmeat.cost_per_unit, cmeat.meat_type_id, cmeat.active], [null, null, 1]);
});

httpTest('cost-guard: a meal slot save without its budget and rate keeps both', async () => {
  await put(`/api/settings/staff-meal-slots/${costSlot}`, { name: 'Lunch', sort_order: 2, active: true });
  const slot = stored('staff_meal_slots', costSlot);
  assert.deepStrictEqual([slot.sort_order, slot.fixed_budget, slot.per_head_rate], [2, 900, 60]);
});

// ---------- Step shipments-error (ADR-100): a partial edit is kept or refused, never a 500 ----------
const putAs = (url, body) => call('PUT', url, 'admin', body);
const refused = async (url, body, message) => {
  const res = await putAs(url, body);
  assert.strictEqual(res.status, 400, `${url} ${JSON.stringify(body)} got ${res.status}`);
  assert.deepStrictEqual(await res.json(), { error: message }, url);
};

httpTest('shipments-error: a PUT with only the cost keeps name, unit and leeway (200) on all three edits', async () => {
  const before = {
    meats: stored('meats', costMeat), dishes: stored('dishes', costDish),
    commissary_meats: stored('commissary_meats', costCmeat),
  };
  let res = await putAs(`/api/settings/meats/${costMeat}`, { cost_per_unit: 130 });
  assert.strictEqual(res.status, 200);
  const meat = stored('meats', costMeat);
  assert.deepStrictEqual([meat.name, meat.unit, meat.cost_per_unit], [before.meats.name, before.meats.unit, 130]);

  res = await putAs(`/api/settings/dishes/${costDish}`, { cost_per_portion: 85 });
  assert.strictEqual(res.status, 200);
  const dish = stored('dishes', costDish);
  assert.deepStrictEqual([dish.name, dish.prep_type, dish.cost_per_portion], [before.dishes.name, before.dishes.prep_type, 85]);

  res = await putAs(`/api/settings/commissary-meats/${costCmeat}`, { cost_per_unit: 220 });
  assert.strictEqual(res.status, 200);
  const cmeat = stored('commissary_meats', costCmeat);
  const was = before.commissary_meats;
  assert.deepStrictEqual([cmeat.name, cmeat.unit, cmeat.allowed_leeway_pct, cmeat.cost_per_unit],
    [was.name, was.unit, was.allowed_leeway_pct, 220]);
});

httpTest('shipments-error: a blank name -> 400 on all three edits, and nothing changes', async () => {
  for (const [url, table, id] of [
    [`/api/settings/meats/${costMeat}`, 'meats', costMeat],
    [`/api/settings/dishes/${costDish}`, 'dishes', costDish],
    [`/api/settings/commissary-meats/${costCmeat}`, 'commissary_meats', costCmeat],
  ]) {
    const before = stored(table, id);
    await refused(url, { name: '   ', cost_per_unit: 1, cost_per_portion: 1 }, 'Name cannot be blank.');
    await refused(url, { name: null }, 'Name cannot be blank.');
    assert.deepStrictEqual(stored(table, id), before, table);
  }
});

httpTest('shipments-error: a blank or unknown unit -> 400 on the two meat edits', async () => {
  for (const url of [`/api/settings/meats/${costMeat}`, `/api/settings/commissary-meats/${costCmeat}`]) {
    await refused(url, { unit: '' }, 'Unit cannot be blank.');
    await refused(url, { unit: 'lbs' }, 'Unit must be "kg" or "unit".');
  }
  await refused(`/api/settings/dishes/${costDish}`, { prep_type: 'FRIED' }, 'Prep type must be DIRECT or BATCH_PREPPED.');
});

httpTest('shipments-error: leeway "abc", blank or below 0 -> 400; "7" and 0 are saved', async () => {
  const url = `/api/settings/commissary-meats/${costCmeat}`;
  for (const bad of ['abc', '', -1, null]) {
    await refused(url, { allowed_leeway_pct: bad }, 'Leeway must be a number, 0 or more.');
  }
  assert.strictEqual((await putAs(url, { allowed_leeway_pct: '7' })).status, 200);
  assert.strictEqual(stored('commissary_meats', costCmeat).allowed_leeway_pct, 7);
  assert.strictEqual((await putAs(url, { allowed_leeway_pct: 0 })).status, 200);
  assert.strictEqual(stored('commissary_meats', costCmeat).allowed_leeway_pct, 0);
});

httpTest('shipments-error: the Settings page\'s full save still lands on all three', async () => {
  await put(`/api/settings/meats/${costMeat}`, { name: 'Full meat', unit: 'unit', recount_required: false, active: true });
  assert.deepStrictEqual([stored('meats', costMeat).name, stored('meats', costMeat).unit], ['Full meat', 'unit']);
  await put(`/api/settings/dishes/${costDish}`, { name: 'Full dish', prep_type: 'BATCH_PREPPED', active: true });
  assert.deepStrictEqual([stored('dishes', costDish).name, stored('dishes', costDish).prep_type], ['Full dish', 'BATCH_PREPPED']);
  await put(`/api/settings/commissary-meats/${costCmeat}`,
    { name: 'Full jowl', unit: 'kg', allowed_leeway_pct: '5', meat_type_id: null, recount_required: false, active: true });
  const cmeat = stored('commissary_meats', costCmeat);
  assert.deepStrictEqual([cmeat.name, cmeat.unit, cmeat.allowed_leeway_pct], ['Full jowl', 'kg', 5]);
});

// ---------- Step recipe-change-day: a change counts the whole day it is made, once ----------
const { mock } = require('node:test');
const { getUsage, addDays } = require('../engines/auditEngine.js');
const { businessDate } = require('../businessDay.js');

const RECIPES = '/api/settings/recipes';
const TODAY = businessDate(new Date());
const YESTERDAY = addDays(TODAY, -1);
let recipeCode = 0;
const recipeMeat = name => Number(liveDb.prepare("INSERT INTO meats (restaurant_id, meat_code, name, unit) VALUES (?, ?, ?, 'kg')")
  .run(costRestaurant, `RM${++recipeCode}`, name).lastInsertRowid);
// A dish that sold 10 on each day, with one line made long ago.
const recipeDish = (name, meatId, quantity) => {
  const dish = Number(liveDb.prepare("INSERT INTO dishes (restaurant_id, dish_code, name, prep_type) VALUES (?, ?, ?, 'BATCH_PREPPED')")
    .run(costRestaurant, `RD${++recipeCode}`, name).lastInsertRowid);
  for (const day of [addDays(YESTERDAY, -1), YESTERDAY, TODAY]) {
    liveDb.prepare('INSERT INTO prepped (restaurant_id, dish_id, business_date, portions_produced) VALUES (?, ?, ?, 10)').run(costRestaurant, dish, day);
  }
  const line = meatId === undefined ? null : Number(liveDb.prepare("INSERT INTO recipe_bom (dish_id, meat_id, quantity, effective_from) VALUES (?, ?, ?, '2026-01-01')")
    .run(dish, meatId, quantity).lastInsertRowid);
  return { dish, line };
};
const usage = (meatId, day) => Math.round(getUsage(liveDb, costRestaurant, meatId, day) * 1000) / 1000;
const lines = dish => liveDb.prepare('SELECT id, meat_id, quantity, effective_from, effective_until FROM recipe_bom WHERE dish_id = ? ORDER BY id').all(dish).map(r => ({ ...r }));
const recipe = async (method, url, body) => {
  const res = await call(method, url, 'admin', body);
  return { status: res.status, body: res.status === 500 ? null : await res.json() };
};
const CHANGED = { status: 409, body: { error: 'This recipe line was changed already - reload Settings.' } };

httpTest('recipe-change-day: an edit today counts one line today (the new amount), the old amount yesterday', async () => {
  const beef = recipeMeat('Edit beef');
  const { dish, line } = recipeDish('Edit dish', beef, 0.2);
  assert.deepStrictEqual([usage(beef, YESTERDAY), usage(beef, TODAY)], [2, 2]);
  // The page sends the box's value as text.
  const { status, body } = await recipe('PUT', `${RECIPES}/${line}`, { quantity: '0.3' });
  assert.strictEqual(status, 200);
  assert.deepStrictEqual([usage(beef, YESTERDAY), usage(beef, TODAY)], [2, 3]);
  assert.deepStrictEqual(lines(dish), [
    { id: line, meat_id: beef, quantity: 0.2, effective_from: '2026-01-01', effective_until: YESTERDAY },
    { id: body.id, meat_id: beef, quantity: 0.3, effective_from: TODAY, effective_until: null },
  ]);
  // A second edit the same day: still one line today.
  await recipe('PUT', `${RECIPES}/${body.id}`, { quantity: 0.4 });
  assert.deepStrictEqual([usage(beef, YESTERDAY), usage(beef, TODAY)], [2, 4]);
  const shown = await getJson(`${RECIPES}?restaurant_id=${costRestaurant}`, 'admin');
  assert.deepStrictEqual(shown.filter(r => r.dish_id === dish).map(r => r.quantity), [0.4], 'Settings lists only the open line');
});

httpTest('recipe-change-day: a removed line counts yesterday, not today; with an add for another meat only the new one counts', async () => {
  const old = recipeMeat('Swap old');
  const fresh = recipeMeat('Swap new');
  const { dish, line } = recipeDish('Swap dish', old, 0.2);
  assert.deepStrictEqual(await recipe('DELETE', `${RECIPES}/${line}`), { status: 200, body: { ok: true } });
  assert.deepStrictEqual([usage(old, YESTERDAY), usage(old, TODAY)], [2, 0]);
  assert.strictEqual((await recipe('POST', RECIPES, { dish_id: String(dish), meat_id: String(fresh), quantity: '0.3' })).status, 200);
  assert.deepStrictEqual([usage(old, TODAY), usage(fresh, YESTERDAY), usage(fresh, TODAY)], [0, 0, 3]);
});

httpTest('recipe-change-day: a line added and removed the same day never counts, and can be added again', async () => {
  const beef = recipeMeat('Mistake beef');
  const { dish } = recipeDish('Mistake dish');
  const added = await recipe('POST', RECIPES, { dish_id: dish, meat_id: beef, quantity: 5 });
  assert.strictEqual(usage(beef, TODAY), 50);
  await recipe('DELETE', `${RECIPES}/${added.body.id}`);
  assert.deepStrictEqual([YESTERDAY, TODAY, addDays(TODAY, 1)].map(day => usage(beef, day)), [0, 0, 0]);
  assert.strictEqual((await recipe('POST', RECIPES, { dish_id: dish, meat_id: beef, quantity: 0.5 })).status, 200);
  assert.strictEqual(usage(beef, TODAY), 5);
});

httpTest('recipe-change-day: a line ended already -> 409 on PUT and DELETE; an open line for the meat -> 409 on POST; unknown -> 404; nothing written', async () => {
  const beef = recipeMeat('Stale beef');
  const { dish, line } = recipeDish('Stale dish', beef, 0.2);
  const open = (await recipe('PUT', `${RECIPES}/${line}`, { quantity: 0.3 })).body.id;
  const before = lines(dish);
  assert.deepStrictEqual(await recipe('PUT', `${RECIPES}/${line}`, { quantity: 0.9 }), CHANGED);
  assert.deepStrictEqual(await recipe('DELETE', `${RECIPES}/${line}`), CHANGED);
  assert.deepStrictEqual(await recipe('POST', RECIPES, { dish_id: String(dish), meat_id: String(beef), quantity: 0.9 }),
    { status: 409, body: { error: 'This dish already has a line for that meat - change that line instead.' } });
  for (const method of ['PUT', 'DELETE']) {
    assert.deepStrictEqual(await recipe(method, `${RECIPES}/999999`, { quantity: 1 }), { status: 404, body: { error: 'Recipe row not found' } });
  }
  assert.deepStrictEqual(lines(dish), before);
  // Removed, the same line cannot be edited back to life.
  await recipe('DELETE', `${RECIPES}/${open}`);
  assert.deepStrictEqual(await recipe('PUT', `${RECIPES}/${open}`, { quantity: 0.9 }), CHANGED);
  assert.ok(lines(dish).every(l => l.effective_until !== null));
});

httpTest('recipe-change-day: an insert that fails leaves the old line open', async () => {
  const beef = recipeMeat('Break beef');
  const { dish, line } = recipeDish('Break dish', beef, 0.2);
  const before = lines(dish);
  liveDb.exec(`CREATE TRIGGER recipe_break BEFORE INSERT ON recipe_bom WHEN NEW.dish_id = ${dish} BEGIN SELECT RAISE(ABORT, 'broken on purpose'); END`);
  try {
    assert.strictEqual((await recipe('PUT', `${RECIPES}/${line}`, { quantity: 0.3 })).status, 500);
  } finally {
    liveDb.exec('DROP TRIGGER recipe_break');
  }
  assert.deepStrictEqual(lines(dish), before);
});

httpTest('recipe-change-day: a change at 2 AM belongs to the night before', async () => {
  const beef = recipeMeat('Night beef');
  const { dish, line } = recipeDish('Night dish', beef, 0.2);
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-20T02:00:00+08:00') });
  try {
    assert.strictEqual((await recipe('PUT', `${RECIPES}/${line}`, { quantity: 0.3 })).status, 200);
  } finally {
    mock.timers.reset();
  }
  assert.deepStrictEqual(lines(dish).map(l => [l.effective_from, l.effective_until]), [['2026-01-01', '2026-12-18'], ['2026-12-19', null]]);
});

const server = app.listen(0, async () => {
  base = `http://localhost:${server.address().port}`;
  for (const { name, fn } of httpTests) {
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
  liveDb.close();
  for (const f of [GUARD_DB, `${GUARD_DB}-wal`, `${GUARD_DB}-shm`]) fs.rmSync(f, { force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});

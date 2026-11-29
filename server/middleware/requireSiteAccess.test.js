// Tests for Step site-filter: requireSiteAccess + canUseSite/siteCodeFor.
// Runs currentUser, the site guard and the real route files over HTTP on an
// ephemeral port, against a throwaway database file in the OS temp dir
// (DB_PATH, set before the connection opens) - never the live inventory.db.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const DB_FILE = path.join(os.tmpdir(), `site-filter-test-${process.pid}.db`);
process.env.DB_PATH = DB_FILE;
const db = require('../db/connection.js');
const { currentUser, cookieFor } = require('../routes/auth.js');
const requireSiteAccess = require('./requireSiteAccess.js');
const { siteCodeFor, siteOfRow } = require('../db/siteAccess.js');

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

console.log('Site Filter Tests (requireSiteAccess)\n');

const insert = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const silt = insert("INSERT INTO restaurants (name, code) VALUES ('Silang T', 'SFT-SIL')");
const likod = insert("INSERT INTO restaurants (name, code) VALUES ('Likod T', 'SFT-LIK')");
const comA = insert("INSERT INTO commissaries (name, code) VALUES ('Commissary T', 'SFT-COM')");
const likodMeat = insert("INSERT INTO meats (restaurant_id, meat_code, name, unit) VALUES (?, 'SFT1', 'Pork T', 'kg')", likod);
const comMeat = insert("INSERT INTO commissary_meats (commissary_id, code, name, unit, allowed_leeway_pct) VALUES (?, 'SFTC', 'Beef T', 'kg', 5)", comA);
const comB = insert("INSERT INTO commissaries (name, code) VALUES ('Commissary T2', 'SFT-COB')");
const comBMeat = insert("INSERT INTO commissary_meats (commissary_id, code, name, unit, allowed_leeway_pct) VALUES (?, 'SFTD', 'Chicken T', 'kg', 5)", comB);
const likodReceipt = insert("INSERT INTO stock_receipts (restaurant_id, meat_id, business_date, quantity, source) VALUES (?, ?, '2026-11-01', 3, 'DIRECT')", likod, likodMeat);
// ADR-074: leftover "Unallocated" receipts - no restaurant, shipped by A or B, or neither.
const noRestaurantReceipt = cmId => insert("INSERT INTO stock_receipts (restaurant_id, meat_id, business_date, quantity, source, commissary_meat_id) VALUES (NULL, NULL, '2026-11-01', 2, 'COMMISSARY', ?)", cmId);

const role = (name, flags) => insert(
  'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)', name, ...flags);
const user = (name, roleId, sites) => {
  const id = insert('INSERT INTO users (name, default_role_id) VALUES (?, ?)', name, roleId);
  for (const s of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, s);
  return id;
};
const checkerRole = role('sft-checker', [1, 0, 0, 0]);
const ana = user('SFT Ana', checkerRole, ['SFT-SIL']);              // one restaurant
const cora = user('SFT Cora', checkerRole, ['SFT-COM']);          // commissary A only
const flo = user('SFT Flo', checkerRole, ['SFT-SIL', 'SFT-LIK']);   // floater
const bea = user('SFT Bea', checkerRole, ['SFT-COB']);          // commissary B only
const bypass = {
  admin: user('SFT Admin', role('sft-admin', [1, 1, 1, 0]), []),
  'super-admin': user('SFT Super', role('sft-super', [1, 1, 1, 0]), []),
  management: user('SFT Mgmt', role('sft-mgmt', [0, 0, 0, 1]), []),
};

const app = express();
app.use(express.json());
app.use('/api', currentUser);
app.use('/api', requireSiteAccess);
for (const r of ['dailyAudit', 'stockReceipts', 'sales', 'commissary', 'allocations', 'dashboard']) app.use('/api', require(`../routes/${r}.js`));

let base;
const call = (method, url, { body, as } = {}) => fetch(base + url, {
  method,
  headers: { 'Content-Type': 'application/json', ...(as ? { Cookie: cookieFor(as) } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const listLikod = `/api/stock-receipts?restaurant_id=${likod}`;               // group (a)
const patchLikodReceipt = ['PATCH', `/api/stock-receipts/${likodReceipt}`, { body: { quantity: 4 } }]; // group (b)

test('siteCodeFor maps ids to codes through the site tables; missing -> null', () => {
  assert.strictEqual(siteCodeFor(db, 'restaurant', likod), 'SFT-LIK');
  assert.strictEqual(siteCodeFor(db, 'commissary', comA), 'SFT-COM');
  assert.strictEqual(siteCodeFor(db, 'commissary_meat', comMeat), 'SFT-COM');
  assert.strictEqual(siteCodeFor(db, 'stock_receipt', likodReceipt), 'SFT-LIK');
  assert.strictEqual(siteCodeFor(db, 'stock_receipt', 999999), null);
});

test('logged out passes, as today', async () => {
  assert.strictEqual((await call('GET', listLikod)).status, 200);
  const [m, u, o] = patchLikodReceipt;
  assert.strictEqual((await call(m, u, o)).status, 200);
});

test('checker without the site: 403 on a named-site route (a)', async () => {
  const res = await call('GET', listLikod, { as: ana });
  assert.strictEqual(res.status, 403);
  assert.deepStrictEqual(await res.json(), { error: 'No access to site SFT-LIK' });
  const com = await call('GET', `/api/commissary/meats?commissary_id=${comA}`, { as: ana });
  assert.strictEqual(com.status, 403);
});

test('checker without the site: 403 on a row-found route (b)', async () => {
  const [m, u, o] = patchLikodReceipt;
  assert.strictEqual((await call(m, u, { ...o, as: ana })).status, 403);
  const opening = await call('PATCH', '/api/commissary/opening-stock',
    { as: ana, body: { commissary_meat_id: comMeat, business_date: '2026-11-01', quantity: 1 } });
  assert.strictEqual(opening.status, 403);
});

test('checker passes at their own site', async () => {
  assert.strictEqual((await call('GET', `/api/stock-receipts?restaurant_id=${silt}`, { as: ana })).status, 200);
});

test('floater with both sites passes at both', async () => {
  assert.strictEqual((await call('GET', `/api/stock-receipts?restaurant_id=${silt}`, { as: flo })).status, 200);
  assert.strictEqual((await call('GET', listLikod, { as: flo })).status, 200);
  const [m, u, o] = patchLikodReceipt;
  assert.strictEqual((await call(m, u, { ...o, as: flo })).status, 200);
});

for (const [name, id] of Object.entries(bypass)) {
  test(`${name} (no user_sites rows) passes everywhere`, async () => {
    assert.strictEqual((await call('GET', listLikod, { as: id })).status, 200);
    assert.strictEqual((await call('GET', `/api/commissary/meats?commissary_id=${comA}`, { as: id })).status, 200);
    const [m, u, o] = patchLikodReceipt;
    assert.strictEqual((await call(m, u, { ...o, as: id })).status, 200);
  });
}

test('a missing row id still gets 404, not 403', async () => {
  assert.strictEqual((await call('PATCH', '/api/stock-receipts/999999', { as: ana, body: { quantity: 1 } })).status, 404);
  assert.strictEqual((await call('DELETE', '/api/commissary/yield-log/999999', { as: ana })).status, 404);
});

test('a two-site route (group c) checks its owner site (site-filter-ii)', async () => {
  const url = `/api/commissary/adjustments/destinations?commissary_meat_id=${comMeat}`;
  const res = await call('GET', url, { as: ana });
  assert.strictEqual(res.status, 403);
  assert.deepStrictEqual(await res.json(), { error: 'No access to site SFT-COM' });
  assert.strictEqual((await call('GET', url, { as: cora })).status, 200);
});

test('every row-found kind maps to its site: yield log, adjustment, recount order', async () => {
  const yieldRow = insert("INSERT INTO commissary_yield_log (commissary_meat_id, business_date, raw_weight_in, backed_weight_out) VALUES (?, '2026-11-01', 5, 4)", comMeat);
  const adjRow = insert("INSERT INTO commissary_adjustments (commissary_meat_id, business_date, kind, quantity) VALUES (?, '2026-11-01', 'LOSS', 1)", comMeat);
  const recount = insert("INSERT INTO recount_orders (restaurant_id, business_date, kind, item_id, ordered_by_user_id, assigned_user_id) VALUES (?, '2026-11-01', 'MEAT', ?, ?, ?)", likod, likodMeat, flo, flo);
  assert.strictEqual(siteCodeFor(db, 'yield_log', yieldRow), 'SFT-COM');
  assert.strictEqual(siteCodeFor(db, 'adjustment', adjRow), 'SFT-COM');
  assert.strictEqual(siteCodeFor(db, 'recount_order', recount), 'SFT-LIK');
  const refused = [
    ['PATCH', `/api/commissary/yield-log/${yieldRow}`, bea, 'SFT-COM'],
    ['DELETE', `/api/commissary/yield-log/${yieldRow}`, bea, 'SFT-COM'],
    ['PATCH', `/api/commissary/adjustments/${adjRow}`, bea, 'SFT-COM'],
    ['DELETE', `/api/commissary/adjustments/${adjRow}`, bea, 'SFT-COM'],
    ['POST', `/api/daily-audit/recount-orders/${recount}/cancel`, ana, 'SFT-LIK'],
  ];
  for (const [method, url, as, code] of refused) {
    const res = await call(method, url, { as, body: {} });
    assert.strictEqual(res.status, 403, `${method} ${url}`);
    assert.deepStrictEqual(await res.json(), { error: `No access to site ${code}` });
  }
  assert.strictEqual((await call('DELETE', `/api/commissary/yield-log/${yieldRow}`, { as: cora })).status, 200);
  assert.strictEqual((await call('DELETE', `/api/commissary/adjustments/${adjRow}`, { as: cora })).status, 200);
});

// Decisions 2026-11-11 (issue #60).
for (const route of ['/api/commissary/daily-audit?date=2026-11-01&', '/api/commissary/yield-log?',
  '/api/commissary/adjustments?']) {
  test(`Q1: a meat id from another commissary gets 403 on GET ${route.split('?')[0]}`, async () => {
    const res = await call('GET', `${route}commissary_id=${comA}&commissary_meat_id=${comBMeat}`, { as: cora });
    assert.strictEqual(res.status, 403);
    assert.deepStrictEqual(await res.json(), { error: 'No access to site SFT-COB' });
    const own = await call('GET', `${route}commissary_id=${comA}&commissary_meat_id=${comMeat}`, { as: cora });
    assert.strictEqual(own.status, 200);
  });
}

test('Q2: a body row from another commissary refuses the whole save and writes nothing', async () => {
  const count = () => db.prepare(
    "SELECT COUNT(*) AS n FROM commissary_ending_actual WHERE business_date = '2026-11-02'").get().n;
  const res = await call('POST', '/api/commissary/daily-audit', { as: cora, body: {
    commissary_id: comA, business_date: '2026-11-02',
    rows: [{ commissary_meat_id: comMeat, ending_actual: 5 }, { commissary_meat_id: comBMeat, ending_actual: 7 }],
  } });
  assert.strictEqual(res.status, 403);
  assert.deepStrictEqual(await res.json(), { error: 'No access to site SFT-COB' });
  assert.strictEqual(count(), 0);
});

test('Q4: /stock-receipts/meats answers a logged-in checker for any restaurant', async () => {
  const res = await call('GET', `/api/stock-receipts/meats?restaurant_id=${likod}`, { as: ana });
  assert.strictEqual(res.status, 200);
});

// Decisions 2026-11-14 (issue #68; ADR-074).
const ONE_NUMBER = name => ({ error: `${name} must be one whole number` });
for (const route of ['/api/commissary/daily-audit?date=2026-11-01&', '/api/commissary/yield-log?',
  '/api/commissary/adjustments?']) {
  const path = route.split('?')[0];
  test(`malformed ids get 400 on GET ${path}, logged in or not`, async () => {
    for (const as of [cora, undefined]) {
      const bad = [
        [`commissary_id=${comA}&commissary_meat_id=abc`, 'commissary_meat_id'],
        ['commissary_id=1abc', 'commissary_id'],
        ['commissary_id=1.5', 'commissary_id'],
        ['commissary_id=0', 'commissary_id'],
        ['commissary_id=-1', 'commissary_id'],
      ];
      for (const [qs, name] of bad) {
        const res = await call('GET', route + qs, { as });
        assert.strictEqual(res.status, 400, qs);
        assert.deepStrictEqual(await res.json(), ONE_NUMBER(name));
      }
      // save-safety-ii rule 7: a field given twice is refused before the id check.
      const twice = await call('GET', `${route}commissary_id=${comA}&commissary_id=${comB}`, { as });
      assert.strictEqual(twice.status, 400);
      assert.deepStrictEqual(await twice.json(), { error: 'commissary_id was given more than once' });
    }
  });
  test(`a missing or empty id still passes on GET ${path}`, async () => {
    assert.strictEqual((await call('GET', `${route}commissary_id=${comA}&commissary_meat_id=`, { as: cora })).status, 200);
    assert.strictEqual((await call('GET', `${route}commissary_id=${comA}`, { as: cora })).status, 200);
  });
}

test('HEAD reads the query string like GET', async () => {
  assert.strictEqual((await call('HEAD', `/api/commissary/meats?commissary_id=${comB}`, { as: cora })).status, 403);
  assert.strictEqual((await call('HEAD', '/api/commissary/meats?commissary_id=abc')).status, 400);
});

test('a malformed rows[].commissary_meat_id refuses the save with 400 and writes nothing', async () => {
  const count = () => db.prepare(
    "SELECT COUNT(*) AS n FROM commissary_ending_actual WHERE business_date = '2026-11-03'").get().n;
  for (const badId of ['abc', '1abc', 1.5, 0, -2, [comMeat]]) {
    const res = await call('POST', '/api/commissary/daily-audit', { as: cora, body: {
      commissary_id: comA, business_date: '2026-11-03',
      rows: [{ commissary_meat_id: comMeat, ending_actual: 5 }, { commissary_meat_id: badId, ending_actual: 7 }],
    } });
    assert.strictEqual(res.status, 400, JSON.stringify(badId));
    assert.deepStrictEqual(await res.json(), ONE_NUMBER('rows[].commissary_meat_id'));
  }
  assert.strictEqual(count(), 0);
});

test('a malformed :id gets 400; a well-formed missing one still 404', async () => {
  const res = await call('PATCH', '/api/stock-receipts/abc', { body: { quantity: 1 } });
  assert.strictEqual(res.status, 400);
  assert.deepStrictEqual(await res.json(), ONE_NUMBER('id'));
  assert.strictEqual((await call('DELETE', '/api/commissary/yield-log/1abc', { as: cora })).status, 400);
  assert.strictEqual((await call('PATCH', '/api/stock-receipts/999999', { as: ana, body: { quantity: 1 } })).status, 404);
});

test('a no-restaurant receipt belongs to the commissary that shipped it', async () => {
  const aReceipt = noRestaurantReceipt(comMeat);
  const bReceipt = noRestaurantReceipt(comBMeat);
  assert.strictEqual(siteCodeFor(db, 'stock_receipt', aReceipt), 'SFT-COM');
  for (const method of ['PATCH', 'DELETE']) {
    const res = await call(method, `/api/stock-receipts/${aReceipt}`, { as: bea, body: { quantity: 4 } });
    assert.strictEqual(res.status, 403, method);
    assert.deepStrictEqual(await res.json(), { error: 'No access to site SFT-COM' });
  }
  assert.strictEqual((await call('PATCH', `/api/stock-receipts/${bReceipt}`, { as: bea, body: { quantity: 4 } })).status, 200);
  assert.strictEqual((await call('DELETE', `/api/stock-receipts/${bReceipt}`, { as: bea })).status, 200);
});

test('a receipt with neither restaurant nor commissary is admin-only', async () => {
  const lost = noRestaurantReceipt(null);
  assert.deepStrictEqual(siteOfRow(db, 'stock_receipt', lost), { code: null });
  assert.strictEqual(siteOfRow(db, 'stock_receipt', 999999), undefined);
  for (const as of [undefined, cora, bea, bypass.management]) {
    for (const method of ['PATCH', 'DELETE']) {
      const res = await call(method, `/api/stock-receipts/${lost}`, { as, body: { quantity: 4 } });
      assert.strictEqual(res.status, 403, `${method} as ${as}`);
      assert.deepStrictEqual(await res.json(), { error: 'Only an admin can change a receipt with no site' });
    }
  }
  assert.strictEqual((await call('PATCH', `/api/stock-receipts/${lost}`, { as: bypass.admin, body: { quantity: 4 } })).status, 200);
  assert.strictEqual((await call('DELETE', `/api/stock-receipts/${lost}`, { as: bypass['super-admin'] })).status, 200);
});

// ---- Step save-safety-ii (save-safety rules 6 to 8) ----
const DATE_ERROR = { error: 'business_date must be a date like 2026-11-22' };
const receiptCount = () => db.prepare('SELECT COUNT(*) AS n FROM stock_receipts').get().n;
// Every write route Fable I-09 lists, with a body that names its site.
const I09_ROUTES = [
  ['POST', '/api/daily-audit', { restaurant_id: likod, rows: [{ meat_id: likodMeat, ending_actual: '7', touched: true }] }],
  ['POST', '/api/daily-audit/portions', { restaurant_id: likod, rows: [] }],
  ['POST', '/api/stock-receipts', { restaurant_id: likod, meat_id: likodMeat, quantity: 40, source: 'DIRECT' }],
  ['PATCH', `/api/stock-receipts/${likodReceipt}`, { quantity: 4 }],
  ['POST', '/api/allocations', { restaurant_id: likod, meat_id: likodMeat, adjustment_type_id: 1, quantity: 4 }],
  ['POST', '/api/allocations/conversion', { restaurant_id: likod, from_meat_id: likodMeat, from_quantity: 1, to_meat_id: likodMeat, to_quantity: 1 }],
  ['POST', '/api/commissary/daily-audit', { commissary_id: comA, rows: [{ commissary_meat_id: comMeat, ending_actual: 5 }] }],
  ['POST', '/api/commissary/shipments', { commissary_meat_id: comMeat, restaurant_id: likod, total_quantity: 3 }],
  ['POST', '/api/commissary/yield-log', { commissary_meat_id: comMeat, raw_weight_in: 10, backed_weight_out: 9 }],
  ['PATCH', '/api/commissary/yield-log/999999', { raw_weight_in: 10 }],
  ['POST', '/api/commissary/adjustments', { commissary_meat_id: comMeat, kind: 'WASTAGE', quantity: 1 }],
  ['PATCH', '/api/commissary/adjustments/999999', { quantity: 1 }],
  ['PATCH', '/api/daily-audit/opening-stock', { restaurant_id: likod, meat_id: likodMeat, quantity: 1 }],
  ['PATCH', '/api/commissary/opening-stock', { commissary_meat_id: comMeat, quantity: 1 }],
];
const BAD_DATES = ['2026-11-2', '11/16/2026', '2026-11-16T10:00', '2026-02-30', '2026-11-31', '2026-02-29', '', 20261116];

test('save-safety-ii rule 6: a bad business_date is 400 on every I-09 route, logged in or not, nothing written', async () => {
  const before = receiptCount();
  for (const as of [bypass.admin, undefined]) {
    for (const [method, url, body] of I09_ROUTES) {
      for (const business_date of BAD_DATES) {
        const res = await call(method, url, { as, body: { ...body, business_date } });
        assert.strictEqual(res.status, 400, `${method} ${url} ${business_date}`);
        assert.deepStrictEqual(await res.json(), DATE_ERROR, `${method} ${url} ${business_date}`);
      }
    }
  }
  assert.strictEqual(receiptCount(), before);
});

test('save-safety-ii rule 6: a real date passes the guard (2024-02-29 included); no date passes as before', async () => {
  const res = await call('POST', '/api/stock-receipts', { as: bypass.admin,
    body: { restaurant_id: likod, meat_id: likodMeat, business_date: '2024-02-29', quantity: 2, source: 'DIRECT' } });
  assert.strictEqual(res.status, 200);
  const noDate = await call('PATCH', `/api/stock-receipts/${likodReceipt}`, { as: bypass.admin, body: { quantity: 3 } });
  assert.strictEqual(noDate.status, 200);
});

test('save-safety-ii rule 6: a GET date or business_date must be one real date; blank passes', async () => {
  for (const [url, name] of [[`/api/daily-audit?restaurant_id=${likod}&date=`, 'date'],
    [`/api/stock-receipts?restaurant_id=${likod}&business_date=`, 'business_date']]) {
    for (const bad of ['2026-11-2', '11%2F16%2F2026', '2026-02-30']) {
      const res = await call('GET', url + bad);
      assert.strictEqual(res.status, 400, url + bad);
      assert.deepStrictEqual(await res.json(), { error: `${name} must be a date like 2026-11-22` });
    }
  }
  assert.strictEqual((await call('GET', `/api/daily-audit?restaurant_id=${likod}&date=2026-11-16`)).status, 200);
  assert.strictEqual((await call('GET', `/api/stock-receipts?restaurant_id=${likod}&business_date=`)).status, 200);
});

test('save-safety-ii rule 7: a query field given twice or as an object is 400 JSON', async () => {
  const cases = [
    [`/api/daily-audit?restaurant_id=${likod}&date=2026-11-16&date=2026-11-17`, 'date'],
    ['/api/dashboard/stock-rollup?date=2026-11-16&restaurant_ids=1&restaurant_ids=2', 'restaurant_ids'],
    [`/api/stock-receipts?restaurant_id=${likod}&source[x]=1`, 'source'],
  ];
  for (const as of [bypass.admin, undefined]) {
    for (const [url, name] of cases) {
      const res = await call('GET', url, { as });
      assert.strictEqual(res.status, 400, url);
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.deepStrictEqual(await res.json(), { error: `${name} was given more than once` });
    }
  }
  assert.strictEqual((await call('GET', '/api/dashboard/stock-rollup?date=2026-11-16&restaurant_ids=1,2')).status, 200);
});

test('save-safety-ii rule 8: a body _id that is not one whole number is 400, top level and in rows/lines/items', async () => {
  const before = receiptCount();
  const cases = [
    ['POST', '/api/stock-receipts', { restaurant_id: likod, meat_id: {}, business_date: '2026-11-16', quantity: 1, source: 'DIRECT' }, 'meat_id'],
    ['POST', '/api/stock-receipts', { restaurant_id: likod, meat_id: likodMeat, business_date: '2026-11-16', quantity: 1, source: 'DIRECT', commissary_meat_id: 1.5 }, 'commissary_meat_id'],
    ['POST', '/api/daily-audit', { restaurant_id: likod, business_date: '2026-11-16', rows: [{ meat_id: likodMeat, ending_actual: '1' }, { meat_id: {}, ending_actual: '2' }] }, 'rows[].meat_id'],
    ['POST', '/api/commissary/shipments', { commissary_meat_id: comMeat, restaurant_id: likod, business_date: '2026-11-16', total_quantity: 1, lines: [{ destination_commissary_meat_id: [1] }] }, 'lines[].destination_commissary_meat_id'],
    ['POST', '/api/daily-audit/recount-orders', { restaurant_id: likod, business_date: '2026-11-16', items: [{ kind: 'MEAT', item_id: '-3' }] }, 'items[].item_id'],
  ];
  for (const as of [bypass.admin, undefined]) {
    for (const [method, url, body, name] of cases) {
      const res = await call(method, url, { as, body });
      assert.strictEqual(res.status, 400, `${url} ${name}`);
      assert.deepStrictEqual(await res.json(), ONE_NUMBER(name));
    }
  }
  assert.strictEqual(receiptCount(), before);
  // Absent, null and '' ids pass as before (the route decides).
  const ok = await call('POST', '/api/stock-receipts', { as: bypass.admin,
    body: { restaurant_id: String(likod), meat_id: likodMeat, business_date: '2026-11-16', quantity: 1, source: 'DIRECT', commissary_meat_id: null, created_by_user_id: '' } });
  assert.strictEqual(ok.status, 200);
});

const server = app.listen(0, async () => {
  base = `http://localhost:${server.address().port}`;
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
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) fs.rmSync(f, { force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});

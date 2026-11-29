// Tests for Step save-safety-ii (save-safety rule 9): the /api error handler.
// server/index.js starts the server and exports nothing, so these mount the
// handler the same way on a small app: express.json, currentUser, the site
// guard and the landing routes, then apiNotFound and apiErrorHandler last.
// A throwaway database file in the OS temp dir (DB_PATH, set before the
// connection opens) - never the live inventory.db.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = path.join(os.tmpdir(), `save-safety-ii-errors-test-${process.pid}.db`);
process.env.DB_PATH = DB_FILE;
const db = require('../db/connection.js');
const { currentUser } = require('../routes/auth.js');
const requireSiteAccess = require('./requireSiteAccess.js');
const { apiNotFound, apiErrorHandler, isBusy, SERVER_TROUBLE, BUSY } = require('./errors.js');

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

console.log('Error handler tests (save-safety-ii rule 9)\n');

const insert = (sql, ...args) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const restaurant = insert("INSERT INTO restaurants (name, code) VALUES ('Errors T', 'ERR-T')");
const meat = insert("INSERT INTO meats (restaurant_id, meat_code, name, unit) VALUES (?, 'ERR1', 'Pork E', 'kg')", restaurant);

// What the server window would show: console.error is captured per test.
let logged = [];
const realError = console.error;
console.error = (...args) => { logged.push(args.map(String).join(' ')); };

const app = express();
app.use(express.json());
app.use('/api', currentUser);
app.use('/api', requireSiteAccess);
app.use('/api', require('../routes/dailyAudit.js'));
const thrower = express.Router();
thrower.get('/boom', () => { throw new Error(`exploded in ${__filename}`); });
thrower.post('/boom-busy', () => {
  const err = new Error('database is locked');
  err.code = 'ERR_SQLITE_ERROR';
  err.errcode = 5;
  throw err;
});
app.use('/api', thrower);
app.use('/api', apiNotFound);
app.use(apiErrorHandler);

let base;
const raw = (method, url, body) => fetch(base + url, {
  method, headers: { 'Content-Type': 'application/json' }, body,
});
const isJson = res => /application\/json/.test(res.headers.get('content-type') || '');

test('a malformed JSON body gives 400 JSON', async () => {
  const res = await raw('POST', '/api/daily-audit', '{"restaurant_id": 1, rows: [');
  assert.strictEqual(res.status, 400);
  assert.ok(isJson(res));
  assert.deepStrictEqual(await res.json(), { error: 'The request was not valid JSON.' });
});

test('a route that throws gives 500 JSON with the plain message, no file path; the stack goes to the server window', async () => {
  logged = [];
  const res = await raw('GET', '/api/boom');
  assert.strictEqual(res.status, 500);
  assert.ok(isJson(res));
  const text = await res.text();
  assert.deepStrictEqual(JSON.parse(text), { error: SERVER_TROUBLE });
  assert.ok(!text.includes(__filename) && !/\.js\b/.test(text) && !text.includes('at '), text);
  assert.strictEqual(logged.length, 1);
  assert.ok(logged[0].startsWith('GET /api/boom failed:'), logged[0]);
  assert.ok(logged[0].includes('exploded in') && logged[0].includes('errors.test.js'), 'the stack is logged');
});

test('SQLITE_BUSY from a route gives 503 with the busy message', async () => {
  const res = await raw('POST', '/api/boom-busy', '{}');
  assert.strictEqual(res.status, 503);
  assert.deepStrictEqual(await res.json(), { error: BUSY });
});

test('isBusy knows node:sqlite busy codes and nothing else', () => {
  assert.ok(isBusy({ errcode: 5 }));
  assert.ok(isBusy({ errcode: 517 })); // SQLITE_BUSY_SNAPSHOT
  assert.ok(isBusy({ code: 'SQLITE_BUSY' }));
  assert.ok(!isBusy({ errcode: 19 })); // SQLITE_CONSTRAINT
  assert.ok(!isBusy(new Error('x')));
  assert.ok(!isBusy(null));
});

test('an unknown /api path gives 404 JSON', async () => {
  for (const [method, url] of [['GET', '/api/no-such-thing'], ['POST', '/api/daily-audit/nope']]) {
    const res = await raw(method, url, method === 'POST' ? '{}' : undefined);
    assert.strictEqual(res.status, 404, url);
    assert.ok(isJson(res));
    assert.deepStrictEqual(await res.json(), { error: 'Not found' });
  }
});

test('a known route still answers as before', async () => {
  const res = await raw('POST', '/api/daily-audit', JSON.stringify({
    restaurant_id: restaurant, business_date: '2026-11-16', rows: [] }));
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { ok: true, saved: 0, refused: [] });
});

test('a second connection holding the write lock: a landing Save answers 503 after about 5 s, nothing written', async () => {
  const other = new DatabaseSync(DB_FILE);
  other.exec('BEGIN IMMEDIATE');
  // Released after 8 s at the latest, as a stuck second device would be.
  const release = setTimeout(() => { try { other.exec('ROLLBACK'); } catch { /* already released */ } }, 8000);
  const started = Date.now();
  let res;
  try {
    res = await raw('POST', '/api/daily-audit', JSON.stringify({
      restaurant_id: restaurant, business_date: '2026-11-16',
      rows: [{ meat_id: meat, ending_actual: '5', touched: true }] }));
  } finally {
    clearTimeout(release);
    try { other.exec('ROLLBACK'); } catch { /* already released */ }
    other.close();
  }
  const waited = Date.now() - started;
  assert.strictEqual(res.status, 503);
  assert.deepStrictEqual(await res.json(), { error: BUSY });
  assert.ok(waited >= 4500 && waited < 8000, `waited ${waited} ms`);
  const n = db.prepare('SELECT COUNT(*) AS n FROM ending_actual WHERE meat_id = ?').get(meat).n;
  assert.strictEqual(n, 0);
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
  console.error = realError;
  server.close();
  db.close();
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) fs.rmSync(f, { force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});

// Tests for step photo-import's routes (ADR-147): who may use them, and that
// the Landing keeps and shows what a person counted. The real routers and the
// currentUser middleware over HTTP on an ephemeral port, against a throwaway
// database in the OS temp dir - never the live inventory.db.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-import-route-test-'));
process.env.DB_PATH = path.join(DB_DIR, 'test.db');
const db = require('../db/connection.js');
const { businessDate } = require('../businessDay.js');
const { ensureRoleDefaults } = require('../db/permissions.js');
const { recordRecount } = require('../engines/monthOpening.js');
const { currentUser, cookieFor } = require('./auth.js');

const TODAY = businessDate(new Date());
db.prepare("INSERT INTO restaurants (id, name, code) VALUES (1, 'Restaurant A', 'RA'), (2, 'Food Court', 'FC')").run();
db.prepare("INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (1, 1, 'M01', 'Beef', 'kg'), (2, 2, 'M02', 'Beef', 'kg'), (3, 1, 'M03', 'Pork', 'kg')").run();
db.prepare("INSERT INTO dishes (id, restaurant_id, dish_code, name, prep_type) VALUES (1, 1, 'D01', 'Lumpia', 'BATCH_PREPPED')").run();
recordRecount(db, 'restaurant', 1, 1, TODAY, 10);
recordRecount(db, 'restaurant', 2, 2, TODAY, 10);
recordRecount(db, 'restaurant', 1, 3, TODAY, 10);

const roleId = {};
for (const [name, flags] of Object.entries({
  admin: [1, 1, 1, 0], 'head-chef': [1, 1, 0, 0], management: [0, 0, 0, 1], importer: [1, 0, 0, 0],
})) {
  roleId[name] = Number(db.prepare('INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)')
    .run(name, ...flags).lastInsertRowid);
}
ensureRoleDefaults(db);
// The switch on two roles: an importer's, and management's (still refused).
for (const name of ['importer', 'management']) {
  db.prepare("INSERT INTO role_capabilities (role_id, capability) VALUES (?, 'import_photos')").run(roleId[name]);
}
const user = (name, role, sites) => {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId[role]).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  return id;
};
const ada = user('Ada', 'admin', []);
const hugo = user('Hugo', 'head-chef', ['RA', 'FC']);
const mona = user('Mona', 'management', []);
const ivy = user('Ivy', 'importer', ['RA']);

const app = express();
app.use('/api/photo-import', express.json({ limit: '1mb' })); // as server/index.js
app.use(express.json());
app.use('/api', currentUser);
app.use('/api', require('./dailyAudit.js'));
app.use('/api', require('./photoImport.js'));

let base;
const call = async (method, url, userId, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(userId ? { Cookie: cookieFor(userId) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const PREVIEW = '/api/photo-import/preview';
const IMPORT = '/api/photo-import';
const line = (...cells) => [TODAY, ...cells].join('\t');
const endings = () => db.prepare('SELECT COUNT(*) AS n FROM ending_actual').get().n;

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('logged out is 401 and a read-only login 403, even with the switch; an empty or too long paste is 400', async () => {
  const text = line('RA', 'Beef', 'END', '5');
  for (const url of [PREVIEW, IMPORT]) {
    assert.strictEqual((await call('POST', url, null, { text })).status, 401);
    assert.strictEqual((await call('POST', url, mona, { text })).status, 403);
    assert.deepStrictEqual(await call('POST', url, ada, { text: ' ' }), { status: 400, body: { error: 'Paste the lines first.' } });
    assert.strictEqual((await call('POST', url, ada, {})).status, 400);
    assert.deepStrictEqual(await call('POST', url, ada, { text: Array(2001).fill(text).join('\n') }),
      { status: 400, body: { error: 'Paste at most 2000 lines at a time.' } });
  }
  assert.strictEqual(endings(), 0);
});

test('a head chef without the switch: every line is not allowed and nothing is written', async () => {
  const text = [line('RA', 'Beef', 'END', '5'), line('FC', 'Beef', 'END', '5')].join('\n');
  const { status, body } = await call('POST', PREVIEW, hugo, { text });
  assert.strictEqual(status, 200);
  assert.deepStrictEqual(body.rows.map(r => r.reason), ['not allowed at RA', 'not allowed at FC']);
  const done = await call('POST', IMPORT, hugo, { text });
  assert.deepStrictEqual([done.body.imported, done.body.notImported.length], [0, 2]);
  assert.strictEqual(endings(), 0);
});

test("the switch at RA only: RA's line goes in, FC's is not allowed", async () => {
  const text = [line('RA', 'Pork', 'END', '5'), line('FC', 'Beef', 'END', '5')].join('\n');
  const { body } = await call('POST', IMPORT, ivy, { text });
  assert.deepStrictEqual([body.ok, body.imported, body.notImported], [true, 1, [{ line: 2, reason: 'not allowed at FC' }]]);
  assert.deepStrictEqual({ ...db.prepare('SELECT quantity, created_by, created_by_user_id FROM ending_actual').get() },
    { quantity: 5, created_by: 'IMPORT:photo', created_by_user_id: ivy });
});

test('an admin previews (nothing written), imports, and pastes again: all Same', async () => {
  const before = endings();
  const text = ['date\tsite\titem\twhat\tnumber', line('RA', 'Beef', 'END', '5'), line('RA', 'Lumpia', 'NEW', '12'), line('RA', 'Lumpiang', 'END', '1')].join('\n');
  const { body } = await call('POST', PREVIEW, ada, { text });
  assert.deepStrictEqual(body.rows.map(r => r.status), ['NEW', 'NEW', 'NOT_IMPORTED']);
  assert.strictEqual(endings(), before);
  assert.strictEqual((await call('POST', IMPORT, ada, { text })).body.imported, 2);
  const again = await call('POST', IMPORT, ada, { text });
  assert.deepStrictEqual([again.body.imported, again.body.same], [0, 2]);
});

test("a count saved on the Landing after an import stays, and the history names both", async () => {
  const saved = await call('POST', '/api/daily-audit', hugo, {
    restaurant_id: 1, business_date: TODAY, rows: [{ meat_id: 1, ending_actual: '6', touched: true }],
  });
  assert.strictEqual(saved.body.saved, 1);
  const { body } = await call('POST', IMPORT, ada, { text: line('RA', 'Beef', 'END', '5') });
  assert.deepStrictEqual(body.differences, [`${TODAY} RA Beef END: photo 5, stored 6 (Hugo)`]);
  const history = await call('GET', `/api/daily-audit/count-history?restaurant_id=1&date=${TODAY}`, ada);
  assert.deepStrictEqual(history.body.entries.filter(e => e.kind === 'MEAT' && e.item_id === 1).map(e => [e.entry_type, e.quantity, e.user_name]),
    [['IMPORT', 5, 'Ada'], ['EDIT', 6, 'Hugo']]);
});

test("a paste over express.json's 100 KB default is read (server/index.js mounts the wider limit first)", async () => {
  const text = Array.from({ length: 1000 }, (_, i) => line('RA', `Nothing ${i}`, 'END', '1', '', 'n'.repeat(120))).join('\n');
  assert.ok(text.length > 100 * 1024 && text.length < 200 * 1024);
  const { status, body } = await call('POST', PREVIEW, ada, { text });
  assert.strictEqual(status, 200);
  assert.strictEqual(body.rows.length, 1000);
  const index = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  assert.ok(index.indexOf("app.use('/api/photo-import', express.json({ limit: '1mb' }))") < index.indexOf('app.use(express.json())'));
  assert.ok(index.includes("app.use('/api', photoImportRoutes)"));
});

(async () => {
  console.log('Photo Import Route Tests (step photo-import)\n');
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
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
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  db.close();
  fs.rmSync(DB_DIR, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

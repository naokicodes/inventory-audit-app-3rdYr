// Step purchaser-run (ADR-122, ADR-123, ADR-126, ADR-153): the real purchases
// and history routers, currentUser and requireSiteAccess over HTTP on an
// ephemeral port, against a throwaway DB file in its own temp folder (the
// photos are kept beside it).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'purchases-test-'));
process.env.DB_PATH = path.join(TEST_DIR, 'test.db');
const db = require('../db/connection.js');
const { currentUser, cookieFor } = require('./auth.js');
const { ensureRoleDefaults } = require('../db/permissions.js');
const { businessDate } = require('../businessDay.js');
const requireSiteAccess = require('../middleware/requireSiteAccess.js');
const { apiNotFound, apiErrorHandler } = require('../middleware/errors.js');

console.log('Purchases Route Tests (purchaser-run)\n');

db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
  ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0), ('Purchaser', 0, 0, 0, 0)`).run();
ensureRoleDefaults(db); // run-switches: check_runs for the supervisor
const roleId = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
const grant = (role, capability) => db.prepare('INSERT INTO role_capabilities (role_id, capability) VALUES (?, ?)').run(roleId(role), capability);
grant('Purchaser', 'purchase');
// Even with both switches on, a read-only login changes nothing (ADR-084).
grant('management', 'purchase');
grant('management', 'check_runs');
db.prepare("INSERT INTO restaurants (name, code, active) VALUES ('Restaurant A', 'RA', 1), ('Food Court', 'FC', 1), ('Closed', 'XX', 0)").run();
const person = (name, role, sites) => {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId(role)).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  return id;
};
const users = {
  admin: person('U admin', 'admin', []),
  management: person('U management', 'management', []),
  supervisor: person('U supervisor', 'supervisor', ['RA']),
  counter: person('U counter', 'checker', ['RA']),
  buyer: person('U buyer', 'Purchaser', ['RA']),
  buyer2: person('U buyer 2', 'Purchaser', ['FC']),
};
const farm = Number(db.prepare("INSERT INTO suppliers (name, kind) VALUES ('Farm Co', 'PICKUP')").run().lastInsertRowid);

const app = express();
app.use(express.json());
app.use('/api', currentUser);
app.use('/api', requireSiteAccess);
app.use('/api', require('./history.js'));
app.use('/api', require('./purchases.js'));
app.use('/api', apiNotFound);
app.use(apiErrorHandler);

let base;
const cookie = as => (as ? { Cookie: cookieFor(users[as]) } : {});
const call = async (method, url, as, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...cookie(as) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const sendPhoto = async (id, as, data, type = 'image/jpeg') => {
  const res = await fetch(`${base}/api/purchase-receipts/${id}/photo`, { method: 'PUT', headers: { 'Content-Type': type, ...cookie(as) }, body: data });
  return { status: res.status, body: await res.json() };
};
const jpeg = (size, fill = 1) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, fill)]);
const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const isRefused = (r, status, error) => assert.deepStrictEqual([r.status, r.body.error], [status, error]);

const TODAY = businessDate(new Date());
const daysAgo = n => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const NO_SWITCH = 'You need the Purchases switch.';
const receipt = (extra = {}) => ({ supplier_id: farm, for_site: 'RA', total: '100', ...extra });
const ids = {};
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('logged out, every route answers 401', async () => {
  for (const [method, url] of [['GET', '/api/purchases'], ['GET', '/api/purchases/day'], ['PUT', '/api/purchases/cash'],
    ['POST', '/api/purchases/receipts'], ['PUT', '/api/purchases/receipts/1'], ['DELETE', '/api/purchases/receipts/1'],
    ['POST', '/api/purchases/lines'], ['PUT', '/api/purchases/lines/1'], ['DELETE', '/api/purchases/lines/1'],
    ['POST', '/api/purchases/1/check'], ['POST', '/api/purchases/1/uncheck'], ['GET', '/api/purchase-receipts/1/photo']]) {
    isRefused(await call(method, url, null), 401, 'Log in first.');
  }
  isRefused(await sendPhoto(1, null, jpeg(10)), 401, 'Log in first.');
});

test('a purchaser opens an empty run (nothing is made), then types cash, a receipt and a fare', async () => {
  const empty = await call('GET', '/api/purchases', 'buyer');
  assert.strictEqual(empty.status, 200, JSON.stringify(empty.body));
  assert.deepStrictEqual([empty.body.date, empty.body.run, empty.body.can_write, empty.body.can_see_day, empty.body.people], [TODAY, null, true, false, []]);
  assert.strictEqual(count('purchase_runs'), 0);
  assert.strictEqual((await call('PUT', '/api/purchases/cash', 'buyer', { cash_given: '1000' })).status, 200);
  const r = await call('POST', '/api/purchases/receipts', 'buyer', receipt({ total: '250.50' }));
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  ids.receipt = r.body.receipt.id;
  ids.fare = (await call('POST', '/api/purchases/lines', 'buyer', { kind: 'FARE', for_site: 'FC', amount: '40' })).body.line.id;
  const run = (await call('GET', '/api/purchases', 'buyer')).body;
  ids.run = run.run.id;
  assert.deepStrictEqual([run.summary.spent_cents, run.summary.left_cents, run.summary.short_cents], [29050, 70950, null]);
  assert.deepStrictEqual([run.run.receipts[0].store, run.run.receipts[0].photo_url], ['Farm Co', null]);
  assert.strictEqual(db.prepare('SELECT actor FROM activity_log ORDER BY id DESC').get().actor, 'U buyer');
});

test('a bad amount, store or restaurant is a 400 and writes nothing', async () => {
  const before = [count('purchase_receipts'), count('purchase_run_lines'), count('activity_log')];
  for (const total of ['1.234', '1,250', '-1', '1000000.01', '', null]) {
    isRefused(await call('POST', '/api/purchases/receipts', 'buyer', receipt({ total })), 400, 'Type an amount like 1250 or 1250.50.');
  }
  isRefused(await call('POST', '/api/purchases/receipts', 'buyer', receipt({ supplier_id: null })), 400, 'Pick or type the store.');
  isRefused(await call('POST', '/api/purchases/receipts', 'buyer', receipt({ for_site: 'XX' })), 400, 'Pick the restaurant.');
  isRefused(await call('POST', '/api/purchases/lines', 'buyer', { kind: 'FARE', amount: '5' }), 400, 'Pick the restaurant.');
  isRefused(await call('POST', '/api/purchases/lines', 'buyer', { kind: 'CASH_OUT', amount: '5' }), 400, 'Type who took the cash.');
  assert.deepStrictEqual([count('purchase_receipts'), count('purchase_run_lines'), count('activity_log')], before);
});

test('a purchaser changes today and yesterday only, and no one else\'s run', async () => {
  for (const [n, status] of [[1, 200], [2, 400], [-1, 400]]) {
    const r = await call('POST', '/api/purchases/receipts', 'buyer', receipt({ date: daysAgo(n) }));
    assert.strictEqual(r.status, status, `${n} days back`);
    if (status === 400) assert.strictEqual(r.body.error, "Only today's or yesterday's run can be changed.");
  }
  isRefused(await call('POST', '/api/purchases/receipts', 'buyer2', receipt({ user_id: users.buyer })), 403, NO_SWITCH);
  isRefused(await call('PUT', `/api/purchases/receipts/${ids.receipt}`, 'buyer2', { total: '1' }), 403, NO_SWITCH);
  isRefused(await call('DELETE', `/api/purchases/lines/${ids.fare}`, 'buyer2'), 403, NO_SWITCH);
  isRefused(await call('GET', `/api/purchases?user_id=${users.buyer}`, 'buyer2'), 403, NO_SWITCH);
  isRefused(await call('GET', '/api/purchases/day', 'buyer'), 403, NO_SWITCH);
  isRefused(await call('POST', `/api/purchases/${ids.run}/check`, 'buyer'), 403, NO_SWITCH);
  // A receipt of an old run: refused by its run's day, not by a date in the body.
  const old = await call('POST', '/api/purchases/receipts', 'admin', receipt({ user_id: users.buyer, date: daysAgo(5) }));
  isRefused(await call('PUT', `/api/purchases/receipts/${old.body.receipt.id}`, 'buyer', { total: '1', date: TODAY }), 400, "Only today's or yesterday's run can be changed.");
});

test('without either switch: 403 on reads and writes', async () => {
  isRefused(await call('GET', '/api/purchases', 'counter'), 403, NO_SWITCH);
  isRefused(await call('PUT', '/api/purchases/cash', 'counter', { cash_given: '1' }), 403, NO_SWITCH);
});

test('an admin types a run for any active person, on any day, and gets the people list', async () => {
  const r = await call('POST', '/api/purchases/receipts', 'admin', receipt({ user_id: users.buyer2, date: daysAgo(30), total: '9' }));
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const seen = (await call('GET', `/api/purchases?user_id=${users.buyer2}&date=${daysAgo(30)}`, 'admin')).body;
  assert.deepStrictEqual([seen.person.name, seen.summary.spent_cents, seen.can_write], ['U buyer 2', 900, true]);
  assert.ok(seen.people.some(p => p.name === 'U buyer'));
  assert.strictEqual(db.prepare('SELECT created_by_user_id AS by_id FROM purchase_runs ORDER BY id DESC').get().by_id, users.admin);
  assert.strictEqual((await call('GET', '/api/purchases?user_id=9999', 'admin')).status, 404);
});

test('the supervisor reads the day, opens a run, and may not change it', async () => {
  const day = (await call('GET', `/api/purchases/day?date=${TODAY}`, 'supervisor')).body;
  assert.deepStrictEqual(day.runs.map(r => [r.user_name, r.spent_cents, r.receipts, r.no_photo, r.short_cents]), [['U buyer', 29050, 1, 1, null]]);
  assert.strictEqual(day.has_run, false);
  const run = (await call('GET', `/api/purchases?user_id=${users.buyer}`, 'supervisor')).body;
  assert.deepStrictEqual([run.summary.spent_cents, run.can_write, run.can_check, run.stores], [29050, false, true, []]);
  isRefused(await call('PUT', `/api/purchases/receipts/${ids.receipt}`, 'supervisor', { total: '1' }), 403, NO_SWITCH);
});

test('checked: the purchaser and an admin are refused (409) until the supervisor unchecks', async () => {
  const c = await call('POST', `/api/purchases/${ids.run}/check`, 'supervisor');
  assert.deepStrictEqual([c.status, c.body.run.checked_by_name], [200, 'U supervisor']);
  const message = 'Checked by U supervisor. Ask U supervisor to uncheck it.';
  isRefused(await call('PUT', '/api/purchases/cash', 'buyer', { cash_counted: '1' }), 409, message);
  isRefused(await call('POST', '/api/purchases/receipts', 'buyer', receipt()), 409, message);
  isRefused(await call('PUT', `/api/purchases/receipts/${ids.receipt}`, 'buyer', { total: '1' }), 409, message);
  isRefused(await call('DELETE', `/api/purchases/lines/${ids.fare}`, 'buyer'), 409, message);
  isRefused(await sendPhoto(ids.receipt, 'buyer', jpeg(10)), 409, message);
  isRefused(await call('PUT', '/api/purchases/cash', 'admin', { user_id: users.buyer, cash_counted: '1' }), 409, message);
  assert.strictEqual((await call('GET', '/api/purchases', 'buyer')).body.can_write, false);
  assert.ok(!fs.existsSync(path.join(TEST_DIR, 'photos')), 'a refused photo writes no file');
  assert.strictEqual((await call('POST', `/api/purchases/${ids.run}/uncheck`, 'supervisor')).status, 200);
  assert.strictEqual((await call('PUT', '/api/purchases/cash', 'buyer', { cash_counted: '700' })).status, 200);
  assert.strictEqual((await call('GET', '/api/purchases', 'buyer')).body.summary.short_cents, 950);
  isRefused(await call('POST', '/api/purchases/999/check', 'supervisor'), 404, 'No such run.');
});

test('a read-only login reads every run and writes nothing, whatever switches its role has', async () => {
  assert.strictEqual((await call('GET', '/api/purchases/day', 'management')).status, 200);
  const run = await call('GET', `/api/purchases?user_id=${users.buyer}`, 'management');
  assert.deepStrictEqual([run.status, run.body.can_write, run.body.can_check, run.body.has_run], [200, false, false, false]);
  isRefused(await call('POST', '/api/purchases/receipts', 'management', receipt()), 403, NO_SWITCH);
  isRefused(await call('POST', `/api/purchases/${ids.run}/check`, 'management'), 403, NO_SWITCH);
  isRefused(await call('POST', `/api/purchases/${ids.run}/uncheck`, 'management'), 403, NO_SWITCH);
  isRefused(await sendPhoto(ids.receipt, 'management', jpeg(10)), 403, NO_SWITCH);
});

test('paid_from_till reads 0 and the run\'s routes neither take nor change it', async () => {
  const till = id => db.prepare('SELECT paid_from_till AS t FROM purchase_receipts WHERE id = ?').get(id).t;
  const r = await call('POST', '/api/purchases/receipts', 'buyer', receipt({ paid_from_till: 1, total: '1' }));
  assert.strictEqual(till(r.body.receipt.id), 0);
  assert.strictEqual((await call('PUT', `/api/purchases/receipts/${r.body.receipt.id}`, 'buyer', { paid_from_till: 1, total: '2' })).status, 200);
  assert.strictEqual(till(r.body.receipt.id), 0);
  assert.strictEqual((await call('DELETE', `/api/purchases/receipts/${r.body.receipt.id}`, 'buyer')).status, 200);
});

test('a cash out saves with a person and no restaurant, whatever is sent', async () => {
  const r = await call('POST', '/api/purchases/lines', 'buyer', { kind: 'CASH_OUT', person: 'U supervisor', amount: '50', note: 'tape', for_site: 'RA' });
  assert.deepStrictEqual([r.status, r.body.line.for_site, r.body.line.person], [200, null, 'U supervisor']);
  const s = (await call('GET', '/api/purchases', 'buyer')).body.summary;
  assert.deepStrictEqual([s.cash_out_cents, s.spent_cents, s.sites.RA.subtotal], [5000, 34050, 25050]);
});

test('a JPEG is kept under photos/YYYY/MM beside the database; a second one keeps the first file', async () => {
  const first = await sendPhoto(ids.receipt, 'buyer', jpeg(500, 1));
  assert.strictEqual(first.status, 200, JSON.stringify(first.body));
  const stored = () => db.prepare('SELECT photo_path FROM purchase_receipts WHERE id = ?').get(ids.receipt).photo_path;
  const one = stored();
  assert.match(one, new RegExp(`^photos/${TODAY.slice(0, 4)}/${TODAY.slice(5, 7)}/receipt-${ids.receipt}-[0-9a-f]{8}\\.jpg$`));
  assert.ok(fs.readFileSync(path.join(TEST_DIR, one)).equals(jpeg(500, 1)));
  const second = await sendPhoto(ids.receipt, 'buyer', jpeg(600, 2));
  assert.notStrictEqual(second.body.receipt.photo_url, first.body.receipt.photo_url);
  assert.ok(fs.existsSync(path.join(TEST_DIR, one)), 'the old file stays');
  const logged = db.prepare('SELECT before, after FROM activity_log ORDER BY id DESC').get();
  assert.deepStrictEqual([JSON.parse(logged.before).photo_path, JSON.parse(logged.after).photo_path], [one, stored()]);

  const res = await fetch(base + second.body.receipt.photo_url, { headers: cookie('buyer') });
  assert.deepStrictEqual([res.status, res.headers.get('content-type'), res.headers.get('cache-control')], [200, 'image/jpeg', 'private, max-age=3600']);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(jpeg(600, 2)));
  assert.strictEqual((await call('GET', '/api/purchases', 'buyer')).body.summary.no_photo, 0);
});

test('a PNG, text and a 4 MB photo are refused and change nothing', async () => {
  const before = db.prepare('SELECT photo_path FROM purchase_receipts WHERE id = ?').get(ids.receipt).photo_path;
  const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
  for (const [data, type] of [[png, 'image/jpeg'], [png, 'image/png'], ['hello', 'image/jpeg'], ['hello', 'text/plain'], [jpeg(10), 'image/png']]) {
    isRefused(await sendPhoto(ids.receipt, 'buyer', data, type), 400, 'That is not a photo.');
  }
  isRefused(await sendPhoto(ids.receipt, 'buyer', jpeg(4 * 1024 * 1024)), 413, 'That photo is too big.');
  assert.strictEqual(db.prepare('SELECT photo_path FROM purchase_receipts WHERE id = ?').get(ids.receipt).photo_path, before);
});

test('a photo is read by whoever may read the run: not by another purchaser; 404 when there is none', async () => {
  const url = `/api/purchase-receipts/${ids.receipt}/photo`;
  isRefused(await call('GET', url, 'buyer2'), 403, NO_SWITCH);
  isRefused(await call('GET', url, 'counter'), 403, NO_SWITCH);
  for (const as of ['supervisor', 'management', 'admin']) {
    assert.strictEqual((await fetch(base + url, { headers: cookie(as) })).status, 200, as);
  }
  const bare = await call('POST', '/api/purchases/receipts', 'buyer', receipt());
  isRefused(await call('GET', `/api/purchase-receipts/${bare.body.receipt.id}/photo`, 'buyer'), 404, 'No photo.');
  isRefused(await call('GET', '/api/purchase-receipts/9999/photo', 'buyer'), 404, 'No such receipt.');
  fs.rmSync(path.join(TEST_DIR, db.prepare('SELECT photo_path FROM purchase_receipts WHERE id = ?').get(ids.receipt).photo_path));
  isRefused(await call('GET', url, 'buyer'), 404, 'No photo.');
});

test('a photo that cannot be written is refused with a message and the receipt stays', async () => {
  const photos = path.join(TEST_DIR, 'photos');
  fs.renameSync(photos, `${photos}-aside`);
  fs.writeFileSync(photos, 'in the way');
  const err = console.error;
  console.error = () => {};
  const r = await sendPhoto(ids.receipt, 'buyer', jpeg(10)).finally(() => { console.error = err; });
  isRefused(r, 507, 'The photo could not be kept on the PC.');
  fs.rmSync(photos);
  fs.renameSync(`${photos}-aside`, photos);
  assert.ok((await call('GET', '/api/purchases', 'buyer')).body.run.receipts.some(x => x.id === ids.receipt));
});

test("History hides a run's money from a logged-out phone", async () => {
  for (const type of ['purchase_runs', 'purchase_receipts', 'purchase_run_lines']) {
    const out = await call('GET', `/api/history?entity_type=${type}`, null);
    assert.ok(out.body.length > 0, type);
    assert.ok(!/_cents/.test(JSON.stringify(out.body)), type);
  }
  assert.ok(/total_cents/.test(JSON.stringify((await call('GET', '/api/history?entity_type=purchase_receipts', 'admin')).body)));
});

const server = app.listen(0, async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  let passed = 0, failed = 0;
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
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});

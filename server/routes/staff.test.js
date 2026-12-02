// Step roster-stations: the real staff router and currentUser over HTTP on an
// ephemeral port, against a throwaway DB file (DB_PATH set before the
// connection opens) - the same harness as sideItems.test.js.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const TEST_DB = path.join(os.tmpdir(), `staff-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
const db = require('../db/connection.js');
const { currentUser, cookieFor } = require('./auth.js');
const { ensureRoleDefaults } = require('../db/permissions.js');
const router = require('./staff.js');

console.log('Staff Route Tests (roster-stations)\n');

db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
  ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
ensureRoleDefaults(db); // adds the supervisor role with manage_staff (needs head-chef and management to exist)
const roleId = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
const person = (name, role, sites) => {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId(role)).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  return id;
};
db.prepare("INSERT INTO restaurants (name, code) VALUES ('Silingan', 'SIL'), ('Restaurant A', 'RA')").run();
db.prepare("INSERT INTO commissaries (name, code) VALUES ('Commissary A', 'COM-A')").run();
const users = {
  admin: person('U admin', 'admin', []),
  supervisor: person('U supervisor', 'supervisor', ['SIL']),
  checker: person('U checker', 'checker', ['SIL']),
};
const sheetId = (site, category) => Number(db.prepare(
  "INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES (?, ?, 'MEAT')"
).run(site, category).lastInsertRowid);
const commi = sheetId('COM-A', 'Commi');
const landing = sheetId('SIL', 'Landing');

const app = express();
app.use(express.json());
app.use('/api', currentUser);
app.use('/api', router);

let base;
const call = async (method, url, as, body) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(as ? { Cookie: cookieFor(users[as]) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('GET /api/stations: can_manage true for the supervisor at their site, false for a checker, another site and logged out', async () => {
  const sup = await call('GET', '/api/stations?site=SIL', 'supervisor');
  assert.strictEqual(sup.status, 200);
  assert.deepStrictEqual(sup.body.stations, []);
  assert.strictEqual(sup.body.can_manage, true);
  assert.ok(sup.body.sheet_choices.some(d => d.site_code === 'COM-A' && d.category === 'Commi'), 'every site\'s sheets to link');
  assert.strictEqual((await call('GET', '/api/stations?site=SIL', 'admin')).body.can_manage, true);
  for (const [as, site] of [['checker', 'SIL'], ['supervisor', 'RA'], [null, 'SIL']]) {
    const res = await call('GET', `/api/stations?site=${site}`, as);
    assert.strictEqual(res.status, 200, `${as} ${site}`);
    assert.strictEqual(res.body.can_manage, false, `${as} ${site}`);
    assert.deepStrictEqual(res.body.sheet_choices, [], `${as} ${site}`);
  }
  assert.strictEqual((await call('GET', '/api/stations', 'supervisor')).status, 400);
});

let grill, bar;
test('the supervisor adds stations, flags kitchen, links a sheet at another site; each write is logged with their name', async () => {
  const a = await call('POST', '/api/stations', 'supervisor', { site_code: 'SIL', name: 'Grill' });
  assert.strictEqual(a.status, 200, JSON.stringify(a.body));
  grill = a.body.station.id;
  bar = (await call('POST', '/api/stations', 'supervisor', { site_code: 'SIL', name: 'Commissary' })).body.station.id;
  assert.strictEqual((await call('PUT', `/api/stations/${grill}`, 'supervisor', { kitchen: true })).status, 200);
  assert.strictEqual((await call('POST', `/api/stations/${bar}/sheets`, 'supervisor', { sheet_definition_id: commi })).status, 200);
  const list = (await call('GET', '/api/stations?site=SIL', 'checker')).body.stations;
  assert.deepStrictEqual(list.map(s => [s.name, s.kitchen, s.sheets.map(d => `${d.site_code}:${d.category}`)]),
    [['Grill', 1, []], ['Commissary', 0, ['COM-A:Commi']]]);
  const log = db.prepare("SELECT actor, source FROM activity_log WHERE entity_type LIKE 'station%'").all();
  assert.strictEqual(log.length, 4);
  assert.ok(log.every(l => l.actor === 'U supervisor' && l.source === 'MANUAL'));
});

test('403 without manage_staff (a checker, the supervisor at another site), 401 logged out; nothing saved', async () => {
  const before = ['stations', 'station_sheets', 'station_shifts', 'activity_log'].map(count);
  const writes = [
    ['POST', '/api/stations', { site_code: 'SIL', name: 'Fry' }],
    ['PUT', `/api/stations/${grill}`, { name: 'Fry' }],
    ['PUT', `/api/stations/${grill}`, { move: 'down' }],
    ['POST', `/api/stations/${grill}/sheets`, { sheet_definition_id: landing }],
    ['DELETE', `/api/stations/${bar}/sheets/${commi}`, undefined],
    ['POST', `/api/stations/${grill}/shifts`, { name: 'Opener' }],
  ];
  for (const [method, url, body] of writes) {
    const res = await call(method, url, 'checker', body);
    assert.strictEqual(res.status, 403, `${method} ${url}`);
    assert.ok(res.body.error, 'the refusal has a message');
    assert.strictEqual((await call(method, url, null, body)).status, 401, `${method} ${url} logged out`);
  }
  const ra = await call('POST', '/api/stations', 'supervisor', { site_code: 'RA', name: 'Fry' });
  assert.strictEqual(ra.status, 403);
  assert.deepStrictEqual(['stations', 'station_sheets', 'station_shifts', 'activity_log'].map(count), before);
});

test('a duplicate name from a second device gets the duplicate error', async () => {
  const res = await call('POST', '/api/stations', 'supervisor', { site_code: 'SIL', name: 'grill' });
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /already has a station called "Grill"/);
});

test('rows: add, rename, kind, minimum, move, switch off; a row of another station is a 404', async () => {
  const a = await call('POST', `/api/stations/${grill}/shifts`, 'supervisor', { name: 'Opener 9AM-8PM', kind: 'OPENER', min_people: '2' });
  assert.strictEqual(a.status, 200, JSON.stringify(a.body));
  const b = await call('POST', `/api/stations/${grill}/shifts`, 'supervisor', { name: 'Closer', kind: 'NONE', min_people: '1' });
  const id = b.body.shift.id;
  assert.strictEqual((await call('PUT', `/api/stations/${grill}/shifts/${id}`, 'supervisor', { name: 'Closer 2PM-Close', kind: 'CLOSER', min_people: '0' })).status, 200);
  assert.strictEqual((await call('PUT', `/api/stations/${grill}/shifts/${id}`, 'supervisor', { move: 'up' })).status, 200);
  assert.strictEqual((await call('PUT', `/api/stations/${grill}/shifts/${id}`, 'supervisor', { active: false })).status, 200);
  const rows = (await call('GET', '/api/stations?site=SIL', 'supervisor')).body.stations[0].shifts;
  assert.deepStrictEqual(rows.map(r => [r.name, r.kind, r.min_people, r.active]),
    [['Closer 2PM-Close', 'CLOSER', 0, 0], ['Opener 9AM-8PM', 'OPENER', 2, 1]]);
  assert.strictEqual((await call('PUT', `/api/stations/${bar}/shifts/${id}`, 'supervisor', { name: 'X' })).status, 404);
  assert.strictEqual((await call('PUT', '/api/stations/9999', 'supervisor', { name: 'X' })).status, 404);
  assert.strictEqual((await call('PUT', '/api/stations/9999', null, { name: 'X' })).status, 401, 'logged out: 401 before 404');
  assert.strictEqual((await call('DELETE', `/api/stations/${grill}/sheets/9999`, 'supervisor')).status, 404, 'an unknown sheet');
});

test('"1,5", 1.5 and -1 as a minimum: 400 naming the station or row, nothing saved', async () => {
  const before = count('activity_log');
  const rowId = (await call('GET', '/api/stations?site=SIL', 'supervisor')).body.stations[0].shifts[1].id;
  for (const bad of ['1,5', 1.5, -1]) {
    const s = await call('PUT', `/api/stations/${grill}`, 'supervisor', { min_people: bad });
    assert.strictEqual(s.status, 400);
    assert.match(s.body.error, /^Grill: the minimum .*Nothing was saved\.$/);
    const r = await call('PUT', `/api/stations/${grill}/shifts/${rowId}`, 'supervisor', { min_people: bad });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.error, /^Opener 9AM-8PM: the minimum /);
  }
  assert.strictEqual(count('activity_log'), before);
});

test('move a station down, unlink a sheet, deactivate: the list follows', async () => {
  assert.strictEqual((await call('PUT', `/api/stations/${grill}`, 'supervisor', { move: 'down' })).status, 200);
  assert.strictEqual((await call('DELETE', `/api/stations/${bar}/sheets/${commi}`, 'supervisor')).status, 200);
  assert.strictEqual((await call('PUT', `/api/stations/${bar}`, 'supervisor', { active: false })).status, 200);
  const list = (await call('GET', '/api/stations?site=SIL', 'supervisor')).body.stations;
  assert.deepStrictEqual(list.map(s => [s.name, s.active, s.sheets.length]), [['Commissary', 0, 0], ['Grill', 1, 0]]);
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
  for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) fs.rmSync(f, { force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});

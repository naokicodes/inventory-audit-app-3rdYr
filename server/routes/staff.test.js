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

console.log('Staff Route Tests (roster-stations, roster-staff)\n');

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
  // Step roster-staff
  management: person('U management', 'management', []),
  supRA: person('U supervisor RA', 'supervisor', ['RA']),
  supBoth: person('U supervisor both', 'supervisor', ['SIL', 'RA']),
  checkerRA: person('U checker RA', 'checker', ['RA']),
  gone: person('U gone', 'checker', ['SIL']),
};
db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(users.gone);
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

// --- step roster-staff (ADR-133): the People section ---

let cashier, dish, ana, ben;
test('GET /api/staff: 401 logged out, 403 at another site for a checker, management reads every site, can_manage and the choices only with it', async () => {
  cashier = (await call('POST', '/api/stations', 'supervisor', { site_code: 'SIL', name: 'Cashier' })).body.station.id;
  dish = (await call('POST', '/api/stations', 'admin', { site_code: 'RA', name: 'Dish' })).body.station.id;
  const out = await call('GET', '/api/staff?site=SIL', null);
  assert.deepStrictEqual([out.status, out.body.error], [401, 'Log in to see this']);
  const other = await call('GET', '/api/staff?site=RA', 'checker');
  assert.strictEqual(other.status, 403);
  assert.ok(other.body.error);
  for (const site of ['SIL', 'RA']) {
    const m = await call('GET', `/api/staff?site=${site}`, 'management');
    assert.strictEqual(m.status, 200, site);
    assert.deepStrictEqual([m.body.can_manage, m.body.station_choices, m.body.login_choices], [false, [], []], site);
  }
  const chk = await call('GET', '/api/staff?site=SIL', 'checker');
  assert.deepStrictEqual([chk.status, chk.body.staff, chk.body.can_manage, chk.body.station_choices, chk.body.login_choices], [200, [], false, [], []]);
  assert.deepStrictEqual(chk.body.covers.map(s => [s.name, s.covers]), [['Commissary', []], ['Grill', []], ['Cashier', []]]);
  const sup = await call('GET', '/api/staff?site=SIL', 'supervisor');
  assert.strictEqual(sup.body.can_manage, true);
  assert.deepStrictEqual(sup.body.station_choices.map(s => `${s.site_code}:${s.name}`), ['SIL:Grill', 'SIL:Cashier'],
    'the switched-off Commissary and RA\'s stations are not offered');
  assert.deepStrictEqual(sup.body.station_choices[0].shifts.map(r => r.name), ['Opener 9AM-8PM'], 'active rows only');
  const both = await call('GET', '/api/staff?site=SIL', 'supBoth');
  assert.deepStrictEqual(both.body.station_choices.map(s => `${s.site_code}:${s.name}`), ['RA:Dish', 'SIL:Grill', 'SIL:Cashier']);
  assert.strictEqual((await call('GET', '/api/staff', 'supervisor')).status, 400);
});

test('POST /api/staff: manage_staff at the main station\'s site; a duplicate name gets the duplicate error; logged', async () => {
  const before = count('staff');
  assert.strictEqual((await call('POST', '/api/staff', 'checker', { name: 'Ana', main_station_id: cashier })).status, 403);
  assert.strictEqual((await call('POST', '/api/staff', 'supervisor', { name: 'Ana', main_station_id: dish })).status, 403);
  assert.strictEqual((await call('POST', '/api/staff', null, { name: 'Ana', main_station_id: cashier })).status, 401);
  assert.strictEqual(count('staff'), before);
  const a = await call('POST', '/api/staff', 'supervisor', { name: 'Ana', main_station_id: cashier, usual_break: '1-2PM' });
  assert.strictEqual(a.status, 200, JSON.stringify(a.body));
  ana = a.body.staff.id;
  ben = (await call('POST', '/api/staff', 'supervisor', { name: 'Ben', main_station_id: String(cashier) })).body.staff.id;
  const dup = await call('POST', '/api/staff', 'supervisor', { name: 'ANA', main_station_id: cashier });
  assert.strictEqual(dup.status, 400);
  assert.match(dup.body.error, /already a person called "Ana"/);
  assert.strictEqual((await call('POST', '/api/staff', 'supervisor', { name: 'Cara', main_station_id: bar })).status, 400, 'a switched-off main station');
  const list = (await call('GET', '/api/staff?site=SIL', 'checker')).body.staff;
  assert.deepStrictEqual(list.map(p => [p.name, p.main_station.name, p.usual_break]), [['Ana', 'Cashier', '1-2PM'], ['Ben', 'Cashier', null]]);
  const log = db.prepare("SELECT actor FROM activity_log WHERE entity_type = 'staff'").all();
  assert.ok(log.length === 2 && log.every(l => l.actor === 'U supervisor'));
});

test('login_choices leave out linked, inactive, management and other-site logins; linking one of those is refused by name', async () => {
  const names = async () => (await call('GET', '/api/staff?site=SIL', 'supervisor')).body.login_choices.map(u => u.name);
  assert.deepStrictEqual(await names(), ['U admin', 'U checker', 'U supervisor', 'U supervisor both']);
  for (const as of ['gone', 'management', 'checkerRA']) {
    const res = await call('PUT', `/api/staff/${ana}/login`, 'supervisor', { user_id: users[as] });
    assert.strictEqual(res.status, 400, as);
    assert.match(res.body.error, /^The login U .* cannot be linked here\.$/, as);
  }
  assert.strictEqual((await call('PUT', `/api/staff/${ana}/login`, 'checker', { user_id: users.checker })).status, 403);
  assert.strictEqual((await call('PUT', `/api/staff/${ana}/login`, 'supervisor', { user_id: users.checker })).status, 200);
  assert.deepStrictEqual(await names(), ['U admin', 'U supervisor', 'U supervisor both'], 'a linked login is no longer offered');
  const linked = await call('PUT', `/api/staff/${ben}/login`, 'supervisor', { user_id: users.checker });
  assert.deepStrictEqual([linked.status, linked.body.error], [400, 'The login U checker cannot be linked here.']);
  assert.strictEqual((await call('GET', '/api/staff?site=SIL', 'checker')).body.staff[0].login.name, 'U checker');
  assert.strictEqual((await call('DELETE', `/api/staff/${ana}/login`, 'supervisor')).status, 200);
  assert.strictEqual((await call('PUT', `/api/staff/${ana}/login`, 'supervisor', { user_id: users.checker })).status, 200);
});

test('a sub-station or access at another site\'s station: refused without manage_staff there, allowed with it (adding and removing); no switch needed at the home site', async () => {
  const save = (as, subs, access = []) => call('PUT', `/api/staff/${ana}/stations`, as, { subs, access });
  const refused = await save('supervisor', [grill, dish]);
  assert.strictEqual(refused.status, 403);
  assert.match(refused.body.error, /Dish cannot be added or removed\. Nothing was saved\./);
  assert.strictEqual(count('staff_stations'), 0, 'the allowed Grill was not saved either');
  assert.strictEqual((await save('supRA', [dish])).status, 200, 'manage_staff at RA is enough for RA\'s station');
  assert.strictEqual((await save('supervisor', [dish, grill], [cashier])).status, 200, 'keeping Dish needs no switch at RA');
  assert.strictEqual((await save('supervisor', [grill], [cashier])).status, 403, 'removing Dish needs RA');
  assert.strictEqual((await save('supRA', [grill], [cashier])).status, 200, 'removing it with RA\'s switch, home site not needed');
  const kitchen = await save('supervisor', [grill], [cashier, grill]);
  assert.strictEqual(kitchen.status, 400);
  assert.match(kitchen.body.error, /Grill is a kitchen station/);
  const half = await call('PUT', `/api/staff/${ana}/stations`, 'supervisor', { subs: [grill] });
  assert.deepStrictEqual([half.status, half.body.error], [400, 'Send both lists: subs and access. Nothing was saved.'], 'a missing list never clears access');
  assert.strictEqual((await save('checker', [], [])).status, 403);
  assert.strictEqual((await save(null, [], [])).status, 401);
  const p = (await call('GET', '/api/staff?site=SIL', 'checker')).body.staff.find(x => x.id === ana);
  assert.deepStrictEqual([p.subs.map(x => x.name), p.access.map(x => x.name)], [['Grill'], ['Cashier']]);
});

test('cover order and "both" need manage_staff at the station\'s site; the list follows', async () => {
  assert.strictEqual((await call('PUT', `/api/staff/${ben}/stations`, 'supervisor', { subs: [grill], access: [] })).status, 200);
  const url = `/api/stations/${grill}/covers/${ben}`;
  assert.strictEqual((await call('PUT', url, 'supRA', { move: 'up' })).status, 403);
  assert.strictEqual((await call('PUT', url, 'checker', { both: true })).status, 403);
  assert.strictEqual((await call('PUT', url, null, { both: true })).status, 401);
  assert.strictEqual((await call('PUT', url, 'supervisor', { move: 'up' })).status, 200);
  assert.strictEqual((await call('PUT', url, 'supervisor', { both: true })).status, 200);
  assert.strictEqual((await call('PUT', `/api/stations/${cashier}/covers/${ana}`, 'supervisor', { both: true })).status, 404, 'access is not a cover');
  assert.strictEqual((await call('PUT', url, 'supervisor', {})).status, 400);
  const covers = (await call('GET', '/api/staff?site=SIL', 'checker')).body.covers.find(s => s.station_id === grill).covers;
  assert.deepStrictEqual(covers.map(c => [c.name, c.cover_order, c.both, c.home_site_code]), [['Ben', 1, 1, 'SIL'], ['Ana', 2, 0, 'SIL']]);
});

test('moving the home site needs manage_staff at both sites; the edit fields; switch off', async () => {
  assert.strictEqual((await call('PUT', `/api/staff/${ben}`, 'supervisor', { main_station_id: dish })).status, 403);
  assert.strictEqual((await call('PUT', `/api/staff/${ben}`, 'supRA', { main_station_id: dish })).status, 403);
  const edit = await call('PUT', `/api/staff/${ben}`, 'supervisor', { name: 'Ben C', usual_break: '2-3PM', also_station_id: grill, also_shift_id: '' });
  assert.strictEqual(edit.status, 400, 'Grill has rows');
  const rowId = (await call('GET', '/api/staff?site=SIL', 'supervisor')).body.station_choices.find(s => s.id === grill).shifts[0].id;
  const ok = await call('PUT', `/api/staff/${ben}`, 'supervisor', { name: 'Ben C', usual_break: '2-3PM', also_station_id: grill, also_shift_id: rowId });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  const moved = await call('PUT', `/api/staff/${ben}`, 'supBoth', { main_station_id: dish, also_station_id: null, also_shift_id: null });
  assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
  assert.deepStrictEqual((await call('GET', '/api/staff?site=RA', 'supRA')).body.staff.map(p => p.name), ['Ben C']);
  assert.strictEqual((await call('PUT', `/api/staff/${ben}`, 'supervisor', { active: false })).status, 403, 'his home is RA now');
  assert.strictEqual((await call('PUT', `/api/staff/${ben}`, 'supRA', { active: false })).status, 200);
  assert.strictEqual((await call('GET', '/api/staff?site=RA', 'supRA')).body.staff[0].active, 0);
  assert.strictEqual((await call('PUT', '/api/staff/9999', 'supervisor', { active: false })).status, 404);
});

test('a person whose main station is switched off shows the warning; the station is no longer offered', async () => {
  assert.strictEqual((await call('PUT', `/api/stations/${cashier}`, 'supervisor', { active: false })).status, 200);
  const body = (await call('GET', '/api/staff?site=SIL', 'supervisor')).body;
  assert.strictEqual(body.staff.find(p => p.id === ana).warning, 'Cashier is switched off. Pick another main station.');
  assert.ok(!body.station_choices.some(s => s.id === cashier));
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

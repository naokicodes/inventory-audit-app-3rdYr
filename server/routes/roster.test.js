// Step roster-week: the real roster router and currentUser over HTTP on an
// ephemeral port, against a throwaway DB file (DB_PATH set before the
// connection opens) - the same harness as staff.test.js. Made-up names only.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const TEST_DB = path.join(os.tmpdir(), `roster-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
const db = require('../db/connection.js');
const { currentUser, cookieFor } = require('./auth.js');
const { ensureRoleDefaults } = require('../db/permissions.js');
const stations = require('../engines/stations.js');
const staff = require('../engines/staff.js');
const router = require('./roster.js');

console.log('Roster Route Tests (roster-week, roster-day-status)\n');

db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
  ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
ensureRoleDefaults(db);
const roleId = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
const login = (name, role, sites) => {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId(role)).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  return id;
};
db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Restaurant F', 'FC')").run();
const users = {
  admin: login('U admin', 'admin', []),
  management: login('U management', 'management', []),
  sup: login('U supervisor RA', 'supervisor', ['RA']),
  chef: login('U head chef RA', 'head-chef', ['RA']),
  checker: login('U checker RA', 'checker', ['RA']),
  checkerFC: login('U checker FC', 'checker', ['FC']),
};
const setup = { actor: 'setup', source: 'MANUAL' };
const st = {
  grill: stations.createStation(db, { site_code: 'RA', name: 'Grill', kitchen: 1 }, setup).id,
  bar: stations.createStation(db, { site_code: 'RA', name: 'Bar' }, setup).id,
  fcKitchen: stations.createStation(db, { site_code: 'FC', name: 'FC Kitchen', kitchen: 1 }, setup).id,
};
st.opener = stations.createShift(db, st.grill, { name: 'Opener 9AM-8PM', kind: 'OPENER' }, setup).id;
const p = {
  ana: staff.createStaff(db, { name: 'Ana', main_station_id: st.grill, usual_break: '1-2PM' }, setup).id,
  ben: staff.createStaff(db, { name: 'Ben', main_station_id: st.bar }, setup).id,
};
const MON = '2026-11-30';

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

test('GET /api/roster/week: 401 logged out, 403 another restaurant, 400 without a site; management and admins read every site', async () => {
  const out = await call('GET', `/api/roster/week?site=RA&date=${MON}`, null);
  assert.deepStrictEqual([out.status, out.body.error], [401, 'Log in to see this']);
  const other = await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'checkerFC');
  assert.deepStrictEqual([other.status, other.body.error], [403, "This restaurant isn't one of yours."]);
  assert.strictEqual((await call('GET', '/api/roster/week', 'sup')).status, 400);
  for (const as of ['management', 'admin', 'checker']) {
    assert.strictEqual((await call('GET', `/api/roster/week?site=RA&date=${MON}`, as)).status, 200, as);
  }
});

test('GET /api/roster/week: the week, who may change what, and the station choices', async () => {
  const sup = (await call('GET', `/api/roster/week?site=RA&date=2026-12-03`, 'sup')).body;
  assert.strictEqual(sup.monday, MON);
  assert.deepStrictEqual([sup.can_edit_all, sup.can_edit_kitchen, sup.can_manage_staff], [true, false, true]);
  assert.match(sup.business_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepStrictEqual(sup.people.map(x => [x.name, x.can_edit]), [['Ana', 'all'], ['Ben', 'all']]);
  assert.deepStrictEqual(sup.station_choices.map(s => `${s.site_code}:${s.name}`), ['FC:FC Kitchen', 'RA:Grill', 'RA:Bar']);
  assert.deepStrictEqual(sup.stations[0].rows.map(r => r.name), ['Opener 9AM-8PM']);
  assert.deepStrictEqual(Object.keys(sup.short), sup.dates);
  const chef = (await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'chef')).body;
  assert.deepStrictEqual([chef.can_edit_all, chef.can_edit_kitchen, chef.can_manage_staff], [false, true, false]);
  assert.deepStrictEqual(chef.station_choices.map(s => s.name), ['Grill'], 'kitchen stations where the head chef has roster_kitchen');
  const checker = (await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'checker')).body;
  assert.deepStrictEqual([checker.can_edit_all, checker.can_edit_kitchen], [false, false]);
  assert.ok(checker.people.every(x => x.can_edit === null));
  assert.deepStrictEqual(checker.station_choices, []);
  assert.strictEqual((await call('GET', '/api/roster/week?site=RA&date=2026-02-30', 'sup')).status, 400);
});

test('PUT /api/roster/entry: the supervisor places Ana on a row with a break; "changed by" is their name; logged', async () => {
  const before = count('activity_log');
  const res = await call('PUT', '/api/roster/entry', 'sup',
    { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener, break_text: '1-2PM' });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.deepStrictEqual([res.body.entry.shift_name, res.body.entry.break_text, res.body.entry.changed_by], ['Opener 9AM-8PM', '1-2PM', 'U supervisor RA']);
  assert.strictEqual(count('activity_log'), before + 1);
  const week = (await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'checker')).body;
  assert.strictEqual(week.entries.find(e => e.staff_id === p.ana).changed_by, 'U supervisor RA');
  assert.ok(!week.short[MON].some(s => s.row_name === 'Opener 9AM-8PM'), 'the row is no longer short');
});

test('PUT /api/roster/entry: 401 logged out, 403 for a checker and for a head chef on a Bar person, 400 for bad input', async () => {
  const body = { staff_id: p.ben, date: MON, status: 'REST_DAY' };
  assert.strictEqual((await call('PUT', '/api/roster/entry', null, body)).status, 401);
  assert.strictEqual((await call('PUT', '/api/roster/entry', 'checker', body)).status, 403);
  const chef = await call('PUT', '/api/roster/entry', 'chef', body);
  assert.deepStrictEqual([chef.status, chef.body.error], [403, 'You can set day offs for kitchen people only. Ben is not one.']);
  assert.strictEqual((await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ben, date: MON, status: 'ON_DUTY' })).status, 400);
  assert.strictEqual((await call('PUT', '/api/roster/entry', 'sup', { staff_id: 9999, date: MON, status: 'REST_DAY' })).status, 404);
  const kitchen = await call('PUT', '/api/roster/entry', 'chef', { staff_id: p.ana, date: '2026-12-01', status: 'REST_DAY' });
  assert.strictEqual(kitchen.status, 200, 'a head chef sets a kitchen person\'s day off');
});

test('DELETE /api/roster/entry: another job, then the whole day', async () => {
  const add = await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar });
  assert.strictEqual(add.status, 200, JSON.stringify(add.body));
  assert.deepStrictEqual((await call('DELETE', '/api/roster/entry', 'sup', { staff_id: p.ana, date: MON, slot: 2 })).body.removed, [2]);
  assert.strictEqual((await call('DELETE', '/api/roster/entry', 'checker', { staff_id: p.ana, date: MON, slot: 1 })).status, 403);
  assert.deepStrictEqual((await call('DELETE', '/api/roster/entry', 'sup', { staff_id: p.ana, date: MON })).body.removed, [1]);
  assert.strictEqual((await call('DELETE', '/api/roster/entry', null, { staff_id: p.ana, date: MON })).status, 401);
});

test('POST /api/roster/start-week: roster_all at the site only; copies last week\'s day offs, then refuses', async () => {
  // The week of 2026-11-23 (no day offs yet), from the week before.
  const monday = '2026-11-23';
  await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ben, date: '2026-11-17', status: 'REST_DAY' });
  assert.strictEqual((await call('POST', '/api/roster/start-week', null, { site: 'RA', monday })).status, 401);
  assert.strictEqual((await call('POST', '/api/roster/start-week', 'chef', { site: 'RA', monday })).status, 403);
  const ok = await call('POST', '/api/roster/start-week', 'sup', { site: 'RA', monday });
  assert.deepStrictEqual([ok.status, ok.body.copied], [200, 1]);
  const ben = db.prepare("SELECT status FROM roster_entries WHERE staff_id = ? AND business_date = '2026-11-24'").get(p.ben);
  assert.strictEqual(ben.status, 'REST_DAY');
  const again = await call('POST', '/api/roster/start-week', 'sup', { site: 'RA', monday });
  assert.deepStrictEqual([again.status, again.body.error], [400, 'Day offs are already set for this week']);
});

test('PUT /api/roster/day-note: roster_all only; saved, replaced, removed by a blank', async () => {
  assert.strictEqual((await call('PUT', '/api/roster/day-note', 'chef', { site: 'RA', date: MON, note: 'x' })).status, 403);
  assert.strictEqual((await call('PUT', '/api/roster/day-note', null, { site: 'RA', date: MON, note: 'x' })).status, 401);
  assert.strictEqual((await call('PUT', '/api/roster/day-note', 'sup', { site: 'RA', date: MON, note: 'Uniform: BLACK' })).body.note, 'Uniform: BLACK');
  const week = async () => (await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'checker')).body.day_notes;
  assert.deepStrictEqual(await week(), { [MON]: 'Uniform: BLACK' });
  await call('PUT', '/api/roster/day-note', 'sup', { site: 'RA', date: MON, note: '' });
  assert.deepStrictEqual(await week(), {});
});

test('an admin places an RA person at FC: RA\'s week has the entry at FC, FC\'s week lists them as a visitor', async () => {
  const res = await call('PUT', '/api/roster/entry', 'admin', { staff_id: p.ana, date: '2026-12-02', status: 'ON_DUTY', station_id: st.fcKitchen });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  const ra = (await call('GET', '/api/roster/week?site=RA&date=2026-12-02', 'admin')).body;
  assert.strictEqual(ra.entries.find(e => e.staff_id === p.ana && e.business_date === '2026-12-02').site_code, 'FC');
  const fc = (await call('GET', '/api/roster/week?site=FC&date=2026-12-02', 'admin')).body;
  assert.deepStrictEqual(fc.people.map(x => [x.name, x.visitor, x.home_site]), [['Ana', true, 'RA']]);
});

test('next_week_has_entries turns true once next week has an entry at the site', async () => {
  assert.strictEqual((await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'sup')).body.next_week_has_entries, false);
  await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ben, date: '2026-12-08', status: 'REST_DAY' });
  assert.strictEqual((await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'sup')).body.next_week_has_entries, true);
});

test('a switched-off station is not offered: gone from station_choices, its entry stays; the page lists only those choices', async () => {
  const pastry = stations.createStation(db, { site_code: 'RA', name: 'Pastry' }, setup).id;
  const cara = staff.createStaff(db, { name: 'Cara', main_station_id: pastry }, setup).id;
  const res = await call('PUT', '/api/roster/entry', 'sup', { staff_id: cara, date: MON, status: 'ON_DUTY', station_id: pastry });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  stations.updateStation(db, pastry, { active: 0 }, setup);
  const week = (await call('GET', `/api/roster/week?site=RA&date=${MON}`, 'sup')).body;
  assert.ok(!week.station_choices.some(s => s.id === pastry), 'Pastry is not a choice once switched off');
  assert.strictEqual(week.entries.find(e => e.staff_id === cara).station_id, pastry, 'the entry on it stays');
  const page = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'roster.html'), 'utf8');
  assert.ok(!page.includes('(off)'), 'the person sheet adds no "(off)" station to the list');
});

// --- Step roster-day-status ---

const DAY = '2026-12-14'; // a Monday with nothing else set

test('GET /api/roster/head-count: 401 logged out, 403 another restaurant; the day\'s totals, "not set" when empty', async () => {
  assert.strictEqual((await call('GET', `/api/roster/head-count?site=RA&date=${DAY}`, null)).status, 401);
  assert.strictEqual((await call('GET', `/api/roster/head-count?site=RA&date=${DAY}`, 'checkerFC')).status, 403);
  assert.strictEqual((await call('GET', '/api/roster/head-count', 'sup')).status, 400);
  const empty = (await call('GET', `/api/roster/head-count?site=RA&date=${DAY}`, 'checker')).body;
  assert.deepStrictEqual([empty.present, empty.head_count, empty.roster_set], [0, 0, false]);
  await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ana, date: DAY, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener });
  await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ben, date: DAY, status: 'REST_DAY' });
  const day = (await call('GET', `/api/roster/head-count?site=RA&date=${DAY}`, 'checker')).body;
  assert.deepStrictEqual([day.site_code, day.date, day.present, day.day_off, day.leave, day.head_count, day.roster_set], ['RA', DAY, 1, 1, 0, 2, true]);
  // A day nothing else in this file touches: an absent person stays in the head count (roster-fill-ii).
  const OWN = '2027-05-05';
  await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ben, date: OWN, status: 'REST_DAY' });
  await call('POST', '/api/roster/absent', 'sup', { staff_id: p.ana, date: OWN, reason: 'no show' });
  const absent = (await call('GET', `/api/roster/head-count?site=RA&date=${OWN}`, 'checker')).body;
  assert.deepStrictEqual([absent.present, absent.day_off, absent.absent, absent.head_count], [0, 1, 1, 2], 'Ana absent, Ben off: head count 2');
  assert.strictEqual((await call('GET', '/api/roster/head-count?site=RA&date=2026-02-30', 'sup')).status, 400);
});

test('POST /api/roster/leave, /absent and /swap: 401 logged out, 403 for a checker; the supervisor\'s saves land', async () => {
  const leave = { staff_id: p.ben, from: '2026-12-15', to: '2026-12-16', type: 'LEAVE', reason: 'Family trip' };
  assert.strictEqual((await call('POST', '/api/roster/leave', null, leave)).status, 401);
  assert.strictEqual((await call('POST', '/api/roster/leave', 'checker', leave)).status, 403);
  const refused = await call('POST', '/api/roster/leave', 'sup', { ...leave, reason: '' });
  assert.deepStrictEqual([refused.status, refused.body], [400, { error: 'Leave needs a reason' }]);
  // The whole rejected interval, from the request's first day: a partial write on any day would show.
  const inRange = () => db.prepare("SELECT COUNT(*) AS n FROM roster_entries WHERE business_date >= ? AND staff_id = ?").get(leave.from, p.ben).n;
  const before = inRange();
  const nonsense = await call('POST', '/api/roster/leave', 'sup', { ...leave, to: '2028-01-01' });
  assert.deepStrictEqual([nonsense.status, nonsense.body.error], [400, 'That is more than 366 days. Check the dates.']);
  assert.strictEqual(inRange(), before, 'the refusal wrote nothing');
  assert.strictEqual((await call('POST', '/api/roster/leave', 'sup', leave)).body.days, 2);
  const absent = { staff_id: p.ana, date: DAY, reason: 'no show', cover_staff_id: p.ben };
  assert.strictEqual((await call('POST', '/api/roster/absent', null, absent)).status, 401);
  assert.strictEqual((await call('POST', '/api/roster/absent', 'checker', absent)).status, 403);
  const done = await call('POST', '/api/roster/absent', 'sup', absent);
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  assert.deepStrictEqual([done.body.entry.status, done.body.cover.covering_staff_id, done.body.cover.shift_name], ['ABSENT', p.ana, 'Opener 9AM-8PM']);
  const swap = { staff_id: p.ana, date: '2026-12-15', other_staff_id: p.ben };
  assert.strictEqual((await call('POST', '/api/roster/swap', null, swap)).status, 401);
  assert.strictEqual((await call('POST', '/api/roster/swap', 'checker', swap)).status, 403);
  assert.deepStrictEqual((await call('POST', '/api/roster/swap', 'sup', swap)).body, { ok: true, swapped: 1 });
  const ana = db.prepare("SELECT status FROM roster_entries WHERE staff_id = ? AND business_date = '2026-12-15'").get(p.ana);
  assert.strictEqual(ana.status, 'LEAVE', 'Ben\'s leave day went to Ana');
});

test('the month counts are in the week read for roster_all and management, and absent from it for anyone else', async () => {
  const counts = async as => (await call('GET', `/api/roster/week?site=RA&date=${DAY}`, as)).body;
  const sup = await counts('sup');
  assert.strictEqual(sup.counts_month, '2026-12');
  assert.deepStrictEqual(sup.people.find(x => x.id === p.ben).month_counts, { absent: 0, leave: 1, sick_leave: 0 });
  assert.deepStrictEqual(sup.people.find(x => x.id === p.ana).month_counts, { absent: 1, leave: 1, sick_leave: 0 });
  assert.ok((await counts('management')).people.find(x => x.id === p.ana).month_counts, 'management sees them');
  for (const as of ['checker', 'chef']) {
    const week = await counts(as);
    assert.ok(!('counts_month' in week) && week.people.every(x => !('month_counts' in x)), `${as}: left out`);
  }
  assert.deepStrictEqual(Object.keys(sup.totals), sup.dates);
});

test('ADR-136 over HTTP: a head chef marks a kitchen person absent; leave for a Bar person and a swap are refused', async () => {
  const day = '2026-12-21';
  await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ana, date: day, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener });
  const ok = await call('POST', '/api/roster/absent', 'chef', { staff_id: p.ana, date: day, reason: 'no show' });
  assert.deepStrictEqual([ok.status, ok.body.entry && ok.body.entry.status], [200, 'ABSENT'], JSON.stringify(ok.body));
  const bar = await call('POST', '/api/roster/leave', 'chef', { staff_id: p.ben, from: day, reason: 'trip' });
  assert.deepStrictEqual([bar.status, bar.body.error], [403, 'You can set leave for kitchen people only. Ben is not one.']);
  assert.strictEqual((await call('POST', '/api/roster/swap', 'chef', { staff_id: p.ana, date: day, other_staff_id: p.ben })).status, 403);
  // Floater stays with roster_all, even for a kitchen person at the chef's site.
  const floater = await call('PUT', '/api/roster/entry', 'chef', { staff_id: p.ana, date: '2026-12-22', status: 'FLOATER' });
  assert.deepStrictEqual([floater.status, floater.body.error], [403, "You cannot change Ana's roster."]);
  const swap = await call('POST', '/api/roster/swap', 'chef', { staff_id: p.ana, date: day, other_staff_id: p.ben });
  assert.deepStrictEqual([swap.status, swap.body.error], [403, 'Swapping days needs the full roster switch for Ana.']);
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM roster_entries WHERE business_date = '2026-12-22'").get().n, 0, 'the refused Floater wrote nothing');
  assert.strictEqual((await call('PUT', '/api/roster/entry', 'sup', { staff_id: p.ana, date: '2026-12-22', status: 'FLOATER' })).status, 200, 'the supervisor may');
});

test('the week read carries the swaps on both people\'s days', async () => {
  const week = (await call('GET', `/api/roster/week?site=RA&date=${DAY}`, 'checker')).body;
  const swaps = week.swaps.filter(s => s.date === '2026-12-15').map(s => [s.staff_id, s.with_staff_id]).sort();
  assert.deepStrictEqual(swaps, [[p.ana, p.ben], [p.ben, p.ana]].sort());
});

test('a cover from another restaurant is listed read only (can_edit null) on the week read', async () => {
  const fcPerson = staff.createStaff(db, { name: 'Fely', main_station_id: st.fcKitchen }, setup).id;
  staff.setStations(db, fcPerson, { subs: [st.grill], access: [] }, setup);
  const week = (await call('GET', `/api/roster/week?site=RA&date=${DAY}`, 'admin')).body;
  const fely = week.people.find(x => x.id === fcPerson);
  assert.deepStrictEqual([fely.cover_only, fely.can_edit, 'month_counts' in fely], [true, null, false]);
});

// Step roster-fill: a week nothing else in this file touches.
test('POST /api/roster/fill and /undo-fill: roster_all at the site only; Fill places the week, Undo Fill takes it back', async () => {
  const monday = '2027-03-01';
  const body = { site: 'RA', monday };
  const before = count('roster_entries');
  assert.strictEqual((await call('POST', '/api/roster/fill', null, body)).status, 401);
  for (const as of ['chef', 'checker', 'checkerFC']) {
    assert.strictEqual((await call('POST', '/api/roster/fill', as, body)).status, 403, as);
    assert.strictEqual((await call('POST', '/api/roster/undo-fill', as, body)).status, 403, as);
  }
  assert.strictEqual(count('roster_entries'), before, 'nothing written on a refusal');
  const out = await call('POST', '/api/roster/fill', 'sup', { site: 'RA', monday: '2027-03-03' });
  assert.strictEqual(out.status, 200);
  assert.strictEqual(out.body.monday, monday, 'any date in the week');
  assert.strictEqual(out.body.placed, count('roster_entries') - before);
  const homeRA = db.prepare("SELECT COUNT(*) AS n FROM staff st JOIN stations m ON m.id = st.main_station_id WHERE m.site_code = 'RA' AND st.active = 1 AND m.active = 1").get().n;
  assert.strictEqual(out.body.placed, homeRA * 7, 'each active RA person once a day (no also works here)');
  assert.ok(Array.isArray(out.body.shorts) && out.body.shorts.every(s => s.date && s.missing === s.minimum - s.on_duty));
  assert.deepStrictEqual(out.body.unplaced, [], 'everyone Fill tried (main station switched on) was placed: Fill names nobody (roster-fill-ii)');
  const week = (await call('GET', `/api/roster/week?site=RA&date=${monday}`, 'sup')).body;
  const ana = week.entries.find(e => e.staff_id === p.ana && e.business_date === monday);
  assert.deepStrictEqual([ana.filled, ana.station_id, ana.station_shift_id, ana.break_text, ana.changed_by], [1, st.grill, st.opener, '1-2PM', 'U supervisor RA'],
    'Ana on the Grill opener with her usual break');
  const undo = await call('POST', '/api/roster/undo-fill', 'sup', body);
  assert.deepStrictEqual([undo.status, undo.body.removed], [200, out.body.placed]);
  assert.strictEqual(count('roster_entries'), before);
  const empty = await call('POST', '/api/roster/fill', 'admin', { site: 'FC', monday: 'soon' });
  assert.deepStrictEqual([empty.status, empty.body.error], [400, 'monday must be a date like 2026-11-22']);
});

test('POST /api/roster/day-offs: 401 logged out; a head chef refused for a bar person, nothing saved; the supervisor\'s Save lands and returns the week', async () => {
  const monday = '2027-03-01';
  const tue = '2027-03-02';
  const body = changes => ({ site: 'RA', monday, changes });
  const before = count('roster_entries');
  const out = await call('POST', '/api/roster/day-offs', null, body([{ staff_id: p.ana, date: monday, status: 'REST_DAY' }]));
  assert.deepStrictEqual([out.status, out.body.error], [401, 'Log in first']);
  const chef = await call('POST', '/api/roster/day-offs', 'chef', body([
    { staff_id: p.ana, date: monday, status: 'REST_DAY' },
    { staff_id: p.ben, date: monday, status: 'REST_DAY' },
  ]));
  assert.deepStrictEqual([chef.status, chef.body.error], [403, 'You can set day offs for kitchen people only. Ben is not one.']);
  const empty = await call('POST', '/api/roster/day-offs', 'sup', body([]));
  assert.deepStrictEqual([empty.status, empty.body.error], [400, 'Nothing to save']);
  assert.strictEqual(count('roster_entries'), before, 'nothing saved');
  const saved = await call('POST', '/api/roster/day-offs', 'sup', body([
    { staff_id: p.ana, date: monday, status: 'REST_DAY' },
    { staff_id: p.ben, date: tue, status: 'LEAVE', reason: 'Family visit' },
  ]));
  assert.strictEqual(saved.status, 200);
  assert.deepStrictEqual([saved.body.ok, saved.body.monday, saved.body.replaced], [true, monday, []]);
  const set = saved.body.entries.filter(e => [p.ana, p.ben].includes(e.staff_id)).map(e => [e.staff_id, e.business_date, e.status, e.reason]);
  assert.deepStrictEqual(set, [[p.ana, monday, 'REST_DAY', null], [p.ben, tue, 'LEAVE', 'Family visit']]);
  const removed = await call('POST', '/api/roster/day-offs', 'sup', body([{ staff_id: p.ana, date: monday, status: null }, { staff_id: p.ben, date: tue, status: null }]));
  assert.strictEqual(removed.status, 200);
  assert.strictEqual(count('roster_entries'), before);
});

// Step tonight-picks: the Tonight panel's three routes.
test('tonight picks: read for anyone at the site, pick and end need pick_tonight, 401 / 403 / 400 answers', async () => {
  const today = require('../businessDay.js').businessDate(new Date());
  // The tests above write fixed dates (DAY = 2026-12-14, the swap on 12-15, 12-21, 12-22). On those
  // real days today is one of them, so start today's roster empty here: this test needs today.
  db.prepare('DELETE FROM roster_entries WHERE business_date = ?').run(today);
  db.prepare("INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', 'Landing', 'MEAT')").run();
  stations.linkSheet(db, st.grill, db.prepare("SELECT id FROM sheet_definitions WHERE category = 'Landing'").get().id, setup);
  const anaLogin = login('Login Ana', 'checker', ['RA']);
  staff.linkUser(db, p.ana, anaLogin, setup);
  db.prepare(`INSERT INTO roster_entries (business_date, staff_id, slot, site_code, station_id, status)
              VALUES (?, ?, 1, 'RA', ?, 'ON_DUTY')`).run(today, p.ana, st.grill);
  const url = `/api/tonight?site=RA&date=${today}`;
  assert.deepStrictEqual((await call('GET', url, null)).status, 401);
  assert.strictEqual((await call('GET', url, 'checkerFC')).status, 403);
  assert.strictEqual((await call('GET', `/api/tonight?date=${today}`, 'chef')).status, 400);
  assert.strictEqual((await call('GET', '/api/tonight?site=RA&date=2026-02-30', 'chef')).status, 400);
  const read = await call('GET', url, 'checker');
  assert.strictEqual(read.status, 200);
  assert.strictEqual(read.body.can_pick, false);
  assert.deepStrictEqual(read.body.stations.map(s => s.name), ['Grill']);
  assert.deepStrictEqual(read.body.candidates.map(c => c.name), ['Ana']);
  const body = { station_id: st.grill, staff_id: p.ana, date: today };
  assert.strictEqual((await call('POST', '/api/tonight/picks', null, body)).status, 401);
  assert.strictEqual((await call('POST', '/api/tonight/picks', 'checker', body)).status, 403);
  assert.strictEqual(count('night_picks'), 0);
  const made = await call('POST', '/api/tonight/picks', 'chef', body);
  assert.strictEqual(made.status, 200);
  assert.strictEqual(made.body.pick.staff_id, p.ana);
  const again = await call('GET', url, 'chef');
  assert.strictEqual(again.body.can_pick, true);
  assert.strictEqual(again.body.stations[0].live[0].name, 'Ana');
  assert.strictEqual((await call('POST', '/api/tonight/picks', 'chef', { ...body, date: '2020-01-01' })).status, 400);
  assert.strictEqual((await call('POST', `/api/tonight/picks/${made.body.pick.id}/end`, 'checker')).status, 403);
  assert.strictEqual((await call('POST', `/api/tonight/picks/${made.body.pick.id}/end`, 'chef')).status, 200);
  assert.strictEqual((await call('POST', `/api/tonight/picks/${made.body.pick.id}/end`, 'chef')).status, 400);
  assert.strictEqual((await call('POST', '/api/tonight/picks/9999/end', 'chef')).status, 404);
  assert.strictEqual((await call('GET', url, 'chef')).body.stations[0].ended.length, 1);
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

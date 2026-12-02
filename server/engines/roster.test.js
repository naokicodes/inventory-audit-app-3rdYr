// Step roster-week: placements, more jobs a day, day offs, Start the week,
// the day note, the short rows and who may change what. In-memory DB from
// schema.sql. Made-up names only.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { ensureRoleDefaults } = require('../db/permissions.js');
const stations = require('./stations.js');
const staff = require('./staff.js');
const r = require('./roster.js');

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

console.log('Roster Engine Tests (roster-week)\n');

const setup = { actor: 'Test Admin', source: 'MANUAL' };
const MON = '2026-11-30'; // a Monday
const TUE = '2026-12-01';
const SUN_BEFORE = '2026-11-29';

// RA: Grill (kitchen; rows Opener and Closer, minimum 1 each), Bar (no rows,
// minimum 1), Commissary (no rows, minimum 0). FC: FC Kitchen (kitchen, no
// rows), FC Bar. People: Ana and Dan (Grill), Ben (Bar), Cora (Commissary),
// Eve (FC Bar). Logins: a supervisor and a head chef at RA, a head chef at
// FC, a checker at RA.
function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Restaurant F', 'FC')").run();
  db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
    ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
  ensureRoleDefaults(db); // supervisor: roster_all; head-chef: roster_kitchen
  const role = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const login = (name, roleName, site) => {
    const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, role(roleName)).lastInsertRowid);
    if (site) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, site);
    return db.prepare('SELECT u.*, r.can_admin, r.read_only FROM users u JOIN roles r ON r.id = u.default_role_id WHERE u.id = ?').get(id);
  };
  const users = {
    sup: login('Test Supervisor RA', 'supervisor', 'RA'),
    chef: login('Test Head Chef RA', 'head-chef', 'RA'),
    chefFC: login('Test Head Chef FC', 'head-chef', 'FC'),
    checker: login('Test Checker RA', 'checker', 'RA'),
    admin: login('Test Admin', 'admin', null),
  };
  const st = {
    grill: stations.createStation(db, { site_code: 'RA', name: 'Grill', kitchen: 1 }, setup).id,
    bar: stations.createStation(db, { site_code: 'RA', name: 'Bar' }, setup).id,
    commissary: stations.createStation(db, { site_code: 'RA', name: 'Commissary', min_people: 0 }, setup).id,
    fcKitchen: stations.createStation(db, { site_code: 'FC', name: 'FC Kitchen', kitchen: 1 }, setup).id,
    fcBar: stations.createStation(db, { site_code: 'FC', name: 'FC Bar' }, setup).id,
  };
  st.opener = stations.createShift(db, st.grill, { name: 'Opener 9AM-8PM', kind: 'OPENER' }, setup).id;
  st.closer = stations.createShift(db, st.grill, { name: 'Closer 2PM-Close', kind: 'CLOSER' }, setup).id;
  const person = (name, station) => staff.createStaff(db, { name, main_station_id: station, usual_break: '1-2PM' }, setup).id;
  const p = {
    ana: person('Ana', st.grill),
    dan: person('Dan', st.grill),
    ben: person('Ben', st.bar),
    cora: person('Cora', st.commissary),
    eve: person('Eve', st.fcBar),
  };
  const as = user => ({ user, actor: user.name, source: 'MANUAL' });
  return { db, users, st, p, as };
}
const refusal = fn => { try { fn(); } catch (err) { return { status: err.status, message: err.message }; } return null; };
const entries = (db, staffId, date) => db.prepare('SELECT * FROM roster_entries WHERE staff_id = ? AND business_date = ? ORDER BY slot').all(staffId, date);
const logs = (db, type = 'roster_entries') => db.prepare('SELECT * FROM activity_log WHERE entity_type = ? ORDER BY id').all(type);

test('ON_DUTY needs a station and, where it has rows, one of its rows; a day off refuses a station', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY' }, sup)), { status: 400, message: 'Pick a station' });
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill }, sup)).message, /Grill has rows: pick the row/);
  const otherRow = stations.createShift(db, st.fcKitchen, { name: 'FC Opener' }, setup).id;
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: otherRow }, sup)).message, /That row is not at Grill/);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'REST_DAY', station_id: st.grill }, sup)).message, /A day off has no station/);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'LEAVE' }, sup)).message, /Only On duty or Day off/);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: '2026-13-01', status: 'REST_DAY' }, sup)).message, /date must be a date/);
  assert.strictEqual(entries(db, p.ana, MON).length, 0, 'nothing written on a refusal');
  const out = r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener, break_text: ' 1-2PM ', note: '9-12NN' }, sup);
  assert.deepStrictEqual([out.entry.slot, out.entry.site_code, out.entry.shift_name, out.entry.break_text, out.entry.note, out.entry.changed_by],
    [1, 'RA', 'Opener 9AM-8PM', '1-2PM', '9-12NN', 'Test Supervisor RA']);
  const bar = r.setEntry(db, { staff_id: p.ben, date: MON, status: 'ON_DUTY', station_id: st.bar }, sup);
  assert.strictEqual(bar.entry.station_shift_id, null, 'a station without rows takes no row');
});

test('a switched-off station, row or person cannot be chosen; an entry on a switched-off station stays', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  r.setEntry(db, { staff_id: p.ben, date: MON, status: 'ON_DUTY', station_id: st.bar }, sup);
  stations.updateStation(db, st.bar, { active: 0 }, setup);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'ON_DUTY', station_id: st.bar }, sup)).message, /Bar is switched off/);
  stations.updateShift(db, st.closer, { active: 0 }, setup);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: TUE, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer }, sup)).message, /Closer 2PM-Close is switched off/);
  const week = r.getWeek(db, 'RA', TUE);
  const barStation = week.stations.find(s => s.id === st.bar);
  assert.ok(barStation && barStation.active === 0, 'the switched-off station is listed because an entry is on it');
  assert.strictEqual(week.entries.find(e => e.staff_id === p.ben).station_active, 0);
  staff.updateStaff(db, p.dan, { active: 0 }, setup);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.dan, date: MON, status: 'REST_DAY' }, sup)).message, /Dan is switched off/);
  assert.ok(!r.getWeek(db, 'RA', MON).people.some(x => x.id === p.dan), 'a switched-off person with no entry is not in the week');
});

test('a placement at another site sets site_code there; the person shows in both weeks (home and visitor)', () => {
  const { db, st, p, users, as } = freshDb();
  const out = r.setEntry(db, { staff_id: p.ana, date: TUE, status: 'ON_DUTY', station_id: st.fcKitchen }, as(users.sup));
  assert.strictEqual(out.entry.site_code, 'FC');
  const ra = r.getWeek(db, 'RA', MON);
  const fc = r.getWeek(db, 'FC', MON);
  const anaRA = ra.people.find(x => x.id === p.ana);
  const anaFC = fc.people.find(x => x.id === p.ana);
  assert.deepStrictEqual([anaRA.visitor, anaRA.home_site], [false, 'RA']);
  assert.deepStrictEqual([anaFC.visitor, anaFC.home_site], [true, 'RA']);
  assert.strictEqual(ra.entries.find(e => e.staff_id === p.ana).site_code, 'FC', "RA's week has the entry at FC");
  assert.strictEqual(fc.entries.find(e => e.staff_id === p.ana).station_name, 'FC Kitchen');
  assert.ok(fc.people.find(x => x.id === p.eve), 'FC still lists its own people');
});

test('a supervisor (roster_all at the home site) changes everything; a checker nothing', () => {
  const { db, st, p, users, as } = freshDb();
  for (const [id, station] of [[p.ben, st.bar], [p.cora, st.commissary], [p.ana, st.bar]]) {
    assert.strictEqual(r.setEntry(db, { staff_id: id, date: MON, status: 'ON_DUTY', station_id: station }, as(users.sup)).entry.status, 'ON_DUTY');
  }
  assert.strictEqual(r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'REST_DAY' }, as(users.sup)).entry.status, 'REST_DAY');
  assert.strictEqual(refusal(() => r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'REST_DAY' }, as(users.checker))).status, 403);
  assert.strictEqual(refusal(() => r.setEntry(db, { staff_id: p.eve, date: TUE, status: 'REST_DAY' }, as(users.sup))).status, 403, 'not at another site');
  assert.strictEqual(refusal(() => r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'REST_DAY' }, {})).status, 401);
});

test('a head chef sets a kitchen person\'s day off, cannot move them to Bar, and cannot touch a Bar person', () => {
  const { db, st, p, users, as } = freshDb();
  const chef = as(users.chef);
  r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, chef);
  assert.strictEqual(r.setEntry(db, { staff_id: p.ana, date: MON, status: 'REST_DAY' }, chef).entry.status, 'REST_DAY');
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.ana, date: TUE, status: 'ON_DUTY', station_id: st.bar }, chef)),
    { status: 403, message: 'You can place people at kitchen stations only. Bar is not one.' });
  assert.strictEqual(refusal(() => r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'REST_DAY' }, chef)).status, 403);
  r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'ON_DUTY', station_id: st.bar }, as(users.sup));
  assert.strictEqual(refusal(() => r.deleteEntry(db, { staff_id: p.ben, date: TUE }, chef)).status, 403);
});

test('roster_kitchen: the commissary person\'s kitchen job is editable, his commissary job is not', () => {
  const { db, st, p, users, as } = freshDb();
  const chef = as(users.chef);
  r.setEntry(db, { staff_id: p.cora, date: MON, status: 'ON_DUTY', station_id: st.commissary }, as(users.sup));
  const job = r.setEntry(db, { staff_id: p.cora, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer }, chef);
  assert.strictEqual(job.entry.slot, 2);
  r.setEntry(db, { staff_id: p.cora, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener, break_text: '3-4' }, chef);
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.cora, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer }, chef)),
    { status: 403, message: "This removes Cora's Commissary job. You can change kitchen jobs only." });
  assert.strictEqual(r.deleteEntry(db, { staff_id: p.cora, date: MON, slot: 2 }, chef).removed[0], 2);
  assert.strictEqual(refusal(() => r.deleteEntry(db, { staff_id: p.cora, date: MON, slot: 1 }, chef)).status, 403);
});

test('a roster_kitchen day off over a bar job is refused, naming the job', () => {
  const { db, st, p, users, as } = freshDb();
  r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.bar }, as(users.sup));
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'REST_DAY' }, as(users.chef))),
    { status: 403, message: "This removes Ana's Bar job. You can change kitchen jobs only." });
  assert.strictEqual(entries(db, p.ana, MON)[0].status, 'ON_DUTY', 'nothing changed');
});

test('the head chef\'s rights at another site\'s kitchen are refused', () => {
  const { db, st, p, users, as } = freshDb();
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.fcKitchen }, as(users.chef))),
    { status: 403, message: 'You cannot change the roster at FC.' });
  // FC's head chef has no rights over an RA person's day off.
  assert.strictEqual(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'REST_DAY' }, as(users.chefFC))).status, 403);
});

test('more jobs a day: a second, third and fourth only ON_DUTY on ON_DUTY at another row or station', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup)).message, /Put Ana on duty first/);
  r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup)).message,
    /Ana already works Opener 9AM-8PM that day/);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'REST_DAY' }, sup)).message, /A day off is the whole day/);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, slot: 3, status: 'ON_DUTY', station_id: st.bar }, sup)).message, /Add the next job/);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer }, sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 3, status: 'ON_DUTY', station_id: st.bar }, sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 4, status: 'ON_DUTY', station_id: st.commissary }, sup);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, slot: 5, status: 'ON_DUTY', station_id: st.bar }, sup)).message, /Ana already works Bar that day/);
  assert.deepStrictEqual(entries(db, p.ana, MON).map(e => e.slot), [1, 2, 3, 4]);
});

test('slot 1 set to a day off removes the other jobs in the same change, logged as DELETE rows', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup);
  const before = logs(db).length;
  const out = r.setEntry(db, { staff_id: p.ana, date: MON, status: 'REST_DAY' }, sup);
  assert.deepStrictEqual(out.removed.map(e => e.station_name), ['Bar']);
  assert.deepStrictEqual(entries(db, p.ana, MON).map(e => [e.slot, e.status]), [[1, 'REST_DAY']]);
  const rows = logs(db).slice(before);
  assert.deepStrictEqual(rows.map(l => l.action), ['DELETE', 'UPDATE']);
  assert.strictEqual(JSON.parse(rows[1].before).status, 'ON_DUTY');
  assert.strictEqual(JSON.parse(rows[1].after).status, 'REST_DAY');
  assert.ok(rows.every(l => l.actor === 'Test Supervisor RA' && l.source === 'MANUAL'));
});

test('DELETE slot 1 removes the day with its other jobs; slot 2 only itself; each logged', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 3, status: 'ON_DUTY', station_id: st.commissary }, sup);
  assert.deepStrictEqual(r.deleteEntry(db, { staff_id: p.ana, date: MON, slot: 2 }, sup).removed, [2]);
  assert.deepStrictEqual(entries(db, p.ana, MON).map(e => e.slot), [1, 3]);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 4, status: 'ON_DUTY', station_id: st.bar }, sup);
  const before = logs(db).length;
  assert.deepStrictEqual(r.deleteEntry(db, { staff_id: p.ana, date: MON }, sup).removed, [1, 3, 4]);
  assert.strictEqual(entries(db, p.ana, MON).length, 0);
  assert.deepStrictEqual(logs(db).slice(before).map(l => l.action), ['DELETE', 'DELETE', 'DELETE']);
  assert.strictEqual(refusal(() => r.deleteEntry(db, { staff_id: p.ana, date: MON }, sup)).status, 404);
});

test('a hand edit clears filled', () => {
  const { db, st, p, users, as } = freshDb();
  r.setEntry(db, { staff_id: p.ben, date: MON, status: 'ON_DUTY', station_id: st.bar }, as(users.sup));
  db.prepare('UPDATE roster_entries SET filled = 1 WHERE staff_id = ?').run(p.ben);
  r.setEntry(db, { staff_id: p.ben, date: MON, status: 'ON_DUTY', station_id: st.bar, break_text: '2-3' }, as(users.sup));
  assert.strictEqual(entries(db, p.ben, MON)[0].filled, 0);
});

test('closed_yesterday: an OPENER row after a CLOSER row, across the week boundary; saved anyway', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  r.setEntry(db, { staff_id: p.ana, date: SUN_BEFORE, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer }, sup);
  const out = r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup);
  assert.strictEqual(out.entry.closed_yesterday, true);
  assert.strictEqual(r.getWeek(db, 'RA', MON).entries.find(e => e.staff_id === p.ana && e.business_date === MON).closed_yesterday, true);
  const dan = r.setEntry(db, { staff_id: p.dan, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup);
  assert.strictEqual(dan.entry.closed_yesterday, false);
});

test('Start the week copies only last week\'s day offs, around a leave set in advance; refused once a day off exists', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  const lastMon = '2026-11-23', lastWed = '2026-11-25', wed = '2026-12-02';
  r.setEntry(db, { staff_id: p.ana, date: lastMon, status: 'REST_DAY' }, sup);
  r.setEntry(db, { staff_id: p.ben, date: lastWed, status: 'REST_DAY' }, sup);
  r.setEntry(db, { staff_id: p.dan, date: lastMon, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup);
  r.setEntry(db, { staff_id: p.eve, date: lastMon, status: 'REST_DAY' }, as(users.admin)); // FC: not RA's
  // A leave typed in advance on Ben's Wednesday (roster-day-status sets it; here by hand).
  db.prepare("INSERT INTO roster_entries (business_date, staff_id, slot, site_code, status) VALUES (?, ?, 1, 'RA', 'LEAVE')").run(wed, p.ben);
  const out = r.startWeek(db, 'RA', TUE, sup);
  assert.deepStrictEqual(out, { monday: MON, copied: 1 });
  assert.strictEqual(entries(db, p.ana, MON)[0].status, 'REST_DAY');
  assert.strictEqual(entries(db, p.ben, wed)[0].status, 'LEAVE', 'the leave stays');
  assert.strictEqual(entries(db, p.dan, MON).length, 0, 'an on-duty day is not copied');
  assert.strictEqual(entries(db, p.eve, '2026-11-30').length, 0, "another site's people are not");
  assert.deepStrictEqual(refusal(() => r.startWeek(db, 'RA', MON, sup)), { status: 400, message: 'Day offs are already set for this week' });
  assert.ok(logs(db).some(l => l.action === 'CREATE' && JSON.parse(l.after).business_date === MON && JSON.parse(l.after).status === 'REST_DAY'));
});

test('the day note is saved, shown, replaced and removed by a blank; each logged', () => {
  const { db, users, as } = freshDb();
  const sup = as(users.sup);
  assert.deepStrictEqual(r.setDayNote(db, { site: 'RA', date: MON, note: ' Uniform: BLACK ' }, sup), { note: 'Uniform: BLACK' });
  assert.deepStrictEqual(r.getWeek(db, 'RA', MON).day_notes, { [MON]: 'Uniform: BLACK' });
  r.setDayNote(db, { site: 'RA', date: MON, note: 'Uniform: WHITE' }, sup);
  assert.strictEqual(r.getWeek(db, 'RA', MON).day_notes[MON], 'Uniform: WHITE');
  r.setDayNote(db, { site: 'RA', date: MON, note: '  ' }, sup);
  assert.deepStrictEqual(r.getWeek(db, 'RA', MON).day_notes, {});
  assert.deepStrictEqual(logs(db, 'roster_day_notes').map(l => l.action), ['CREATE', 'UPDATE', 'DELETE']);
  assert.strictEqual(JSON.parse(logs(db, 'roster_day_notes')[1].before).note, 'Uniform: BLACK');
  assert.match(refusal(() => r.setDayNote(db, { site: 'XX', date: MON, note: 'x' }, sup)).message, /Unknown site/);
});

test('the short count: below the minimum, a minimum of 0 never short, a person with two jobs counts at each', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  const names = () => r.shortRows(db, 'RA', MON).map(s => s.row_name || s.station_name);
  assert.deepStrictEqual(names(), ['Opener 9AM-8PM', 'Closer 2PM-Close', 'Bar'], 'Commissary (minimum 0) is never short');
  r.setEntry(db, { staff_id: p.ana, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener }, sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup);
  assert.deepStrictEqual(names(), ['Closer 2PM-Close'], 'Ana counts at the Opener row and at Bar');
  stations.updateShift(db, st.closer, { min_people: 2 }, setup);
  r.setEntry(db, { staff_id: p.dan, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer }, sup);
  assert.deepStrictEqual(r.shortRows(db, 'RA', MON).map(s => [s.row_name, s.minimum, s.on_duty]), [['Closer 2PM-Close', 2, 1]]);
  r.setEntry(db, { staff_id: p.ben, date: MON, status: 'REST_DAY' }, sup);
  assert.strictEqual(r.getWeek(db, 'RA', MON).short[MON].length, 1, 'a day off is not on duty');
});

test('getWeek: stations in order with their rows and covers, people grouped by main station, a missing day not set', () => {
  const { db, st, p } = freshDb();
  staff.setStations(db, p.ben, { subs: [st.grill], access: [] }, setup);
  const week = r.getWeek(db, 'RA', '2026-12-06'); // a Sunday: the same week
  assert.strictEqual(week.monday, MON);
  assert.deepStrictEqual(week.dates, [MON, TUE, '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.deepStrictEqual(week.stations.map(s => [s.name, s.rows.map(x => x.name)]), [['Grill', ['Opener 9AM-8PM', 'Closer 2PM-Close']], ['Bar', []], ['Commissary', []]]);
  assert.deepStrictEqual(week.stations[0].covers, [p.ben]);
  assert.deepStrictEqual(week.people.map(x => x.name), ['Ana', 'Dan', 'Ben', 'Cora']);
  assert.deepStrictEqual(week.people.find(x => x.id === p.ben).subs, [st.grill]);
  assert.deepStrictEqual(week.entries, []);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

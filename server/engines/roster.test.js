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
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'LEAVE' }, sup)).message, /Leave needs a reason/);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ana, date: MON, status: 'HOLIDAY' }, sup)).message, /Pick On duty/);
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

// --- Step roster-day-status ---

const WED = '2026-12-02';
const onDuty = (db, ctx, id, station, shift, date = MON) =>
  r.setEntry(db, { staff_id: id, date, status: 'ON_DUTY', station_id: station, station_shift_id: shift }, ctx);

test('leave needs a reason; sick leave, absent and floater take one optionally; each is the whole day with no station', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  assert.deepStrictEqual(refusal(() => r.setLeave(db, { staff_id: p.ana, from: MON, type: 'LEAVE', reason: '  ' }, sup)), { status: 400, message: 'Leave needs a reason' });
  assert.strictEqual(entries(db, p.ana, MON).length, 0);
  assert.strictEqual(r.setLeave(db, { staff_id: p.ana, from: MON, type: 'SICK_LEAVE' }, sup).days, 1, 'sick leave needs no reason');
  const floater = r.setEntry(db, { staff_id: p.ben, date: MON, status: 'FLOATER', reason: 'helps anywhere' }, sup);
  assert.deepStrictEqual([floater.entry.status, floater.entry.station_id, floater.entry.site_code, floater.entry.reason], ['FLOATER', null, 'RA', 'helps anywhere']);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.dan, date: MON, status: 'ABSENT', station_id: st.grill }, sup)).message, /Absent has no station/);
  // The generic ABSENT path: slot 1 only, after a second job, leaves one home-site, stationless row.
  onDuty(db, sup, p.dan, st.grill, st.opener);
  r.setEntry(db, { staff_id: p.dan, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup);
  r.setEntry(db, { staff_id: p.dan, date: MON, status: 'ABSENT' }, sup);
  assert.deepStrictEqual(entries(db, p.dan, MON).map(e => [e.slot, e.status, e.station_id, e.site_code, e.reason]), [[1, 'ABSENT', null, 'RA', null]]);
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.dan, date: MON, slot: 2, status: 'FLOATER' }, sup)).message, /A floater is the whole day/);
  assert.match(refusal(() => r.setLeave(db, { staff_id: p.dan, from: TUE, to: MON, reason: 'trip' }, sup)).message, /last day is before the first/);
  assert.match(refusal(() => r.setLeave(db, { staff_id: p.dan, from: MON, type: 'HOLIDAY', reason: 'x' }, sup)).message, /Pick Leave or Sick leave/);
});

test('leave has no cap (issue #120): 90 days save; only nonsense is refused, over 366 days', () => {
  const { db, p, users, as } = freshDb();
  const sup = as(users.sup);
  assert.strictEqual(r.setLeave(db, { staff_id: p.ana, from: MON, to: '2027-02-27', reason: 'long trip' }, sup).days, 90);
  assert.strictEqual(entries(db, p.ana, '2027-02-27')[0].status, 'LEAVE');
  assert.strictEqual(r.setLeave(db, { staff_id: p.ben, from: MON, to: '2027-11-30', type: 'SICK_LEAVE' }, sup).days, 366, 'a year is the most');
  const before = logs(db).length;
  assert.match(refusal(() => r.setLeave(db, { staff_id: p.dan, from: MON, to: '2027-12-01', reason: 'x' }, sup)).message, /more than 366 days/);
  assert.match(refusal(() => r.setLeave(db, { staff_id: p.dan, from: MON, to: '9999-12-31', reason: 'x' }, sup)).message, /more than 366 days/);
  assert.strictEqual(logs(db).length, before, 'a refusal writes nothing');
});

test('a switched-off person cannot be covered, as for Absent\'s cover', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  staff.updateStaff(db, p.cora, { active: 0 }, setup);
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.dan, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer, covering_staff_id: p.cora }, sup)),
    { status: 400, message: 'Cora is switched off.' });
  assert.strictEqual(entries(db, p.dan, MON).length, 0);
});

test('a three-day leave writes three entries and replaces their placements (both slots), with activity_log rows', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  onDuty(db, sup, p.ana, st.grill, st.opener, MON);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup);
  r.setEntry(db, { staff_id: p.ana, date: TUE, status: 'REST_DAY' }, sup);
  const before = logs(db).length;
  const out = r.setLeave(db, { staff_id: p.ana, from: MON, to: WED, type: 'LEAVE', reason: ' Family trip ' }, sup);
  assert.deepStrictEqual(out, { from: MON, to: WED, days: 3, replaced: 2 });
  for (const d of [MON, TUE, WED]) {
    assert.deepStrictEqual(entries(db, p.ana, d).map(e => [e.slot, e.status, e.reason, e.station_id]), [[1, 'LEAVE', 'Family trip', null]], d);
  }
  assert.deepStrictEqual(logs(db).slice(before).map(l => l.action), ['DELETE', 'UPDATE', 'UPDATE', 'CREATE']);
  assert.strictEqual(r.shortRows(db, 'RA', MON).some(s => s.row_name === 'Opener 9AM-8PM'), true, 'the opener row is short again');
});

test('ADR-136: a head chef marks Absent (with a cover), Sick and Leave on a kitchen job at their site', () => {
  const { db, st, p, users, as } = freshDb();
  const chef = as(users.chef);
  onDuty(db, as(users.sup), p.ana, st.grill, st.opener);
  const out = r.setAbsent(db, { staff_id: p.ana, date: MON, cover_staff_id: p.dan }, chef);
  assert.deepStrictEqual([out.entry.status, out.cover.station_shift_id, out.cover.covering_staff_id], ['ABSENT', st.opener, p.ana]);
  assert.strictEqual(r.setLeave(db, { staff_id: p.ana, from: TUE, to: WED, reason: 'trip' }, chef).days, 2);
  assert.strictEqual(r.setLeave(db, { staff_id: p.dan, from: TUE, type: 'SICK_LEAVE' }, chef).days, 1);
  assert.strictEqual(r.setEntry(db, { staff_id: p.dan, date: WED, status: 'ABSENT' }, chef).entry.status, 'ABSENT');
});

test('ADR-136: a head chef\'s Floater and Swap days are refused, and nothing is written', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  const chef = as(users.chef);
  onDuty(db, sup, p.ana, st.grill, st.opener);
  r.setEntry(db, { staff_id: p.dan, date: MON, status: 'REST_DAY' }, sup);
  const before = logs(db).length;
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.ana, date: TUE, status: 'FLOATER' }, chef)), { status: 403, message: "You cannot change Ana's roster." });
  assert.deepStrictEqual(refusal(() => r.setEntry(db, { staff_id: p.dan, date: MON, status: 'FLOATER' }, chef)), { status: 403, message: "You cannot change Dan's roster." });
  assert.deepStrictEqual(refusal(() => r.swapDays(db, { staff_id: p.ana, date: MON, other_staff_id: p.dan }, chef)), { status: 403, message: 'Swapping days needs the full roster switch for Ana.' });
  assert.strictEqual(logs(db).length, before, 'no activity_log row');
  assert.deepStrictEqual([entries(db, p.ana, MON)[0].status, entries(db, p.dan, MON)[0].status, entries(db, p.ana, TUE).length], ['ON_DUTY', 'REST_DAY', 0]);
});

test('an absent person reopened keeps the cover: the same cover (or none named) leaves the cover alone, another is refused; setting them back warns', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  onDuty(db, sup, p.ana, st.grill, st.opener);
  onDuty(db, sup, p.dan, st.grill, st.closer);
  r.setAbsent(db, { staff_id: p.ana, date: MON, reason: 'no show', cover_staff_id: p.dan }, sup);
  const danBefore = entries(db, p.dan, MON);
  const before = logs(db).length;
  // The form reopens with the cover selected: saving again changes the reason only.
  const again = r.setAbsent(db, { staff_id: p.ana, date: MON, reason: 'phoned in', cover_staff_id: p.dan }, sup);
  assert.deepStrictEqual([again.entry.reason, again.cover.staff_id, again.cover.covering_staff_id, again.moved_from], ['phoned in', p.dan, p.ana, null]);
  assert.deepStrictEqual(entries(db, p.dan, MON), danBefore, "Dan's entry is untouched");
  assert.strictEqual(logs(db).length, before + 1, 'one row: Ana\'s reason');
  assert.strictEqual(r.setAbsent(db, { staff_id: p.ana, date: MON, reason: 'phoned in' }, sup).cover.staff_id, p.dan, 'no cover named: the cover stays');
  // Another cover: refused, nothing written.
  assert.deepStrictEqual(refusal(() => r.setAbsent(db, { staff_id: p.ana, date: MON, cover_staff_id: p.ben }, sup)),
    { status: 400, message: 'Dan already covers Ana. Change Dan on their own sheet.' });
  assert.deepStrictEqual(entries(db, p.dan, MON), danBefore);
  // Absent with no cover named at first has none to keep.
  onDuty(db, sup, p.ana, st.grill, st.opener, TUE);
  r.setAbsent(db, { staff_id: p.ana, date: TUE }, sup);
  assert.match(refusal(() => r.setAbsent(db, { staff_id: p.ana, date: TUE, cover_staff_id: p.dan }, sup)).message, /not on duty that day/);
  // Back on duty (or on leave): the cover stays and the answer names them.
  const back = onDuty(db, sup, p.ana, st.grill, st.opener);
  assert.strictEqual(back.warning, 'Dan still covers Ana: change Dan on their own sheet');
  assert.strictEqual(entries(db, p.dan, MON)[0].covering_staff_id, p.ana, 'Dan keeps the job he was given');
  // Leave over days that had a cover names that cover once; a leave over days with none says nothing.
  onDuty(db, sup, p.ana, st.grill, st.opener, WED);
  onDuty(db, sup, p.dan, st.grill, st.closer, WED);
  r.setAbsent(db, { staff_id: p.ana, date: WED, cover_staff_id: p.dan }, sup);
  assert.strictEqual(r.setLeave(db, { staff_id: p.ana, from: TUE, to: WED, reason: 'trip' }, sup).warning, 'Dan still covers Ana: change Dan on their own sheet');
  assert.strictEqual('warning' in r.setLeave(db, { staff_id: p.ben, from: TUE, reason: 'trip' }, sup), false);
});

test('ADR-136: a head chef is refused on a non-kitchen job and at another site; nothing is written', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  const chef = as(users.chef);
  // A non-kitchen job: Ana (Grill) placed at Bar, and Ben (Bar's own person).
  onDuty(db, sup, p.ana, st.bar, null);
  assert.deepStrictEqual(refusal(() => r.setAbsent(db, { staff_id: p.ana, date: MON }, chef)),
    { status: 403, message: "This removes Ana's Bar job. You can change kitchen jobs only." });
  const logsBefore = logs(db).length;
  assert.deepStrictEqual(refusal(() => r.setLeave(db, { staff_id: p.ben, from: MON, reason: 'trip' }, chef)),
    { status: 403, message: 'You can set leave for kitchen people only. Ben is not one.' });
  assert.deepStrictEqual([entries(db, p.ben, MON).length, logs(db).length], [0, logsBefore], 'a refused leave writes nothing');
  assert.match(refusal(() => r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'SICK_LEAVE' }, chef)).message, /sick leave for kitchen people only/);
  // A cover whose own first job is at Bar: the whole Save is refused.
  onDuty(db, sup, p.dan, st.grill, st.opener, TUE);
  onDuty(db, sup, p.ben, st.bar, null, TUE);
  assert.strictEqual(refusal(() => r.setAbsent(db, { staff_id: p.dan, date: TUE, cover_staff_id: p.ben }, chef)).status, 403);
  // Another site: FC's head chef on RA's kitchen person.
  onDuty(db, sup, p.dan, st.grill, st.opener, WED);
  assert.deepStrictEqual(refusal(() => r.setAbsent(db, { staff_id: p.dan, date: WED }, as(users.chefFC))), { status: 403, message: "You cannot change Dan's roster." });
  assert.strictEqual(refusal(() => r.setLeave(db, { staff_id: p.dan, from: WED, reason: 'x' }, as(users.chefFC))).status, 403);
  assert.deepStrictEqual([entries(db, p.ana, MON)[0].status, entries(db, p.dan, TUE)[0].status, entries(db, p.ben, TUE)[0].station_id, entries(db, p.dan, WED)[0].status],
    ['ON_DUTY', 'ON_DUTY', st.bar, 'ON_DUTY']);
});

test('getWeek.swaps: a swap shows on both people\'s affected days, read from activity_log', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  onDuty(db, sup, p.ana, st.grill, st.opener, MON);
  r.setEntry(db, { staff_id: p.dan, date: TUE, status: 'REST_DAY' }, sup);
  r.swapDays(db, { staff_id: p.ana, date: MON, other_staff_id: p.dan, other_date: TUE }, sup);
  const swaps = r.getWeek(db, 'RA', MON).swaps.map(s => [s.date, s.staff_id, s.with_staff_id]).sort();
  assert.deepStrictEqual(swaps, [[MON, p.ana, p.dan], [MON, p.dan, p.ana], [TUE, p.ana, p.dan], [TUE, p.dan, p.ana]].sort());
  assert.deepStrictEqual(r.getWeek(db, 'RA', '2026-12-07').swaps, [], 'not in another week');
  onDuty(db, sup, p.ben, st.bar, null, WED);
  assert.ok(!r.getWeek(db, 'RA', MON).swaps.some(s => s.date === WED), 'a plain change is not a swap');
});

test('covering only with ON_DUTY and another person; the covered person\'s entry is not changed, with a warning when on duty', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  const cover = { staff_id: p.dan, date: MON, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer, covering_staff_id: p.ana };
  assert.match(refusal(() => r.setEntry(db, { ...cover, status: 'REST_DAY', station_id: null, station_shift_id: null }, sup)).message, /only for someone on duty/);
  assert.match(refusal(() => r.setEntry(db, { ...cover, covering_staff_id: p.dan }, sup)).message, /another person/);
  assert.strictEqual(refusal(() => r.setEntry(db, { ...cover, covering_staff_id: 9999 }, sup)).status, 404);
  r.setEntry(db, { staff_id: p.ana, date: MON, status: 'REST_DAY' }, sup);
  const quiet = r.setEntry(db, cover, sup);
  assert.deepStrictEqual([quiet.entry.covering_staff_id, quiet.warning], [p.ana, null]);
  assert.strictEqual(entries(db, p.ana, MON)[0].status, 'REST_DAY', "Ana's own day stays");
  onDuty(db, sup, p.ana, st.grill, st.opener, TUE);
  const warned = r.setEntry(db, { ...cover, date: TUE }, sup);
  assert.strictEqual(warned.warning, 'Ana is on duty that day');
  assert.strictEqual(entries(db, p.ana, TUE)[0].station_shift_id, st.opener);
  // A plain change clears the cover.
  assert.strictEqual(onDuty(db, sup, p.dan, st.grill, st.closer, TUE).entry.covering_staff_id, null);
});

test('covering the commissary person adds his kitchen-closer placement (his "also works" job)', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  staff.updateStaff(db, p.cora, { also_station_id: st.grill, also_shift_id: st.closer }, setup);
  r.setEntry(db, { staff_id: p.cora, date: MON, status: 'REST_DAY' }, sup);
  const out = r.setEntry(db, { staff_id: p.ben, date: MON, status: 'ON_DUTY', station_id: st.commissary, covering_staff_id: p.cora }, sup);
  assert.deepStrictEqual([out.added.slot, out.added.station_shift_id, out.added.covering_staff_id], [2, st.closer, p.cora]);
  assert.deepStrictEqual(entries(db, p.ben, MON).map(e => [e.slot, e.station_id]), [[1, st.commissary], [2, st.grill]]);
  // Saving the same cover again adds nothing more.
  assert.strictEqual(r.setEntry(db, { staff_id: p.ben, date: MON, status: 'ON_DUTY', station_id: st.commissary, covering_staff_id: p.cora }, sup).added, null);
  assert.strictEqual(entries(db, p.ben, MON).length, 2);
});

test('Absent with a cover writes both entries in one transaction and moves the cover\'s placement; a refused save writes neither', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  onDuty(db, sup, p.ana, st.grill, st.opener);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup);
  onDuty(db, sup, p.dan, st.grill, st.closer);
  const out = r.setAbsent(db, { staff_id: p.ana, date: MON, reason: 'no show', cover_staff_id: p.dan }, sup);
  assert.deepStrictEqual(entries(db, p.ana, MON).map(e => [e.slot, e.status, e.reason]), [[1, 'ABSENT', 'no show']]);
  assert.deepStrictEqual(entries(db, p.dan, MON).map(e => [e.slot, e.status, e.station_shift_id, e.covering_staff_id]), [[1, 'ON_DUTY', st.opener, p.ana]]);
  assert.strictEqual(out.moved_from.shift_name, 'Closer 2PM-Close', 'the sheet can name where the cover moves from');
  // A refusal (the cover is on leave) writes neither.
  onDuty(db, sup, p.ana, st.grill, st.opener, TUE);
  r.setLeave(db, { staff_id: p.dan, from: TUE, reason: 'trip' }, sup);
  const before = logs(db).length;
  assert.deepStrictEqual(refusal(() => r.setAbsent(db, { staff_id: p.ana, date: TUE, cover_staff_id: p.dan }, sup)), { status: 400, message: 'Dan is on leave that day' });
  assert.strictEqual(entries(db, p.ana, TUE)[0].status, 'ON_DUTY');
  assert.strictEqual(logs(db).length, before);
  // Nobody covers: absent only.
  onDuty(db, sup, p.ana, st.grill, st.opener, WED);
  assert.strictEqual(r.setAbsent(db, { staff_id: p.ana, date: WED }, sup).cover, null);
  assert.match(refusal(() => r.setAbsent(db, { staff_id: p.ben, date: WED, cover_staff_id: p.dan }, sup)).message, /Ben is not on duty that day/);
});

test('swap days trades both people\'s entries on both days (day offs too), with four activity_log rows', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  onDuty(db, sup, p.ana, st.grill, st.opener, MON);
  r.setEntry(db, { staff_id: p.ana, date: TUE, status: 'REST_DAY' }, sup);
  r.setEntry(db, { staff_id: p.dan, date: MON, status: 'REST_DAY' }, sup);
  r.setEntry(db, { staff_id: p.dan, date: TUE, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.closer, break_text: '3-4PM' }, sup);
  const before = logs(db).length;
  assert.deepStrictEqual(r.swapDays(db, { staff_id: p.ana, date: MON, other_staff_id: p.dan, other_date: TUE }, sup), { swapped: 4 });
  const day = (id, d) => entries(db, id, d).map(e => [e.status, e.station_shift_id, e.break_text]);
  assert.deepStrictEqual(day(p.ana, MON), [['REST_DAY', null, null]], 'Ana takes Dan\'s day off');
  assert.deepStrictEqual(day(p.dan, MON), [['ON_DUTY', st.opener, null]]);
  assert.deepStrictEqual(day(p.ana, TUE), [['ON_DUTY', st.closer, '3-4PM']]);
  assert.deepStrictEqual(day(p.dan, TUE), [['REST_DAY', null, null]]);
  const rows = logs(db).slice(before);
  assert.deepStrictEqual(rows.map(l => l.action), ['UPDATE', 'UPDATE', 'UPDATE', 'UPDATE']);
  assert.ok(rows.every(l => JSON.parse(l.before).staff_id !== JSON.parse(l.after).staff_id));
  assert.match(refusal(() => r.swapDays(db, { staff_id: p.ana, date: MON, other_staff_id: p.ana }, sup)).message, /someone else/);
  assert.strictEqual(refusal(() => r.swapDays(db, { staff_id: p.ana, date: MON, other_staff_id: p.ben }, as(users.chef))).status, 403);
});

test('present counts ON_DUTY + FLOATER at the site once a person, includes a visitor, excludes absent; the home site does not count a person working elsewhere', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  const admin = as(users.admin);
  onDuty(db, sup, p.ana, st.grill, st.opener);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.bar }, sup);
  r.setEntry(db, { staff_id: p.ana, date: MON, slot: 3, status: 'ON_DUTY', station_id: st.fcKitchen }, admin);
  r.setEntry(db, { staff_id: p.ben, date: MON, status: 'FLOATER' }, sup);
  r.setAbsent(db, { staff_id: p.dan, date: MON }, sup);
  r.setLeave(db, { staff_id: p.cora, from: MON, type: 'SICK_LEAVE' }, sup);
  r.setEntry(db, { staff_id: p.eve, date: MON, status: 'ON_DUTY', station_id: st.bar }, admin); // FC's Eve works RA
  const ra = r.headCount(db, 'RA', MON);
  assert.deepStrictEqual(ra, { present: 3, day_off: 0, leave: 1, sick_leave: 1, absent: 1, floater: 1, head_count: 4, roster_set: true });
  assert.strictEqual(ra.head_count, ra.present + ra.day_off + ra.leave);
  const fc = r.headCount(db, 'FC', MON);
  assert.strictEqual(fc.present, 0, 'Ana\'s third job at FC does not count her there (slot 1 is RA); Eve works RA');
  // Slot 1 elsewhere: Ana counts at FC, not at RA.
  r.setEntry(db, { staff_id: p.ana, date: TUE, status: 'ON_DUTY', station_id: st.fcKitchen }, admin);
  assert.deepStrictEqual([r.headCount(db, 'RA', TUE).present, r.headCount(db, 'FC', TUE).present], [0, 1]);
});

test('a day with no entries: all totals 0 and roster_set false; a switched-off person counts on past days only', () => {
  const { db, p, users, as } = freshDb();
  const sup = as(users.sup);
  assert.deepStrictEqual(r.headCount(db, 'RA', MON), { present: 0, day_off: 0, leave: 0, sick_leave: 0, absent: 0, floater: 0, head_count: 0, roster_set: false });
  r.setEntry(db, { staff_id: p.ben, date: MON, status: 'REST_DAY' }, sup);
  r.setEntry(db, { staff_id: p.ben, date: TUE, status: 'REST_DAY' }, sup);
  staff.updateStaff(db, p.ben, { active: 0 }, setup);
  assert.strictEqual(r.headCount(db, 'RA', MON, TUE).day_off, 1, 'a past day counts');
  assert.strictEqual(r.headCount(db, 'RA', TUE, TUE).day_off, 0, 'today and later do not');
  assert.deepStrictEqual(Object.keys(r.getWeek(db, 'RA', MON).totals), r.weekDates(MON));
});

test('the month\'s Absent, Leave and Sick counts per person (slot 1 days in the month the week mostly falls in)', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  r.setLeave(db, { staff_id: p.ana, from: '2026-11-29', to: TUE, reason: 'trip' }, sup); // 2 days in Nov, 1 in Dec
  r.setLeave(db, { staff_id: p.ana, from: WED, type: 'SICK_LEAVE' }, sup);
  onDuty(db, sup, p.ben, st.bar, null, '2026-12-03');
  r.setAbsent(db, { staff_id: p.ben, date: '2026-12-03' }, sup);
  // MON is Nov 30, but its week (Nov 30 to Dec 6) is 6 days in December: December.
  const dec = { [p.ana]: { absent: 0, leave: 1, sick_leave: 1 }, [p.ben]: { absent: 1, leave: 0, sick_leave: 0 } };
  assert.deepStrictEqual(r.monthCounts(db, 'RA', MON), { month: '2026-12', by_staff: dec });
  assert.deepStrictEqual(r.monthCounts(db, 'RA', WED).by_staff, dec);
  assert.deepStrictEqual(r.monthCounts(db, 'RA', '2026-11-23'), { month: '2026-11', by_staff: { [p.ana]: { absent: 0, leave: 2, sick_leave: 0 } } }, 'a week wholly in November');
});

test('a week over two months counts the month holding most of its days: 4 of 7 wins (issue #120)', () => {
  const { db, p, users, as } = freshDb();
  const sup = as(users.sup);
  r.setLeave(db, { staff_id: p.ana, from: '2026-12-28', to: '2027-01-03', reason: 'trip' }, sup); // Dec 28-31, Jan 1-3
  r.setLeave(db, { staff_id: p.ben, from: '2026-06-29', to: '2026-07-05', reason: 'trip' }, sup); // Jun 29-30, Jul 1-5
  for (const date of ['2026-12-28', '2027-01-03']) {
    assert.deepStrictEqual(r.monthCounts(db, 'RA', date), { month: '2026-12', by_staff: { [p.ana]: { absent: 0, leave: 4, sick_leave: 0 } } }, `4 December days beat 3 January: ${date}`);
  }
  for (const date of ['2026-06-29', '2026-07-05']) {
    assert.deepStrictEqual(r.monthCounts(db, 'RA', date), { month: '2026-07', by_staff: { [p.ben]: { absent: 0, leave: 5, sick_leave: 0 } } }, `5 July days beat 2 June: ${date}`);
  }
});

test('getWeek lists a cover from another restaurant (not placed here this week) as cover_only, without their entries', () => {
  const { db, st, p, users, as } = freshDb();
  staff.setStations(db, p.eve, { subs: [st.bar], access: [] }, setup);
  r.setEntry(db, { staff_id: p.eve, date: MON, status: 'REST_DAY' }, as(users.admin));
  const week = r.getWeek(db, 'RA', MON);
  const eve = week.people.find(x => x.id === p.eve);
  assert.deepStrictEqual([eve.cover_only, eve.visitor, eve.home_site, eve.covers_here], [true, true, 'FC', [st.bar]]);
  assert.ok(!week.entries.some(e => e.staff_id === p.eve), 'their home entries are not read');
  r.setEntry(db, { staff_id: p.eve, date: TUE, status: 'ON_DUTY', station_id: st.bar }, as(users.admin));
  const placed = r.getWeek(db, 'RA', MON).people.filter(x => x.id === p.eve);
  assert.deepStrictEqual(placed.map(x => [x.visitor, Boolean(x.cover_only)]), [[true, false]], 'placed here: a visitor, listed once');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

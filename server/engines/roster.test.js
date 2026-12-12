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

test('a "both" cover in a later slot is the absent person\'s held cover: a second cover is refused and the warning names it (issue #126)', () => {
  const { db, st, p, users, as } = freshDb();
  const sup = as(users.sup);
  onDuty(db, sup, p.ana, st.grill, st.opener);
  onDuty(db, sup, p.dan, st.grill, st.closer);
  onDuty(db, sup, p.ben, st.bar, null);
  r.setAbsent(db, { staff_id: p.ana, date: MON }, sup);
  r.setEntry(db, { staff_id: p.dan, date: MON, slot: 2, status: 'ON_DUTY', station_id: st.grill, station_shift_id: st.opener, covering_staff_id: p.ana }, sup);
  const danBefore = entries(db, p.dan, MON);
  assert.deepStrictEqual(refusal(() => r.setAbsent(db, { staff_id: p.ana, date: MON, cover_staff_id: p.ben }, sup)),
    { status: 400, message: 'Dan already covers Ana. Change Dan on their own sheet.' });
  assert.strictEqual(r.setAbsent(db, { staff_id: p.ana, date: MON, reason: 'phoned in' }, sup).cover.staff_id, p.dan, 'the slot-2 cover is the held cover');
  assert.deepStrictEqual(entries(db, p.dan, MON), danBefore, "Dan's two jobs are untouched");
  assert.strictEqual(onDuty(db, sup, p.ana, st.grill, st.opener).warning, 'Dan still covers Ana: change Dan on their own sheet');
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

test('present counts ON_DUTY + FLOATER at the site once a person, includes a visitor, excludes absent; head count keeps absent (roster-fill-ii); the home site does not count a person working elsewhere', () => {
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
  assert.deepStrictEqual(ra, { present: 3, day_off: 0, leave: 1, sick_leave: 1, absent: 1, floater: 1, head_count: 5, roster_set: true });
  assert.strictEqual(ra.head_count, ra.present + ra.day_off + ra.leave + ra.absent, 'an absent person is still on the roster');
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

// --- Step roster-fill: Fill places the week, Undo Fill (ADR-096, ADR-107,
// ADR-131, the 2026-12-04 block). Each test builds its own site. ---

const LAST_MON = '2026-11-23';
const THU = '2026-12-03';
const WEEK = r.weekDates(MON);

// RA and FC, no stations; a supervisor (roster_all), a head chef (roster_kitchen), a checker at RA.
function fillDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Restaurant F', 'FC')").run();
  db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
    ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
  ensureRoleDefaults(db);
  const role = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const login = (name, roleName, site) => {
    const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, role(roleName)).lastInsertRowid);
    if (site) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, site);
    return db.prepare('SELECT u.*, r.can_admin, r.read_only FROM users u JOIN roles r ON r.id = u.default_role_id WHERE u.id = ?').get(id);
  };
  const users = { sup: login('Test Supervisor RA', 'supervisor', 'RA'), chef: login('Test Head Chef RA', 'head-chef', 'RA'),
    checker: login('Test Checker RA', 'checker', 'RA') };
  const sup = { user: users.sup, actor: users.sup.name, source: 'MANUAL' };
  // station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER', 1]]) -> { id, Opener, Closer }
  const station = (name, min, rows = [], site = 'RA') => {
    const out = { id: stations.createStation(db, { site_code: site, name, kitchen: /kitchen/i.test(name) ? 1 : 0, min_people: min }, setup).id };
    for (const [row, kind, rowMin = 1] of rows) out[row] = stations.createShift(db, out.id, { name: row, kind, min_people: rowMin }, setup).id;
    return out;
  };
  // Also works is set after creation (createStaff takes name, station and break).
  const person = (name, stationId, also = null) => {
    const id = staff.createStaff(db, { name, main_station_id: stationId }, setup).id;
    if (also) staff.updateStaff(db, id, also, setup);
    return id;
  };
  const set = (staffId, date, fields) => r.setEntry(db, { staff_id: staffId, date, ...fields }, sup);
  const fill = () => r.fillWeek(db, 'RA', MON, sup);
  // What a person's day holds: [[station_id, station_shift_id, covering_staff_id, filled], ...] by slot.
  const day = (staffId, date) => entries(db, staffId, date).map(e => [e.station_id, e.station_shift_id, e.covering_staff_id, e.filled]);
  return { db, users, sup, station, person, set, fill, day };
}

test('Fill: yesterday\'s closer never opens (Monday reads last Sunday); after a day off a closer may open; a short is reported', () => {
  const { station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER', 0]]);
  const ana = person('Ana', k.id);
  set(ana, SUN_BEFORE, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k.Closer });
  set(ana, WED, { status: 'REST_DAY' });
  const out = fill();
  assert.deepStrictEqual(day(ana, MON), [[k.id, k.Closer, null, 1]], 'closed Sunday: not the opener on Monday');
  assert.deepStrictEqual(day(ana, TUE), [[k.id, k.Closer, null, 1]], 'closed Monday: not the opener on Tuesday');
  assert.deepStrictEqual(day(ana, THU), [[k.id, k.Opener, null, 1]], 'a day off on Wednesday: she may open on Thursday');
  const short = out.shorts.filter(s => s.station_shift_id === k.Opener).map(s => [s.date, s.missing, s.minimum, s.on_duty, s.row_name]);
  assert.deepStrictEqual(short, [[MON, 1, 1, 0, 'Opener'], [TUE, 1, 1, 0, 'Opener'], [WED, 1, 1, 0, 'Opener']], 'the opener is short while she cannot open');
  assert.strictEqual(out.placed, 6, 'six days placed (Wednesday is her day off)');
});

test('Fill names who it could not place: the rest rule barred every row, so "closed last night"; nothing else changes (roster-fill-ii)', () => {
  const { station, person, set, fill, day } = fillDb();
  const cash = station('Cashier', 1, [['Opener', 'OPENER']]);
  const dining = station('Dining', 1, [['Closer', 'CLOSER']]);
  const tia = person('Tia', cash.id);
  person('Uma', dining.id);
  set(tia, SUN_BEFORE, { status: 'ON_DUTY', station_id: dining.id, station_shift_id: dining.Closer });
  set(tia, WED, { status: 'ON_DUTY', station_id: dining.id, station_shift_id: dining.Closer });
  const out = fill();
  assert.deepStrictEqual(out.unplaced.map(u => [u.date, u.staff_id, u.name, u.reason]),
    [[MON, tia, 'Tia', 'closed last night'], [THU, tia, 'Tia', 'closed last night']], 'closed Sunday and Wednesday: no opener on Monday or Thursday');
  assert.deepStrictEqual(day(tia, MON), [], 'not placed on Monday');
  assert.deepStrictEqual(day(tia, TUE), [[cash.id, cash.Opener, null, 1]], 'placed on Tuesday');
  assert.deepStrictEqual(out.shorts.filter(s => s.station_id === cash.id).map(s => s.date), [MON, WED, THU], 'the Cashier is short on those days (Wednesday: Tia works Dining)');
  const again = fillDb();
  again.person('Al', again.station('Bar', 1).id);
  assert.deepStrictEqual(again.fill().unplaced, [], 'everyone placed: an empty list');
});

test('Fill: yesterday\'s row is kept (two mid rows); its kind when the row is switched off; last week\'s same weekday comes first', () => {
  const { station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Mid A', 'MID'], ['Mid B', 'MID'], ['Closer', 'CLOSER']]);
  const [ana, bob, cara, dee] = ['Ana', 'Bob', 'Cara', 'Dee'].map(n => person(n, k.id));
  set(cara, SUN_BEFORE, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k['Mid B'] });
  set(dee, LAST_MON, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k.Opener });
  set(dee, SUN_BEFORE, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k['Mid A'] });
  fill();
  assert.deepStrictEqual(WEEK.map(d => day(cara, d)[0][1]), WEEK.map(() => k['Mid B']), 'Cara keeps yesterday\'s Mid B all week');
  assert.strictEqual(day(dee, MON)[0][1], k.Opener, 'last Monday\'s row beats yesterday\'s');
  assert.strictEqual(day(dee, TUE)[0][1], k.Opener, 'then yesterday\'s row');
  assert.deepStrictEqual([day(ana, MON)[0][1], day(bob, MON)[0][1]].sort(), [k['Mid A'], k.Closer].sort(), 'the rest fill what is still needed');

  const again = fillDb();
  const k2 = again.station('Kitchen', 1, [['Opener', 'OPENER'], ['Mid A', 'MID'], ['Mid B', 'MID'], ['Closer', 'CLOSER']]);
  const people2 = ['Ana', 'Bob', 'Cara', 'Dee'].map(n => again.person(n, k2.id));
  again.set(people2[2], SUN_BEFORE, { status: 'ON_DUTY', station_id: k2.id, station_shift_id: k2['Mid B'] });
  stations.updateShift(again.db, k2['Mid B'], { active: 0 }, setup);
  again.fill();
  assert.strictEqual(again.day(people2[2], MON)[0][1], k2['Mid A'], 'Mid B is off: Cara keeps the mid kind (by name she would close)');
  assert.ok(people2.every(id => WEEK.every(d => !again.day(id, d).some(j => j[1] === k2['Mid B']))), 'nobody is placed on a switched-off row');
});

test('Fill: minimums first, extras to the thinnest row', () => {
  const { station, person, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['A', 'MID', 2], ['B', 'MID'], ['C', 'MID']]);
  const ids = ['Ana', 'Bob', 'Cara', 'Dee', 'Eve', 'Fay'].map(n => person(n, k.id));
  const out = fill();
  const at = row => ids.filter(id => day(id, MON)[0][1] === k[row]).length;
  assert.deepStrictEqual([at('A'), at('B'), at('C')], [2, 2, 2], 'A gets its two first; the two extras go to B and C');
  assert.deepStrictEqual(out.shorts, []);
});

test('Fill: a one-person station whose person is off is covered by a sub-station person from a row above its minimum', () => {
  const { db, station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar = station('Bar', 1);
  const ben = person('Ben', bar.id);
  const [ana, cara, dan] = ['Ana', 'Cara', 'Dan'].map(n => person(n, k.id));
  staff.setStations(db, dan, { subs: [bar.id], access: [] }, setup);
  set(ben, MON, { status: 'REST_DAY' });
  const benBefore = entries(db, ben, MON);
  fill();
  assert.deepStrictEqual(day(dan, MON), [[bar.id, null, ben, 1]], 'Dan covers Ben at the Bar');
  assert.deepStrictEqual([day(ana, MON)[0][1], day(cara, MON)[0][1]], [k.Opener, k.Closer], 'the kitchen keeps its minimums');
  assert.deepStrictEqual(entries(db, ben, MON), benBefore, 'Ben\'s day off is not changed');
  assert.strictEqual(day(ben, TUE)[0][0], bar.id, 'Ben back on Tuesday: no cover needed');
  assert.notStrictEqual(day(dan, TUE)[0][0], bar.id);
});

test('Fill: nobody is moved below their own row\'s minimum; the cover-less row is short', () => {
  const { db, station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar = station('Bar', 1);
  const ben = person('Ben', bar.id);
  const ana = person('Ana', k.id);
  const dan = person('Dan', k.id);
  staff.setStations(db, dan, { subs: [bar.id], access: [] }, setup);
  set(ben, MON, { status: 'REST_DAY' });
  const out = fill();
  assert.deepStrictEqual([day(ana, MON)[0][1], day(dan, MON)[0][1]], [k.Opener, k.Closer]);
  assert.deepStrictEqual(out.shorts.map(s => [s.date, s.station_name, s.missing]), [[MON, 'Bar', 1]]);
});

test('Fill: an existing entry is never changed and its person-day gets nothing; Fill again fills only what is empty', () => {
  const { db, station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar = station('Bar', 1);
  const ana = person('Ana', k.id, { also_station_id: bar.id });
  const bob = person('Bob', k.id);
  set(ana, MON, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k.Opener, note: 'by hand' });
  const before = entries(db, ana, MON);
  fill();
  assert.deepStrictEqual(entries(db, ana, MON), before, 'Ana\'s hand entry is untouched, and no slot 2 is added');
  assert.deepStrictEqual(day(ana, TUE).map(j => j[0]), [k.id, bar.id], 'other days get her also works');
  const bobWed = entries(db, bob, WED);
  const anaWed = entries(db, ana, WED).map(e => e.id);
  db.prepare('DELETE FROM roster_entries WHERE staff_id = ? AND business_date = ?').run(bob, WED);
  const again = fill();
  assert.strictEqual(again.placed, 1, 'only Bob\'s emptied Wednesday is filled');
  assert.deepStrictEqual(day(bob, WED), bobWed.map(e => [e.station_id, e.station_shift_id, e.covering_staff_id, 1]));
  assert.deepStrictEqual(entries(db, ana, WED).map(e => e.id), anaWed, 'the first Fill\'s entries are taken, not redone');
});

test('Fill: "also works" gives the next slot; the rest rule holds for it', () => {
  const { station, person, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER', 0], ['Closer', 'CLOSER', 0]]);
  const bar = station('Bar', 1);
  const ana = person('Ana', bar.id, { also_station_id: k.id, also_shift_id: k.Closer });
  const bob = person('Bob', bar.id, { also_station_id: k.id, also_shift_id: k.Opener });
  const cara = person('Cara', k.id, { also_station_id: bar.id });
  fill();
  assert.deepStrictEqual(day(ana, MON), [[bar.id, null, null, 1], [k.id, k.Closer, null, 1]]);
  assert.deepStrictEqual(day(bob, MON), [[bar.id, null, null, 1], [k.id, k.Opener, null, 1]]);
  assert.strictEqual(day(cara, MON).length, 2);
  assert.ok(WEEK.every(d => day(ana, d).length === 2), 'closing as an also works is allowed after closing');
});

test('Fill covers: taken in cover_order; a cover at its minimum moves when they take over the off person\'s also works on that row', () => {
  const { db, station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar = station('Bar', 1);
  const ben = person('Ben', bar.id);
  const [ana, cara, dan, eve] = ['Ana', 'Cara', 'Dan', 'Eve'].map(n => person(n, k.id));
  staff.setStations(db, dan, { subs: [bar.id], access: [] }, setup);
  staff.setStations(db, eve, { subs: [bar.id], access: [] }, setup);
  staff.moveCover(db, bar.id, eve, 'up', setup);
  set(ben, MON, { status: 'ABSENT' });
  fill();
  assert.deepStrictEqual(day(eve, MON), [[bar.id, null, ben, 1]], 'Eve is first in cover order (Dan by name)');
  assert.strictEqual(day(dan, MON)[0][0], k.id);
  assert.ok(day(ana, MON).length && day(cara, MON).length);

  // The commissary person's cover gets the kitchen closing too (C-16 item 4).
  const t = fillDb();
  const k2 = t.station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const com = t.station('Commissary', 1);
  const cy = t.person('Cy', com.id, { also_station_id: k2.id, also_shift_id: k2.Closer });
  const [al, di] = ['Al', 'Di'].map(n => t.person(n, k2.id));
  staff.setStations(t.db, di, { subs: [com.id], access: [] }, setup);
  t.set(cy, MON, { status: 'REST_DAY' });
  t.fill();
  assert.deepStrictEqual(t.day(di, MON), [[com.id, null, cy, 1], [k2.id, k2.Closer, cy, 1]], 'Di was the only closer: she moves and keeps the closing as Cy\'s also works');
  assert.deepStrictEqual(t.day(al, MON), [[k2.id, k2.Opener, null, 1]]);
  assert.deepStrictEqual(t.day(cy, TUE).map(j => j[1]), [null, k2.Closer], 'Cy back on Tuesday with his own also works');
});

test('Fill covers: one make-room move, then the cover; a "both" cover gets a second job and keeps their own', () => {
  const { db, station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar = station('Bar', 1);
  const ben = person('Ben', bar.id);
  const [ana, cara, dan] = ['Ana', 'Cara', 'Dan'].map(n => person(n, k.id));
  staff.setStations(db, dan, { subs: [bar.id], access: [] }, setup);
  set(dan, LAST_MON, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k.Closer });
  set(ben, MON, { status: 'SICK_LEAVE' });
  fill();
  assert.deepStrictEqual(day(dan, MON), [[bar.id, null, ben, 1]], 'Dan covers Ben');
  assert.deepStrictEqual([day(ana, MON)[0][1], day(cara, MON)[0][1]], [k.Closer, k.Opener], 'Ana (first by name) took Dan\'s closing to make room');

  const t = fillDb();
  const k2 = t.station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar2 = t.station('Bar', 1);
  const bo = t.person('Bo', bar2.id);
  const al = t.person('Al', k2.id);
  const di = t.person('Di', k2.id);
  staff.setStations(t.db, di, { subs: [bar2.id], access: [] }, setup);
  staff.setCoverBoth(t.db, bar2.id, di, 1, setup);
  t.set(bo, MON, { status: 'LEAVE', reason: 'trip' });
  t.fill();
  assert.deepStrictEqual(t.day(al, MON), [[k2.id, k2.Opener, null, 1]]);
  assert.deepStrictEqual(t.day(di, MON), [[k2.id, k2.Closer, null, 1], [bar2.id, null, bo, 1]], 'Di keeps her closing and also does the Bar (opener-closer)');
});

test('Fill "both": at most one extra job per cover per day; the next short row takes the next "both" cover, or stays short (#122)', () => {
  const build = (eveBoth) => {
    const t = fillDb();
    const k = t.station('Kitchen', 1, [['Opener', 'OPENER'], ['Mid', 'MID'], ['Closer', 'CLOSER']]);
    const bar = t.station('Bar', 1, [['Early', 'MID'], ['Late', 'MID']]);
    const bo = t.person('Bo', bar.id);
    const [al, di, eve] = ['Al', 'Di', 'Eve'].map(n => t.person(n, k.id));
    for (const id of [di, eve]) staff.setStations(t.db, id, { subs: [bar.id], access: [] }, setup);
    staff.setCoverBoth(t.db, bar.id, di, 1, setup);
    if (eveBoth) staff.setCoverBoth(t.db, bar.id, eve, 1, setup);
    t.set(bo, MON, { status: 'LEAVE', reason: 'trip' });
    return { ...t, k, bar, bo, al, di, eve, out: t.fill() };
  };

  const a = build(true);
  assert.ok([a.al, a.di, a.eve].every(id => a.day(id, MON)[0][0] === a.k.id), 'everyone keeps a kitchen row');
  assert.deepStrictEqual(a.day(a.di, MON).slice(1), [[a.bar.id, a.bar.Early, a.bo, 1]], 'Di (first) takes Early only');
  assert.deepStrictEqual(a.day(a.eve, MON).slice(1), [[a.bar.id, a.bar.Late, null, 1]], 'Late takes the next "both" cover, Eve');
  assert.ok(!a.out.shorts.some(s => s.date === MON && s.station_id === a.bar.id), 'the Bar is not short on Monday');

  const b = build(false);
  assert.deepStrictEqual(b.day(b.di, MON).slice(1), [[b.bar.id, b.bar.Early, b.bo, 1]], 'Di still gets one extra job, not two');
  assert.strictEqual(b.day(b.eve, MON).length, 1, 'Eve is not marked "both": no extra job');
  assert.deepStrictEqual(b.out.shorts.filter(s => s.date === MON && s.station_id === b.bar.id).map(s => s.station_shift_id), [b.bar.Late],
    'with no second "both" cover, Late stays short');
});

test('Fill gives nothing to a cover from another restaurant or a hand-placed "both" cover; a floater\'s station gets a cover with their also works', () => {
  const { db, station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar = station('Bar', 1);
  const fcBar = station('FC Bar', 1, [], 'FC');
  const ben = person('Ben', bar.id);
  const al = person('Al', k.id);
  const di = person('Di', k.id);
  const eve = person('Eve', fcBar.id);
  staff.setStations(db, eve, { subs: [bar.id], access: [] }, setup);
  staff.setStations(db, di, { subs: [bar.id], access: [] }, setup);
  staff.setCoverBoth(db, bar.id, di, 1, setup);
  staff.setCoverBoth(db, bar.id, eve, 1, setup);
  set(ben, MON, { status: 'REST_DAY' });
  set(di, MON, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k.Closer });
  const out = fill();
  assert.deepStrictEqual(entries(db, eve, MON), [], 'Eve (home FC) gets nothing from RA\'s Fill');
  assert.strictEqual(entries(db, di, MON).length, 1, 'Di was placed by hand: no "both" job from Fill');
  assert.deepStrictEqual(day(al, MON), [[k.id, k.Opener, null, 1]]);
  assert.ok(out.shorts.some(s => s.date === MON && s.station_id === bar.id), 'the Bar stays short on Monday');

  const t = fillDb();
  const k2 = t.station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar2 = t.station('Bar', 1);
  const bo = t.person('Bo', bar2.id, { also_station_id: k2.id, also_shift_id: k2.Closer });
  const [ana, cara, dan] = ['Ana', 'Cara', 'Dan'].map(n => t.person(n, k2.id));
  staff.setStations(t.db, dan, { subs: [bar2.id], access: [] }, setup);
  t.set(bo, MON, { status: 'FLOATER' });
  t.fill();
  assert.deepStrictEqual(t.day(dan, MON), [[bar2.id, null, bo, 1], [k2.id, k2.Closer, bo, 1]], 'Dan covers the floater Bo, with Bo\'s closing');
  assert.deepStrictEqual([t.day(ana, MON)[0][1], t.day(cara, MON)[0][1]], [k2.Opener, k2.Closer]);
});

test('Fill: the same input twice gives the same entries; inactive people, stations and rows are skipped', () => {
  const build = () => {
    const t = fillDb();
    const k = t.station('Kitchen', 1, [['Opener', 'OPENER'], ['Mid', 'MID', 0], ['Closer', 'CLOSER']]);
    const bar = t.station('Bar', 1);
    const off = t.station('Old', 1);
    const ids = ['Zed', 'Ana', 'Mo', 'Lu', 'Bea', 'Kit'].map((n, i) => t.person(n, i < 4 ? k.id : bar.id));
    const gone = t.person('Gone', k.id);
    const oldie = t.person('Oldie', off.id);
    staff.setStations(t.db, ids[2], { subs: [bar.id], access: [] }, setup);
    staff.updateStaff(t.db, gone, { active: 0 }, setup);
    stations.updateStation(t.db, off.id, { active: 0 }, setup);
    stations.updateShift(t.db, k.Mid, { active: 0 }, setup);
    t.set(ids[4], WED, { status: 'REST_DAY' });
    t.set(ids[5], WED, { status: 'REST_DAY' });
    t.fill();
    return { t, k, gone, oldie };
  };
  const shape = t => t.db.prepare(`SELECT s.name, e.business_date, e.slot, e.station_id, e.station_shift_id, e.covering_staff_id
                                    FROM roster_entries e JOIN staff s ON s.id = e.staff_id ORDER BY e.business_date, s.name, e.slot`).all();
  const a = build();
  const b = build();
  assert.deepStrictEqual(shape(a.t), shape(b.t));
  assert.deepStrictEqual([entries(a.t.db, a.gone, MON), entries(a.t.db, a.oldie, MON)], [[], []], 'a switched-off person, and one whose station is off, get nothing');
  assert.ok(!shape(a.t).some(e => e.station_shift_id === a.k.Mid), 'nothing on the switched-off row');
  a.t.db.prepare('DELETE FROM roster_entries WHERE filled = 1').run();
  a.t.fill();
  assert.deepStrictEqual(shape(a.t), shape(b.t), 'Fill again on the emptied week: the same again');
});

test('Undo Fill removes only untouched Fill entries; a Fill-made slot 1 under a hand-added job stays; the history is CREATE and DELETE', () => {
  const { db, sup, station, person, set, fill, day } = fillDb();
  const k = station('Kitchen', 1, [['Opener', 'OPENER'], ['Closer', 'CLOSER']]);
  const bar = station('Bar', 0);
  const ana = person('Ana', k.id, { also_station_id: bar.id });
  const bob = person('Bob', k.id);
  const out = fill();
  assert.strictEqual(out.placed, 21, 'seven days of Ana (two jobs) and Bob');
  const made = logs(db).filter(l => l.action === 'CREATE');
  assert.strictEqual(made.length, 21);
  assert.ok(made.every(l => JSON.parse(l.after).filled === 1 && l.source === 'MANUAL' && l.actor === 'Test Supervisor RA'), 'CREATE rows with filled: 1 and the person who pressed it');
  set(bob, MON, { status: 'ON_DUTY', station_id: k.id, station_shift_id: k.Closer }); // changed by hand: filled = 0
  set(bob, TUE, { slot: 2, status: 'ON_DUTY', station_id: bar.id }); // a hand job over Fill's slot 1
  const undo = r.undoFill(db, 'RA', WED, sup);
  assert.strictEqual(undo.removed, 21 - 2, 'all but Bob\'s changed Monday and Tuesday\'s slot 1');
  assert.deepStrictEqual(day(bob, MON), [[k.id, k.Closer, null, 0]]);
  assert.deepStrictEqual(day(bob, TUE).map(j => [j[0], j[3]]), [[k.id, 1], [bar.id, 0]], 'slot 1 stays under the hand-added slot 2');
  assert.deepStrictEqual(day(ana, MON), []);
  const deleted = logs(db).filter(l => l.action === 'DELETE');
  assert.strictEqual(deleted.length, 19);
  assert.ok(deleted.every(l => JSON.parse(l.before).filled === 1 && l.after === null));
});

test('Fill and Undo Fill: 403 without roster_all; "Add stations and staff first" on an empty site; nothing written on a refusal', () => {
  const { db, users, sup, station, person } = fillDb();
  assert.deepStrictEqual(refusal(() => r.fillWeek(db, 'RA', MON, sup)), { status: 400, message: 'Add stations and staff first' });
  const k = station('Kitchen', 1);
  assert.deepStrictEqual(refusal(() => r.fillWeek(db, 'RA', MON, sup)), { status: 400, message: 'Add stations and staff first' });
  person('Ana', k.id);
  for (const u of [users.chef, users.checker]) {
    const as = { user: u, actor: u.name, source: 'MANUAL' };
    assert.strictEqual(refusal(() => r.fillWeek(db, 'RA', MON, as)).status, 403, u.name);
    assert.strictEqual(refusal(() => r.undoFill(db, 'RA', MON, as)).status, 403, u.name);
  }
  assert.strictEqual(refusal(() => r.fillWeek(db, 'RA', MON, { actor: 'nobody' })).status, 401);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM roster_entries').get().n, 0);
  assert.strictEqual(r.fillWeek(db, 'RA', MON, sup).placed, 7);
});

// --- step roster-dayoffs: the Day offs view's one Save ---
const NEXT_MON = '2026-12-07';
const dayOffs = (db, ctx, changes, monday = MON) => r.setDayOffs(db, { site: 'RA', monday, changes }, ctx);
const firstStatus = (db, staffId, date) => (entries(db, staffId, date)[0] || {}).status || null;

test('setDayOffs: day offs and a leave land in one Save; the week comes back; each entry logged', () => {
  const { db, users, p, as } = freshDb();
  const out = dayOffs(db, as(users.sup), [
    { staff_id: p.ana, date: MON, status: 'REST_DAY' },
    { staff_id: p.dan, date: TUE, status: 'REST_DAY' },
    { staff_id: p.ben, date: WED, status: 'LEAVE', reason: 'Family visit' },
  ]);
  assert.deepStrictEqual([firstStatus(db, p.ana, MON), firstStatus(db, p.dan, TUE), firstStatus(db, p.ben, WED)], ['REST_DAY', 'REST_DAY', 'LEAVE']);
  assert.strictEqual(entries(db, p.ben, WED)[0].reason, 'Family visit');
  assert.deepStrictEqual([out.monday, out.dates.length, out.replaced], [MON, 7, []]);
  assert.strictEqual(out.entries.filter(e => ['REST_DAY', 'LEAVE'].includes(e.status)).length, 3, 'getWeek carries them');
  assert.strictEqual(logs(db).length, 3);
});

test('setDayOffs is all or nothing: one bad change (Leave without a reason) and nothing is saved', () => {
  const { db, users, p, st, as } = freshDb();
  const sup = as(users.sup);
  const bad = refusal(() => dayOffs(db, sup, [
    { staff_id: p.ana, date: MON, status: 'REST_DAY' },
    { staff_id: p.dan, date: TUE, status: 'LEAVE', reason: '  ' },
  ]));
  assert.deepStrictEqual(bad, { status: 400, message: 'Leave needs a reason (Dan, 2026-12-01)' });
  assert.strictEqual(logs(db).length, 0);
  // A refusal found only while writing (the second change's day is on duty) also undoes the first.
  onDuty(db, sup, p.dan, st.bar, null);
  const before = logs(db).length;
  const midway = refusal(() => dayOffs(db, sup, [
    { staff_id: p.ana, date: MON, status: 'REST_DAY' },
    { staff_id: p.dan, date: MON, status: null },
  ]));
  assert.deepStrictEqual([midway.status, /Dan is on duty on 2026-11-30/.test(midway.message)], [400, true]);
  assert.strictEqual(firstStatus(db, p.ana, MON), null, 'Ana\'s day off was rolled back');
  assert.strictEqual(firstStatus(db, p.dan, MON), 'ON_DUTY');
  assert.strictEqual(logs(db).length, before, 'nothing more is logged');
});

test('setDayOffs: a double (a second day off in the week) and a removal; null on a day with nothing set is refused', () => {
  const { db, users, p, as } = freshDb();
  const sup = as(users.sup);
  dayOffs(db, sup, [{ staff_id: p.ana, date: MON, status: 'REST_DAY' }]);
  dayOffs(db, sup, [{ staff_id: p.ana, date: THU, status: 'LEAVE', reason: 'Exam' }]);
  assert.deepStrictEqual([firstStatus(db, p.ana, MON), firstStatus(db, p.ana, THU)], ['REST_DAY', 'LEAVE']);
  dayOffs(db, sup, [{ staff_id: p.ana, date: MON, status: null }, { staff_id: p.ana, date: TUE, status: 'REST_DAY' }]);
  assert.deepStrictEqual([firstStatus(db, p.ana, MON), firstStatus(db, p.ana, TUE)], [null, 'REST_DAY'], 'moved Monday to Tuesday');
  assert.deepStrictEqual(refusal(() => dayOffs(db, sup, [{ staff_id: p.ana, date: WED, status: null }])),
    { status: 400, message: 'Ana has nothing set on 2026-12-02' });
});

test('setDayOffs refuses an empty list, over 500 changes, the same person and date twice, another site\'s person and other statuses', () => {
  const { db, users, p, as } = freshDb();
  const sup = as(users.sup);
  assert.deepStrictEqual(refusal(() => dayOffs(db, sup, [])), { status: 400, message: 'Nothing to save' });
  assert.deepStrictEqual(refusal(() => dayOffs(db, sup, undefined)), { status: 400, message: 'Nothing to save' });
  const many = Array.from({ length: 501 }, (_, i) => ({ staff_id: p.ana, date: r.addDays(MON, i), status: 'REST_DAY' }));
  assert.deepStrictEqual(refusal(() => dayOffs(db, sup, many)), { status: 400, message: 'At most 500 changes in one Save' });
  assert.strictEqual(dayOffs(db, sup, many.slice(0, 500)).replaced.length, 0, '500 is the cap, and it saves');
  assert.deepStrictEqual(refusal(() => dayOffs(db, sup, [{ staff_id: p.dan, date: MON, status: 'REST_DAY' }, { staff_id: p.dan, date: MON, status: null }])),
    { status: 400, message: 'Dan is in this Save twice for 2026-11-30' });
  assert.deepStrictEqual(refusal(() => dayOffs(db, sup, [{ staff_id: p.eve, date: MON, status: 'REST_DAY' }])),
    { status: 400, message: 'Eve is not one of RA\'s people' });
  assert.deepStrictEqual(refusal(() => dayOffs(db, sup, [{ staff_id: p.dan, date: MON, status: 'SICK_LEAVE' }])),
    { status: 400, message: 'Pick Day off or Leave' });
  assert.strictEqual(firstStatus(db, p.dan, MON), null);
});

test('setDayOffs: a Schedule off across two weeks saves every day; the week returned is the one asked for', () => {
  const { db, users, p, as } = freshDb();
  const days = ['2026-12-05', '2026-12-06', NEXT_MON];
  const out = dayOffs(db, as(users.sup), days.map(date => ({ staff_id: p.ben, date, status: 'LEAVE', reason: 'Trip home' })));
  assert.deepStrictEqual(days.map(d => firstStatus(db, p.ben, d)), ['LEAVE', 'LEAVE', 'LEAVE']);
  assert.strictEqual(out.monday, MON);
  assert.strictEqual(out.entries.filter(e => e.staff_id === p.ben).length, 2, 'next Monday is in next week\'s read');
});

test('setDayOffs: replaced names the on-duty days a day off took (Fill\'s or by hand); the absent day\'s cover is warned of', () => {
  const { db, users, p, st, as } = freshDb();
  const sup = as(users.sup);
  r.fillWeek(db, 'RA', MON, sup);
  assert.strictEqual(entries(db, p.ana, MON)[0].filled, 1, 'Fill placed Ana on Monday');
  onDuty(db, sup, p.dan, st.grill, st.opener, TUE);
  r.setAbsent(db, { staff_id: p.ben, date: WED, cover_staff_id: p.cora }, { ...sup });
  const out = dayOffs(db, sup, [
    { staff_id: p.ana, date: MON, status: 'REST_DAY' },
    { staff_id: p.dan, date: TUE, status: 'LEAVE', reason: 'Wedding' },
    { staff_id: p.ben, date: WED, status: 'REST_DAY' },
  ]);
  assert.deepStrictEqual(out.replaced, [{ date: MON, staff_id: p.ana, name: 'Ana' }, { date: TUE, staff_id: p.dan, name: 'Dan' }]);
  assert.match(out.warning, /Cora still covers Ben/);
  assert.strictEqual(entries(db, p.ana, MON).length, 1, 'the day off replaced every job that day');
});

test('setDayOffs rights: a head chef sets a kitchen person\'s day off but is refused for a bar person (nothing saved); 401 logged out', () => {
  const { db, users, p, as } = freshDb();
  const chef = as(users.chef);
  assert.strictEqual(dayOffs(db, chef, [{ staff_id: p.ana, date: MON, status: 'REST_DAY' }]).replaced.length, 0);
  const refused = refusal(() => dayOffs(db, chef, [{ staff_id: p.dan, date: MON, status: 'REST_DAY' }, { staff_id: p.ben, date: MON, status: 'REST_DAY' }]));
  assert.deepStrictEqual(refused, { status: 403, message: 'You can set day offs for kitchen people only. Ben is not one.' });
  assert.strictEqual(firstStatus(db, p.dan, MON), null, 'Dan\'s day off was not saved');
  assert.strictEqual(refusal(() => dayOffs(db, as(users.checker), [{ staff_id: p.ana, date: TUE, status: 'REST_DAY' }])).status, 403);
  assert.strictEqual(refusal(() => dayOffs(db, { actor: 'nobody' }, [{ staff_id: p.ana, date: TUE, status: 'REST_DAY' }])).status, 401);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);


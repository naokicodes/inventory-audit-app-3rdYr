// Step roster-gc-copy (2026-12-05): public/roster-gc.js turns the week the
// Roster page loads into the text the supervisor posts in the staff GC.
// A real week from the roster engine (in-memory DB from schema.sql), then the
// text checked line by line. Made-up names only.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { ensureRoleDefaults } = require('./db/permissions.js');
const stations = require('./engines/stations.js');
const staff = require('./engines/staff.js');
const roster = require('./engines/roster.js');
const gc = require('../public/roster-gc.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  PASS: ${name}`); passed++; }
  catch (err) { console.log(`  FAIL: ${name}\n    ${err.message}`); failed++; }
}

console.log('Roster GC Text Tests (roster-gc-copy)\n');

const SAT = '2026-12-05'; // a Saturday
const SUN = '2026-12-06';
const setup = { actor: 'Test Admin', source: 'MANUAL' };

// RA: Supervisor (no rows), Kitchen (Opener, Mid, Closer), Bar (no rows),
// Pizza (one row), Function (no rows, nobody that day).
function week() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA')").run();
  db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
    ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
  ensureRoleDefaults(db);
  const supRole = db.prepare("SELECT id FROM roles WHERE name = 'supervisor'").get().id;
  const uid = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run('Test Supervisor RA', supRole).lastInsertRowid);
  db.prepare("INSERT INTO user_sites (user_id, site_code) VALUES (?, 'RA')").run(uid);
  const sup = db.prepare('SELECT u.*, r.can_admin, r.read_only FROM users u JOIN roles r ON r.id = u.default_role_id WHERE u.id = ?').get(uid);
  const as = { user: sup, actor: sup.name, source: 'MANUAL' };

  const st = {
    lead: stations.createStation(db, { site_code: 'RA', name: 'Supervisor' }, setup).id,
    kitchen: stations.createStation(db, { site_code: 'RA', name: 'Kitchen', kitchen: 1 }, setup).id,
    bar: stations.createStation(db, { site_code: 'RA', name: 'Bar' }, setup).id,
    pizza: stations.createStation(db, { site_code: 'RA', name: 'Pizza' }, setup).id,
    fn: stations.createStation(db, { site_code: 'RA', name: 'Function', min_people: 0 }, setup).id,
  };
  st.opener = stations.createShift(db, st.kitchen, { name: 'Opener 9AM-8PM', kind: 'OPENER' }, setup).id;
  st.mid = stations.createShift(db, st.kitchen, { name: 'Mid 11AM-10PM', kind: 'MID' }, setup).id;
  st.closer = stations.createShift(db, st.kitchen, { name: 'Closer 2PM-12MN', kind: 'CLOSER' }, setup).id;
  st.pizzaRow = stations.createShift(db, st.pizza, { name: '11AM', kind: 'NONE' }, setup).id;
  const person = (name, station) => staff.createStaff(db, { name, main_station_id: station }, setup).id;
  const p = {
    lead: person('Lex', st.lead), ana: person('Ana', st.kitchen), ben: person('Ben', st.kitchen),
    cy: person('Cy', st.kitchen), dot: person('Dot', st.kitchen), fe: person('Fe', st.bar),
    gus: person('Gus', st.bar), hal: person('Hal', st.pizza), ivy: person('Ivy', st.kitchen), jo: person('Jo', st.bar),
  };
  const put = (who, fields) => roster.setEntry(db, { staff_id: who, date: SAT, slot: 1, status: 'ON_DUTY', ...fields }, as);
  put(p.lead, { station_id: st.lead });
  put(p.ana, { station_id: st.kitchen, station_shift_id: st.opener, break_text: '2-3pm' });
  put(p.ben, { station_id: st.kitchen, station_shift_id: st.closer });
  put(p.fe, { station_id: st.bar, break_text: '1-4pm' });
  put(p.hal, { station_id: st.pizza, station_shift_id: st.pizzaRow, note: '11-8pm', break_text: 'brk 1-2pm' });
  roster.setEntry(db, { staff_id: p.gus, date: SAT, slot: 1, status: 'REST_DAY' }, as);
  roster.setEntry(db, { staff_id: p.jo, date: SAT, slot: 1, status: 'FLOATER' }, as);
  roster.setLeave(db, { staff_id: p.dot, from: SAT, to: SUN, status: 'LEAVE', reason: 'family thing' }, as);
  roster.setEntry(db, { staff_id: p.ivy, date: SAT, slot: 1, status: 'SICK_LEAVE', reason: 'fever' }, as);
  // Cy is absent; Ben, on the same row, becomes the cover.
  put(p.cy, { station_id: st.kitchen, station_shift_id: st.closer });
  roster.setAbsent(db, { staff_id: p.cy, date: SAT, reason: 'texted late', cover_staff_id: p.ben }, as);
  roster.setDayNote(db, { site: 'RA', date: SAT, note: 'Uniform: WHITE' }, as);
  return roster.getWeek(db, 'RA', SAT);
}

const data = week();
const text = gc.gcText(data, [SAT], 'Restaurant A');
const lines = text.split('\n');

test('heads with the restaurant in capitals and the full date', () => {
  assert.deepStrictEqual(lines.slice(0, 3), ['RESTAURANT A', 'Saturday, Dec 5, 2026', '']);
});

test('a station without rows is one line; one with one row names it; an empty one shows a dash', () => {
  assert.ok(lines.includes('Supervisor: Lex'), text);
  assert.ok(lines.includes('Bar: Fe (brk 1-4pm)'), text);
  assert.ok(lines.includes('Pizza (11AM): Hal (11-8pm; brk 1-2pm)'), 'the note, then the break; "brk" is not doubled\n' + text);
  assert.ok(lines.includes('Function: —'), text);
});

test('a station with several rows is a block: each row, one bullet per person, a dash for an empty row', () => {
  const at = lines.indexOf('KITCHEN:');
  assert.ok(at > 0, text);
  assert.strictEqual(lines[at - 1], '', 'a blank line before the block');
  assert.deepStrictEqual(lines.slice(at + 1, at + 7), [
    'Opener 9AM-8PM', '• Ana (brk 2-3pm)',
    'Mid 11AM-10PM', '• —',
    'Closer 2PM-12MN', '\u2022 Ben (covers Cy)',
  ]);
});

test('the note, floater, day off, absent with its cover and leave (sick marked); no reasons', () => {
  assert.ok(lines.includes('Uniform: WHITE'), text);
  assert.ok(lines.includes('Floater: Jo'), text);
  assert.ok(lines.includes('Day off: Gus'), text);
  assert.ok(lines.includes('Absent: Cy (Ben covers)'), text);
  assert.ok(lines.includes('Leave (2): Dot, Ivy (sick)') || lines.includes('Leave (2): Ivy (sick), Dot'), text);
  for (const reason of ['family thing', 'fever', 'texted late']) assert.ok(!text.includes(reason), `"${reason}" stays off the GC`);
});

test('the cover shows on the covering person too', () => {
  assert.ok(text.includes('Ben (covers Cy)'), text);
});

test('ends with the totals from the week', () => {
  const t = data.totals[SAT];
  assert.deepStrictEqual(lines.slice(-4), [`Present: ${t.present}`, `Day off: ${t.day_off}`, `Absent: ${t.absent}`, `Head count: ${t.head_count}`]);
  assert.strictEqual(t.absent, 1);
});

test('several days are joined by a line of dashes; a day with nothing set still reads', () => {
  const two = gc.gcText(data, [SAT, SUN], 'Restaurant A');
  const parts = two.split('\n\n----------\n\n');
  assert.strictEqual(parts.length, 2);
  assert.strictEqual(parts[0], text);
  assert.ok(parts[1].startsWith('RESTAURANT A\nSunday, Dec 6, 2026\n'), parts[1]);
  assert.ok(parts[1].includes('Leave (1): Dot'), parts[1]);
  assert.ok(parts[1].includes('Function: —'), parts[1]);
});

test('breakText and dateLine', () => {
  assert.strictEqual(gc.breakText(' 1-2PM '), 'brk 1-2PM');
  assert.strictEqual(gc.breakText('Break 3-4'), 'Break 3-4');
  assert.strictEqual(gc.breakText(''), '');
  assert.strictEqual(gc.dateLine('2026-12-07'), 'Monday, Dec 7, 2026');
});

test('roster.html loads roster-gc.js and has the Copy for GC button', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'roster.html'), 'utf8');
  assert.ok(html.includes('<script src="roster-gc.js"></script>'), 'the script');
  assert.ok(html.includes('id="copy-gc"'), 'the button');
  assert.ok(html.includes("execCommand('copy')"), 'a copy that works on the Wi-Fi address (not a secure context)');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

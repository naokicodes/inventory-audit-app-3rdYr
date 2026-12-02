// Step roster-stations: stations per site, their shift rows and the sheets
// they open. In-memory DB from schema.sql.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const s = require('./stations.js');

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

console.log('Stations Engine Tests\n');

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Silingan', 'SIL'), ('Restaurant A', 'RA')").run();
  db.prepare("INSERT INTO commissaries (name, code) VALUES ('Commissary A', 'COM-A')").run();
  db.prepare(`INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES
    ('SIL', 'Landing', 'MEAT'), ('SIL', 'Bar Sides', 'SIDE'), ('COM-A', 'Commi', 'MEAT')`).run();
  return db;
}
const ctx = { actor: 'Test Admin', source: 'MANUAL' };
const sheet = (db, site, category) =>
  db.prepare('SELECT id FROM sheet_definitions WHERE site_code = ? AND category = ?').get(site, category).id;
const refusal = fn => { try { fn(); } catch (err) { return { status: err.status, message: err.message }; } return null; };
const logs = (db, type) => db.prepare('SELECT * FROM activity_log WHERE entity_type = ? ORDER BY id').all(type);
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('create and list per site, in order; a new station goes last', () => {
  const db = freshDb();
  s.createStation(db, { site_code: 'SIL', name: '  Grill   Cook ' }, ctx);
  s.createStation(db, { site_code: 'SIL', name: 'Bar', kitchen: 1 }, ctx);
  s.createStation(db, { site_code: 'RA', name: 'Grill Cook' }, ctx);
  const sil = s.listStations(db, { siteCode: 'SIL' });
  assert.deepStrictEqual(sil.map(x => [x.name, x.sort_order, x.kitchen, x.min_people, x.active]),
    [['Grill Cook', 1, 0, 1, 1], ['Bar', 2, 1, 1, 1]]);
  assert.deepStrictEqual(sil[0].sheets, []);
  assert.deepStrictEqual(sil[0].shifts, []);
  assert.deepStrictEqual(s.listStations(db, { siteCode: 'RA' }).map(x => x.name), ['Grill Cook']);
});

test('a duplicate name ignoring capitals is refused on the same site; the same name on two sites is allowed', () => {
  const db = freshDb();
  s.createStation(db, { site_code: 'SIL', name: 'Bar' }, ctx);
  const r = refusal(() => s.createStation(db, { site_code: 'SIL', name: ' BAR ' }, ctx));
  assert.strictEqual(r.status, 400);
  assert.match(r.message, /already has a station called "Bar"/);
  s.createStation(db, { site_code: 'RA', name: 'bar' }, ctx);
  const other = s.createStation(db, { site_code: 'SIL', name: 'Grill' }, ctx);
  assert.strictEqual(refusal(() => s.updateStation(db, other.id, { name: 'bar' }, ctx)).status, 400, 'a rename onto another station');
  assert.strictEqual(s.updateStation(db, other.id, { name: 'GRILL' }, ctx).changed, true, 'a station may change its own capitals');
  assert.strictEqual(count(db, 'stations'), 3);
});

test('an unknown site and an empty name are refused, and nothing is written', () => {
  const db = freshDb();
  assert.strictEqual(refusal(() => s.createStation(db, { site_code: 'ZZ', name: 'Bar' }, ctx)).status, 400);
  assert.strictEqual(refusal(() => s.createStation(db, { site_code: '', name: 'Bar' }, ctx)).status, 400);
  assert.strictEqual(refusal(() => s.createStation(db, { site_code: 'SIL', name: '   ' }, ctx)).status, 400);
  assert.strictEqual(count(db, 'stations'), 0);
  assert.strictEqual(count(db, 'activity_log'), 0);
});

test('link a sheet at another site (Commissary -> COM-A Commi); stationsForSheet; a second link is a no-op', () => {
  const db = freshDb();
  const commissary = s.createStation(db, { site_code: 'SIL', name: 'Commissary' }, ctx);
  const bar = s.createStation(db, { site_code: 'SIL', name: 'Bar' }, ctx);
  const commi = sheet(db, 'COM-A', 'Commi');
  assert.deepStrictEqual(s.linkSheet(db, commissary.id, commi, ctx), { changed: true });
  assert.deepStrictEqual(s.linkSheet(db, commissary.id, commi, ctx), { changed: false });
  s.linkSheet(db, bar.id, sheet(db, 'SIL', 'Bar Sides'), ctx);
  s.linkSheet(db, bar.id, commi, ctx);
  assert.deepStrictEqual(s.sheetsForStation(db, commissary.id).map(d => [d.site_code, d.category]), [['COM-A', 'Commi']]);
  assert.deepStrictEqual(s.stationsForSheet(db, commi).map(x => x.name), ['Commissary', 'Bar']);
  assert.deepStrictEqual(s.listStations(db, { siteCode: 'SIL' })[1].sheets.map(d => d.category), ['Commi', 'Bar Sides'], 'by site, then name');
  assert.strictEqual(refusal(() => s.linkSheet(db, commissary.id, 9999, ctx)).status, 404);
  assert.deepStrictEqual(s.unlinkSheet(db, bar.id, commi, ctx), { changed: true });
  assert.deepStrictEqual(s.unlinkSheet(db, bar.id, commi, ctx), { changed: false });
  assert.strictEqual(refusal(() => s.unlinkSheet(db, bar.id, 9999, ctx)).status, 404, 'an unknown sheet');
  assert.deepStrictEqual(s.stationsForSheet(db, commi).map(x => x.name), ['Commissary']);
});

test('activity_log: every write logs one row with the actor and source; a no-change write logs nothing', () => {
  const db = freshDb();
  const st = s.createStation(db, { site_code: 'SIL', name: 'Bar' }, ctx);
  s.updateStation(db, st.id, { kitchen: true }, ctx);
  s.updateStation(db, st.id, { kitchen: 1 }, ctx);
  s.linkSheet(db, st.id, sheet(db, 'SIL', 'Landing'), { actor: 'import-settings', source: 'SYSTEM' });
  s.unlinkSheet(db, st.id, sheet(db, 'SIL', 'Landing'), ctx);
  const row = s.createShift(db, st.id, { name: 'Opener 9AM-8PM', kind: 'opener' }, ctx);
  s.updateShift(db, row.id, { min_people: '2' }, ctx);
  assert.deepStrictEqual(logs(db, 'stations').map(l => l.action), ['CREATE', 'UPDATE']);
  assert.strictEqual(JSON.parse(logs(db, 'stations')[1].after).kitchen, 1);
  assert.deepStrictEqual(logs(db, 'station_sheets').map(l => [l.action, l.actor, l.source]),
    [['CREATE', 'import-settings', 'SYSTEM'], ['DELETE', 'Test Admin', 'MANUAL']]);
  assert.deepStrictEqual(logs(db, 'station_shifts').map(l => l.action), ['CREATE', 'UPDATE']);
});

test('a deactivated station keeps its links and rows; activeOnly leaves it out', () => {
  const db = freshDb();
  const st = s.createStation(db, { site_code: 'SIL', name: 'Bar' }, ctx);
  s.linkSheet(db, st.id, sheet(db, 'SIL', 'Bar Sides'), ctx);
  s.createShift(db, st.id, { name: 'Closer' }, ctx);
  s.updateStation(db, st.id, { active: false }, ctx);
  assert.deepStrictEqual(s.listStations(db, { siteCode: 'SIL', activeOnly: true }), []);
  const all = s.listStations(db, { siteCode: 'SIL' });
  assert.strictEqual(all[0].active, 0);
  assert.strictEqual(all[0].sheets.length, 1);
  assert.strictEqual(all[0].shifts.length, 1);
});

test('shift rows per station in order, with name, kind and minimum; listStations carries the active ones', () => {
  const db = freshDb();
  const st = s.createStation(db, { site_code: 'SIL', name: 'Grill' }, ctx);
  s.createShift(db, st.id, { name: 'Opener 9AM-8PM', kind: 'OPENER', min_people: 2 }, ctx);
  const mid = s.createShift(db, st.id, { name: 'Mid', kind: 'mid' }, ctx);
  s.createShift(db, st.id, { name: 'Closer 2PM-Close', kind: 'closer', min_people: 0 }, ctx);
  s.createShift(db, st.id, { name: 'Extra' }, ctx);
  assert.deepStrictEqual(s.listShifts(db, st.id).map(r => [r.name, r.kind, r.min_people, r.sort_order]), [
    ['Opener 9AM-8PM', 'OPENER', 2, 1], ['Mid', 'MID', 1, 2], ['Closer 2PM-Close', 'CLOSER', 0, 3], ['Extra', 'NONE', 1, 4],
  ]);
  s.updateShift(db, mid.id, { active: 0 }, ctx);
  assert.deepStrictEqual(s.listStations(db, { siteCode: 'SIL' })[0].shifts.map(r => r.name), ['Opener 9AM-8PM', 'Closer 2PM-Close', 'Extra']);
  assert.strictEqual(s.listStations(db, { siteCode: 'SIL', allShifts: true })[0].shifts.length, 4);
});

test('a row kind is validated; a duplicate row name on the same station is refused, another station may reuse it', () => {
  const db = freshDb();
  const grill = s.createStation(db, { site_code: 'SIL', name: 'Grill' }, ctx);
  const bar = s.createStation(db, { site_code: 'SIL', name: 'Bar' }, ctx);
  const r = s.createShift(db, grill.id, { name: 'Opener' }, ctx);
  assert.strictEqual(refusal(() => s.createShift(db, grill.id, { name: 'Late', kind: 'night' }, ctx)).status, 400);
  assert.strictEqual(refusal(() => s.updateShift(db, r.id, { kind: 'brunch' }, ctx)).status, 400);
  assert.match(refusal(() => s.createShift(db, grill.id, { name: 'OPENER' }, ctx)).message, /already has a row called "Opener"/);
  s.createShift(db, bar.id, { name: 'opener' }, ctx);
  assert.strictEqual(refusal(() => s.createShift(db, 9999, { name: 'X' }, ctx)).status, 404);
  assert.strictEqual(count(db, 'station_shifts'), 2);
});

test('"1,5", 1.5 and -1 as a minimum are refused naming the station or row, and nothing is saved', () => {
  const db = freshDb();
  const st = s.createStation(db, { site_code: 'SIL', name: 'Grill', min_people: '2' }, ctx);
  const row = s.createShift(db, st.id, { name: 'Opener', min_people: 3 }, ctx);
  const logged = count(db, 'activity_log');
  for (const bad of ['1,5', 1.5, -1, '-1', 'two', '1.5']) {
    const a = refusal(() => s.updateStation(db, st.id, { min_people: bad }, ctx));
    assert.strictEqual(a.status, 400, `station ${bad}`);
    assert.ok(a.message.startsWith('Grill: the minimum'), a.message);
    assert.ok(a.message.endsWith('Nothing was saved.'), a.message);
    const b = refusal(() => s.updateShift(db, row.id, { min_people: bad }, ctx));
    assert.ok(b.message.startsWith('Opener: the minimum'), b.message);
    const c = refusal(() => s.createStation(db, { site_code: 'SIL', name: 'Bar', min_people: bad }, ctx));
    assert.ok(c.message.startsWith('Bar: the minimum'), c.message);
    const d = refusal(() => s.createShift(db, st.id, { name: 'Closer', min_people: bad }, ctx));
    assert.ok(d.message.startsWith('Closer: the minimum'), d.message);
  }
  assert.strictEqual(s.getStation(db, st.id).min_people, 2);
  assert.strictEqual(s.getShift(db, row.id).min_people, 3);
  assert.strictEqual(count(db, 'stations'), 1);
  assert.strictEqual(count(db, 'station_shifts'), 1);
  assert.strictEqual(count(db, 'activity_log'), logged);
  assert.strictEqual(s.updateStation(db, st.id, { min_people: '0' }, ctx).station.min_people, 0, '0 is a minimum');
  assert.strictEqual(s.updateStation(db, st.id, { min_people: '' }, ctx).changed, false, 'a blank box is not written');
});

test('move up and down: the neighbours swap in one go, ties from an import included; the ends do nothing', () => {
  const db = freshDb();
  const ids = ['A', 'B', 'C'].map(name => s.createStation(db, { site_code: 'SIL', name, sort_order: 0 }, ctx).id);
  const names = () => s.listStations(db, { siteCode: 'SIL' }).map(x => `${x.name}${x.sort_order}`);
  assert.deepStrictEqual(names(), ['A0', 'B0', 'C0']);
  s.moveStation(db, ids[2], 'up', ctx);
  assert.deepStrictEqual(names(), ['A1', 'C2', 'B3']);
  assert.deepStrictEqual(s.moveStation(db, ids[0], 'up', ctx), { changed: false });
  s.moveStation(db, ids[0], 'down', ctx);
  assert.deepStrictEqual(names(), ['C1', 'A2', 'B3']);
  assert.strictEqual(refusal(() => s.moveStation(db, ids[0], 'sideways', ctx)).status, 400);

  const r1 = s.createShift(db, ids[0], { name: 'One' }, ctx);
  const r2 = s.createShift(db, ids[0], { name: 'Two' }, ctx);
  s.moveShift(db, r2.id, 'up', ctx);
  assert.deepStrictEqual(s.listShifts(db, ids[0]).map(r => r.id), [r2.id, r1.id]);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

// Step roster-staff: the people on the roster - main station, sub-stations
// (covers in order, "can do both"), standing access, usual break, also works
// and the login link. In-memory DB from schema.sql. Made-up names only.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const stations = require('./stations.js');
const s = require('./staff.js');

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

console.log('Staff Engine Tests\n');

const ctx = { actor: 'Test Admin', source: 'MANUAL' };

// RA: Grill (kitchen, with two rows), Cashier, Commissary (no rows).
// FC: Bar. Logins: a checker at RA, a checker at FC, a management login, an
// inactive login.
function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Restaurant F', 'FC')").run();
  db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
    ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('checker', 1, 0, 0, 0)`).run();
  const role = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const login = (name, roleName, site, active = 1) => {
    const id = Number(db.prepare('INSERT INTO users (name, default_role_id, active) VALUES (?, ?, ?)').run(name, role(roleName), active).lastInsertRowid);
    if (site) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, site);
    return id;
  };
  const ids = {
    grill: stations.createStation(db, { site_code: 'RA', name: 'Grill', kitchen: 1 }, ctx).id,
    cashier: stations.createStation(db, { site_code: 'RA', name: 'Cashier' }, ctx).id,
    commissary: stations.createStation(db, { site_code: 'RA', name: 'Commissary' }, ctx).id,
    bar: stations.createStation(db, { site_code: 'FC', name: 'Bar' }, ctx).id,
    raLogin: login('Test Checker RA', 'checker', 'RA'),
    fcLogin: login('Test Checker FC', 'checker', 'FC'),
    mgmt: login('Test Management', 'management', null),
    admin: login('Test Admin', 'admin', null),
    gone: login('Test Gone', 'checker', 'RA', 0),
  };
  ids.opener = stations.createShift(db, ids.grill, { name: 'Opener 9AM-8PM', kind: 'OPENER' }, ctx).id;
  ids.closer = stations.createShift(db, ids.grill, { name: 'Closer 2PM-Close', kind: 'CLOSER' }, ctx).id;
  return { db, ids };
}
const refusal = fn => { try { fn(); } catch (err) { return { status: err.status, message: err.message }; } return null; };
const logs = (db, type) => db.prepare('SELECT * FROM activity_log WHERE entity_type = ? ORDER BY id').all(type);
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('create with a main station and a usual break; listed under the home site, logged', () => {
  const { db, ids } = freshDb();
  const a = s.createStaff(db, { name: '  Ana   Reyes ', main_station_id: ids.cashier, usual_break: ' 1-2PM ' }, ctx);
  assert.deepStrictEqual([a.name, a.main_station_id, a.usual_break, a.active, a.user_id], ['Ana Reyes', ids.cashier, '1-2PM', 1, null]);
  s.createStaff(db, { name: 'Ben Cruz', main_station_id: String(ids.bar) }, ctx);
  const ra = s.listStaff(db, { siteCode: 'RA' });
  assert.deepStrictEqual(ra.map(p => [p.name, p.main_station.name, p.usual_break, p.warning]), [['Ana Reyes', 'Cashier', '1-2PM', null]]);
  assert.deepStrictEqual(s.listStaff(db, { siteCode: 'FC' }).map(p => p.name), ['Ben Cruz']);
  const log = logs(db, 'staff');
  assert.strictEqual(log.length, 2);
  assert.strictEqual(log[0].action, 'CREATE');
  assert.strictEqual(JSON.parse(log[0].after).name, 'Ana Reyes');
});

test('a name is unique ignoring capitals and spaces; a main station is needed and must be on', () => {
  const { db, ids } = freshDb();
  s.createStaff(db, { name: 'Ana Reyes', main_station_id: ids.cashier }, ctx);
  assert.deepStrictEqual(refusal(() => s.createStaff(db, { name: 'ana  REYES', main_station_id: ids.grill }, ctx)),
    { status: 400, message: 'There is already a person called "Ana Reyes"' });
  assert.strictEqual(refusal(() => s.createStaff(db, { name: ' ', main_station_id: ids.grill }, ctx)).message, 'A person needs a name');
  assert.strictEqual(refusal(() => s.createStaff(db, { name: 'Cara', main_station_id: '' }, ctx)).message, 'Pick a main station');
  assert.strictEqual(refusal(() => s.createStaff(db, { name: 'Cara', main_station_id: 999 }, ctx)).status, 404);
  stations.updateStation(db, ids.commissary, { active: 0 }, ctx);
  assert.match(refusal(() => s.createStaff(db, { name: 'Cara', main_station_id: ids.commissary }, ctx)).message, /Commissary is switched off/);
  assert.strictEqual(count(db, 'staff'), 1);
});

test('update: rename, move, switch off; only changed fields written; a rename into another name refused', () => {
  const { db, ids } = freshDb();
  const a = s.createStaff(db, { name: 'Ana', main_station_id: ids.cashier }, ctx);
  s.createStaff(db, { name: 'Ben', main_station_id: ids.cashier }, ctx);
  assert.strictEqual(s.updateStaff(db, a.id, { name: 'Ana', usual_break: '' }, ctx).changed, false);
  assert.match(refusal(() => s.updateStaff(db, a.id, { name: 'BEN' }, ctx)).message, /already a person called "Ben"/);
  const r = s.updateStaff(db, a.id, { name: 'Ana R', main_station_id: ids.bar, usual_break: '3-4PM', active: false }, ctx);
  assert.deepStrictEqual([r.changed, r.staff.name, r.staff.main_station_id, r.staff.usual_break, r.staff.active], [true, 'Ana R', ids.bar, '3-4PM', 0]);
  assert.deepStrictEqual(s.listStaff(db, { siteCode: 'FC' }).map(p => [p.name, p.active]), [['Ana R', 0]]);
  assert.deepStrictEqual(s.listStaff(db, { siteCode: 'FC', activeOnly: true }), []);
  assert.strictEqual(refusal(() => s.updateStaff(db, 999, { name: 'X' }, ctx)).status, 404);
});

test('a person whose main station is switched off shows a warning and keeps it through other edits', () => {
  const { db, ids } = freshDb();
  const a = s.createStaff(db, { name: 'Ana', main_station_id: ids.commissary }, ctx);
  stations.updateStation(db, ids.commissary, { active: 0 }, ctx);
  assert.strictEqual(s.listStaff(db, { siteCode: 'RA' })[0].warning, 'Commissary is switched off. Pick another main station.');
  assert.strictEqual(s.updateStaff(db, a.id, { main_station_id: ids.commissary, usual_break: '1-2PM' }, ctx).changed, true);
});

test('also works: at a station with no rows is stored; with rows a row is needed and must be at that station; never the main station', () => {
  const { db, ids } = freshDb();
  const a = s.createStaff(db, { name: 'Ana', main_station_id: ids.cashier }, ctx);
  const r = s.updateStaff(db, a.id, { also_station_id: ids.commissary }, ctx);
  assert.deepStrictEqual([r.staff.also_station_id, r.staff.also_shift_id], [ids.commissary, null]);
  assert.match(refusal(() => s.updateStaff(db, a.id, { also_station_id: ids.grill }, ctx)).message, /Grill has rows: pick the row/);
  assert.match(refusal(() => s.updateStaff(db, a.id, { also_station_id: ids.commissary, also_shift_id: ids.closer }, ctx)).message,
    /That row is not at Commissary/);
  assert.match(refusal(() => s.updateStaff(db, a.id, { also_station_id: ids.cashier }, ctx)).message, /other than the main station/);
  // A row alone names its station.
  const b = s.updateStaff(db, a.id, { also_shift_id: ids.closer }, ctx).staff;
  assert.deepStrictEqual([b.also_station_id, b.also_shift_id], [ids.grill, ids.closer]);
  assert.deepStrictEqual(s.listStaff(db, { siteCode: 'RA' })[0].also_works,
    { station_id: ids.grill, name: 'Grill', site_code: 'RA', active: 1, shift_id: ids.closer, shift_name: 'Closer 2PM-Close' });
  // Moving the main station onto the also station is refused.
  assert.match(refusal(() => s.updateStaff(db, a.id, { main_station_id: ids.grill }, ctx)).message, /Change "Also works" first/);
  stations.updateShift(db, ids.opener, { active: 0 }, ctx);
  assert.match(refusal(() => s.updateStaff(db, a.id, { also_shift_id: ids.opener }, ctx)).message, /Opener 9AM-8PM is switched off/);
  // Clearing only the row keeps the station (refused here: Grill has rows).
  assert.match(refusal(() => s.updateStaff(db, a.id, { also_shift_id: null }, ctx)).message, /Grill has rows/);
  s.updateStaff(db, a.id, { also_station_id: ids.commissary }, ctx);
  const kept = s.updateStaff(db, a.id, { also_shift_id: null }, ctx);
  assert.deepStrictEqual([kept.changed, kept.staff.also_station_id], [false, ids.commissary]);
  const cleared = s.updateStaff(db, a.id, { also_station_id: null, also_shift_id: null }, ctx).staff;
  assert.deepStrictEqual([cleared.also_station_id, cleared.also_shift_id], [null, null]);
});

test('sub-stations and access: full lists saved, logged; access on a kitchen station refused; nothing saved on a refusal', () => {
  const { db, ids } = freshDb();
  const a = s.createStaff(db, { name: 'Ana', main_station_id: ids.cashier }, ctx);
  assert.strictEqual(s.setStations(db, a.id, { subs: [ids.grill, String(ids.bar)], access: [ids.commissary] }, ctx).changed, true);
  const p = s.listStaff(db, { siteCode: 'RA' })[0];
  assert.deepStrictEqual(p.subs.map(x => [x.name, x.site_code, x.cover_order, x.both]), [['Grill', 'RA', 1, 0], ['Bar', 'FC', 1, 0]]);
  assert.deepStrictEqual(p.access.map(x => x.name), ['Commissary']);
  assert.deepStrictEqual(refusal(() => s.setStations(db, a.id, { subs: [ids.grill], access: [ids.commissary, ids.grill] }, ctx)), {
    status: 400,
    message: 'Grill is a kitchen station: its sheets are picked each day, never standing access. Nothing was saved.',
  });
  assert.strictEqual(count(db, 'staff_stations'), 3, 'the refused save removed nothing');
  assert.strictEqual(s.setStations(db, a.id, { subs: [ids.grill, ids.bar], access: [ids.commissary] }, ctx).changed, false);
  s.setStations(db, a.id, { subs: [ids.grill], access: [] }, ctx);
  assert.strictEqual(count(db, 'staff_stations'), 1);
  const log = logs(db, 'staff_stations');
  assert.deepStrictEqual(log.map(l => l.action), ['CREATE', 'CREATE', 'CREATE', 'DELETE', 'DELETE']);
  const plan = s.planStations(db, a.id, { subs: [ids.bar], access: [] });
  assert.deepStrictEqual([plan.added.map(x => x.station.name), plan.removed.map(x => x.station.name)], [['Bar'], ['Grill']]);
  // Access kept on a station later marked kitchen is refused on the next save too.
  s.setStations(db, a.id, { subs: [ids.grill], access: [ids.cashier] }, ctx);
  stations.updateStation(db, ids.cashier, { kitchen: 1 }, ctx);
  assert.match(refusal(() => s.setStations(db, a.id, { subs: [], access: [ids.cashier] }, ctx)).message, /Cashier is a kitchen station/);
  assert.strictEqual(refusal(() => s.setStations(db, a.id, { subs: [999] }, ctx)).status, 404);
  assert.strictEqual(refusal(() => s.setStations(db, a.id, { subs: 'Grill' }, ctx)).status, 400);
});

test('covers: a new cover goes last; cover_order stored and reordered up and down; each change logged', () => {
  const { db, ids } = freshDb();
  const people = ['Ana', 'Ben', 'Cara'].map(name => s.createStaff(db, { name, main_station_id: ids.cashier }, ctx));
  for (const p of people) s.setStations(db, p.id, { subs: [ids.commissary] }, ctx);
  const order = () => s.coversForSite(db, 'RA').find(st => st.station_id === ids.commissary).covers.map(c => [c.name, c.cover_order]);
  assert.deepStrictEqual(order(), [['Ana', 1], ['Ben', 2], ['Cara', 3]]);
  const before = logs(db, 'staff_stations').length;
  assert.strictEqual(s.moveCover(db, ids.commissary, people[2].id, 'up', ctx).changed, true);
  assert.deepStrictEqual(order(), [['Ana', 1], ['Cara', 2], ['Ben', 3]]);
  assert.strictEqual(logs(db, 'staff_stations').length, before + 2);
  assert.strictEqual(s.moveCover(db, ids.commissary, people[0].id, 'up', ctx).changed, false, 'first stays first');
  s.moveCover(db, ids.commissary, people[0].id, 'down', ctx);
  assert.deepStrictEqual(order(), [['Cara', 1], ['Ana', 2], ['Ben', 3]]);
  assert.strictEqual(refusal(() => s.moveCover(db, ids.commissary, people[0].id, 'left', ctx)).status, 400);
  // A cover from another site shows its restaurant.
  const fc = s.createStaff(db, { name: 'Dan', main_station_id: ids.bar }, ctx);
  s.setStations(db, fc.id, { subs: [ids.commissary] }, ctx);
  const last = s.coversForSite(db, 'RA').find(st => st.station_id === ids.commissary).covers.at(-1);
  assert.deepStrictEqual([last.name, last.home_site_code, last.cover_order], ['Dan', 'FC', 4]);
});

test('"can do both" only on a SUB row; ticked and unticked, logged', () => {
  const { db, ids } = freshDb();
  const a = s.createStaff(db, { name: 'Ana', main_station_id: ids.grill }, ctx);
  s.setStations(db, a.id, { subs: [ids.commissary], access: [ids.cashier] }, ctx);
  assert.strictEqual(s.setCoverBoth(db, ids.commissary, a.id, true, ctx).changed, true);
  assert.strictEqual(s.coversForSite(db, 'RA').find(st => st.station_id === ids.commissary).covers[0].both, 1);
  assert.strictEqual(s.setCoverBoth(db, ids.commissary, a.id, 1, ctx).changed, false);
  assert.deepStrictEqual(refusal(() => s.setCoverBoth(db, ids.cashier, a.id, true, ctx)),
    { status: 404, message: 'This person does not cover this station' }, 'access is not a cover');
  assert.strictEqual(db.prepare("SELECT both FROM staff_stations WHERE kind = 'ACCESS'").get().both, 0);
  s.setCoverBoth(db, ids.commissary, a.id, false, ctx);
  assert.strictEqual(s.listStaff(db, { siteCode: 'RA' })[0].subs[0].both, 0);
  const ticks = logs(db, 'staff_stations').filter(l => l.action === 'UPDATE').map(l => [JSON.parse(l.before).both, JSON.parse(l.after).both]);
  assert.deepStrictEqual(ticks, [[0, 1], [1, 0]], 'the tick and the untick are logged, the no-change is not');
});

test('login: linked, listed, found by staffForUser; a login linked to a second person refused; unlink keeps the account', () => {
  const { db, ids } = freshDb();
  const a = s.createStaff(db, { name: 'Ana', main_station_id: ids.cashier }, ctx);
  const b = s.createStaff(db, { name: 'Ben', main_station_id: ids.cashier }, ctx);
  assert.strictEqual(s.linkUser(db, a.id, ids.raLogin, ctx).changed, true);
  assert.deepStrictEqual(s.listStaff(db, { siteCode: 'RA' })[0].login, { id: ids.raLogin, name: 'Test Checker RA' });
  assert.strictEqual(s.staffForUser(db, ids.raLogin).name, 'Ana');
  assert.strictEqual(s.staffForUser(db, ids.fcLogin), null);
  assert.deepStrictEqual(refusal(() => s.linkUser(db, b.id, ids.raLogin, ctx)),
    { status: 400, message: 'The login Test Checker RA is already linked to Ana' });
  assert.strictEqual(refusal(() => s.linkUser(db, b.id, ids.gone, ctx)).message, 'No such login');
  assert.strictEqual(s.unlinkUser(db, a.id, ctx).changed, true);
  assert.strictEqual(s.staffForUser(db, ids.raLogin), null);
  assert.strictEqual(db.prepare('SELECT active FROM users WHERE id = ?').get(ids.raLogin).active, 1);
  assert.strictEqual(logs(db, 'staff').filter(l => l.action === 'UPDATE').length, 2);
});

test('loginChoices: active, unlinked logins that can use the site; management, inactive, linked and other-site logins left out', () => {
  const { db, ids } = freshDb();
  assert.deepStrictEqual(s.loginChoices(db, 'RA').map(u => u.name), ['Test Admin', 'Test Checker RA']);
  assert.deepStrictEqual(s.loginChoices(db, 'FC').map(u => u.name), ['Test Admin', 'Test Checker FC']);
  const a = s.createStaff(db, { name: 'Ana', main_station_id: ids.cashier }, ctx);
  s.linkUser(db, a.id, ids.raLogin, ctx);
  assert.deepStrictEqual(s.loginChoices(db, 'RA').map(u => u.name), ['Test Admin']);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

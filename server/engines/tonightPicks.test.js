// Step tonight-picks: tonight's kitchen counter and other picks. In-memory DB
// from schema.sql. Made-up names only.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { ensureRoleDefaults } = require('../db/permissions.js');
const stations = require('./stations.js');
const staff = require('./staff.js');
const t = require('./tonightPicks.js');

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

console.log('Tonight Picks Engine Tests (tonight-picks)\n');

const setup = { actor: 'Test Admin', source: 'MANUAL' };
const TODAY = '2026-12-14';
const TOMORROW = '2026-12-15';
const YESTERDAY = '2026-12-13';

// RA: Grill (kitchen, opens Landing), Commissary (opens Commi), Bar (opens
// nothing). FC: FC Kitchen (kitchen, opens FC Landing). People with a login:
// Ana, Dan (Grill), Cora, Cy (Commissary), Eve (FC Kitchen); Ben (Bar) has no
// login; Gus (Grill) has a login but is switched off.
function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Restaurant F', 'FC')").run();
  db.prepare("INSERT INTO commissaries (name, code) VALUES ('Commissary A', 'COM-A')").run();
  db.prepare(`INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES
    ('RA', 'Landing', 'MEAT'), ('COM-A', 'Commi', 'MEAT'), ('FC', 'FC Landing', 'MEAT')`).run();
  db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES
    ('admin', 1, 1, 1, 0), ('management', 0, 0, 0, 1), ('head-chef', 1, 1, 0, 0), ('checker', 1, 0, 0, 0)`).run();
  ensureRoleDefaults(db);
  const role = name => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const login = (name, roleName, site) => {
    const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, role(roleName)).lastInsertRowid);
    if (site) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, site);
    return db.prepare('SELECT u.*, r.can_admin, r.read_only FROM users u JOIN roles r ON r.id = u.default_role_id WHERE u.id = ?').get(id);
  };
  const users = {
    chef: login('Test Head Chef RA', 'head-chef', 'RA'),
    sup: login('Test Supervisor RA', 'supervisor', 'RA'),
    checker: login('Test Checker RA', 'checker', 'RA'),
    chefFC: login('Test Head Chef FC', 'head-chef', 'FC'),
  };
  const st = {
    grill: stations.createStation(db, { site_code: 'RA', name: 'Grill', kitchen: 1 }, setup).id,
    commissary: stations.createStation(db, { site_code: 'RA', name: 'Commissary', min_people: 0 }, setup).id,
    bar: stations.createStation(db, { site_code: 'RA', name: 'Bar' }, setup).id,
    fcKitchen: stations.createStation(db, { site_code: 'FC', name: 'FC Kitchen', kitchen: 1 }, setup).id,
  };
  const sheet = (site, category) => db.prepare('SELECT id FROM sheet_definitions WHERE site_code = ? AND category = ?').get(site, category).id;
  stations.linkSheet(db, st.grill, sheet('RA', 'Landing'), setup);
  stations.linkSheet(db, st.commissary, sheet('COM-A', 'Commi'), setup);
  stations.linkSheet(db, st.fcKitchen, sheet('FC', 'FC Landing'), setup);
  const person = (name, station, withLogin = true) => {
    const user = withLogin ? login(`Login ${name}`, 'checker', null) : null;
    const id = staff.createStaff(db, { name, main_station_id: station }, setup).id;
    if (user) staff.linkUser(db, id, user.id, setup);
    return id;
  };
  const p = {
    ana: person('Ana', st.grill), dan: person('Dan', st.grill), cora: person('Cora', st.commissary),
    cy: person('Cy', st.commissary), eve: person('Eve', st.fcKitchen), ben: person('Ben', st.bar, false),
    gus: person('Gus', st.grill),
  };
  db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(p.gus);
  // Who is on the roster that day: Ana and Dan at the Grill, Cora and Cy at
  // the Commissary (both ON_DUTY at RA), Ben at the Bar, Gus at the Grill.
  const place = (date, id, station, site, status = 'ON_DUTY') => db.prepare(`INSERT INTO roster_entries
    (business_date, staff_id, slot, site_code, station_id, status) VALUES (?, ?, 1, ?, ?, ?)`).run(date, id, site, station, status);
  for (const date of [TODAY, TOMORROW]) {
    place(date, p.ana, st.grill, 'RA'); place(date, p.dan, st.grill, 'RA');
    place(date, p.cora, st.commissary, 'RA'); place(date, p.cy, st.commissary, 'RA');
    place(date, p.ben, st.bar, 'RA'); place(date, p.gus, st.grill, 'RA');
    place(date, p.eve, st.fcKitchen, 'FC');
  }
  return { db, users, st, p, place };
}

const ctxOf = user => ({ user, actor: user.name, source: 'MANUAL' });
const refusal = fn => { try { fn(); } catch (err) { return { status: err.status, message: err.message }; } return null; };
const add = (f, who, station, person, date = TODAY) =>
  t.addPick(f.db, { station_id: f.st[station], staff_id: f.p[person], date }, ctxOf(f.users[who]), TODAY);
const live = (db, stationId, date = TODAY) =>
  db.prepare('SELECT * FROM night_picks WHERE station_id = ? AND business_date = ? AND ended_at IS NULL ORDER BY id').all(stationId, date);
const logs = db => db.prepare("SELECT * FROM activity_log WHERE entity_type = 'night_picks' ORDER BY id").all();

test('a kitchen pick is added, logged and shown; picking someone else ends the old one in the same Save', () => {
  const f = freshDb();
  const first = add(f, 'chef', 'grill', 'ana');
  assert.strictEqual(first.pick.staff_id, f.p.ana);
  assert.strictEqual(first.pick.picked_by_user_id, f.users.chef.id);
  assert.deepStrictEqual(first.ended, []);
  const second = add(f, 'chef', 'grill', 'dan');
  assert.deepStrictEqual(second.ended, [first.pick.id]);
  assert.deepStrictEqual(live(f.db, f.st.grill).map(r => r.staff_id), [f.p.dan]);
  const old = f.db.prepare('SELECT * FROM night_picks WHERE id = ?').get(first.pick.id);
  assert.ok(old.ended_at && old.ended_by_user_id === f.users.chef.id);
  assert.deepStrictEqual(logs(f.db).map(l => l.action), ['CREATE', 'UPDATE', 'CREATE']);
});

test('the same person picked again for the same station is refused, nothing changes', () => {
  const f = freshDb();
  add(f, 'chef', 'grill', 'ana');
  assert.deepStrictEqual(refusal(() => add(f, 'chef', 'grill', 'ana')), { status: 400, message: 'Ana is already picked for Grill' });
  assert.strictEqual(logs(f.db).length, 1);
});

test('several commi picks stand together; removing one ends only that one', () => {
  const f = freshDb();
  const a = add(f, 'chef', 'commissary', 'cora');
  add(f, 'chef', 'commissary', 'cy');
  assert.strictEqual(live(f.db, f.st.commissary).length, 2);
  const out = t.endPick(f.db, a.pick.id, ctxOf(f.users.chef));
  assert.ok(out.pick.ended_at);
  assert.deepStrictEqual(live(f.db, f.st.commissary).map(r => r.staff_id), [f.p.cy]);
  assert.deepStrictEqual(refusal(() => t.endPick(f.db, a.pick.id, ctxOf(f.users.chef))), { status: 400, message: 'That pick has already ended' });
});

test('one live kitchen pick per station and date: another date and another station are separate', () => {
  const f = freshDb();
  add(f, 'chef', 'grill', 'ana');
  add(f, 'chef', 'grill', 'dan', TOMORROW);
  assert.strictEqual(live(f.db, f.st.grill, TODAY).length, 1);
  assert.strictEqual(live(f.db, f.st.grill, TOMORROW).length, 1);
  add(f, 'chefFC', 'fcKitchen', 'eve');
  assert.strictEqual(live(f.db, f.st.fcKitchen).length, 1);
});

test('the person must be on duty at the station\'s site that day', () => {
  const f = freshDb();
  assert.deepStrictEqual(refusal(() => add(f, 'chef', 'grill', 'eve')), { status: 400, message: 'Eve is not on duty at RA on 2026-12-14' });
  f.db.prepare("DELETE FROM roster_entries WHERE staff_id = ? AND business_date = ?").run(f.p.ana, TODAY);
  assert.strictEqual(refusal(() => add(f, 'chef', 'grill', 'ana')).status, 400);
  f.place(TODAY, f.p.ana, null, 'RA', 'FLOATER'); // a floater at the site counts
  assert.strictEqual(add(f, 'chef', 'grill', 'ana').pick.staff_id, f.p.ana);
});

test('a person with no login is refused; a switched-off person too', () => {
  const f = freshDb();
  f.db.prepare('UPDATE stations SET kitchen = 0 WHERE id = ?').run(f.st.bar);
  stations.linkSheet(f.db, f.st.bar, f.db.prepare("SELECT id FROM sheet_definitions WHERE category = 'Landing'").get().id, setup);
  assert.deepStrictEqual(refusal(() => add(f, 'chef', 'bar', 'ben')), { status: 400, message: 'Ben has no login yet' });
  assert.deepStrictEqual(refusal(() => add(f, 'chef', 'grill', 'gus')), { status: 400, message: 'Gus is not active' });
  assert.strictEqual(logs(f.db).length, 0);
});

test('a past date is refused and there is no default date', () => {
  const f = freshDb();
  assert.deepStrictEqual(refusal(() => add(f, 'chef', 'grill', 'ana', YESTERDAY)), { status: 400, message: 'That day has passed. Pick for today or later.' });
  assert.deepStrictEqual(refusal(() => t.addPick(f.db, { station_id: f.st.grill, staff_id: f.p.ana }, ctxOf(f.users.chef), TODAY)), { status: 400, message: 'Pick a date' });
  assert.strictEqual(refusal(() => add(f, 'chef', 'grill', 'ana', '2026-02-30')).status, 400);
  assert.strictEqual(add(f, 'chef', 'grill', 'ana', TOMORROW).pick.business_date, TOMORROW);
});

test('only a station that opens a sheet can be picked for', () => {
  const f = freshDb();
  assert.deepStrictEqual(refusal(() => add(f, 'chef', 'bar', 'ben')), { status: 400, message: 'Bar does not open any sheet' });
  assert.strictEqual(refusal(() => t.addPick(f.db, { station_id: 9999, staff_id: f.p.ana, date: TODAY }, ctxOf(f.users.chef), TODAY)).status, 404);
  assert.strictEqual(refusal(() => t.addPick(f.db, { station_id: f.st.grill, staff_id: 9999, date: TODAY }, ctxOf(f.users.chef), TODAY)).status, 404);
});

test('a kitchen pick for someone not on a kitchen station that day is allowed with a warning', () => {
  const f = freshDb();
  const out = add(f, 'chef', 'grill', 'cora');
  assert.strictEqual(out.warning, 'not on a kitchen station today');
  const read = t.getTonight(f.db, f.users.chef, 'RA', TODAY);
  const grill = read.stations.find(s => s.id === f.st.grill);
  assert.strictEqual(grill.live[0].warning, 'not on a kitchen station today');
  assert.strictEqual(add(f, 'chef', 'grill', 'ana').warning, undefined);
});

test('403 without pick_tonight at the station\'s site, for a pick and for ending one', () => {
  const f = freshDb();
  assert.strictEqual(refusal(() => add(f, 'checker', 'grill', 'ana')).status, 403);
  assert.strictEqual(refusal(() => add(f, 'chefFC', 'grill', 'ana')).status, 403);
  const own = add(f, 'chef', 'grill', 'ana');
  assert.strictEqual(refusal(() => t.endPick(f.db, own.pick.id, ctxOf(f.users.checker))).status, 403);
  assert.strictEqual(refusal(() => t.addPick(f.db, {}, {}, TODAY)).status, 401);
  assert.strictEqual(live(f.db, f.st.grill).length, 1);
  assert.strictEqual(add(f, 'sup', 'commissary', 'cora').pick.staff_id, f.p.cora); // a supervisor holds the switch too
});

test('ended picks stay in history, newest first, with who picked and who ended them', () => {
  const f = freshDb();
  add(f, 'chef', 'grill', 'ana');
  add(f, 'sup', 'grill', 'dan');
  const read = t.getTonight(f.db, f.users.checker, 'RA', TODAY);
  const grill = read.stations.find(s => s.id === f.st.grill);
  assert.deepStrictEqual(grill.live.map(p => [p.name, p.picked_by]), [['Dan', 'Test Supervisor RA']]);
  assert.deepStrictEqual(grill.ended.map(p => [p.name, p.picked_by, p.ended_by]), [['Ana', 'Test Head Chef RA', 'Test Supervisor RA']]);
  assert.strictEqual(read.can_pick, false);
  assert.strictEqual(t.getTonight(f.db, f.users.chef, 'RA', TODAY).can_pick, true);
});

test('the read lists the stations that open sheets and the people who can be picked (login, active, on duty)', () => {
  const f = freshDb();
  const read = t.getTonight(f.db, f.users.chef, 'RA', TODAY);
  assert.deepStrictEqual(read.stations.map(s => s.name), ['Grill', 'Commissary']);
  assert.deepStrictEqual(read.stations.map(s => s.live), [[], []]);
  assert.deepStrictEqual(read.candidates.map(c => c.name), ['Ana', 'Cora', 'Cy', 'Dan']);
  assert.strictEqual(read.candidates.find(c => c.name === 'Cora').not_kitchen, true);
  assert.strictEqual(read.candidates.find(c => c.name === 'Ana').not_kitchen, false);
});

test('a switched-off person\'s live pick stays visible with a warning and can be changed', () => {
  const f = freshDb();
  add(f, 'chef', 'grill', 'ana');
  f.db.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(f.p.ana);
  const grill = t.getTonight(f.db, f.users.chef, 'RA', TODAY).stations.find(s => s.id === f.st.grill);
  assert.strictEqual(grill.live[0].inactive, true);
  assert.strictEqual(grill.live[0].warning, 'no longer active');
  const out = add(f, 'chef', 'grill', 'dan');
  assert.strictEqual(out.ended.length, 1);
});

test('two devices picking the kitchen counter in turn: the last pick wins, both stay in history', () => {
  const f = freshDb();
  add(f, 'chef', 'grill', 'ana');
  add(f, 'sup', 'grill', 'dan');
  assert.deepStrictEqual(live(f.db, f.st.grill).map(r => r.staff_id), [f.p.dan]);
  assert.strictEqual(f.db.prepare('SELECT COUNT(*) AS n FROM night_picks').get().n, 2);
});

test('a failed pick writes nothing, including the old pick\'s end', () => {
  const f = freshDb();
  add(f, 'chef', 'grill', 'ana');
  const before = f.db.prepare('SELECT * FROM night_picks').all();
  const before2 = logs(f.db).length;
  f.db.exec(`CREATE TRIGGER boom BEFORE INSERT ON night_picks WHEN NEW.staff_id = ${f.p.dan} BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  assert.throws(() => add(f, 'chef', 'grill', 'dan'), /boom/);
  assert.deepStrictEqual(f.db.prepare('SELECT * FROM night_picks').all(), before);
  assert.strictEqual(logs(f.db).length, before2);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

// Tests for step role-assignments (server/db/permissions.js): live roles per
// site, switches, can(), assignments, the supervisor role and the once-per-
// database defaults. Runs against a throwaway database file in the OS temp
// dir (DB_PATH, set before the connection opens) - never the live
// inventory.db. Seed runs are subprocesses on their own scratch file, like
// usersRoles.test.js.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

// A fresh directory per run, so an interrupted run never leaves a database
// the next run would reuse.
const DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'permissions-test-'));
const DB_FILE = path.join(DB_DIR, 'permissions.db');
process.env.DB_PATH = DB_FILE;
const db = require('./connection.js');
const {
  CAPABILITIES, liveRoles, can, canAnySite, capabilitiesBySite, assignRole, removeAssignment,
  setRoleCapability, ensureRoleDefaults, COST_FIELDS, withoutCosts, costFilter,
  isAdmin, createRole, updateRole, setRoleToggle, setBaseRole, extraRolesGrantingNothing, builtInLookAlike,
} = require('./permissions.js');
const { canUseSite } = require('./siteAccess.js');
const { isBlind, canOrderRecount } = require('../engines/blindCount.js');
const { businessDate } = require('../businessDay.js');
const auth = require('../routes/auth.js');

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

console.log('Permissions Tests (step role-assignments)\n');

const DAY_MS = 24 * 60 * 60 * 1000;
const TODAY = businessDate(new Date());
const shift = days => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const YESTERDAY = shift(-1);
const TOMORROW = shift(1);

// Sites: RA, FC (restaurants), COM-A (commissary).
db.prepare(`INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('FC', 'FC')`).run();
db.prepare(`INSERT INTO commissaries (name, code) VALUES ('Commissary A', 'COM-A')`).run();

// The five seeded roles, as seed.js writes them, then the defaults.
const ROLE_FLAGS = {
  'super-admin': [1, 1, 1, 0],
  admin: [1, 1, 1, 0],
  management: [0, 0, 0, 1],
  'head-chef': [1, 1, 0, 0],
  checker: [1, 0, 0, 0],
};
const role = {};
for (const [name, flags] of Object.entries(ROLE_FLAGS)) {
  role[name] = Number(db.prepare(
    'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)'
  ).run(name, ...flags).lastInsertRowid);
}
ensureRoleDefaults(db);
role.supervisor = db.prepare(`SELECT id FROM roles WHERE name = 'supervisor'`).get().id;

// A user as req.user carries it (auth.js loadUser): id, name and base flags.
function makeUser(name, roleName, sites = [], active = 1) {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id, active) VALUES (?, ?, ?)')
    .run(name, role[roleName], active).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  const [e, f, a, r] = ROLE_FLAGS[roleName] || [0, 0, 0, 0];
  return { id, name, role: roleName, can_enter_counts: e, can_finalize: f, can_admin: a, read_only: r };
}
const superAdmin = makeUser('Root', 'super-admin');
const admin = makeUser('Ada', 'admin');
const mona = makeUser('Mona', 'management');
const hugo = makeUser('Hugo', 'head-chef', ['RA']);
const cara = makeUser('Cara', 'checker', ['RA', 'FC']);
const dee = makeUser('Dee', 'checker', ['RA', 'FC']);
const eli = makeUser('Eli', 'checker', ['RA']);
const finn = makeUser('Finn', 'checker', ['RA']);
const gus = makeUser('Gus', 'checker', []);
const sam = makeUser('Sam', 'supervisor', ['RA']);

const assignments = userId => db.prepare(
  'SELECT role_id, site_code, until_date, created_by_user_id FROM user_roles WHERE user_id = ? ORDER BY id'
).all(userId).map(r => ({ ...r }));
const logCount = () => db.prepare(`SELECT COUNT(*) AS n FROM activity_log WHERE entity_type IN ('user_roles', 'role_capabilities')`).get().n;
const rawAssign = (userId, roleId, siteCode, untilDate) => db.prepare(
  'INSERT INTO user_roles (user_id, role_id, site_code, until_date, created_by_user_id) VALUES (?, ?, ?, ?, ?)'
).run(userId, roleId, siteCode, untilDate, admin.id);

test('base role only: the five existing roles behave exactly as before (flags, blind, recount)', () => {
  const byRole = { 'super-admin': superAdmin, admin, management: mona, 'head-chef': hugo, checker: eli };
  for (const [name, user] of Object.entries(byRole)) {
    const [e, f, a, r] = ROLE_FLAGS[name];
    assert.strictEqual(can(db, user, 'enter_counts', 'RA'), e === 1 || a === 1, `${name} enter_counts`);
    assert.strictEqual(can(db, user, 'finalize', 'RA'), f === 1 || a === 1, `${name} finalize`);
    assert.strictEqual(can(db, user, 'admin', 'RA'), a === 1, `${name} admin`);
    assert.strictEqual(can(db, user, 'read_only', 'RA'), r === 1 || a === 1, `${name} read_only`);
  }
  assert.strictEqual(isBlind(eli, 'RA'), true, 'checker blind');
  for (const u of [superAdmin, admin, mona, hugo]) assert.strictEqual(isBlind(u, 'RA'), false, `${u.role} sees`);
  assert.strictEqual(isBlind(null, 'RA'), true, 'no user blind');
  for (const u of [superAdmin, admin, hugo]) assert.strictEqual(canOrderRecount(u, 'RA'), true, `${u.role} orders`);
  for (const u of [mona, eli, null]) assert.strictEqual(canOrderRecount(u, 'RA'), false, 'never orders');
});

test('the supervisor role: never counts, sees expected, rosters all, picks tonight, manages staff - and never orders a recount', () => {
  assert.strictEqual(can(db, sam, 'enter_counts', 'RA'), false);
  assert.strictEqual(can(db, sam, 'finalize', 'RA'), false);
  for (const cap of ['sees_expected', 'roster_all', 'pick_tonight', 'manage_staff']) assert.strictEqual(can(db, sam, cap, 'RA'), true, cap);
  assert.strictEqual(can(db, sam, 'roster_kitchen', 'RA'), false);
  assert.strictEqual(isBlind(sam, 'RA'), false);
  assert.strictEqual(canOrderRecount(sam, 'RA'), false);
});

test('head-chef assigned at FC sees expected (and orders) at FC and is blind at RA', () => {
  const result = assignRole(db, { userId: cara.id, roleId: role['head-chef'], siteCode: 'FC', untilDate: null }, admin);
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  assert.strictEqual(isBlind(cara, 'FC'), false);
  assert.strictEqual(canOrderRecount(cara, 'FC'), true);
  assert.strictEqual(isBlind(cara, 'RA'), true);
  assert.strictEqual(canOrderRecount(cara, 'RA'), false);
  assert.deepStrictEqual(assignments(cara.id), [{ role_id: role['head-chef'], site_code: 'FC', until_date: null, created_by_user_id: admin.id }]);
});

test('a NULL-site assignment applies at every site the person can use, and no further', () => {
  assert.strictEqual(assignRole(db, { userId: dee.id, roleId: role.supervisor, siteCode: null }, admin).ok, true);
  assert.strictEqual(can(db, dee, 'sees_expected', 'RA'), true);
  assert.strictEqual(can(db, dee, 'sees_expected', 'FC'), true);
  assert.strictEqual(can(db, dee, 'sees_expected', null), true, 'everywhere question');
  assert.strictEqual(can(db, dee, 'sees_expected', 'COM-A'), false, 'not a site Dee can use');
  assert.strictEqual(canUseSite(db, dee, 'COM-A'), false);
});

test('until_date: yesterday grants nothing, today grants (inclusive business date)', () => {
  rawAssign(eli.id, role['head-chef'], 'RA', YESTERDAY);
  assert.strictEqual(isBlind(eli, 'RA'), true, 'ended yesterday');
  assert.strictEqual(can(db, eli, 'sees_expected', 'RA', YESTERDAY), true, 'still live on its last day');
  db.prepare('UPDATE user_roles SET until_date = ? WHERE user_id = ?').run(TODAY, eli.id);
  assert.strictEqual(isBlind(eli, 'RA'), false, 'ends today: still live');
  assert.strictEqual(can(db, eli, 'sees_expected', 'RA', TOMORROW), false, 'gone the next business day');
  assert.strictEqual(liveRoles(db, eli, 'RA', TOMORROW).length, 1, 'only the base role');
});

test('admin implies every capability', () => {
  for (const cap of CAPABILITIES) {
    assert.strictEqual(can(db, admin, cap, 'RA'), true, cap);
    assert.strictEqual(can(db, superAdmin, cap, 'FC'), true, cap);
  }
});

test('an inactive role grants nothing; its assignment stays listed. An inactive user grants nothing', () => {
  const tempRole = Number(db.prepare(`INSERT INTO roles (name, can_enter_counts, can_finalize) VALUES ('relief-chef', 1, 1)`).run().lastInsertRowid);
  db.prepare(`INSERT INTO role_capabilities (role_id, capability) VALUES (?, 'sees_expected')`).run(tempRole);
  assert.strictEqual(assignRole(db, { userId: finn.id, roleId: tempRole, siteCode: 'FC' }, admin).ok, true);
  assert.strictEqual(can(db, finn, 'sees_expected', 'FC'), true);
  assert.strictEqual(canUseSite(db, finn, 'FC'), true);
  db.prepare('UPDATE roles SET active = 0 WHERE id = ?').run(tempRole);
  assert.strictEqual(can(db, finn, 'sees_expected', 'FC'), false);
  assert.strictEqual(canUseSite(db, finn, 'FC'), false, 'an inactive role opens no site');
  assert.strictEqual(assignments(finn.id).length, 1, 'assignment stays listed');
  // ADR-095: an inactive role's assignment can still be removed (assignRole still refuses it).
  assert.deepStrictEqual(removeAssignment(db, { userId: finn.id, roleId: tempRole, siteCode: 'FC' }, admin), { ok: true });
  assert.strictEqual(assignments(finn.id).length, 0, 'removed');
  // Inactive base role: grants nothing either (stub-login Q3).
  db.prepare('UPDATE roles SET active = 0 WHERE id = ?').run(role['head-chef']);
  assert.strictEqual(can(db, hugo, 'finalize', 'RA'), false);
  db.prepare('UPDATE roles SET active = 1 WHERE id = ?').run(role['head-chef']);
  // Inactive user.
  const gone = makeUser('Gone', 'head-chef', ['RA'], 0);
  assert.strictEqual(can(db, gone, 'sees_expected', 'RA'), false);
  assert.deepStrictEqual(liveRoles(db, gone, 'RA'), []);
});

test('an unknown capability throws', () => {
  assert.throws(() => can(db, admin, 'fly', 'RA'), /unknown capability "fly"/);
  assert.throws(() => can(db, null, 'fly', 'RA'), /unknown capability/);
  assert.throws(() => setRoleCapability(db, { roleId: role.checker, capability: 'fly', on: true }, admin), /unknown capability/);
});

test('assigning the same role twice says "already assigned" and changes nothing (site and NULL site)', () => {
  const logs = logCount();
  const site = assignRole(db, { userId: cara.id, roleId: role['head-chef'], siteCode: 'FC' }, admin);
  assert.deepStrictEqual(site, { status: 409, error: 'Already assigned.' });
  const everywhere = assignRole(db, { userId: dee.id, roleId: role.supervisor, siteCode: null }, admin);
  assert.deepStrictEqual(everywhere, { status: 409, error: 'Already assigned.' });
  assert.strictEqual(assignments(cara.id).length, 1);
  assert.strictEqual(assignments(dee.id).length, 1);
  assert.strictEqual(logCount(), logs);
});

test('checker, head-chef, management and no user get 403 on every write', () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM user_roles').get().n;
  for (const actor of [eli, hugo, mona, null]) {
    assert.strictEqual(assignRole(db, { userId: gus.id, roleId: role['head-chef'], siteCode: 'RA' }, actor).status, 403);
    assert.strictEqual(removeAssignment(db, { userId: cara.id, roleId: role['head-chef'], siteCode: 'FC' }, actor).status, 403);
    assert.strictEqual(setRoleCapability(db, { roleId: role.checker, capability: 'sees_expected', on: true }, actor).status, 403);
  }
  // A head chef appointed at one site is still not an admin.
  assert.strictEqual(assignRole(db, { userId: gus.id, roleId: role.checker, siteCode: 'FC' }, cara).status, 403);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM user_roles').get().n, before);
});

test('the super-admin role is never assigned, removed or edited', () => {
  assert.strictEqual(assignRole(db, { userId: gus.id, roleId: role['super-admin'], siteCode: null }, superAdmin).status, 400);
  assert.strictEqual(removeAssignment(db, { userId: gus.id, roleId: role['super-admin'], siteCode: null }, superAdmin).status, 400);
  assert.strictEqual(setRoleCapability(db, { roleId: role['super-admin'], capability: 'sees_expected', on: false }, superAdmin).status, 400);
  assert.deepStrictEqual(assignments(gus.id), []);
});

test('assignRole validation: active role, resolving site, real end date not in the past, known person', () => {
  const tries = [
    [{ userId: gus.id, roleId: 9999, siteCode: 'RA' }, 'Unknown role.'],
    [{ userId: gus.id, roleId: role['head-chef'], siteCode: 'NOPE' }, 'Unknown site.'],
    [{ userId: gus.id, roleId: role['head-chef'], siteCode: 'RA', untilDate: '2026-02-30' }, 'The end date must be YYYY-MM-DD.'],
    [{ userId: gus.id, roleId: role['head-chef'], siteCode: 'RA', untilDate: YESTERDAY }, 'The end date is in the past.'],
    [{ userId: 9999, roleId: role['head-chef'], siteCode: 'RA' }, 'Unknown person.'],
  ];
  for (const [input, error] of tries) assert.deepStrictEqual(assignRole(db, input, admin), { status: 400, error });
  const relief = db.prepare(`SELECT id FROM roles WHERE name = 'relief-chef'`).get().id;
  assert.deepStrictEqual(assignRole(db, { userId: gus.id, roleId: relief, siteCode: 'RA' }, admin), { status: 400, error: 'That role is inactive.' });
  assert.deepStrictEqual(assignments(gus.id), []);
  // A commissary code resolves, and today is a valid end date.
  assert.strictEqual(assignRole(db, { userId: gus.id, roleId: role['head-chef'], siteCode: 'COM-A', untilDate: TODAY }, admin).ok, true);
});

test('canUseSite is true at an assignment\'s site while it is live', () => {
  // Gus has no memberships; the COM-A assignment (until today) opens COM-A only.
  assert.strictEqual(canUseSite(db, gus, 'COM-A'), true);
  assert.strictEqual(canUseSite(db, gus, 'COM-A', TOMORROW), false);
  assert.strictEqual(canUseSite(db, gus, 'RA'), false);
  assert.strictEqual(isBlind(gus, 'COM-A'), false);
});

test('an assignment and its activity_log row are written together; removal logs too', () => {
  const logs = logCount();
  const result = assignRole(db, { userId: eli.id, roleId: role.supervisor, siteCode: 'RA', untilDate: TOMORROW }, admin);
  assert.strictEqual(result.ok, true);
  const created = db.prepare(`SELECT actor, entity_id, action, source, after FROM activity_log WHERE entity_type = 'user_roles' ORDER BY id DESC LIMIT 1`).get();
  assert.strictEqual(created.actor, 'Ada');
  assert.strictEqual(created.entity_id, result.id);
  assert.strictEqual(created.action, 'CREATE');
  assert.strictEqual(created.source, 'MANUAL');
  assert.strictEqual(JSON.parse(created.after).until_date, TOMORROW);

  assert.deepStrictEqual(removeAssignment(db, { userId: eli.id, roleId: role.supervisor, siteCode: 'RA' }, admin), { ok: true });
  assert.strictEqual(db.prepare('SELECT 1 FROM user_roles WHERE id = ?').get(result.id), undefined);
  const removed = db.prepare(`SELECT action, before FROM activity_log WHERE entity_type = 'user_roles' ORDER BY id DESC LIMIT 1`).get();
  assert.strictEqual(removed.action, 'DELETE');
  assert.strictEqual(JSON.parse(removed.before).id, result.id);
  assert.strictEqual(logCount(), logs + 2);
  assert.deepStrictEqual(removeAssignment(db, { userId: eli.id, roleId: role.supervisor, siteCode: 'RA' }, admin), { status: 404, error: 'No such assignment.' });

  // A failed log write rolls the assignment back (one transaction).
  db.exec(`CREATE TRIGGER fail_log BEFORE INSERT ON activity_log BEGIN SELECT RAISE(ABORT, 'log down'); END`);
  try {
    assert.throws(() => assignRole(db, { userId: eli.id, roleId: role.supervisor, siteCode: 'FC' }, admin), /log down/);
  } finally {
    db.exec('DROP TRIGGER fail_log');
  }
  assert.strictEqual(db.prepare(`SELECT 1 FROM user_roles WHERE user_id = ? AND site_code = 'FC'`).get(eli.id), undefined);
});

test('setRoleCapability turns a switch on and off with a log row; a legacy flag is not a switch', () => {
  const logs = logCount();
  assert.strictEqual(can(db, finn, 'pick_tonight', 'RA'), false);
  assert.deepStrictEqual(setRoleCapability(db, { roleId: role.checker, capability: 'pick_tonight', on: true }, admin), { ok: true, changed: true });
  assert.strictEqual(can(db, finn, 'pick_tonight', 'RA'), true);
  assert.deepStrictEqual(setRoleCapability(db, { roleId: role.checker, capability: 'pick_tonight', on: true }, admin), { ok: true, changed: false });
  assert.deepStrictEqual(setRoleCapability(db, { roleId: role.checker, capability: 'pick_tonight', on: false }, admin), { ok: true, changed: true });
  assert.strictEqual(can(db, finn, 'pick_tonight', 'RA'), false);
  assert.strictEqual(logCount(), logs + 2);
  assert.strictEqual(setRoleCapability(db, { roleId: role.checker, capability: 'finalize', on: true }, admin).status, 400);
  // Only a real boolean: the text "false" must not turn a switch on.
  for (const on of ['false', 'true', 1, undefined]) {
    assert.deepStrictEqual(setRoleCapability(db, { roleId: role.checker, capability: 'pick_tonight', on }, admin), { status: 400, error: 'on must be true or false.' });
  }
  assert.strictEqual(can(db, finn, 'pick_tonight', 'RA'), false);
  assert.strictEqual(logCount(), logs + 2);
});

test('GET /api/auth/me returns capabilities_by_site for the sites the user can use', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', auth.currentUser);
  app.use('/api', auth);
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const me = async id => (await fetch(`${base}/api/auth/me`, { headers: id ? { Cookie: auth.cookieFor(id) } : {} })).json();
    const cara_ = await me(cara.id);
    assert.strictEqual(cara_.user.id, cara.id);
    assert.deepStrictEqual(Object.keys(cara_.capabilities_by_site).sort(), ['FC', 'RA']);
    assert.deepStrictEqual(cara_.capabilities_by_site.RA, ['enter_counts']);
    assert.ok(cara_.capabilities_by_site.FC.includes('sees_expected'), 'head-chef at FC');
    assert.ok(cara_.capabilities_by_site.FC.includes('finalize'));
    const ada_ = await me(admin.id);
    assert.deepStrictEqual(Object.keys(ada_.capabilities_by_site).sort(), ['COM-A', 'FC', 'RA']);
    assert.deepStrictEqual(ada_.capabilities_by_site.RA, CAPABILITIES);
    assert.deepStrictEqual(await me(null), { user: null, capabilities_by_site: {} });
    assert.deepStrictEqual(capabilitiesBySite(db, null), {});
  } finally {
    server.close();
  }
});

// --- Step roles-guard (ADR-099; Fable U-17 = PERM-10, PERM-09 = C-14, PERM-14) ---

const allLogs = () => db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n;
const roleRow = id => ({ ...db.prepare('SELECT name, can_enter_counts, can_finalize, can_admin, read_only, active FROM roles WHERE id = ?').get(id) });
const BASE_ONLY = { status: 400, error: "Give this as the person's base role." };
const ADMIN_LOCKED = { status: 400, error: 'The admin role keeps admin and stays on. Make a copy to change it.' };
const OWN_LOCKED = { status: 400, error: 'You are using this role. Ask another admin or the super-admin.' };

test('roles-guard: PERM-09 - admin and management are refused as extra roles, at a site or everywhere; nothing written', () => {
  const logs = allLogs();
  for (const name of ['admin', 'management']) {
    for (const siteCode of [null, 'RA']) {
      assert.deepStrictEqual(assignRole(db, { userId: finn.id, roleId: role[name], siteCode }, admin), BASE_ONLY, `${name} at ${siteCode}`);
    }
  }
  assert.deepStrictEqual(assignments(finn.id), []);
  assert.strictEqual(allLogs(), logs, 'no activity_log row');
  assert.strictEqual(isAdmin(db, finn), false);
});

test('roles-guard: an old extra admin row grants nothing, isAdmin is false, and the start line lists it', () => {
  const ivy = makeUser('Ivy', 'checker', ['RA']);
  assert.strictEqual(extraRolesGrantingNothing(db), null, 'none yet');
  rawAssign(ivy.id, role.admin, null, null);
  rawAssign(ivy.id, role.management, 'RA', null);
  assert.strictEqual(isAdmin(db, ivy), false, 'isAdmin reads the base role only');
  for (const cap of ['admin', 'finalize', 'read_only', 'sees_expected', 'pick_tonight', 'manage_staff']) {
    assert.strictEqual(can(db, ivy, cap, 'RA'), false, `no ${cap} at RA`);
  }
  assert.deepStrictEqual(liveRoles(db, ivy, 'RA').map(r => r.name), ['checker'], 'only the base role');
  assert.deepStrictEqual(capabilitiesBySite(db, ivy), { RA: ['enter_counts'] });
  assert.strictEqual(createRole(db, { name: 'by ivy' }, ivy).status, 403, 'an old extra admin row is no admin');
  assert.strictEqual(extraRolesGrantingNothing(db),
    'Extra roles that grant nothing now (admin and read-only are base roles only): Ivy - admin (every site), Ivy - management (RA). Remove them on the Roles page.');
  // They can still be removed.
  assert.deepStrictEqual(removeAssignment(db, { userId: ivy.id, roleId: role.admin, siteCode: null }, admin), { ok: true });
  assert.deepStrictEqual(removeAssignment(db, { userId: ivy.id, roleId: role.management, siteCode: 'RA' }, admin), { ok: true });
  assert.strictEqual(extraRolesGrantingNothing(db), null);
});

test('roles-guard: admin or read-only cannot be turned on for a role held as an extra role; the names are listed, five at most', () => {
  const logs = allLogs();
  // head-chef is held as an extra role by Cara (FC), Eli (RA) and Gus (COM-A), from the tests above.
  for (const capability of ['admin', 'read_only']) {
    assert.deepStrictEqual(setRoleToggle(db, { roleId: role['head-chef'], capability, on: true }, admin),
      { status: 400, error: 'Cara, Eli, Gus hold this as an extra role. Remove it there first, or make it their base role.' }, capability);
  }
  const prep = Number(db.prepare(`INSERT INTO roles (name, can_enter_counts) VALUES ('prep-cook', 1)`).run().lastInsertRowid);
  for (const u of [cara, dee, eli, finn, gus, hugo, sam]) rawAssign(u.id, prep, 'RA', null);
  rawAssign(cara.id, prep, 'FC', null); // two rows, one name
  assert.deepStrictEqual(setRoleToggle(db, { roleId: prep, capability: 'admin', on: true }, admin),
    { status: 400, error: 'Cara, Dee, Eli, Finn, Gus and 2 more hold this as an extra role. Remove it there first, or make it their base role.' });
  assert.strictEqual(roleRow(role['head-chef']).can_admin, 0);
  assert.strictEqual(roleRow(role['head-chef']).read_only, 0);
  assert.strictEqual(roleRow(prep).can_admin, 0);
  assert.strictEqual(allLogs(), logs, 'no activity_log row');
  // Other toggles on a held role still change.
  assert.strictEqual(setRoleToggle(db, { roleId: prep, capability: 'finalize', on: true }, admin).changed, true);
  db.prepare('DELETE FROM user_roles WHERE role_id = ?').run(prep);
  // Nobody holds it now: admin turns on.
  assert.strictEqual(setRoleToggle(db, { roleId: prep, capability: 'admin', on: true }, admin).changed, true);
});

test('roles-guard: U-17 - the built-in admin role cannot be switched off or lose admin, even by the super-admin', () => {
  const logs = allLogs();
  const before = roleRow(role.admin);
  for (const actor of [admin, superAdmin]) {
    assert.deepStrictEqual(updateRole(db, { roleId: role.admin, active: false }, actor), ADMIN_LOCKED, `${actor.name} deactivate`);
    assert.deepStrictEqual(setRoleToggle(db, { roleId: role.admin, capability: 'admin', on: false }, actor), ADMIN_LOCKED, `${actor.name} admin off`);
  }
  assert.deepStrictEqual(roleRow(role.admin), before);
  assert.strictEqual(allLogs(), logs, 'no activity_log row');
  assert.strictEqual(isAdmin(db, admin), true);
});

test('roles-guard: a copy of admin as my base role - I cannot switch it off or turn its admin off; another admin can', () => {
  const copy = createRole(db, { name: 'Owner', copyFrom: role.admin }, admin);
  assert.strictEqual(copy.ok, true, JSON.stringify(copy));
  role.Owner = copy.role.id;
  const olga = makeUser('Olga', 'Owner');
  assert.strictEqual(isAdmin(db, olga), true);
  const logs = allLogs();
  assert.deepStrictEqual(updateRole(db, { roleId: role.Owner, active: false }, olga), OWN_LOCKED);
  assert.deepStrictEqual(setRoleToggle(db, { roleId: role.Owner, capability: 'admin', on: false }, olga), OWN_LOCKED);
  assert.strictEqual(allLogs(), logs, 'no activity_log row');
  assert.strictEqual(isAdmin(db, olga), true);
  // Ada, another admin, can - and give it back.
  assert.strictEqual(setRoleToggle(db, { roleId: role.Owner, capability: 'admin', on: false }, admin).changed, true);
  assert.strictEqual(isAdmin(db, olga), false);
  assert.strictEqual(setRoleToggle(db, { roleId: role.Owner, capability: 'admin', on: true }, admin).changed, true);
  assert.strictEqual(updateRole(db, { roleId: role.Owner, active: false }, admin).changed, true);
  assert.strictEqual(isAdmin(db, olga), false, 'an inactive base role grants nothing');
  assert.strictEqual(updateRole(db, { roleId: role.Owner, active: true }, admin).changed, true);
  assert.strictEqual(isAdmin(db, olga), true);
});

test('roles-guard: setBaseRole on myself is refused; another admin may change it', () => {
  const logs = allLogs();
  const own = { status: 400, error: 'Your own base role is changed by another admin or the super-admin.' };
  assert.deepStrictEqual(setBaseRole(db, { userId: admin.id, roleId: role.checker }, admin), own);
  assert.deepStrictEqual(setBaseRole(db, { userId: admin.id, roleId: role.admin }, admin), own, 'even to the same role');
  assert.strictEqual(allLogs(), logs, 'no activity_log row');
  assert.strictEqual(db.prepare('SELECT default_role_id FROM users WHERE id = ?').get(admin.id).default_role_id, role.admin);
  const olga = db.prepare(`SELECT id FROM users WHERE name = 'Olga'`).get();
  assert.strictEqual(setBaseRole(db, { userId: olga.id, roleId: role.admin }, admin).changed, true);
});

test('roles-guard: names whose letters and digits match a built-in role are refused on create and on rename', () => {
  const logs = allLogs();
  const roles = db.prepare('SELECT COUNT(*) AS n FROM roles').get().n;
  for (const [name, builtIn] of [
    ['super admin', 'super-admin'], ['super_admin', 'super-admin'], ['Super.Admin', 'super-admin'],
    ['admin\u200B', 'admin'], ['headchef', 'head-chef'], ['ＡＤＭＩＮ', 'admin'],
  ]) {
    const refused = { status: 400, error: `That name is too close to the built-in role ${builtIn}.` };
    assert.deepStrictEqual(createRole(db, { name }, admin), refused, `create ${JSON.stringify(name)}`);
    assert.deepStrictEqual(updateRole(db, { roleId: role.Owner, name }, admin), refused, `rename ${JSON.stringify(name)}`);
  }
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM roles').get().n, roles);
  assert.strictEqual(roleRow(role.Owner).name, 'Owner');
  assert.strictEqual(allLogs(), logs, 'no activity_log row');
  assert.strictEqual(createRole(db, { name: 'Admin 2' }, admin).ok, true);
  assert.strictEqual(updateRole(db, { roleId: role.Owner, name: 'Admins' }, admin).changed, true);
  assert.strictEqual(builtInLookAlike('Admins'), null);
  assert.strictEqual(builtInLookAlike('Head Chef'), 'head-chef');
  assert.strictEqual(builtInLookAlike('---'), null);
});

// --- ensureRoleDefaults on a database from before this step (beta.db) ---

function preStepDb() {
  const mem = new DatabaseSync(':memory:');
  mem.exec('PRAGMA foreign_keys = ON');
  mem.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  for (const [name, flags] of Object.entries(ROLE_FLAGS)) {
    mem.prepare('INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)').run(name, ...flags);
  }
  return mem;
}
const switchRows = d => d.prepare(
  'SELECT r.name, c.capability FROM role_capabilities c JOIN roles r ON r.id = c.role_id ORDER BY r.name, c.capability'
).all().map(r => `${r.name}:${r.capability}`);
const EXPECTED_SWITCHES = [
  'head-chef:edit_side_items', 'head-chef:edit_suppliers', 'head-chef:pick_tonight', 'head-chef:roster_kitchen',
  'head-chef:see_costs', 'head-chef:sees_expected', 'head-chef:write_po',
  'management:see_costs', 'management:sees_expected',
  'supervisor:check_runs', 'supervisor:edit_suppliers', 'supervisor:manage_staff', 'supervisor:pick_tonight', 'supervisor:roster_all', 'supervisor:see_costs',
  'supervisor:sees_expected', 'supervisor:write_po',
];

test('a database seeded before this step gets the supervisor role and the default switches on its first start; a second start changes nothing', () => {
  const mem = preStepDb();
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: ['role-switches', 'cost-switches', 'supplier-switches', 'po-switches', 'run-switches'] });
  const sup = mem.prepare(`SELECT can_enter_counts, can_finalize, can_admin, read_only, active FROM roles WHERE name = 'supervisor'`).get();
  assert.deepStrictEqual({ ...sup }, { can_enter_counts: 0, can_finalize: 0, can_admin: 0, read_only: 0, active: 1 });
  assert.deepStrictEqual(switchRows(mem), EXPECTED_SWITCHES);
  const roles = mem.prepare('SELECT COUNT(*) AS n FROM roles').get().n;
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: [] });
  assert.deepStrictEqual(switchRows(mem), EXPECTED_SWITCHES);
  assert.strictEqual(mem.prepare('SELECT COUNT(*) AS n FROM roles').get().n, roles);
});

test('a switch an admin removed stays removed after a restart', () => {
  const mem = preStepDb();
  ensureRoleDefaults(mem);
  mem.prepare(`DELETE FROM role_capabilities WHERE capability = 'sees_expected' AND role_id = (SELECT id FROM roles WHERE name = 'management')`).run();
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: [] });
  assert.ok(!switchRows(mem).includes('management:sees_expected'));
});

// --- Step cost-guard (ADR-060, ADR-062, ADR-100) ---

test('cost-guard: a database that already had the role switches gets cost-switches once on its next start', () => {
  const mem = preStepDb();
  mem.prepare("INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES ('supervisor', 0, 0, 0, 0)").run();
  mem.prepare("INSERT INTO defaults_applied (name) VALUES ('role-switches')").run();
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: ['cost-switches', 'supplier-switches', 'po-switches', 'run-switches'] });
  assert.deepStrictEqual(switchRows(mem), [
    'head-chef:edit_side_items', 'head-chef:edit_suppliers', 'head-chef:see_costs', 'head-chef:write_po', 'management:see_costs',
    'supervisor:check_runs', 'supervisor:edit_suppliers', 'supervisor:see_costs', 'supervisor:write_po',
  ]);
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: [] });
  assert.strictEqual(switchRows(mem).length, 9);
});

test('cost-guard: an admin\'s removal of see_costs from head-chef is not undone by a restart', () => {
  const mem = preStepDb();
  ensureRoleDefaults(mem);
  mem.prepare(`DELETE FROM role_capabilities WHERE capability = 'see_costs' AND role_id = (SELECT id FROM roles WHERE name = 'head-chef')`).run();
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: [] });
  assert.ok(!switchRows(mem).includes('head-chef:see_costs'));
  assert.ok(switchRows(mem).includes('head-chef:edit_side_items'));
});

test('cost-guard: see_costs and edit_side_items are switches an admin can turn off and on', () => {
  for (const capability of ['see_costs', 'edit_side_items']) {
    assert.ok(CAPABILITIES.includes(capability));
    assert.strictEqual(can(db, hugo, capability, 'RA'), true, `${capability} on by default`);
    const off = setRoleCapability(db, { roleId: role['head-chef'], capability, on: false }, admin);
    assert.ok(!off.error, off.error);
    assert.strictEqual(can(db, hugo, capability, 'RA'), false, `${capability} off`);
    const on = setRoleCapability(db, { roleId: role['head-chef'], capability, on: true }, admin);
    assert.ok(!on.error, on.error);
    assert.strictEqual(can(db, hugo, capability, 'RA'), true, `${capability} back on`);
  }
});

test('cost-guard: withoutCosts drops the money fields and keeps everything else (leeway too)', () => {
  assert.deepStrictEqual(COST_FIELDS, ['cost_per_unit', 'cost_per_portion', 'price_per_kg', 'fixed_budget', 'per_head_rate',
    'cash_given_cents', 'cash_counted_cents', 'total_cents', 'amount_cents']);
  const row = { id: 1, name: 'Jowl', allowed_leeway_pct: 5, cost_per_unit: 210, cost_per_portion: 80,
    price_per_kg: 55, fixed_budget: 900, per_head_rate: 60 };
  assert.deepStrictEqual(withoutCosts(row), { id: 1, name: 'Jowl', allowed_leeway_pct: 5 });
  assert.strictEqual(row.cost_per_unit, 210, 'the original row is not changed');
  assert.strictEqual(withoutCosts(null), null);
});

test('cost-guard: see_costs - head-chef, supervisor, management and admin yes; checker, logged out and an inactive role no', () => {
  const sees = (user, site) => costFilter(db, user)({ cost_per_unit: 1 }, site).cost_per_unit === 1;
  let n = 0;
  const person = roleName => {
    const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(`Cost ${roleName} ${++n}`, role[roleName]).lastInsertRowid);
    db.prepare("INSERT INTO user_sites (user_id, site_code) VALUES (?, 'RA')").run(id);
    return { id };
  };
  for (const roleName of ['head-chef', 'supervisor', 'management', 'admin', 'super-admin']) {
    assert.strictEqual(sees(person(roleName), 'RA'), true, roleName);
  }
  assert.strictEqual(sees(person('checker'), 'RA'), false, 'checker');
  assert.strictEqual(sees(null, 'RA'), false, 'logged out');
  assert.strictEqual(sees(null, null), false, 'logged out, no site');
  const chef = person('head-chef');
  assert.strictEqual(sees(chef, null), true, 'a base role holds everywhere');
  assert.strictEqual(sees(chef, 'FC'), false, 'not at a site the person cannot use');
  db.prepare("UPDATE roles SET active = 0 WHERE name = 'head-chef'").run();
  try {
    assert.strictEqual(sees(chef, 'RA'), false, 'inactive role');
  } finally {
    db.prepare("UPDATE roles SET active = 1 WHERE name = 'head-chef'").run();
  }
});

test('on an empty file (server started before the seed) the sets that name a seeded role wait for it; run-switches names only the supervisor and applies', () => {
  const mem = new DatabaseSync(':memory:');
  mem.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  // run-switches names only the supervisor, which the start itself adds.
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: ['run-switches'] });
  assert.strictEqual(mem.prepare('SELECT COUNT(*) AS n FROM defaults_applied').get().n, 1);
});

// --- Step suppliers (ADR-119) ---

test('suppliers: supplier-switches is applied once; an admin\'s removal of edit_suppliers is not undone', () => {
  const mem = preStepDb();
  ensureRoleDefaults(mem);
  mem.prepare(`DELETE FROM role_capabilities WHERE capability = 'edit_suppliers' AND role_id = (SELECT id FROM roles WHERE name = 'supervisor')`).run();
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: [] });
  assert.ok(!switchRows(mem).includes('supervisor:edit_suppliers'));
  assert.ok(switchRows(mem).includes('head-chef:edit_suppliers'));
});

test('suppliers: canAnySite is true with the switch at one site of several, false without it, false logged out, true for an admin', () => {
  const mem = preStepDb();
  ensureRoleDefaults(mem);
  mem.prepare("INSERT INTO restaurants (name, code) VALUES ('Silingan', 'SIL'), ('Restaurant A', 'RA')").run();
  const role = name => mem.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const person = (name, roleName, sites) => {
    const id = Number(mem.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, role(roleName)).lastInsertRowid);
    for (const code of sites) mem.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
    return { id };
  };
  assert.strictEqual(canAnySite(mem, person('chef one site', 'head-chef', ['RA']), 'edit_suppliers'), true);
  assert.strictEqual(canAnySite(mem, person('mgmt', 'management', ['SIL', 'RA']), 'edit_suppliers'), false);
  assert.strictEqual(canAnySite(mem, null, 'edit_suppliers'), false);
  assert.strictEqual(canAnySite(mem, person('boss', 'admin', []), 'edit_suppliers'), true);
  assert.throws(() => canAnySite(mem, person('x', 'admin', []), 'nonsense'), /unknown capability/);
});

// --- Step po-lines (ADR-143) ---

test("po-lines: po-switches is applied once (head-chef and supervisor); an admin's removal of write_po is not undone", () => {
  const mem = preStepDb();
  mem.prepare("INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES ('supervisor', 0, 0, 0, 0)").run();
  for (const name of ['role-switches', 'cost-switches', 'supplier-switches', 'run-switches']) {
    mem.prepare('INSERT INTO defaults_applied (name) VALUES (?)').run(name);
  }
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: ['po-switches'] });
  assert.deepStrictEqual(switchRows(mem), ['head-chef:write_po', 'supervisor:write_po']);
  mem.prepare(`DELETE FROM role_capabilities WHERE capability = 'write_po' AND role_id = (SELECT id FROM roles WHERE name = 'supervisor')`).run();
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: [] });
  assert.deepStrictEqual(switchRows(mem), ['head-chef:write_po']);
});

test('po-lines: write_po at RA is not write_po at FC; an admin is an admin everywhere', () => {
  const mem = preStepDb();
  ensureRoleDefaults(mem);
  mem.prepare("INSERT INTO restaurants (name, code) VALUES ('Food Court', 'FC'), ('Restaurant A', 'RA')").run();
  const role = name => mem.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const person = (name, roleName, sites) => {
    const id = Number(mem.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, role(roleName)).lastInsertRowid);
    for (const code of sites) mem.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
    return { id };
  };
  const chef = person('chef RA', 'head-chef', ['RA']);
  assert.strictEqual(can(mem, chef, 'write_po', 'RA'), true);
  assert.strictEqual(can(mem, chef, 'write_po', 'FC'), false);
  assert.strictEqual(can(mem, person('checker RA', 'checker', ['RA']), 'write_po', 'RA'), false);
  // The route lets an admin write everywhere through isAdmin (admins always, ADR-143).
  assert.strictEqual(isAdmin(mem, person('boss', 'admin', [])), true);
});

test('photo-import: import_photos is in no default set; an admin has it, a head chef only once the switch is given, per site', () => {
  const mem = preStepDb();
  ensureRoleDefaults(mem);
  assert.ok(!switchRows(mem).some(s => s.endsWith(':import_photos')));
  mem.prepare("INSERT INTO restaurants (name, code) VALUES ('Food Court', 'FC'), ('Restaurant A', 'RA')").run();
  const role = name => mem.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const person = (name, roleName, sites) => {
    const id = Number(mem.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, role(roleName)).lastInsertRowid);
    for (const code of sites) mem.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
    return { id };
  };
  const boss = { ...person('boss', 'admin', []), can_admin: 1 };
  assert.strictEqual(can(mem, boss, 'import_photos', 'FC'), true);
  const chef = person('chef RA', 'head-chef', ['RA']);
  assert.strictEqual(can(mem, chef, 'import_photos', 'RA'), false);
  mem.prepare("INSERT INTO role_capabilities (role_id, capability) VALUES (?, 'import_photos')").run(role('head-chef'));
  assert.strictEqual(can(mem, chef, 'import_photos', 'RA'), true);
  assert.strictEqual(can(mem, chef, 'import_photos', 'FC'), false);
});

// --- Step purchaser-run (ADR-123) ---

test("purchaser-run: run-switches is applied once (supervisor only); an admin's removal is not undone; purchase has no default", () => {
  const mem = preStepDb();
  mem.prepare("INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES ('supervisor', 0, 0, 0, 0)").run();
  for (const name of ['role-switches', 'cost-switches', 'supplier-switches', 'po-switches']) {
    mem.prepare('INSERT INTO defaults_applied (name) VALUES (?)').run(name);
  }
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: ['run-switches'] });
  assert.deepStrictEqual(switchRows(mem), ['supervisor:check_runs']);
  mem.prepare("DELETE FROM role_capabilities WHERE capability = 'check_runs'").run();
  assert.deepStrictEqual(ensureRoleDefaults(mem), { applied: [] });
  assert.deepStrictEqual(switchRows(mem), []);
});

test("purchaser-run: withoutCosts drops a run's money and keeps the rest of its row", () => {
  assert.deepStrictEqual(
    withoutCosts({ id: 1, cash_given_cents: 1, cash_counted_cents: 2, total_cents: 3, amount_cents: 4, for_site: 'RA' }),
    { id: 1, for_site: 'RA' });
});

// --- seed.js (subprocess on a scratch file) ---

test('the seed is idempotent and never re-adds a removed switch', () => {
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'permissions-seed-test-'));
  const scratchDb = path.join(scratchDir, 'scratch.db');
  const runSeed = () => spawnSync(process.execPath, [path.join(__dirname, 'seed.js')], {
    cwd: path.join(__dirname, '..', '..'), env: { ...process.env, DB_PATH: scratchDb }, encoding: 'utf8',
  });
  try {
    const first = runSeed();
    assert.strictEqual(first.status, 0, first.stderr);
    assert.match(first.stdout, /Role defaults: applied \["role-switches","cost-switches","supplier-switches","po-switches","run-switches"\]/);
    let seeded = new DatabaseSync(scratchDb);
    assert.deepStrictEqual(switchRows(seeded), EXPECTED_SWITCHES);
    seeded.prepare(`DELETE FROM role_capabilities WHERE capability = 'roster_kitchen'`).run();
    seeded.close();

    const again = runSeed();
    assert.strictEqual(again.status, 0, again.stderr);
    assert.match(again.stdout, /Role defaults: applied \[\]/);
    seeded = new DatabaseSync(scratchDb);
    assert.deepStrictEqual(switchRows(seeded), EXPECTED_SWITCHES.filter(s => s !== 'head-chef:roster_kitchen'));
    assert.strictEqual(seeded.prepare(`SELECT COUNT(*) AS n FROM roles WHERE name = 'supervisor'`).get().n, 1);
    seeded.close();
  } finally {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
});

(async () => {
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
  db.close();
  fs.rmSync(DB_DIR, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

// Step import-identity: the people-workbook importer (Roles / Users /
// memberships), its export, and the seed's one-super-admin guard.
//
// Never touches the live inventory.db: the importer runs against in-memory
// DBs built from schema.sql, CSVs and the seed run live in a temp folder.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { importTarget, parseCsv, loadTab, importSettings, formatReport, exportSettings } = require('../../scripts/import-settings.js');
const { LIVE_DB_PATH } = require('./dbPath.js');
const staffEngine = require('../engines/staff.js');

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

console.log('Import Settings Tests\n');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'import-settings-test-'));
let dirCount = 0;
// A fresh folder holding the given tabs, { TabName: csvText }.
function workbook(tabs) {
  const dir = path.join(tmpRoot, `wb${++dirCount}`);
  fs.mkdirSync(dir);
  for (const [name, text] of Object.entries(tabs)) fs.writeFileSync(path.join(dir, `${name}.csv`), text);
  return dir;
}

// Schema-only DB with the seed's five roles (seed flags), restaurants RA and
// FC, commissary COM-A, and the bootstrap super-admin.
function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  const insertRole = db.prepare(
    'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)'
  );
  for (const r of [
    ['super-admin', 1, 1, 1, 0], ['admin', 1, 1, 1, 0], ['management', 0, 0, 0, 1],
    ['head-chef', 1, 1, 0, 0], ['checker', 1, 0, 0, 0],
  ]) insertRole.run(...r);
  db.prepare("INSERT INTO restaurants (name, code) VALUES ('Restaurant A', 'RA'), ('Restaurant F', 'FC')").run();
  db.prepare("INSERT INTO commissaries (name, code) VALUES ('Commissary A', 'COM-A')").run();
  db.prepare(
    "INSERT INTO users (name, default_role_id, active) VALUES ('superadmin', (SELECT id FROM roles WHERE name = 'super-admin'), 1)"
  ).run();
  return db;
}

const role = (db, name) =>
  db.prepare('SELECT can_enter_counts, can_finalize, can_admin, read_only FROM roles WHERE name = ?').get(name);
const user = (db, name) => db.prepare(
  'SELECT u.id, u.active, r.name AS role FROM users u JOIN roles r ON r.id = u.default_role_id WHERE u.name = ?'
).get(name);
const sites = (db, userId) =>
  db.prepare('SELECT site_code FROM user_sites WHERE user_id = ? ORDER BY site_code').all(userId).map(r => r.site_code);
const superAdmins = db => db.prepare(
  "SELECT u.name FROM users u JOIN roles r ON r.id = u.default_role_id WHERE r.name = 'super-admin'"
).all().map(r => r.name);
const counts = db => ({
  roles: db.prepare('SELECT COUNT(*) AS n FROM roles').get().n,
  users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
  sites: db.prepare('SELECT COUNT(*) AS n FROM user_sites').get().n,
});

const ROLES_CSV = [
  'name,can_enter_counts,can_finalize,can_admin,read_only',
  'checker,1,1,0,0',          // differs from a seeded role's flags: listed, not written (ADR-082)
  'bills-only,0,0,0,1',       // a role the seed does not have
].join('\r\n') + '\r\n';

const USERS_CSV = [
  '﻿name,default_role,active,site_memberships', // Excel BOM
  'Owner Person,super-admin,1,',
  'Ana Cruz,checker,1,"RA, COM-A"',
  'Ben Reyes,head-chef,0,FC',
  'Cara Lim,bills-only,1,',
].join('\r\n') + '\r\n';

try {
  // --- the reader ---

  test('parseCsv: quoted commas, "" escapes, CRLF, BOM and blank lines', () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\nlast,\n');
    assert.deepStrictEqual(rows, [['a', 'b'], ['x, y', 'say "hi"'], ['last', '']]);
  });

  test('loadTab: rows keyed by trimmed lower-case headers; a missing tab is null', () => {
    const dir = workbook({ Users: ' Name ,Default_Role\r\n  Ana , checker \r\n' });
    assert.deepStrictEqual(loadTab(dir, 'Users'), [{ name: 'Ana', default_role: 'checker' }]);
    assert.strictEqual(loadTab(dir, 'Roles'), null);
  });

  // --- roles ---

  test("an existing role's different flag is listed and not written; a new role inserts; none deleted (ADR-082)", () => {
    const db = freshDb();
    const report = importSettings(db, workbook({ Roles: ROLES_CSV }));
    assert.deepStrictEqual({ ...role(db, 'checker') }, { can_enter_counts: 1, can_finalize: 0, can_admin: 0, read_only: 0 }, 'checker unchanged');
    assert.deepStrictEqual({ ...role(db, 'bills-only') }, { can_enter_counts: 0, can_finalize: 0, can_admin: 0, read_only: 1 });
    assert.ok(role(db, 'management'), 'a role absent from the sheet is kept');
    assert.strictEqual(report.rolesInserted, 1);
    assert.deepStrictEqual(report.leftAsApp, ['checker: sheet says can_finalize 1, app has 0']);
    const text = formatReport(report);
    assert.match(text, /Left as the app has them - change these on the Roles page \(1\):/);
    assert.match(text, /^Roles: 1 inserted$/m, 'the Roles line has no "updated"');
  });

  test("never changes super-admin's flags; a bad flag skips only that row", () => {
    const db = freshDb();
    const report = importSettings(db, workbook({ Roles: [
      'name,can_enter_counts,can_finalize,can_admin,read_only',
      'super-admin,0,0,0,1',
      'admin,1,1,yes,0',
    ].join('\n') }));
    assert.deepStrictEqual({ ...role(db, 'super-admin') }, { can_enter_counts: 1, can_finalize: 1, can_admin: 1, read_only: 0 });
    assert.strictEqual(role(db, 'admin').can_admin, 1, 'admin unchanged');
    assert.strictEqual(report.problems.length, 2, report.problems.join('; '));
  });

  // --- users + memberships ---

  test("resolves each user's default_role and active; adds resolving memberships", () => {
    const db = freshDb();
    const report = importSettings(db, workbook({ Roles: ROLES_CSV, Users: USERS_CSV }));
    const ana = user(db, 'Ana Cruz');
    assert.strictEqual(ana.role, 'checker');
    assert.strictEqual(ana.active, 1);
    assert.deepStrictEqual(sites(db, ana.id), ['COM-A', 'RA']);
    const ben = user(db, 'Ben Reyes');
    assert.strictEqual(ben.role, 'head-chef');
    assert.strictEqual(ben.active, 0);
    assert.deepStrictEqual(sites(db, ben.id), ['FC']);
    assert.strictEqual(user(db, 'Cara Lim').role, 'bills-only', 'a role added by the same workbook resolves');
    assert.strictEqual(report.usersInserted, 3);
    assert.strictEqual(report.membershipsAdded, 3);
  });

  test('the super-admin row renames the ONE bootstrap super-admin, never adds a second', () => {
    const db = freshDb();
    const before = counts(db).users;
    importSettings(db, workbook({ Roles: ROLES_CSV, Users: USERS_CSV }));
    assert.deepStrictEqual(superAdmins(db), ['Owner Person']);
    assert.strictEqual(user(db, 'superadmin'), undefined, 'bootstrap name is gone');
    assert.strictEqual(counts(db).users, before + 3, 'only the three non-super-admin users were added');
  });

  test('a second super-admin row, or demoting the super-admin by name, is refused', () => {
    const db = freshDb();
    const report = importSettings(db, workbook({ Users: [
      'name,default_role,active,site_memberships',
      'Owner Person,super-admin,1,',
      'Other Owner,super-admin,1,',
      'superadmin,checker,1,',        // nobody holds this name any more: plain insert
    ].join('\n') }));
    assert.deepStrictEqual(superAdmins(db), ['Owner Person']);
    assert.strictEqual(user(db, 'Other Owner'), undefined);
    assert.ok(report.problems.some(p => /a second super-admin row/.test(p)), report.problems.join('; '));
    assert.strictEqual(user(db, 'superadmin').role, 'checker');

    // Re-import naming the (renamed) super-admin with another role.
    const report2 = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nOwner Person,admin,1,\n' }));
    assert.deepStrictEqual(superAdmins(db), ['Owner Person'], 'still the super-admin');
    assert.ok(report2.problems.some(p => /is the super-admin/.test(p)), report2.problems.join('; '));
  });

  test('warns on an unresolved site code and an unknown role, without throwing', () => {
    const db = freshDb();
    db.prepare("INSERT INTO commissaries (name, code) VALUES ('Clash', 'FC')").run(); // FC in both tables
    const report = importSettings(db, workbook({ Users: [
      'name,default_role,active,site_memberships',
      'Dan Uy,checker,1,"RA, SILT, FC"',
      'Eve Go,cashier,1,RA',
    ].join('\n') }));
    assert.deepStrictEqual(sites(db, user(db, 'Dan Uy').id), ['RA'], 'only the resolving code was added');
    assert.deepStrictEqual(report.unresolvedSites, ['Dan Uy: SILT', 'Dan Uy: FC']);
    assert.deepStrictEqual(report.unknownRoles, ['Eve Go: cashier']);
    assert.strictEqual(user(db, 'Eve Go'), undefined);
    const text = formatReport(report);
    assert.match(text, /unresolved site codes/);
    assert.match(text, /Dan Uy: SILT/);
    assert.match(text, /unknown role names/);
  });

  test('a second run is a no-op (idempotent)', () => {
    const db = freshDb();
    const dir = workbook({ Roles: ROLES_CSV, Users: USERS_CSV });
    importSettings(db, dir);
    const after1 = counts(db);
    const report = importSettings(db, dir);
    assert.deepStrictEqual(counts(db), after1);
    for (const k of ['rolesInserted', 'usersInserted', 'usersUpdated', 'membershipsAdded', 'membershipsRemoved']) {
      assert.strictEqual(report[k], 0, `${k} on the second run`);
    }
    assert.deepStrictEqual(report.spellingUpdated, []);
  });

  // --- decisions 2026-11-12 (issue #66, ADR-047) ---

  test('a duplicated name changes nothing, in Roles.csv and in Users.csv', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nKim,checker,1,RA\n' }));
    const kim = user(db, 'Kim');
    const before = counts(db);
    const report = importSettings(db, workbook({
      Roles: [
        'name,can_enter_counts,can_finalize,can_admin,read_only',
        'checker,1,1,1,0',
        'Checker ,0,0,0,1',            // same key as "checker"
        'twice,1,0,0,0',
        'TWICE,1,0,0,0',               // a new role named twice is not added
      ].join('\n'),
      Users: [
        'name,default_role,active,site_memberships',
        'Kim,admin,0,FC',
        'kim,head-chef,1,',            // same key as "Kim"
        'New Person,checker,1,RA',
        'new  person,checker,1,RA',    // spaces collapse: same key, not added
      ].join('\n'),
    }));
    assert.deepStrictEqual({ ...role(db, 'checker') }, { can_enter_counts: 1, can_finalize: 0, can_admin: 0, read_only: 0 });
    assert.strictEqual(role(db, 'twice'), undefined);
    const after = user(db, 'Kim');
    assert.deepStrictEqual({ ...after }, { ...kim }, 'Kim keeps role, active and name');
    assert.deepStrictEqual(sites(db, kim.id), ['RA'], 'Kim keeps the memberships');
    assert.deepStrictEqual(counts(db), before, 'nothing added or removed');
    assert.deepStrictEqual(report.duplicateNames, [
      'Roles: checker (rows 2, 3)', 'Roles: twice (rows 4, 5)',
      'Users: Kim (rows 2, 3)', 'Users: New Person (rows 4, 5)',
    ]);
    assert.match(formatReport(report), /duplicate names - all rows skipped, fix the sheet/);
  });

  test('"kim" in the sheet matches an existing "Kim": one user, the sheet\'s spelling, the app\'s role', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nKim,checker,1,RA\n' }));
    const id = user(db, 'Kim').id;
    const before = counts(db).users;
    const report = importSettings(db, workbook({
      Users: 'name,default_role,active,site_memberships\n  kim ,HEAD-CHEF,1,RA\n',
    }));
    assert.strictEqual(counts(db).users, before, 'no second user');
    assert.strictEqual(user(db, 'Kim'), undefined);
    assert.strictEqual(user(db, 'kim').id, id, 'same user_id, renamed');
    assert.strictEqual(user(db, 'kim').role, 'checker', 'base role compared, not written (ADR-082)');
    assert.deepStrictEqual(report.leftAsApp, ['kim: sheet says HEAD-CHEF, app has checker']);
    assert.deepStrictEqual(report.spellingUpdated, ['Kim -> kim']);
    assert.match(formatReport(report), /Spelling updated/);
    // And the next run with the same spelling changes nothing.
    const again = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nkim,head-chef,1,RA\n' }));
    assert.deepStrictEqual(again.spellingUpdated, []);
    assert.strictEqual(again.usersUpdated, 0);
  });

  test('a row matching two existing users by the key is skipped and reported', () => {
    const db = freshDb();
    const checker = db.prepare("SELECT id FROM roles WHERE name = 'checker'").get().id;
    db.prepare("INSERT INTO users (name, default_role_id) VALUES ('Lee', ?), ('LEE', ?)").run(checker, checker);
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nlee,admin,1,RA\n' }));
    assert.strictEqual(user(db, 'Lee').role, 'checker');
    assert.strictEqual(user(db, 'LEE').role, 'checker');
    assert.strictEqual(counts(db).sites, 0);
    assert.ok(report.problems.some(p => /matches 2 existing users/.test(p)), report.problems.join('; '));
  });

  test('a role name matching two existing roles by the key is skipped and reported (ADR-073)', () => {
    const db = freshDb();
    db.prepare("INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES ('Admin', 0, 0, 0, 1)").run();
    const flagsOf = n => db.prepare('SELECT can_enter_counts, can_finalize, can_admin, read_only FROM roles WHERE name = ?').get(n);
    const before = { admin: { ...flagsOf('admin') }, Admin: { ...flagsOf('Admin') } };
    const rolesBefore = db.prepare('SELECT COUNT(*) AS n FROM roles').get().n;
    const report = importSettings(db, workbook({
      Roles: 'name,can_enter_counts,can_finalize,can_admin,read_only\n ADMIN ,1,0,0,0\n',
      Users: 'name,default_role,active,site_memberships\nNoor,admin,1,RA\n',
    }));
    // Roles row: neither role changes, none added.
    assert.deepStrictEqual({ ...flagsOf('admin') }, before.admin);
    assert.deepStrictEqual({ ...flagsOf('Admin') }, before.Admin);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM roles').get().n, rolesBefore);
    assert.strictEqual(report.rolesInserted, 0);
    assert.ok(report.problems.some(p => /Roles row .*matches 2 existing roles/.test(p)), report.problems.join('; '));
    // Users row whose default_role matches both: the user is not added.
    assert.strictEqual(user(db, 'Noor'), undefined);
    assert.strictEqual(counts(db).sites, 0);
    assert.ok(report.problems.some(p => /role "admin" matches 2 roles/.test(p)), report.problems.join('; '));
  });

  test('the super-admin rename and its clash check use the key', () => {
    const db = freshDb();
    const checker = db.prepare("SELECT id FROM roles WHERE name = 'checker'").get().id;
    db.prepare("INSERT INTO users (name, default_role_id) VALUES ('Mia Tan', ?)").run(checker);
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nmia  tan,super-admin,1,\n' }));
    assert.deepStrictEqual(superAdmins(db), ['superadmin'], 'clash by key: not renamed');
    assert.ok(report.problems.some(p => /already belongs to another user/.test(p)), report.problems.join('; '));

    const report2 = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nSuperAdmin,Super-Admin,1,\n' }));
    assert.deepStrictEqual(superAdmins(db), ['SuperAdmin']);
    assert.deepStrictEqual(report2.spellingUpdated, ['superadmin -> SuperAdmin']);
  });

  test('site_memberships is the full list: a removed code deletes the membership', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,"RA, FC, COM-A"\nBo,checker,1,RA\n' }));
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,RA\n' }));
    assert.deepStrictEqual(sites(db, user(db, 'Ana').id), ['RA']);
    assert.deepStrictEqual(sites(db, user(db, 'Bo').id), ['RA'], 'a user absent from the sheet is untouched');
    assert.strictEqual(report.membershipsRemoved, 2);
    assert.match(formatReport(report), /2 removed/);
  });

  test('an unresolved code blocks removals for that user', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,"RA, FC"\n' }));
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,"COM-A, SILT"\n' }));
    assert.deepStrictEqual(sites(db, user(db, 'Ana').id), ['COM-A', 'FC', 'RA'], 'resolved code added, nothing removed');
    assert.strictEqual(report.membershipsRemoved, 0);
    assert.deepStrictEqual(report.removalsSkipped, ['Ana: SILT did not resolve - nothing removed (kept FC, RA)']);
    assert.match(formatReport(report), /removals skipped \(unresolved code\)/);
  });

  test('a blank site_memberships cell removes them all', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,"RA, FC"\n' }));
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,\n' }));
    assert.deepStrictEqual(sites(db, user(db, 'Ana').id), []);
    assert.strictEqual(report.membershipsRemoved, 2);
  });

  test('report row numbers are spreadsheet rows, even after a blank line', () => {
    const db = freshDb();
    const report = importSettings(db, workbook({ Users: [
      'name,default_role,active,site_memberships', '', 'Ana,checker,yes,', 'Bo,checker,1,', ',,,', 'bo,checker,1,',
    ].join('\n') }));
    assert.ok(report.problems.some(p => p.startsWith('Users row 3 "Ana"')), report.problems.join('; '));
    assert.deepStrictEqual(report.duplicateNames, ['Users: Bo (rows 4, 6)']);
  });

  test('a database error while resolving a site code rolls the import back', () => {
    const db = freshDb();
    db.exec('DROP TABLE commissaries');
    assert.throws(() => importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,RA\n' })), /no such table: commissaries/);
    assert.strictEqual(user(db, 'Ana'), undefined, 'the user insert was rolled back');
  });

  test('a skipped row changes no memberships', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,"RA, FC"\n' }));
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,maybe,\n' }));
    assert.deepStrictEqual(sites(db, user(db, 'Ana').id), ['FC', 'RA']);
  });

  test('lists the tabs it skipped (Notes, Par) and reads only the known ones', () => {
    const db = freshDb();
    const report = importSettings(db, workbook({ Users: USERS_CSV, Notes: 'x\n1\n', Par: 'y\n2\n' }));
    assert.deepStrictEqual(report.tabsRead, ['Users']);
    assert.deepStrictEqual(report.tabsSkipped, ['Notes', 'Par']);
  });

  // --- the Roles page owns roles (ADR-082) ---

  test("an existing person's different default_role is listed, not written; their sites cell still applies", () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,RA\n' }));
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,admin,0,"FC, COM-A"\n' }));
    const ana = user(db, 'Ana');
    assert.strictEqual(ana.role, 'checker');
    assert.strictEqual(ana.active, 0, 'active still applies');
    assert.deepStrictEqual(sites(db, ana.id), ['COM-A', 'FC']);
    assert.deepStrictEqual(report.leftAsApp, ['Ana: sheet says admin, app has checker']);
    assert.strictEqual(report.usersUpdated, 1, 'the active change');
    assert.match(formatReport(report), /Left as the app has them - change these on the Roles page \(1\):\n  - Ana: sheet says admin, app has checker/);
  });

  test('an existing person with an unknown role keeps their role, their sites apply, and the name is listed', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nBo,head-chef,1,RA\n' }));
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nBo,cashier,1,"RA, FC"\n' }));
    const bo = user(db, 'Bo');
    assert.strictEqual(bo.role, 'head-chef');
    assert.deepStrictEqual(sites(db, bo.id), ['FC', 'RA']);
    assert.deepStrictEqual(report.leftAsApp, ['Bo: sheet says cashier - no such role']);
    assert.deepStrictEqual(report.unknownRoles, [], 'not skipped');
  });

  test('an existing person whose role matches two roles keeps their role; active and sites apply; it is listed and warned', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,RA\n' }));
    db.prepare("INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES ('Admin', 0, 0, 0, 1)").run();
    const report = importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,admin,0,FC\n' }));
    const ana = user(db, 'Ana');
    assert.strictEqual(ana.role, 'checker');
    assert.strictEqual(ana.active, 0);
    assert.deepStrictEqual(sites(db, ana.id), ['FC']);
    assert.deepStrictEqual(report.leftAsApp, ['Ana: sheet says admin, app has checker']);
    assert.ok(report.problems.some(p => /role "admin" matches 2 roles .* - role left as the app has it/.test(p)), report.problems.join('; '));
  });

  test("a new role and a new person import with the sheet's values", () => {
    const db = freshDb();
    const report = importSettings(db, workbook({
      Roles: 'name,can_enter_counts,can_finalize,can_admin,read_only\nbuyer,0,1,0,1\n',
      Users: 'name,default_role,active,site_memberships\nCy,buyer,0,FC\n',
    }));
    assert.deepStrictEqual({ ...role(db, 'buyer') }, { can_enter_counts: 0, can_finalize: 1, can_admin: 0, read_only: 1 });
    const cy = user(db, 'Cy');
    assert.strictEqual(cy.role, 'buyer');
    assert.strictEqual(cy.active, 0);
    assert.deepStrictEqual(sites(db, cy.id), ['FC']);
    assert.deepStrictEqual(report.leftAsApp, []);
  });

  test('roles-guard: a new role too close to a built-in one is skipped and reported; an existing role still matches by the key', () => {
    const db = freshDb();
    const before = counts(db).roles;
    const report = importSettings(db, workbook({ Roles: [
      'name,can_enter_counts,can_finalize,can_admin,read_only',
      'super admin,1,1,1,0',
      'Admins,1,0,0,0',
      'Checker,1,0,0,0',
    ].join('\n') }));
    assert.strictEqual(role(db, 'super admin'), undefined, 'not added');
    assert.ok(role(db, 'Admins'), '"Admins" is not too close');
    assert.strictEqual(counts(db).roles, before + 1);
    assert.ok(report.problems.includes('Roles row 2 "super admin": too close to the built-in role super-admin - skipped'), report.problems.join('; '));
    assert.strictEqual(report.problems.length, 1, report.problems.join('; '));
    assert.strictEqual(report.rolesInserted, 1);
  });

  test('a second run with differences changes nothing and lists them again', () => {
    const db = freshDb();
    importSettings(db, workbook({ Users: 'name,default_role,active,site_memberships\nAna,checker,1,RA\n' }));
    const dir = workbook({
      Roles: 'name,can_enter_counts,can_finalize,can_admin,read_only\nhead-chef,0,0,0,0\n',
      Users: 'name,default_role,active,site_memberships\nAna,admin,1,RA\n',
    });
    const first = importSettings(db, dir);
    const snapshot = () => JSON.stringify([
      db.prepare('SELECT * FROM roles ORDER BY id').all(),
      db.prepare('SELECT id, name, default_role_id, active FROM users ORDER BY id').all(),
      db.prepare('SELECT * FROM user_sites ORDER BY user_id, site_code').all(),
    ]);
    const before = snapshot();
    const second = importSettings(db, dir);
    assert.strictEqual(snapshot(), before);
    assert.deepStrictEqual(second.leftAsApp, first.leftAsApp);
    assert.deepStrictEqual(first.leftAsApp, [
      'head-chef: sheet says can_enter_counts 0, app has 1',
      'head-chef: sheet says can_finalize 0, app has 1',
      'Ana: sheet says admin, app has checker',
    ]);
    for (const k of ['rolesInserted', 'usersInserted', 'usersUpdated', 'membershipsAdded', 'membershipsRemoved']) {
      assert.strictEqual(second[k], 0, k);
    }
  });

  // --- export ---

  test('export -> import round-trips into an identical database, without Test accounts', () => {
    const db = freshDb();
    importSettings(db, workbook({ Roles: ROLES_CSV, Users: USERS_CSV }));
    db.prepare("INSERT INTO users (name, default_role_id) VALUES ('Test Counter RA', (SELECT id FROM roles WHERE name = 'checker'))").run();
    const out = path.join(tmpRoot, 'export1');
    const result = exportSettings(db, out);
    assert.strictEqual(result.users, 4, 'Test account left out');
    assert.ok(!fs.readFileSync(path.join(out, 'Users.csv'), 'utf8').includes('Test '));

    const again = importSettings(db, out);
    for (const k of ['rolesInserted', 'usersInserted', 'usersUpdated', 'membershipsAdded']) {
      assert.strictEqual(again[k], 0, `${k} re-importing the export`);
    }
    assert.strictEqual(again.problems.length, 1, 'only the fixed super-admin role row is reported');
    assert.deepStrictEqual(again.leftAsApp, [], 'the export matches the app');
    assert.strictEqual(loadTab(out, 'Users').find(r => r.name === 'Ana Cruz').site_memberships, 'COM-A, RA');
  });

  test('export refuses to overwrite an existing Roles.csv / Users.csv', () => {
    const db = freshDb();
    const dir = workbook({ Users: 'keep me\n' });
    assert.match(exportSettings(db, dir).refused, /already exist/);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'Users.csv'), 'utf8'), 'keep me\n');
  });

  // --- Sheets / SideItems (step side-items) ---

  const SHEETS_CSV = 'site,sheet,active\nRA,Bar Sides,1\nFC,Bar Sides,1\n';
  const ITEMS_CSV = [
    'site,sheet,item,main_unit,conversions,how_bought,cost',
    'RA,Bar Sides,Test Rice,kg,sack=25; Tray = 2,supplier,50',
    'RA,Bar Sides,Test Onion,kg,,buyer,',
    'FC,Bar Sides,Test Rice,kg,sack=25,supplier,50',
    'FC,Bar Sides,Test Load,peso,,,',
  ].join('\n') + '\n';
  const linksOn = (db, site) => db.prepare(`
    SELECT i.name FROM side_item_sheets l
      JOIN sheet_definitions d ON d.id = l.sheet_id JOIN side_items i ON i.id = l.side_item_id
     WHERE d.site_code = ? AND l.active = 1 ORDER BY l.sort_order`).all(site).map(r => r.name);
  const sideChanges = r => ['sheetsAdded', 'sheetsSwitched', 'itemsAdded', 'itemsUpdated', 'linksAdded', 'linksSwitchedOff']
    .filter(k => r[k] !== 0).map(k => `${k}=${r[k]}`);

  test('sides: an import adds sheets and items, and a second run changes nothing', () => {
    const db = freshDb();
    const dir = workbook({ Sheets: SHEETS_CSV, SideItems: ITEMS_CSV });
    const report = importSettings(db, dir);
    assert.deepStrictEqual(report.tabsRead, ['Sheets', 'SideItems']);
    assert.strictEqual(report.sheetsAdded, 2);
    assert.strictEqual(report.itemsAdded, 3, 'Test Rice is one item on two sheets');
    assert.strictEqual(report.linksAdded, 4);
    assert.deepStrictEqual(linksOn(db, 'RA'), ['Test Rice', 'Test Onion']);
    const rice = db.prepare("SELECT * FROM side_items WHERE name = 'Test Rice'").get();
    assert.strictEqual(rice.how_bought, 'SUPPLIER');
    assert.strictEqual(rice.cost_per_unit, 50);
    assert.deepStrictEqual(db.prepare('SELECT unit, per_main FROM side_item_units WHERE side_item_id = ? ORDER BY unit').all(rice.id)
      .map(u => `${u.unit}=${u.per_main}`), ['sack=25', 'tray=2']);
    assert.strictEqual(db.prepare("SELECT cost_per_unit FROM side_items WHERE name = 'Test Load'").get().cost_per_unit, 1);
    assert.strictEqual(db.prepare("SELECT engine_type FROM sheet_definitions WHERE category = 'Bar Sides' LIMIT 1").get().engine_type, 'SIDE');

    const logs = db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n;
    const again = importSettings(db, dir);
    assert.deepStrictEqual(sideChanges(again), []);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n, logs, 'no log rows on a no-op run');
  });

  test('sides: an item dropped from a sheet is switched off there only', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV, SideItems: ITEMS_CSV }));
    const report = importSettings(db, workbook({ SideItems: [
      'site,sheet,item,main_unit,conversions,how_bought,cost',
      'RA,Bar Sides,Test Onion,kg,,buyer,',
    ].join('\n') }));
    assert.strictEqual(report.linksSwitchedOff, 1);
    assert.deepStrictEqual(linksOn(db, 'RA'), ['Test Onion']);
    assert.deepStrictEqual(linksOn(db, 'FC'), ['Test Rice', 'Test Load'], 'the other sheet is untouched');
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM side_item_sheets').get().n, 4, 'switched off, never deleted');
  });

  test('sides: a duplicated row is held, a unit clash is skipped, both reported', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV, SideItems: ITEMS_CSV }));
    const report = importSettings(db, workbook({ SideItems: [
      'site,sheet,item,main_unit,conversions,how_bought,cost',
      'RA,Bar Sides,Test Rice,kg,,supplier,60',
      'RA,bar sides,test rice ,kg,,supplier,70',
      'RA,Bar Sides,Test Onion,pc,,buyer,',
      'RA,Bar Sides,Test Egg,pc,,,',
    ].join('\n') }));
    assert.strictEqual(report.sideDuplicates.length, 1);
    assert.match(report.sideDuplicates[0], /rows 2, 3/);
    assert.strictEqual(report.unitClashes.length, 1);
    assert.match(report.unitClashes[0], /Test Onion: main unit is kg/);
    assert.strictEqual(db.prepare("SELECT cost_per_unit FROM side_items WHERE name = 'Test Rice'").get().cost_per_unit, 50, 'held rows change nothing');
    assert.deepStrictEqual(linksOn(db, 'RA').sort(), ['Test Egg', 'Test Onion', 'Test Rice'], 'skipped rows keep their links');
    assert.match(formatReport(report), /different main unit/);
  });

  test('sides: a blank cost keeps the stored cost; "Onion" and "onion " are one item', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV, SideItems: ITEMS_CSV }));
    db.prepare("UPDATE side_items SET cost_per_unit = 12 WHERE name = 'Test Onion'").run();
    const report = importSettings(db, workbook({ SideItems: [
      'site,sheet,item,main_unit,conversions,how_bought,cost',
      'RA,Bar Sides,test  onion ,KG,,buyer,',
      'RA,Bar Sides,Test Rice,kg,sack=25; tray=2,supplier,50',
    ].join('\n') }));
    assert.strictEqual(report.itemsAdded, 0);
    assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM side_items WHERE name LIKE '%onion%'").get().n, 1);
    assert.strictEqual(db.prepare("SELECT cost_per_unit FROM side_items WHERE name = 'Test Onion'").get().cost_per_unit, 12);
  });

  test('sides: unknown site, missing sheet and a MEAT sheet name are reported and skipped', () => {
    const db = freshDb();
    db.prepare("INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES ('RA', 'Landing', 'MEAT')").run();
    const report = importSettings(db, workbook({
      Sheets: 'site,sheet,active\nZZ,Bar,1\nRA,landing,1\n',
      SideItems: 'site,sheet,item,main_unit,conversions,how_bought,cost\nRA,Nowhere,Test X,kg,,,\nRA,Landing,Test Y,kg,,,\nRA,Landing,Test Z,kg,,friend,\n',
    }));
    assert.strictEqual(report.sheetsAdded, 0);
    assert.strictEqual(report.itemsAdded, 0);
    assert.strictEqual(report.sideUnresolved.length, 5);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM side_items').get().n, 0);
  });

  test('sides: a skipped row (bad value) leaves its link as it was (ADR-078)', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV, SideItems: ITEMS_CSV }));
    const report = importSettings(db, workbook({ SideItems: [
      'site,sheet,item,main_unit,conversions,how_bought,cost',
      'RA,Bar Sides,Test Rice,kg,,friend,',
    ].join('\n') }));
    assert.strictEqual(report.sideUnresolved.length, 1);
    assert.strictEqual(report.linksSwitchedOff, 1, 'only Test Onion, absent from the tab, goes off');
    assert.deepStrictEqual(linksOn(db, 'RA'), ['Test Rice']);
  });

  test('sides: two rows with different costs keep the stored cost and report it; links still apply (ADR-078)', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV, SideItems: ITEMS_CSV }));
    const report = importSettings(db, workbook({ SideItems: [
      'site,sheet,item,main_unit,conversions,how_bought,cost',
      'RA,Bar Sides,Test Rice,kg,,,60',
      'FC,Bar Sides,Test Rice,kg,,,70',
      'FC,Bar Sides,Test Egg,pc,,buyer,',
      'RA,Bar Sides,Test Egg,pc,,,',
    ].join('\n') }));
    const rice = db.prepare("SELECT * FROM side_items WHERE name = 'Test Rice'").get();
    assert.strictEqual(rice.cost_per_unit, 50);
    assert.strictEqual(rice.how_bought, 'SUPPLIER', 'blank how_bought has no opinion');
    assert.deepStrictEqual(report.fieldConflicts, ['conflicting values: Test Rice cost']);
    assert.strictEqual(db.prepare("SELECT how_bought FROM side_items WHERE name = 'Test Egg'").get().how_bought, 'BUYER');
    assert.deepStrictEqual(linksOn(db, 'RA'), ['Test Rice', 'Test Egg']);
    assert.match(formatReport(report), /conflicting values: Test Rice cost/);
  });

  test('sides: a conversion with two factors is unchanged and reported; others merge; blank never removes (ADR-078, ADR-079)', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV, SideItems: ITEMS_CSV }));
    const report = importSettings(db, workbook({ SideItems: [
      'site,sheet,item,main_unit,conversions,how_bought,cost',
      'RA,Bar Sides,Test Rice,kg,sack=20; cup=0.2,,',
      'FC,Bar Sides,Test Rice,kg,sack=30,,',
      'RA,Bar Sides,Test Onion,kg,,,',
    ].join('\n') }));
    const rice = db.prepare("SELECT id FROM side_items WHERE name = 'Test Rice'").get();
    assert.deepStrictEqual(db.prepare('SELECT unit, per_main FROM side_item_units WHERE side_item_id = ? ORDER BY unit').all(rice.id)
      .map(u => `${u.unit}=${u.per_main}`), ['cup=0.2', 'sack=25', 'tray=2'], 'sack kept, cup merged, tray (blank) left');
    assert.deepStrictEqual(report.fieldConflicts, ['conflicting values: Test Rice conversion sack']);
  });

  test('sides: a new item whose rows disagree on the main unit is not added', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV }));
    const report = importSettings(db, workbook({ SideItems: [
      'site,sheet,item,main_unit,conversions,how_bought,cost',
      'RA,Bar Sides,Test Egg,pc,,,',
      'FC,Bar Sides,Test Egg,tray,,,',
    ].join('\n') }));
    assert.strictEqual(report.itemsAdded, 0);
    assert.deepStrictEqual(report.fieldConflicts, ['conflicting values: Test Egg main_unit']);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM side_items').get().n, 0);
  });

  test('sides: export then import changes nothing', () => {
    const db = freshDb();
    importSettings(db, workbook({ Sheets: SHEETS_CSV + 'RA,Old Sides,0\n', SideItems: ITEMS_CSV }));
    const out = path.join(tmpRoot, 'export-sides');
    const result = exportSettings(db, out);
    assert.strictEqual(result.sheets, 3);
    assert.strictEqual(result.sideItems, 4);
    assert.match(fs.readFileSync(path.join(out, 'SideItems.csv'), 'utf8'), /Test Rice,kg,sack=25; tray=2,supplier,50/);
    const logs = db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n;
    const again = importSettings(db, out);
    assert.deepStrictEqual(sideChanges(again), []);
    assert.deepStrictEqual([again.sideDuplicates, again.unitClashes, again.sideUnresolved], [[], [], []]);
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n, logs);
  });

  // --- Stations / Shifts (step roster-stations, ADR-096, ADR-107) ---

  // RA's Landing and COM-A's Commi, as ensureDefaultSheets makes them, plus a side sheet.
  function rosterDb() {
    const db = freshDb();
    db.prepare(`INSERT INTO sheet_definitions (site_code, category, engine_type) VALUES
      ('RA', 'Landing', 'MEAT'), ('COM-A', 'Commi', 'MEAT'), ('RA', 'Bar Sides', 'SIDE')`).run();
    return db;
  }
  const STATIONS_CSV = 'site_code,name,sort_order,kitchen,sheets,min_people\n'
    + 'RA,Grill,1,Y,Landing,2\n'
    + 'RA,Commissary,2,,"COM-A:Commi, Landing",1\n'
    + 'RA,Bar,3,,"bar sides, Pastry",\n'
    + 'FC,Grill,1,,,0\n';
  const SHIFTS_CSV = 'site_code,station,name,kind,min_people,sort_order\n'
    + 'RA,Grill,Opener 9AM-8PM,opener,2,1\n'
    + 'RA,grill,Closer 2PM-Close,Closer,1,2\n'
    + 'RA,Bar,Bar,,1,1\n'
    + 'RA,Pastry,Opener,opener,1,1\n';
  const stationList = (db, site) => db.prepare(
    'SELECT name, sort_order, kitchen, min_people FROM stations WHERE site_code = ? ORDER BY sort_order, id'
  ).all(site).map(r => ({ ...r }));
  const linksOf = (db, name) => db.prepare(`
    SELECT d.site_code || ':' || d.category AS sheet FROM station_sheets l
      JOIN stations s ON s.id = l.station_id JOIN sheet_definitions d ON d.id = l.sheet_definition_id
     WHERE s.site_code = 'RA' AND s.name = ? ORDER BY sheet`).all(name).map(r => r.sheet);
  const rowsOf = (db, name) => db.prepare(`
    SELECT r.name, r.kind, r.min_people, r.sort_order FROM station_shifts r JOIN stations s ON s.id = r.station_id
     WHERE s.site_code = 'RA' AND s.name = ? ORDER BY r.sort_order`).all(name).map(r => ({ ...r }));
  const logCount = db => db.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n;

  test('stations: added per site with their sheets (also at another site); an unknown sheet is warned and its link skipped, not the station', () => {
    const db = rosterDb();
    const report = importSettings(db, workbook({ Stations: STATIONS_CSV }));
    assert.deepStrictEqual(report.tabsRead, ['Stations']);
    assert.strictEqual(report.stationsAdded, 4);
    assert.strictEqual(report.stationSheetsLinked, 4);
    assert.deepStrictEqual(stationList(db, 'RA'), [
      { name: 'Grill', sort_order: 1, kitchen: 1, min_people: 2 },
      { name: 'Commissary', sort_order: 2, kitchen: 0, min_people: 1 },
      { name: 'Bar', sort_order: 3, kitchen: 0, min_people: 1 },
    ]);
    assert.deepStrictEqual(stationList(db, 'FC'), [{ name: 'Grill', sort_order: 1, kitchen: 0, min_people: 0 }]);
    assert.deepStrictEqual(linksOf(db, 'Commissary'), ['COM-A:Commi', 'RA:Landing']);
    assert.deepStrictEqual(linksOf(db, 'Bar'), ['RA:Bar Sides']);
    assert.deepStrictEqual(report.rosterUnresolved, ['Stations row 4 "Bar": no sheet "Pastry" - link skipped']);
    const log = db.prepare("SELECT actor, source FROM activity_log WHERE entity_type LIKE 'station%'").all();
    assert.strictEqual(log.length, 8);
    assert.ok(log.every(l => l.actor === 'import-settings' && l.source === 'SYSTEM'));
    assert.match(formatReport(report), /Stations: 4 added, 4 sheet links added/);
  });

  test('stations: an unknown site, a bad kitchen and a bad minimum skip the row; a name on two rows is held', () => {
    const db = rosterDb();
    const report = importSettings(db, workbook({ Stations: 'site_code,name,sort_order,kitchen,sheets,min_people\n'
      + 'ZZ,Grill,,,,\nRA,Grill,,maybe,,\nRA,Fry,,,,1.5\nRA,Bar,,,,\nRA, bar ,,,,\nRA,Prep,,,,\n' }));
    assert.deepStrictEqual(stationList(db, 'RA').map(s => s.name), ['Prep']);
    assert.deepStrictEqual(report.rosterDuplicates, ['Stations: RA / Bar (rows 5, 6)']);
    assert.deepStrictEqual(report.rosterUnresolved, [
      'Stations row 2: site "ZZ" not found - skipped',
      'Stations row 3: "Grill": kitchen must be Y or blank - skipped',
      'Stations row 4: "Fry": min_people must be a whole number, 0 or more - skipped',
    ]);
  });

  test('shifts: rows added per station in order; an unknown station is warned and the row skipped', () => {
    const db = rosterDb();
    const report = importSettings(db, workbook({ Stations: STATIONS_CSV, Shifts: SHIFTS_CSV }));
    assert.deepStrictEqual(report.tabsRead, ['Stations', 'Shifts']);
    assert.strictEqual(report.shiftsAdded, 3);
    assert.deepStrictEqual(rowsOf(db, 'Grill'), [
      { name: 'Opener 9AM-8PM', kind: 'OPENER', min_people: 2, sort_order: 1 },
      { name: 'Closer 2PM-Close', kind: 'CLOSER', min_people: 1, sort_order: 2 },
    ]);
    assert.deepStrictEqual(rowsOf(db, 'Bar'), [{ name: 'Bar', kind: 'NONE', min_people: 1, sort_order: 1 }]);
    assert.ok(report.rosterUnresolved.includes('Shifts row 5: no station "Pastry" at RA - skipped'), report.rosterUnresolved.join('; '));
    assert.match(formatReport(report), /Shift rows: 3 added/);
  });

  test('shifts: a bad kind is skipped; a row name on two rows of one station is held', () => {
    const db = rosterDb();
    const report = importSettings(db, workbook({ Stations: STATIONS_CSV, Shifts: 'site_code,station,name,kind,min_people,sort_order\n'
      + 'RA,Grill,Late,night,,\nRA,Grill,Opener,,,\nRA,Grill,OPENER,,,\nRA,Bar,Opener,,,\n' }));
    assert.deepStrictEqual(rowsOf(db, 'Grill'), []);
    assert.deepStrictEqual(rowsOf(db, 'Bar').map(r => r.name), ['Opener'], 'another station may reuse the name');
    assert.deepStrictEqual(report.rosterDuplicates, ['Shifts: RA / Grill / Opener (rows 3, 4)']);
    assert.ok(report.rosterUnresolved.includes('Shifts row 2: "Late": kind must be opener, mid, closer or blank - skipped'));
  });

  test('stations and shifts: a second run changes nothing and logs nothing', () => {
    const db = rosterDb();
    const dir = workbook({ Stations: STATIONS_CSV, Shifts: SHIFTS_CSV });
    importSettings(db, dir);
    const logs = logCount(db);
    const again = importSettings(db, dir);
    assert.deepStrictEqual([again.stationsAdded, again.stationSheetsLinked, again.shiftsAdded], [0, 0, 0]);
    assert.deepStrictEqual(again.staffPageDiffs, []);
    assert.strictEqual(logCount(db), logs);
  });

  test('ADR-107: an existing station or row is compared, each difference listed, never written; nothing is removed', () => {
    const db = rosterDb();
    importSettings(db, workbook({ Stations: STATIONS_CSV, Shifts: SHIFTS_CSV }));
    const logs = logCount(db);
    const report = importSettings(db, workbook({
      Stations: 'site_code,name,sort_order,kitchen,sheets,min_people\nRA,GRILL,5,,COM-A:Commi,3\n',
      Shifts: 'site_code,station,name,kind,min_people,sort_order\nRA,Grill,opener 9am-8pm,mid,4,\n',
    }));
    assert.deepStrictEqual(report.staffPageDiffs, [
      'RA / Grill: sheet says kitchen blank, app has Y',
      'RA / Grill: sheet says sort_order 5, app has 1',
      'RA / Grill: sheet says min_people 3, app has 2',
      'RA / Grill: sheet lists COM-A:Commi, app does not link it',
      'RA / Grill: app links Landing, sheet does not list it',
      'RA / Grill / Opener 9AM-8PM: sheet says kind mid, app has opener',
      'RA / Grill / Opener 9AM-8PM: sheet says min_people 4, app has 2',
    ]);
    assert.strictEqual(logCount(db), logs, 'nothing written');
    assert.deepStrictEqual(stationList(db, 'RA')[0], { name: 'Grill', sort_order: 1, kitchen: 1, min_people: 2 });
    assert.deepStrictEqual(linksOf(db, 'Grill'), ['RA:Landing']);
    assert.strictEqual(rowsOf(db, 'Grill').length, 2, 'rows absent from the sheet stay');
    assert.match(formatReport(report), /Left as the app has them - change it on the Staff page \(7\)/);
  });

  test('stations and shifts: export then import changes nothing', () => {
    const db = rosterDb();
    importSettings(db, workbook({ Stations: STATIONS_CSV, Shifts: SHIFTS_CSV }));
    const out = path.join(tmpRoot, 'export-roster');
    const result = exportSettings(db, out);
    assert.strictEqual(result.stations, 4);
    assert.strictEqual(result.shifts, 3);
    assert.match(fs.readFileSync(path.join(out, 'Stations.csv'), 'utf8'), /RA,Commissary,2,,"COM-A:Commi, Landing",1/);
    assert.match(fs.readFileSync(path.join(out, 'Shifts.csv'), 'utf8'), /RA,Grill,Closer 2PM-Close,closer,1,2/);
    const logs = logCount(db);
    const again = importSettings(db, out);
    assert.deepStrictEqual([again.stationsAdded, again.stationSheetsLinked, again.shiftsAdded], [0, 0, 0]);
    assert.deepStrictEqual([again.staffPageDiffs, again.rosterDuplicates, again.rosterUnresolved], [[], [], []]);
    assert.strictEqual(logCount(db), logs);
  });

  // --- Staff (step roster-staff, ADR-096, ADR-107, ADR-131) ---

  const STAFF_CSV = 'name,main_station,sub_stations,access_stations,user_name,active,usual_break,also_works,covers_both\n'
    + 'Test Dana,RA:Commissary,"RA:Bar, RA:Grill",RA:Bar,ana cruz,1,1-2PM,RA:Grill:closer 2pm-close,RA:Grill\n'
    + 'Test Eli,RA:Bar,"RA:Grill, RA:Pastry",RA:Grill,,,,RA:Commissary,\n'
    + 'Test Fay,FC:Grill,RA:Grill,,Nobody,0,,RA:Bar,RA:Bar\n';
  const staffDb = () => {
    const db = rosterDb();
    importSettings(db, workbook({ Users: USERS_CSV, Stations: STATIONS_CSV, Shifts: SHIFTS_CSV }));
    return db;
  };
  const staffRow = (db, name) => db.prepare(`
    SELECT st.name, m.site_code || ':' || m.name AS main, st.usual_break, st.active, u.name AS login,
           a.name AS also, r.name AS also_row
      FROM staff st JOIN stations m ON m.id = st.main_station_id LEFT JOIN users u ON u.id = st.user_id
      LEFT JOIN stations a ON a.id = st.also_station_id LEFT JOIN station_shifts r ON r.id = st.also_shift_id
     WHERE st.name = ?`).get(name);
  const othersOf = (db, name) => db.prepare(`
    SELECT ss.kind, s.site_code || ':' || s.name AS station, ss.cover_order, ss.both
      FROM staff_stations ss JOIN staff st ON st.id = ss.staff_id JOIN stations s ON s.id = ss.station_id
     WHERE st.name = ? ORDER BY ss.kind DESC, s.sort_order`).all(name).map(r => ({ ...r }));
  const coversOf = (db, name) => db.prepare(`
    SELECT st.name FROM staff_stations ss JOIN staff st ON st.id = ss.staff_id JOIN stations s ON s.id = ss.station_id
     WHERE s.site_code = 'RA' AND s.name = ? AND ss.kind = 'SUB' ORDER BY ss.cover_order`).all(name).map(r => r.name);

  test('staff: new people added with everything the row says; covers follow the row order; an unknown station, row or login is warned and that field skipped', () => {
    const db = staffDb();
    const report = importSettings(db, workbook({ Staff: STAFF_CSV }));
    assert.deepStrictEqual(report.tabsRead, ['Staff']);
    assert.strictEqual(report.staffAdded, 3);
    assert.deepStrictEqual({ ...staffRow(db, 'Test Dana') },
      { name: 'Test Dana', main: 'RA:Commissary', usual_break: '1-2PM', active: 1, login: 'Ana Cruz', also: 'Grill', also_row: 'Closer 2PM-Close' });
    assert.deepStrictEqual(othersOf(db, 'Test Dana'), [
      { kind: 'SUB', station: 'RA:Grill', cover_order: 1, both: 1 },
      { kind: 'SUB', station: 'RA:Bar', cover_order: 1, both: 0 },
      { kind: 'ACCESS', station: 'RA:Bar', cover_order: null, both: 0 },
    ]);
    assert.deepStrictEqual({ ...staffRow(db, 'Test Eli') },
      { name: 'Test Eli', main: 'RA:Bar', usual_break: null, active: 1, login: null, also: 'Commissary', also_row: null });
    assert.deepStrictEqual({ ...staffRow(db, 'Test Fay') },
      { name: 'Test Fay', main: 'FC:Grill', usual_break: null, active: 0, login: null, also: null, also_row: null });
    assert.deepStrictEqual(coversOf(db, 'Grill'), ['Test Dana', 'Test Eli', 'Test Fay']);
    assert.deepStrictEqual(report.staffUnresolved, [
      'Staff row 3 "Test Eli": no station "RA:Pastry" - sub-station skipped',
      'Staff row 3 "Test Eli": RA:Grill is a kitchen station - standing access skipped',
      'Staff row 4 "Test Fay": covers_both "RA:Bar" is not one of the sub-stations - skipped',
      'Staff row 4 "Test Fay": no login "Nobody" - user_name skipped',
      'Staff row 4 "Test Fay": Bar has rows: pick the row for "Also works" - also_works skipped',
    ]);
    assert.match(formatReport(report), /Staff: 3 added/);
    assert.match(formatReport(report), /WARNING staff rows or fields skipped \(5\)/);
  });

  test('staff: a new cover goes after the station\'s existing covers; an unknown main station skips the row; a name on two rows is held', () => {
    const db = staffDb();
    importSettings(db, workbook({ Staff: STAFF_CSV }));
    const report = importSettings(db, workbook({ Staff: 'name,main_station,sub_stations\n'
      + 'Test Gus,RA:Bar,RA:Grill\nTest Hal,RA:Pastry,\nTest Ivy,RA:Bar,\ntest  ivy,RA:Bar,\nTest Jo,,\n' }));
    assert.strictEqual(report.staffAdded, 1);
    assert.deepStrictEqual(coversOf(db, 'Grill'), ['Test Dana', 'Test Eli', 'Test Fay', 'Test Gus']);
    assert.deepStrictEqual(report.staffDuplicates, ['Staff: Test Ivy (rows 4, 5)']);
    assert.deepStrictEqual(report.staffUnresolved, [
      'Staff row 3: "Test Hal": no station "RA:Pastry" - skipped',
      'Staff row 6: "Test Jo": needs a main_station - skipped',
    ]);
  });

  test('staff: a second run adds nothing and logs nothing', () => {
    const db = staffDb();
    const dir = workbook({ Staff: STAFF_CSV });
    importSettings(db, dir);
    const logs = logCount(db);
    const again = importSettings(db, dir);
    assert.strictEqual(again.staffAdded, 0);
    assert.strictEqual(logCount(db), logs);
  });

  test('staff (ADR-107, ADR-131): an existing person is compared - main station, covers, access, break, also works, covers_both, cover order - listed, never written', () => {
    const db = staffDb();
    importSettings(db, workbook({ Staff: STAFF_CSV }));
    const logs = logCount(db);
    const report = importSettings(db, workbook({ Staff: 'name,main_station,sub_stations,access_stations,user_name,active,usual_break,also_works,covers_both\n'
      + 'test eli,RA:Bar,RA:Grill,,,,,RA:Commissary,\n'
      + 'Test Dana,RA:Bar,RA:Grill,"RA:Bar, RA:Commissary",,1,2-3PM,RA:Commissary,\n' }));
    assert.deepStrictEqual(report.staffPageDiffs, [
      'Test Dana: sheet says main_station RA:Bar, app has RA:Commissary',
      'Test Dana: app has sub-station RA:Bar, sheet does not list it',
      'Test Dana: sheet lists standing access RA:Commissary, app does not have it',
      'Test Dana: sheet says covers_both leaves out RA:Grill, app has it ticked',
      'Test Dana: sheet says usual_break 2-3PM, app has 1-2PM',
      'Test Dana: sheet says also_works RA:Commissary, app has RA:Grill:Closer 2PM-Close',
      'Test Dana: sheet says user_name blank, app has Ana Cruz',
      'RA:Grill covers: sheet order Test Eli, Test Dana, app has Test Dana, Test Eli',
    ]);
    assert.strictEqual(report.staffAdded, 0);
    assert.strictEqual(logCount(db), logs, 'nothing written');
    assert.strictEqual(staffRow(db, 'Test Dana').main, 'RA:Commissary');
    assert.strictEqual(othersOf(db, 'Test Dana').length, 3, 'nothing removed');
    assert.deepStrictEqual(coversOf(db, 'Grill'), ['Test Dana', 'Test Eli', 'Test Fay']);
  });

  test('staff: export then import changes nothing, the rows in cover order', () => {
    const db = staffDb();
    importSettings(db, workbook({ Staff: STAFF_CSV }));
    const grill = db.prepare("SELECT id FROM stations WHERE site_code = 'RA' AND name = 'Grill'").get().id;
    const eli = db.prepare("SELECT id FROM staff WHERE name = 'Test Eli'").get().id;
    staffEngine.moveCover(db, grill, eli, 'up', { actor: 'Test Admin', source: 'MANUAL' });
    const out = path.join(tmpRoot, 'export-staff');
    const result = exportSettings(db, out);
    assert.strictEqual(result.staff, 3);
    const csv = fs.readFileSync(path.join(out, 'Staff.csv'), 'utf8');
    assert.match(csv, /Test Dana,RA:Commissary,"RA:Grill, RA:Bar",RA:Bar,Ana Cruz,1,1-2PM,RA:Grill:Closer 2PM-Close,RA:Grill/);
    assert.deepStrictEqual(csv.trim().split(/\r?\n/).slice(1).map(l => l.split(',')[0]), ['Test Eli', 'Test Dana', 'Test Fay'],
      'Grill\'s covers are Eli, Dana, Fay');
    const logs = logCount(db);
    const again = importSettings(db, out);
    assert.strictEqual(again.staffAdded, 0);
    assert.deepStrictEqual([again.staffPageDiffs, again.staffDuplicates, again.staffUnresolved], [[], [], []]);
    assert.strictEqual(logCount(db), logs);
  });

  // --- seed guard (real seed.js on a scratch file) ---

  test('seed: after the bootstrap user is renamed, a re-run still leaves exactly one super-admin', () => {
    const scratchDb = path.join(tmpRoot, 'seed.db');
    const runSeed = () => spawnSync(process.execPath, [path.join(__dirname, 'seed.js')], {
      cwd: path.join(__dirname, '..', '..'), env: { ...process.env, DB_PATH: scratchDb }, encoding: 'utf8',
    });
    const first = runSeed();
    assert.strictEqual(first.status, 0, first.stderr);
    let db = new DatabaseSync(scratchDb);
    try {
      assert.deepStrictEqual(superAdmins(db), ['superadmin']);
      db.prepare("UPDATE users SET name = 'Owner Person' WHERE name = 'superadmin'").run();
    } finally {
      db.close();
    }

    const second = runSeed();
    assert.strictEqual(second.status, 0, second.stderr);
    assert.match(second.stdout, /Users: 0 inserted/);
    db = new DatabaseSync(scratchDb);
    try {
      assert.deepStrictEqual(superAdmins(db), ['Owner Person']);
    } finally {
      db.close();
    }
  });

  // --- which database the command opens (ADR-081) ---

  const envFile = text => {
    const file = path.join(tmpRoot, `env${++dirCount}`);
    fs.writeFileSync(file, text);
    return file;
  };
  const fromEnvFile = path.join(tmpRoot, 'from-env-file.db');
  const fromEnvironment = path.join(tmpRoot, 'from-environment.db');

  test('importTarget: the environment wins over .env', () => {
    const t = importTarget({ env: { DB_PATH: fromEnvironment }, envFile: envFile(`DB_PATH=${fromEnvFile}\n`) });
    assert.deepStrictEqual(t, { value: fromEnvironment, dbPath: path.resolve(fromEnvironment), source: 'environment' });
  });

  test('importTarget: .env is used when the environment has no DB_PATH; other keys are ignored', () => {
    const t = importTarget({ env: {}, envFile: envFile(`PORT=4000\nDB_PATH=${fromEnvFile}\n`) });
    assert.deepStrictEqual(t, { value: fromEnvFile, dbPath: path.resolve(fromEnvFile), source: '.env' });
  });

  test('importTarget: an empty environment value falls through to .env', () => {
    const t = importTarget({ env: { DB_PATH: '' }, envFile: envFile(`DB_PATH=${fromEnvFile}\n`) });
    assert.strictEqual(t.source, '.env');
    assert.strictEqual(t.dbPath, path.resolve(fromEnvFile));
  });

  test('importTarget: neither, a .env without DB_PATH, an empty one, or no .env -> the live path, unset', () => {
    const unset = { value: null, dbPath: LIVE_DB_PATH, source: 'unset' };
    assert.deepStrictEqual(importTarget({ env: {}, envFile: envFile('') }), unset);
    assert.deepStrictEqual(importTarget({ env: {}, envFile: envFile('PORT=4000\n') }), unset);
    assert.deepStrictEqual(importTarget({ env: {}, envFile: envFile('DB_PATH=\n') }), unset);
    assert.deepStrictEqual(importTarget({ env: {}, envFile: path.join(tmpRoot, 'no-such.env') }), unset);
  });

  // DB_PATH is set in the child's environment, so the repo's own .env is never read.
  const runImport = (dbPath, dir) => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'import-settings.js'), dir], {
    cwd: path.join(__dirname, '..', '..'), env: { ...process.env, DB_PATH: dbPath }, encoding: 'utf8',
  });

  test('command: a DB_PATH that does not exist exits 1, names it, and creates nothing', () => {
    const missing = path.join(tmpRoot, 'missing.db');
    const r = runImport(missing, workbook({ Roles: ROLES_CSV }));
    assert.strictEqual(r.status, 1, r.stdout);
    assert.ok(r.stderr.includes(`${missing} does not exist - nothing done.`), r.stderr);
    assert.strictEqual(fs.existsSync(missing), false);
  });

  test('command: a seeded DB_PATH imports and says which file first', () => {
    const seeded = path.join(tmpRoot, 'import-command.db');
    const seed = spawnSync(process.execPath, [path.join(__dirname, 'seed.js')], {
      cwd: path.join(__dirname, '..', '..'), env: { ...process.env, DB_PATH: seeded }, encoding: 'utf8',
    });
    assert.strictEqual(seed.status, 0, seed.stderr);
    const r = runImport(seeded, workbook({ Roles: ROLES_CSV }));
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith(`Database: ${seeded} (DB_PATH from the environment)`), r.stdout);
  });
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

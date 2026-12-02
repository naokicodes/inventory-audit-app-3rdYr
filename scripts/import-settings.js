// Step import-identity: import the people workbook (identity tabs) into the
// database selected by DB_PATH (unset = the live inventory.db, as everywhere).
// Step import-settings-env (ADR-081): DB_PATH comes from the environment, else
// from the repo's .env (only that key is read), so the command opens the same
// file as the app. It prints which file and why, and refuses one that does
// not exist rather than creating it.
//
//   npm run import:settings -- <folder of tab CSVs>           import Roles / Users / Sheets / SideItems / Stations / Shifts .csv
//   npm run import:settings -- --export <empty folder>        write them from the database
//
// Step side-items (ADR-062) added the Sheets and SideItems tabs: the SIDE
// sheets each site has and the side-item catalog they list. Same rules
// (ADR-047): a duplicated row is held, names match by nameKey, one
// transaction per run, a second run changes nothing.
//
// Step roster-stations (ADR-096, ADR-107) added the Stations and Shifts tabs:
// each site's stations (with the sheets each opens, also at another site) and
// each station's shift rows. They add new stations, rows and links only; an
// existing station or row is the Staff page's - each difference is listed
// ("change it on the Staff page"), never written, and nothing is removed.
//
// Standalone and off the runtime path; not wired into the reseed yet. The
// logic below is exported for server/db/importSettings.test.js; the CLI at the
// bottom runs only when this file is executed directly.
//
// Reads Naoki's off-repo people workbook, exported as one CSV per tab (the
// file named after the tab, headers on the first row), and upserts the
// IDENTITY tabs only - Roles and Users (with each user's site_memberships) -
// into the tables users-roles and user-sites created. Catalog / par and
// Staff are later slices; their files are listed as skipped.
// Step roles-page (ADR-082): the Roles page owns roles. An existing role's
// flags and an existing person's base role are compared, never written; each
// difference is listed under "Left as the app has them". New roles and new
// people import as before.
//
// Every write is SELECT-then-INSERT/UPDATE by natural key (no sqlite-only
// ON CONFLICT), so a second run is a no-op and the script survives a MySQL
// move. A name on two rows is skipped entirely, names match case- and
// space-insensitively, and site_memberships is each user's full list
// (decisions 2026-11-12, ADR-047). Problems in the workbook are collected
// into a report and printed, never thrown.
//
// The CSV reader sits behind ONE adapter, loadTab(dir, name), so swapping in
// an .xlsx reader later (Q6 option A) touches only that function.
//

const fs = require('fs');
const path = require('path');
const util = require('util');
const { resolveDbPath } = require('../server/db/dbPath.js');
const { resolveSiteCode } = require('../server/db/siteAccess.js');
const { createSheetDefinition } = require('../server/engines/sheetDefinitions.js');
const sideItems = require('../server/engines/sideItems.js');
const stations = require('../server/engines/stations.js');
const { withTransaction } = require('../server/db/activityLog.js');
const { builtInLookAlike } = require('../server/db/permissions.js');

const SUPER_ADMIN_ROLE = 'super-admin';
const KNOWN_TABS = ['Roles', 'Users', 'Sheets', 'SideItems', 'Stations', 'Shifts'];
const SHEET_HEADERS = ['site', 'sheet', 'active'];
const SIDE_ITEM_HEADERS = ['site', 'sheet', 'item', 'main_unit', 'conversions', 'how_bought', 'cost'];
const STATION_HEADERS = ['site_code', 'name', 'sort_order', 'kitchen', 'sheets', 'min_people'];
const SHIFT_HEADERS = ['site_code', 'station', 'name', 'kind', 'min_people', 'sort_order'];
// Import writes are logged like Settings writes, as the script.
const IMPORT_CTX = { actor: 'import-settings', source: 'SYSTEM' };
const ROLE_FLAGS = ['can_enter_counts', 'can_finalize', 'can_admin', 'read_only'];
const ROLE_HEADERS = ['name', ...ROLE_FLAGS];
const USER_HEADERS = ['name', 'default_role', 'active', 'site_memberships'];

// --- CSV (option B: zero-dependency reader) ---

// Parses RFC 4180-style CSV: quoted fields may hold commas, newlines and ""
// escapes. Accepts CRLF or LF and strips a UTF-8 BOM (Excel writes one).
// Returns an array of rows, each an array of strings.
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  // Each row remembers its spreadsheet row number (non-enumerable), so the
  // report still points at the right row once blank lines are dropped.
  rows.forEach((r, i) => Object.defineProperty(r, 'sheetRow', { value: i + 1 }));
  // Blank lines (a trailing newline, an empty line between rows) carry nothing.
  return rows.filter(r => r.some(cell => cell.trim() !== ''));
}

// Writes one CSV field, quoting only when it has to.
function csvField(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers, rows) {
  const lines = [headers.map(csvField).join(',')];
  for (const r of rows) lines.push(headers.map(h => csvField(r[h])).join(','));
  return lines.join('\r\n') + '\r\n';
}

// THE reader adapter. Returns the tab's rows as objects keyed by the trimmed,
// lower-cased header, every value trimmed - or null when <dir>/<name>.csv does
// not exist (an absent tab is not an error: Roles is optional).
function loadTab(dir, name) {
  const file = path.join(dir, `${name}.csv`);
  if (!fs.existsSync(file)) return null;
  const [headerRow, ...dataRows] = parseCsv(fs.readFileSync(file, 'utf8'));
  if (!headerRow) return [];
  const headers = headerRow.map(h => h.trim().toLowerCase());
  return dataRows.map(cells => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (cells[i] ?? '').trim(); });
    Object.defineProperty(obj, 'sheetRow', { value: cells.sheetRow });
    return obj;
  });
}

// The CSV files in dir this slice does not read (Stations, Staff, ...).
function skippedTabs(dir) {
  return fs.readdirSync(dir)
    .filter(f => f.toLowerCase().endsWith('.csv'))
    .map(f => f.slice(0, -4))
    .filter(name => !KNOWN_TABS.includes(name))
    .sort();
}

// --- import ---

function newReport() {
  return {
    rolesInserted: 0,
    usersInserted: 0, usersUpdated: 0,
    membershipsAdded: 0, membershipsRemoved: 0,
    tabsRead: [], tabsSkipped: [],
    unknownRoles: [],       // "<user>: <role>"
    unresolvedSites: [],    // "<user>: <code>" (unknown, or in both site tables)
    duplicateNames: [],     // "<tab>: <name> (rows a, b)" - every such row skipped
    spellingUpdated: [],    // "<old> -> <new>"
    removalsSkipped: [],    // "<user>: ..." - an unresolved code blocked removals
    problems: [],           // anything else that made a row skip
    // ADR-082: the Roles page owns roles - differences the import left alone
    leftAsApp: [],          // "<role>: sheet says <flag> <v>, app has <v>", "<person>: sheet says <role>, app has <role>"
    // Sheets / SideItems (step side-items)
    sheetsAdded: 0, sheetsSwitched: 0,
    itemsAdded: 0, itemsUpdated: 0, linksAdded: 0, linksSwitchedOff: 0,
    sideDuplicates: [],     // "<tab>: <site> / <sheet> [/ <item>] (rows a, b)" - every such row held
    unitClashes: [],        // "<item>: main unit is <x>, row says <y> (row n)"
    sideUnresolved: [],     // unknown site / sheet, or bad values - row skipped
    fieldConflicts: [],     // "conflicting values: <item> <field>" - stored value kept (ADR-078)
    // Stations / Shifts (step roster-stations)
    stationsAdded: 0, stationSheetsLinked: 0, shiftsAdded: 0,
    staffPageDiffs: [],     // "<site> / <station> [/ <row>]: sheet says ..., app has ..." - never written (ADR-107)
    rosterDuplicates: [],   // "<tab>: <site> / <station> [/ <row>] (rows a, b)" - every such row held
    rosterUnresolved: [],   // unknown site / station / sheet, or bad values - row or link skipped
  };
}

// The one key every name lookup uses (decision 2026-11-12, ADR-047):
// lowercase, trimmed, runs of spaces collapsed to one. "Kim", " kim" and
// "KIM" are the same name.
function nameKey(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// The spreadsheet row a tab row came from (header = row 1).
function rowNumber(row, i) {
  return row.sheetRow ?? i + 2;
}

// 0 / 1 as text -> number; anything else -> null.
function parseBit(value) {
  return value === '0' ? 0 : value === '1' ? 1 : null;
}

// Counts the names first (Reading B, ADR-047): a name on more than one row is
// not imported at all - every row with it is skipped and reported once.
// Returns the set of duplicated keys.
function findDuplicates(rows, tab, report) {
  const linesByKey = new Map();
  rows.forEach((row, i) => {
    const key = nameKey(row.name);
    if (!key) return;
    if (!linesByKey.has(key)) linesByKey.set(key, []);
    linesByKey.get(key).push({ i, line: rowNumber(row, i) });
  });
  const duplicated = new Set();
  for (const [key, lines] of linesByKey) {
    if (lines.length < 2) continue;
    duplicated.add(key);
    report.duplicateNames.push(`${tab}: ${rows[lines[0].i].name} (rows ${lines.map(l => l.line).join(', ')})`);
  }
  return duplicated;
}

// Every row of table whose name has this key (0, 1, or - if the database
// already holds two spellings - more).
function byKey(stmt, key) {
  return stmt.all().filter(r => nameKey(r.name) === key);
}

function importRoles(db, rows, report) {
  const allRoles = db.prepare(`SELECT id, name, ${ROLE_FLAGS.join(', ')} FROM roles`);
  const insertRole = db.prepare(
    `INSERT INTO roles (name, ${ROLE_FLAGS.join(', ')}, active) VALUES (?, ?, ?, ?, ?, 1)`
  );
  const duplicated = findDuplicates(rows, 'Roles', report);

  rows.forEach((row, i) => {
    const name = row.name;
    const key = nameKey(name);
    const where = `Roles row ${rowNumber(row, i)}`;
    if (!key) { report.problems.push(`${where}: no name - skipped`); return; }
    if (duplicated.has(key)) return;

    // Super-admin is seeded and never lockable: the workbook cannot change it.
    if (key === SUPER_ADMIN_ROLE) {
      report.problems.push(`${where}: "${SUPER_ADMIN_ROLE}" flags are fixed (it can never be locked out) - row ignored`);
      return;
    }

    const flags = ROLE_FLAGS.map(f => parseBit(row[f]));
    const bad = ROLE_FLAGS.filter((f, k) => flags[k] === null);
    if (bad.length > 0) {
      report.problems.push(`${where} "${name}": ${bad.join(', ')} must be 0 or 1 - skipped`);
      return;
    }

    const matches = byKey(allRoles, key);
    if (matches.length > 1) {
      report.problems.push(`${where} "${name}": matches ${matches.length} existing roles (${matches.map(r => r.name).join(', ')}) - skipped`);
      return;
    }
    const existing = matches[0];
    // roles-guard rule 6: a new role whose letters and digits match a
    // built-in role's is not added. Existing roles still match by the key.
    const lookAlike = existing ? null : builtInLookAlike(name);
    if (lookAlike) {
      report.problems.push(`${where} "${name}": too close to the built-in role ${lookAlike} - skipped`);
      return;
    }
    if (!existing) {
      insertRole.run(name, ...flags);
      report.rolesInserted++;
    } else {
      // ADR-082: an existing role's flags are the Roles page's - compared,
      // never written. A role is never renamed: code looks roles up by name.
      ROLE_FLAGS.forEach((f, k) => {
        if (existing[f] !== flags[k]) {
          report.leftAsApp.push(`${existing.name}: sheet says ${f} ${flags[k]}, app has ${existing[f]}`);
        }
      });
    }
    // Roles absent from the sheet are never deleted.
  });
}

// site_memberships is the user's complete list (ADR-047): insert the codes
// that resolve and are missing, delete the user's other memberships. If any
// code does not resolve, insert the resolved ones and delete nothing. A blank
// cell means no sites.
function syncMemberships(db, userName, userId, cell, report) {
  const currentSites = db.prepare('SELECT site_code FROM user_sites WHERE user_id = ?');
  const insertMembership = db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)');
  const deleteMembership = db.prepare('DELETE FROM user_sites WHERE user_id = ? AND site_code = ?');
  const codes = [...new Set((cell || '').split(',').map(c => c.trim()).filter(Boolean))];
  const current = new Set(currentSites.all(userId).map(r => r.site_code));

  const unresolved = [];
  for (const code of codes) {
    let site;
    try {
      site = resolveSiteCode(db, code);
    } catch (err) {
      // Only the known collision (the code is in both restaurants and
      // commissaries) is a bad code; any other error rolls the import back.
      if (!/exists in both restaurants and commissaries/.test(err.message)) throw err;
      site = null;
    }
    if (site === null) {
      report.unresolvedSites.push(`${userName}: ${code}`);
      unresolved.push(code);
      continue;
    }
    if (!current.has(code)) {
      insertMembership.run(userId, code);
      report.membershipsAdded++;
    }
  }

  const listed = new Set(codes);
  const unlisted = [...current].filter(c => !listed.has(c)).sort();
  if (unresolved.length > 0) {
    const kept = unlisted.length > 0 ? ` (kept ${unlisted.join(', ')})` : '';
    report.removalsSkipped.push(`${userName}: ${unresolved.join(', ')} did not resolve - nothing removed${kept}`);
    return;
  }
  for (const code of unlisted) {
    deleteMembership.run(userId, code);
    report.membershipsRemoved++;
  }
}

function importUsers(db, rows, report) {
  const roleByName = db.prepare('SELECT id FROM roles WHERE name = ?');
  const allRoles = db.prepare('SELECT id, name FROM roles');
  const allUsers = db.prepare('SELECT id, name, default_role_id, active FROM users');
  const insertUser = db.prepare('INSERT INTO users (name, default_role_id, active) VALUES (?, ?, ?)');
  const updateActive = db.prepare('UPDATE users SET active = ? WHERE id = ?');
  const roleName = id => allRoles.all().find(r => r.id === id).name;
  const renameUser = db.prepare('UPDATE users SET name = ? WHERE id = ?');

  const superRole = roleByName.get(SUPER_ADMIN_ROLE);
  const superRoleId = superRole ? superRole.id : null;
  const superUsers = superRoleId === null ? []
    : db.prepare('SELECT id, name FROM users WHERE default_role_id = ? ORDER BY id').all(superRoleId);
  const superUser = superUsers.length === 1 ? superUsers[0] : null;

  const duplicated = findDuplicates(rows, 'Users', report);
  let superRowSeen = false;

  rows.forEach((row, i) => {
    const name = row.name;
    const key = nameKey(name);
    const where = `Users row ${rowNumber(row, i)}`;
    if (!key) { report.problems.push(`${where}: no name - skipped`); return; }
    if (duplicated.has(key)) return;

    const roles = byKey(allRoles, nameKey(row.default_role));
    const role = roles.length === 1 ? roles[0] : null;
    const sheetRole = row.default_role || '(blank)';
    // A role name the app does not know (or knows twice): it skips a new
    // person, but no longer an existing one (ADR-082).
    const roleUnusable = () => {
      if (roles.length === 0) report.unknownRoles.push(`${name}: ${sheetRole}`);
      else report.problems.push(`${where} "${name}": role "${row.default_role}" matches ${roles.length} roles (${roles.map(r => r.name).join(', ')}) - skipped`);
    };
    const parseActive = () => {
      const value = parseBit(row.active);
      if (value === null) report.problems.push(`${where} "${name}": active must be 0 or 1 - skipped`);
      return value;
    };

    let userId;
    if (role && role.id === superRoleId) {
      const active = parseActive();
      if (active === null) return;
      // #22: the workbook's super-admin row renames the ONE seeded
      // super-admin; it never inserts a second one.
      if (superRowSeen) {
        report.problems.push(`${where} "${name}": a second super-admin row - only one super-admin exists, skipped`);
        return;
      }
      superRowSeen = true;
      if (!superUser) {
        report.problems.push(`${where} "${name}": expected exactly one super-admin user in the database, found ${superUsers.length} - skipped (run the seed first)`);
        return;
      }
      if (active === 0) {
        report.problems.push(`${where} "${name}": the super-admin is never deactivated - active ignored`);
      }
      if (superUser.name !== name) {
        const clash = byKey(allUsers, key).filter(u => u.id !== superUser.id);
        if (clash.length > 0) {
          report.problems.push(`${where} "${name}": that name already belongs to another user - super-admin not renamed`);
          return;
        }
        renameUser.run(name, superUser.id);
        if (nameKey(superUser.name) === key) report.spellingUpdated.push(`${superUser.name} -> ${name}`);
        else report.usersUpdated++;
        superUser.name = name;
      }
      userId = superUser.id;
    } else {
      const matches = byKey(allUsers, key);
      if (matches.length > 1) {
        report.problems.push(`${where} "${name}": matches ${matches.length} existing users (${matches.map(u => u.name).join(', ')}) - skipped`);
        return;
      }
      const existing = matches[0];
      const isSuperPerson = existing && existing.default_role_id === superRoleId;
      // The super-admin row rule is unchanged: its person keeps the old checks.
      if ((!existing || isSuperPerson) && !role) { roleUnusable(); return; }
      const active = parseActive();
      if (active === null) return;
      if (isSuperPerson) {
        // Changing the super-admin's role here would leave none.
        report.problems.push(`${where} "${name}": is the super-admin - its role cannot change to ${row.default_role}, skipped`);
        return;
      }
      if (!existing) {
        userId = insertUser.run(name, role.id, active).lastInsertRowid;
        report.usersInserted++;
      } else {
        userId = existing.id;
        if (existing.name !== name) {
          // Found by the key, spelled differently: the sheet's spelling wins
          // (login keys on user_id, not the name).
          renameUser.run(name, existing.id);
          report.spellingUpdated.push(`${existing.name} -> ${name}`);
        }
        // ADR-082: an existing person's base role is the Roles page's -
        // compared, never written. Their active and sites still apply.
        if (roles.length === 0) {
          report.leftAsApp.push(`${name}: sheet says ${sheetRole} - no such role`);
        } else if (roles.length > 1) {
          report.leftAsApp.push(`${name}: sheet says ${row.default_role}, app has ${roleName(existing.default_role_id)}`);
          report.problems.push(`${where} "${name}": role "${row.default_role}" matches ${roles.length} roles (${roles.map(r => r.name).join(', ')}) - role left as the app has it`);
        } else if (role.id !== existing.default_role_id) {
          report.leftAsApp.push(`${name}: sheet says ${row.default_role}, app has ${roleName(existing.default_role_id)}`);
        }
        if (existing.active !== active) {
          updateActive.run(active, existing.id);
          report.usersUpdated++;
        }
      }
    }

    syncMemberships(db, name, userId, row.site_memberships, report);
  });
}

// --- Sheets / SideItems (step side-items, ADR-062) ---

// The site a code names, or null (unknown, or in both site tables).
function siteOf(db, code) {
  try {
    return resolveSiteCode(db, code);
  } catch (err) {
    if (!/exists in both restaurants and commissaries/.test(err.message)) throw err;
    return null;
  }
}

// The site's sheet whose name has this key (any engine), or null.
function sheetAt(db, siteCode, name) {
  const key = nameKey(name);
  return db.prepare('SELECT * FROM sheet_definitions WHERE site_code = ?').all(siteCode)
    .find(s => nameKey(s.category) === key) || null;
}

// ADR-047 for the side tabs: a key (keyOf; null = row has no key) on more
// than one row is held - every such row skipped - and reported once.
function heldKeys(rows, tab, keyOf, label, list) {
  const lines = new Map();
  rows.forEach((row, i) => {
    const key = keyOf(row);
    if (key === null) return;
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push({ i, line: rowNumber(row, i) });
  });
  const held = new Set();
  for (const [key, ls] of lines) {
    if (ls.length < 2) continue;
    held.add(key);
    list.push(`${tab}: ${label(rows[ls[0].i])} (rows ${ls.map(l => l.line).join(', ')})`);
  }
  return held;
}

// Sheets.csv: site, sheet, active. Adds a SIDE sheet or switches an existing
// SIDE one on or off. A blank active means on.
function importSheets(db, rows, report) {
  const keyOf = r => (r.site && nameKey(r.sheet) ? `${r.site}\u0000${nameKey(r.sheet)}` : null);
  const held = heldKeys(rows, 'Sheets', keyOf, r => `${r.site} / ${r.sheet}`, report.sideDuplicates);
  const switchSheet = db.prepare('UPDATE sheet_definitions SET active = ? WHERE id = ?');
  rows.forEach((row, i) => {
    const skip = msg => report.sideUnresolved.push(`Sheets row ${rowNumber(row, i)}: ${msg} - skipped`);
    if (keyOf(row) === null) return skip('needs a site and a sheet');
    if (held.has(keyOf(row))) return;
    if (!siteOf(db, row.site)) return skip(`site "${row.site}" not found`);
    const active = row.active === '' || row.active === undefined ? 1 : parseBit(row.active);
    if (active === null) return skip(`"${row.sheet}": active must be 0, 1 or blank`);
    const existing = sheetAt(db, row.site, row.sheet);
    if (!existing) {
      createSheetDefinition(db, { siteCode: row.site, category: row.sheet, engineType: 'SIDE', active });
      report.sheetsAdded++;
    } else if (existing.engine_type !== 'SIDE') {
      skip(`"${existing.category}" at ${row.site} is a meat sheet`);
    } else if (existing.active !== active) {
      switchSheet.run(active, existing.id);
      report.sheetsSwitched++;
    }
  });
}

// "sack=25; tray=30" -> [['sack', 25], ['tray', 30]]; throws on a bad pair.
function parseConversions(cell, mainUnit) {
  return String(cell || '').split(';').map(p => p.trim()).filter(Boolean).map(p => {
    const m = p.match(/^([^=]+)=(.+)$/);
    const unit = m ? sideItems.normUnit(m[1]) : '';
    const n = m ? Number(m[2].trim()) : NaN;
    if (!unit || !Number.isFinite(n) || n <= 0) throw new Error(`conversion "${p}" must look like sack=25`);
    if (unit === mainUnit) throw new Error(`conversion "${p}" is the main unit`);
    return [unit, n];
  });
}

// SideItems.csv: site, sheet, item, main_unit, conversions, how_bought, cost.
// An item is created once. Its own fields must agree across its rows; a blank
// cell has no opinion. Two different non-blank values: that field keeps its
// stored value and the report lists the conflict - the import never picks a
// winner (ADR-078). Conversions are added or changed, never removed (ADR-079).
// A sheet named here gets exactly its listed items on, in order; its other
// links are switched off. A skipped row's item keeps its link as it is.
function importSideItems(db, rows, report) {
  const keyOf = r => (r.site && nameKey(r.sheet) && nameKey(r.item)
    ? [r.site, nameKey(r.sheet), nameKey(r.item)].join('\u0000') : null);
  const held = heldKeys(rows, 'SideItems', keyOf, r => `${r.site} / ${r.sheet} / ${r.item}`, report.sideDuplicates);
  const named = new Map(); // sheet id -> item keys any row names on it
  const good = [];
  rows.forEach((row, i) => {
    const line = rowNumber(row, i);
    const skip = msg => report.sideUnresolved.push(`SideItems row ${line}: ${msg} - skipped`);
    if (keyOf(row) === null) return skip('needs a site, a sheet and an item');
    if (!siteOf(db, row.site)) return skip(`site "${row.site}" not found`);
    const sheet = sheetAt(db, row.site, row.sheet);
    if (!sheet) return skip(`no sheet "${row.sheet}" at ${row.site} (add it in the Sheets tab)`);
    if (sheet.engine_type !== 'SIDE') return skip(`"${sheet.category}" at ${row.site} is a meat sheet`);
    if (!named.has(sheet.id)) named.set(sheet.id, new Set());
    named.get(sheet.id).add(nameKey(row.item));
    if (held.has(keyOf(row))) return;
    const mainUnit = sideItems.normUnit(row.main_unit);
    if (!mainUnit) return skip(`"${row.item}" needs a main unit`);
    try {
      good.push({
        line, sheetId: sheet.id, key: nameKey(row.item), name: row.item, mainUnit,
        conversions: parseConversions(row.conversions, mainUnit),
        how_bought: sideItems.parseHowBought(row.how_bought),
        cost: sideItems.parseCost(row.cost),
      });
    } catch (err) {
      skip(`"${row.item}": ${err.message}`);
    }
  });

  // Items, once each, from their rows.
  const groups = new Map();
  for (const g of good) {
    if (!groups.has(g.key)) groups.set(g.key, []);
    groups.get(g.key).push(g);
  }
  for (const list of groups.values()) {
    const existing = sideItems.findItemByName(db, list[0].name);
    const name = existing ? existing.name : list[0].name;
    const conflict = field => report.fieldConflicts.push(`conflicting values: ${name} ${field}`);
    // The one value the rows agree on; null = every row blank (no opinion);
    // undefined = a conflict (reported, the stored value stays).
    const agreed = (values, field) => {
      const distinct = [...new Set(values.filter(v => v !== null))];
      if (distinct.length > 1) { conflict(field); return undefined; }
      return distinct.length ? distinct[0] : null;
    };
    let mainUnit;
    if (existing) {
      mainUnit = existing.main_unit;
    } else {
      mainUnit = agreed(list.map(g => g.mainUnit), 'main_unit');
      if (mainUnit === undefined) continue; // nothing stored to keep: the item is not added
    }
    const ok = list.filter(g => {
      if (g.mainUnit === mainUnit) return true;
      report.unitClashes.push(`${name}: main unit is ${mainUnit}, row ${g.line} says ${g.mainUnit} - row skipped (use a second item)`);
      return false;
    });
    if (ok.length === 0) continue;
    const fields = {};
    const howBought = agreed(ok.map(g => g.how_bought), 'how_bought');
    if (howBought !== null && howBought !== undefined) fields.how_bought = howBought;
    const cost = agreed(ok.map(g => g.cost), 'cost');
    if (cost !== null && cost !== undefined) fields.cost_per_unit = cost;
    let id, changed = false;
    if (existing) {
      id = existing.id;
      changed = sideItems.updateItem(db, id, fields, IMPORT_CTX).changed;
    } else {
      id = sideItems.createItem(db, { name: ok[0].name, main_unit: mainUnit, ...fields }, IMPORT_CTX).id;
      report.itemsAdded++;
    }
    const factors = new Map(); // unit -> factors its rows give
    for (const [unit, n] of ok.flatMap(g => g.conversions)) {
      if (!factors.has(unit)) factors.set(unit, []);
      factors.get(unit).push(n);
    }
    for (const [unit, ns] of factors) {
      const n = agreed(ns, `conversion ${unit}`);
      if (n !== undefined) changed = sideItems.setUnit(db, id, unit, n, IMPORT_CTX) || changed;
    }
    if (existing && changed) report.itemsUpdated++;
    for (const g of ok) g.itemId = id;
  }

  // Links: each named sheet's listed items on, in row order; the rest off.
  const linkOf = db.prepare('SELECT active FROM side_item_sheets WHERE sheet_id = ? AND side_item_id = ?');
  const activeLinks = db.prepare(
    'SELECT l.side_item_id, i.name FROM side_item_sheets l JOIN side_items i ON i.id = l.side_item_id WHERE l.sheet_id = ? AND l.active = 1'
  );
  for (const [sheetId, keys] of named) {
    good.filter(g => g.sheetId === sheetId && g.itemId).forEach((g, pos) => {
      const had = linkOf.get(sheetId, g.itemId);
      sideItems.setLink(db, sheetId, g.itemId, { sort_order: pos, active: 1 }, IMPORT_CTX);
      if (!had || had.active === 0) report.linksAdded++;
    });
    for (const link of activeLinks.all(sheetId)) {
      if (keys.has(nameKey(link.name))) continue;
      sideItems.setLink(db, sheetId, link.side_item_id, { active: 0 }, IMPORT_CTX);
      report.linksSwitchedOff++;
    }
  }
}

// --- Stations / Shifts (step roster-stations, ADR-096, ADR-107) ---

// 'Y' -> 1, blank -> 0, anything else -> null.
function parseYes(value) {
  const t = String(value ?? '').trim().toLowerCase();
  return t === '' ? 0 : t === 'y' ? 1 : null;
}

// Blank -> '' (no opinion), a whole number -> it, anything else -> null.
// `negative` allows a minus sign (an order may be below 0; a minimum may not).
function wholeOrBlank(value, { negative = false } = {}) {
  const t = String(value ?? '').trim();
  if (t === '') return '';
  return (negative ? /^-?\d+$/ : /^\d+$/).test(t) ? Number(t) : null;
}

// The site's station whose name has this key, or null.
function stationAt(db, siteCode, name) {
  const key = nameKey(name);
  return db.prepare('SELECT * FROM stations WHERE site_code = ?').all(siteCode)
    .find(s => nameKey(s.name) === key) || null;
}

// "Landing, COM-A:Commi" -> [{ site, sheet, text }]: a sheet at the station's
// site, or site:sheet when the part before the colon is a known site.
function parseStationSheets(db, cell, siteCode) {
  return String(cell || '').split(',').map(p => p.trim()).filter(Boolean).map(text => {
    const at = text.indexOf(':');
    const prefix = at > 0 ? text.slice(0, at).trim() : '';
    if (prefix && siteOf(db, prefix)) return { site: prefix, sheet: text.slice(at + 1).trim(), text };
    return { site: siteCode, sheet: text, text };
  });
}

// How a linked sheet is written in the sheets cell of a station at siteCode.
const sheetLabel = (sheet, siteCode) => (sheet.site_code === siteCode ? sheet.category : `${sheet.site_code}:${sheet.category}`);

// Stations.csv: site_code, name, sort_order, kitchen (Y or blank), sheets,
// min_people. A new station is added with its sheets linked; an unknown sheet
// is warned and its link skipped, not the station. An existing station is
// compared and each difference listed, never written (ADR-107).
function importStations(db, rows, report) {
  const keyOf = r => (r.site_code && nameKey(r.name) ? `${r.site_code}\u0000${nameKey(r.name)}` : null);
  const held = heldKeys(rows, 'Stations', keyOf, r => `${r.site_code} / ${r.name}`, report.rosterDuplicates);
  rows.forEach((row, i) => {
    const where = `Stations row ${rowNumber(row, i)}`;
    const skip = msg => report.rosterUnresolved.push(`${where}: ${msg} - skipped`);
    if (keyOf(row) === null) return skip('needs a site_code and a name');
    if (held.has(keyOf(row))) return;
    if (!siteOf(db, row.site_code)) return skip(`site "${row.site_code}" not found`);
    const kitchen = parseYes(row.kitchen);
    if (kitchen === null) return skip(`"${row.name}": kitchen must be Y or blank`);
    const order = wholeOrBlank(row.sort_order, { negative: true });
    if (order === null) return skip(`"${row.name}": sort_order must be a whole number`);
    const min = wholeOrBlank(row.min_people);
    if (min === null) return skip(`"${row.name}": min_people must be a whole number, 0 or more`);
    const links = parseStationSheets(db, row.sheets, row.site_code).map(l => ({ ...l, found: sheetAt(db, l.site, l.sheet) }));
    for (const l of links) {
      if (!l.found) report.rosterUnresolved.push(`${where} "${row.name}": no sheet "${l.text}" - link skipped`);
    }

    const existing = stationAt(db, row.site_code, row.name);
    if (!existing) {
      let station;
      try {
        station = stations.createStation(db, { site_code: row.site_code, name: row.name, sort_order: order, kitchen, min_people: min }, IMPORT_CTX);
      } catch (err) {
        if (!err.status) throw err;
        return skip(`"${row.name}": ${err.message}`);
      }
      report.stationsAdded++;
      for (const l of links) {
        if (l.found && stations.linkSheet(db, station.id, l.found.id, IMPORT_CTX).changed) report.stationSheetsLinked++;
      }
      return;
    }
    const diff = text => report.staffPageDiffs.push(`${existing.site_code} / ${existing.name}: ${text}`);
    const yes = v => (v ? 'Y' : 'blank');
    if (kitchen !== existing.kitchen) diff(`sheet says kitchen ${yes(kitchen)}, app has ${yes(existing.kitchen)}`);
    if (order !== '' && order !== existing.sort_order) diff(`sheet says sort_order ${order}, app has ${existing.sort_order}`);
    if (min !== '' && min !== existing.min_people) diff(`sheet says min_people ${min}, app has ${existing.min_people}`);
    const linked = stations.sheetsForStation(db, existing.id);
    const listed = links.filter(l => l.found).map(l => l.found);
    for (const sheet of listed) {
      if (!linked.some(s => s.id === sheet.id)) diff(`sheet lists ${sheetLabel(sheet, existing.site_code)}, app does not link it`);
    }
    for (const sheet of linked) {
      if (!listed.some(s => s.id === sheet.id)) diff(`app links ${sheetLabel(sheet, existing.site_code)}, sheet does not list it`);
    }
  });
}

// Shifts.csv: site_code, station, name, kind (opener / mid / closer / blank
// = none), min_people, sort_order. A new row is added; an unknown station is
// warned and the row skipped. An existing row is compared, never written.
function importShifts(db, rows, report) {
  const keyOf = r => (r.site_code && nameKey(r.station) && nameKey(r.name)
    ? [r.site_code, nameKey(r.station), nameKey(r.name)].join('\u0000') : null);
  const held = heldKeys(rows, 'Shifts', keyOf, r => `${r.site_code} / ${r.station} / ${r.name}`, report.rosterDuplicates);
  rows.forEach((row, i) => {
    const where = `Shifts row ${rowNumber(row, i)}`;
    const skip = msg => report.rosterUnresolved.push(`${where}: ${msg} - skipped`);
    if (keyOf(row) === null) return skip('needs a site_code, a station and a name');
    if (held.has(keyOf(row))) return;
    if (!siteOf(db, row.site_code)) return skip(`site "${row.site_code}" not found`);
    const station = stationAt(db, row.site_code, row.station);
    if (!station) return skip(`no station "${row.station}" at ${row.site_code}`);
    const kind = String(row.kind ?? '').trim() === '' ? 'NONE' : String(row.kind).trim().toUpperCase();
    if (!stations.KINDS.includes(kind)) {
      return skip(`"${row.name}": kind must be opener, mid, closer or blank`);
    }
    const min = wholeOrBlank(row.min_people);
    if (min === null) return skip(`"${row.name}": min_people must be a whole number, 0 or more`);
    const order = wholeOrBlank(row.sort_order, { negative: true });
    if (order === null) return skip(`"${row.name}": sort_order must be a whole number`);

    const key = nameKey(row.name);
    const existing = stations.listShifts(db, station.id, { activeOnly: false }).find(s => nameKey(s.name) === key);
    if (!existing) {
      try {
        stations.createShift(db, station.id, { name: row.name, kind, min_people: min, sort_order: order }, IMPORT_CTX);
      } catch (err) {
        if (!err.status) throw err;
        return skip(`"${row.name}": ${err.message}`);
      }
      report.shiftsAdded++;
      return;
    }
    const diff = text => report.staffPageDiffs.push(`${station.site_code} / ${station.name} / ${existing.name}: ${text}`);
    const kindText = k => (k === 'NONE' ? 'blank' : k.toLowerCase());
    if (kind !== existing.kind) diff(`sheet says kind ${kindText(kind)}, app has ${kindText(existing.kind)}`);
    if (min !== '' && min !== existing.min_people) diff(`sheet says min_people ${min}, app has ${existing.min_people}`);
    if (order !== '' && order !== existing.sort_order) diff(`sheet says sort_order ${order}, app has ${existing.sort_order}`);
  });
}

// Imports every known tab found in dir, in one transaction. Returns the
// report; never throws for workbook content (a database error still throws,
// after rolling back).
function importSettings(db, dir) {
  const report = newReport();
  report.tabsSkipped = skippedTabs(dir);
  const roles = loadTab(dir, 'Roles');
  const users = loadTab(dir, 'Users');
  const sheets = loadTab(dir, 'Sheets');
  const items = loadTab(dir, 'SideItems');
  const stationRows = loadTab(dir, 'Stations');
  const shiftRows = loadTab(dir, 'Shifts');

  // withTransaction (not a bare BEGIN), so the station engine's own
  // transactions nest inside this one.
  withTransaction(db, () => {
    // Roles first, so a user row can name a role the same workbook adds.
    if (roles) { importRoles(db, roles, report); report.tabsRead.push('Roles'); }
    if (users) { importUsers(db, users, report); report.tabsRead.push('Users'); }
    // Sheets before SideItems, so an item row can name a sheet the same workbook adds.
    if (sheets) { importSheets(db, sheets, report); report.tabsRead.push('Sheets'); }
    if (items) { importSideItems(db, items, report); report.tabsRead.push('SideItems'); }
    // Stations before Shifts, so a row can name a station the same workbook adds.
    if (stationRows) { importStations(db, stationRows, report); report.tabsRead.push('Stations'); }
    if (shiftRows) { importShifts(db, shiftRows, report); report.tabsRead.push('Shifts'); }
  });
  return report;
}

function formatReport(report) {
  const lines = [
    `Tabs read: ${report.tabsRead.join(', ') || `(none - no ${KNOWN_TABS.map(t => `${t}.csv`).join(', ')} found)`}`,
    `Tabs skipped (not part of this slice): ${report.tabsSkipped.join(', ') || '(none)'}`,
    `Roles: ${report.rolesInserted} inserted`,
    `Users: ${report.usersInserted} inserted, ${report.usersUpdated} updated`,
    `Site memberships: ${report.membershipsAdded} added, ${report.membershipsRemoved} removed`,
    `Side sheets: ${report.sheetsAdded} added, ${report.sheetsSwitched} switched on or off`,
    `Side items: ${report.itemsAdded} added, ${report.itemsUpdated} updated`,
    `Side sheet items: ${report.linksAdded} added or switched on, ${report.linksSwitchedOff} switched off`,
    `Stations: ${report.stationsAdded} added, ${report.stationSheetsLinked} sheet links added`,
    `Shift rows: ${report.shiftsAdded} added`,
  ];
  const section = (title, items) => {
    if (items.length === 0) return;
    lines.push('', `${title} (${items.length}):`, ...items.map(s => `  - ${s}`));
  };
  section('Left as the app has them - change these on the Roles page', report.leftAsApp);
  section('Spelling updated (matched an existing user)', report.spellingUpdated);
  section('WARNING unknown role names - user skipped', report.unknownRoles);
  section('WARNING unresolved site codes - membership skipped', report.unresolvedSites);
  section('WARNING memberships removals skipped (unresolved code)', report.removalsSkipped);
  section('WARNING duplicate names - all rows skipped, fix the sheet', report.duplicateNames);
  section('WARNING other rows skipped or adjusted', report.problems);
  section('WARNING side rows on more than one row - all held, fix the sheet', report.sideDuplicates);
  section('WARNING side items with a different main unit - row skipped', report.unitClashes);
  section('WARNING side rows skipped', report.sideUnresolved);
  section('WARNING side item rows disagree - stored value kept (left blank on a new item), fix the sheet', report.fieldConflicts);
  section('Left as the app has them - change it on the Staff page', report.staffPageDiffs);
  section('WARNING stations or rows on more than one row - all held, fix the sheet', report.rosterDuplicates);
  section('WARNING station rows or sheet links skipped', report.rosterUnresolved);
  return lines.join('\n');
}

// --- export (round trip: export -> edit -> import) ---

// Writes Roles.csv, Users.csv, Sheets.csv, SideItems.csv, Stations.csv and
// Shifts.csv in the template
// shape into dir. Refuses to overwrite an existing file, so an export never
// clobbers an edited workbook. Fake "Test ..." accounts (ADR-039) are not
// workbook people and are left out. SideItems carries only the items each
// sheet has switched on, cost included (the export runs on the owner's PC).
// Stations and Shifts carry the stations and rows that are on, with every
// sheet each station opens (step roster-stations).
// Returns { roles, users, sheets, sideItems, stations, shifts, files } or { refused }.
function exportSettings(db, dir) {
  const files = KNOWN_TABS.map(t => path.join(dir, `${t}.csv`));
  const existing = files.filter(f => fs.existsSync(f));
  if (existing.length > 0) {
    return { refused: `export refused: ${existing.join(', ')} already exist(s). Export into an empty folder.` };
  }
  const roles = db.prepare(`SELECT name, ${ROLE_FLAGS.join(', ')} FROM roles ORDER BY id`).all();
  const users = db.prepare(
    `SELECT u.id, u.name, r.name AS default_role, u.active
       FROM users u JOIN roles r ON r.id = u.default_role_id
      WHERE u.name NOT LIKE 'Test %'
      ORDER BY u.id`
  ).all();
  const sitesOf = db.prepare('SELECT site_code FROM user_sites WHERE user_id = ? ORDER BY site_code');
  const userRows = users.map(u => ({
    ...u,
    site_memberships: sitesOf.all(u.id).map(r => r.site_code).join(', '),
  }));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(files[0], toCsv(ROLE_HEADERS, roles));
  fs.writeFileSync(files[1], toCsv(USER_HEADERS, userRows));

  const sheets = db.prepare(
    "SELECT site_code AS site, category AS sheet, active FROM sheet_definitions WHERE engine_type = 'SIDE' ORDER BY site_code, category"
  ).all();
  const unitsOf = db.prepare('SELECT unit, per_main FROM side_item_units WHERE side_item_id = ? ORDER BY unit');
  const sideRows = db.prepare(`
    SELECT d.site_code AS site, d.category AS sheet, i.id, i.name AS item, i.main_unit, i.how_bought, i.cost_per_unit
      FROM side_item_sheets l
      JOIN sheet_definitions d ON d.id = l.sheet_id
      JOIN side_items i ON i.id = l.side_item_id
     WHERE l.active = 1
     ORDER BY d.site_code, d.category, l.sort_order, i.name`).all().map(r => ({
    ...r,
    conversions: unitsOf.all(r.id).map(u => `${u.unit}=${u.per_main}`).join('; '),
    how_bought: (r.how_bought || '').toLowerCase(),
    cost: r.cost_per_unit,
  }));
  fs.writeFileSync(files[2], toCsv(SHEET_HEADERS, sheets));
  fs.writeFileSync(files[3], toCsv(SIDE_ITEM_HEADERS, sideRows));

  const stationRows = db.prepare('SELECT * FROM stations WHERE active = 1 ORDER BY site_code, sort_order, id').all().map(s => ({
    site_code: s.site_code,
    name: s.name,
    sort_order: s.sort_order,
    kitchen: s.kitchen ? 'Y' : '',
    sheets: stations.sheetsForStation(db, s.id).map(d => sheetLabel(d, s.site_code)).join(', '),
    min_people: s.min_people,
  }));
  const shiftRows = db.prepare(`
    SELECT s.site_code, s.name AS station, r.name, r.kind, r.min_people, r.sort_order
      FROM station_shifts r JOIN stations s ON s.id = r.station_id
     WHERE r.active = 1 AND s.active = 1
     ORDER BY s.site_code, s.sort_order, s.id, r.sort_order, r.id`).all().map(r => ({
    ...r,
    kind: r.kind === 'NONE' ? '' : r.kind.toLowerCase(),
  }));
  fs.writeFileSync(files[4], toCsv(STATION_HEADERS, stationRows));
  fs.writeFileSync(files[5], toCsv(SHIFT_HEADERS, shiftRows));
  return {
    roles: roles.length, users: userRows.length, sheets: sheets.length, sideItems: sideRows.length,
    stations: stationRows.length, shifts: shiftRows.length, files,
  };
}

// --- which database (ADR-081) ---

const REPO_ENV_FILE = path.join(__dirname, '..', '.env');

// Which DB_PATH this run uses and where it came from: the environment, else
// the .env file's DB_PATH (no other key is read, nothing reaches process.env),
// else unset. An empty value counts as not set. dbPath is the server's own
// resolution; '' (never undefined) so resolveDbPath does not read process.env.
function importTarget({ env = process.env, envFile = REPO_ENV_FILE } = {}) {
  let value = null;
  let source = 'unset';
  if (env.DB_PATH) {
    value = env.DB_PATH;
    source = 'environment';
  } else if (fs.existsSync(envFile)) {
    const fromFile = util.parseEnv(fs.readFileSync(envFile, 'utf8')).DB_PATH;
    if (fromFile) {
      value = fromFile;
      source = '.env';
    }
  }
  return { value, dbPath: resolveDbPath(value || ''), source };
}

const SOURCE_LABELS = {
  environment: 'DB_PATH from the environment',
  '.env': 'DB_PATH from .env',
  unset: 'DB_PATH not set: the live inventory.db',
};

module.exports = {
  importTarget,
  parseCsv, loadTab, skippedTabs,
  importSettings, formatReport, exportSettings,
  ROLE_HEADERS, USER_HEADERS, SHEET_HEADERS, SIDE_ITEM_HEADERS, STATION_HEADERS, SHIFT_HEADERS,
};

// --- CLI ---

function main(argv) {
  const exportMode = argv[0] === '--export';
  const dirArg = exportMode ? argv[1] : argv[0];
  if (!dirArg) {
    console.error('Usage: node scripts/import-settings.js <folder of tab CSVs>');
    console.error('       node scripts/import-settings.js --export <empty folder>');
    process.exit(1);
  }
  const dir = path.resolve(dirArg);

  // Checked BEFORE connection.js is required, so a bad path never opens (or
  // migrates) the database.
  if (!exportMode && !(fs.existsSync(dir) && fs.statSync(dir).isDirectory())) {
    console.error(`import-settings: ${dir} is not a folder. Export each workbook tab as <TabName>.csv into one folder.`);
    process.exit(1);
  }

  // Also before connection.js: it must open the file named here, and a
  // missing file is refused instead of created.
  const target = importTarget();
  if (target.source === '.env') process.env.DB_PATH = target.value;
  console.log(`Database: ${target.dbPath} (${SOURCE_LABELS[target.source]})`);
  if (!fs.existsSync(target.dbPath)) {
    console.error(`import-settings: ${target.dbPath} does not exist - nothing done. Start the app once so it creates its database, or check DB_PATH (.env or the environment).`);
    process.exit(1);
  }

  const db = require('../server/db/connection.js');

  if (exportMode) {
    const result = exportSettings(db, dir);
    if (result.refused) {
      console.error(result.refused);
      process.exit(1);
    }
    console.log(`Exported ${result.roles} role(s), ${result.users} user(s), ${result.sheets} side sheet(s), ${result.sideItems} side item row(s), ${result.stations} station(s) and ${result.shifts} shift row(s):`);
    for (const f of result.files) console.log(`  ${f}`);
  } else {
    console.log(`Importing settings tabs from ${dir}\n`);
    console.log(formatReport(importSettings(db, dir)));
  }
}

if (require.main === module) main(process.argv.slice(2));

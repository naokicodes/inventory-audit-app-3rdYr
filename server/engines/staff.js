// Step roster-staff (ADR-013, ADR-037, ADR-096, ADR-107, ADR-131, ADR-133):
// the people on the roster - each with a main station (their home site is
// that station's site), sub-stations they usually cover (in the station's
// cover order, with "can do both"), standing access to a station's sheets,
// a usual break, a regular second job ("also works") and maybe a linked
// login. Data only, never seeded: the people workbook's Staff tab adds people,
// the Staff page changes them.
//
// Every write runs in its own transaction (withTransaction, which nests inside
// a caller's) with its activity_log row. Bad input throws an Error with a
// status (400, or 404 for a missing person, station or cover) and writes
// nothing. `ctx` is { actor, source }. Who may write (manage_staff at the
// right site, ADR-133) is the route's check: the importer has no person.
// Real names never enter the repo: tests use made-up names.

const { withTransaction, logActivity } = require('../db/activityLog.js');
const { canUseSite } = require('../db/siteAccess.js');
const { getStation, getShift, listShifts } = require('./stations.js');

const SUB = 'SUB';
const ACCESS = 'ACCESS';

const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = message => fail(400, message);

const getStaff = (db, id) => db.prepare('SELECT * FROM staff WHERE id = ?').get(id);

// Trimmed, runs of spaces as one (so LOWER() matching equals the importer's nameKey).
const cleanName = value => String(value ?? '').trim().replace(/\s+/g, ' ');

const isBlank = value => value === undefined || value === null || String(value).trim() === '';

function parseFlag(value, label) {
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  throw bad(`${label} must be on or off`);
}

// A whole-number id, or null for blank.
function parseId(value, label) {
  if (isBlank(value)) return null;
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isInteger(n) || n <= 0) throw bad(`${label}: not a valid choice`);
  return n;
}

function checkName(db, value, id) {
  const name = cleanName(value);
  if (!name) throw bad('A person needs a name');
  const other = db.prepare('SELECT id, name FROM staff WHERE LOWER(name) = LOWER(?)').get(name);
  if (other && other.id !== id) throw bad(`There is already a person called "${other.name}"`);
  return name;
}

// The main station by id: it exists and is on.
function checkMainStation(db, value) {
  const id = parseId(value, 'Main station');
  if (id === null) throw bad('Pick a main station');
  const station = getStation(db, id);
  if (!station) throw fail(404, 'No such station');
  if (!station.active) throw bad(`${station.name} is switched off. Pick a station that is on.`);
  return station;
}

// "Also works" (ADR-096, ADR-107): a station other than the main station, and
// its row when that station has active rows (the row must belong to it and be
// on). No station means no row.
function checkAlsoWorks(db, mainStationId, alsoStationId, alsoShiftId) {
  if (alsoStationId === null) {
    if (alsoShiftId !== null) throw bad('Pick the station for "Also works"');
    return;
  }
  const station = getStation(db, alsoStationId);
  if (!station) throw fail(404, 'No such station');
  if (station.id === mainStationId) throw bad('"Also works" must be a station other than the main station');
  if (!station.active) throw bad(`${station.name} is switched off. Pick a station that is on.`);
  if (alsoShiftId === null) {
    if (listShifts(db, station.id).length > 0) throw bad(`${station.name} has rows: pick the row for "Also works"`);
    return;
  }
  const shift = getShift(db, alsoShiftId);
  if (!shift || shift.station_id !== station.id) throw bad(`That row is not at ${station.name}`);
  if (!shift.active) throw bad(`${shift.name} is switched off. Pick a row that is on.`);
}

function log(db, ctx, entityType, entityId, action, before, after) {
  logActivity(db, { actor: ctx.actor, entityType, entityId, action, before, after, source: ctx.source || 'MANUAL' });
}

// --- people ---

/** fields: { name, main_station_id, usual_break? }. Returns the new staff row. */
function createStaff(db, fields = {}, ctx = {}) {
  const name = checkName(db, fields.name, null);
  const station = checkMainStation(db, fields.main_station_id);
  const usualBreak = isBlank(fields.usual_break) ? null : String(fields.usual_break).trim();
  return withTransaction(db, () => {
    // Every column named, so the write-path audit sees also works' columns
    // (updateStaff's SET list is built from the fields given).
    const id = Number(db.prepare(`INSERT INTO staff (name, main_station_id, user_id, usual_break, also_station_id, also_shift_id, active)
                                  VALUES (?, ?, NULL, ?, NULL, NULL, 1)`)
      .run(name, station.id, usualBreak).lastInsertRowid);
    const after = getStaff(db, id);
    log(db, ctx, 'staff', id, 'CREATE', null, after);
    return after;
  });
}

/**
 * Changes only the fields given: name, main_station_id, usual_break,
 * also_station_id, also_shift_id, active. A row alone names its station (a
 * null row alone keeps the station); a new also station with no row clears
 * the old row. Returns { staff, changed }.
 */
function updateStaff(db, id, fields = {}, ctx = {}) {
  const before = getStaff(db, id);
  if (!before) throw fail(404, 'No such person');
  const f = {};
  if ('name' in fields) f.name = checkName(db, fields.name, before.id);
  if ('main_station_id' in fields) {
    const wanted = parseId(fields.main_station_id, 'Main station');
    f.main_station_id = wanted === before.main_station_id ? wanted : checkMainStation(db, wanted).id;
  }
  if ('usual_break' in fields) f.usual_break = isBlank(fields.usual_break) ? null : String(fields.usual_break).trim();
  if ('active' in fields) f.active = parseFlag(fields.active, 'On / off');

  const alsoGiven = 'also_station_id' in fields || 'also_shift_id' in fields;
  if (alsoGiven) {
    let shiftId = 'also_shift_id' in fields ? parseId(fields.also_shift_id, 'Also works row') : undefined;
    let stationId = 'also_station_id' in fields ? parseId(fields.also_station_id, 'Also works') : undefined;
    if (stationId === undefined) {
      // A row names its station; clearing only the row keeps the station.
      if (shiftId === null) {
        stationId = before.also_station_id;
      } else {
        const shift = getShift(db, shiftId);
        if (!shift) throw bad('No such row for "Also works"');
        stationId = shift.station_id;
      }
    }
    if (shiftId === undefined) shiftId = stationId === before.also_station_id ? before.also_shift_id : null;
    f.also_station_id = stationId;
    f.also_shift_id = shiftId;
  }
  const mainId = 'main_station_id' in f ? f.main_station_id : before.main_station_id;
  const alsoStationId = alsoGiven ? f.also_station_id : before.also_station_id;
  const alsoShiftId = alsoGiven ? f.also_shift_id : before.also_shift_id;
  if (alsoGiven && (alsoStationId !== before.also_station_id || alsoShiftId !== before.also_shift_id)) {
    checkAlsoWorks(db, mainId, alsoStationId, alsoShiftId);
  } else if (mainId !== before.main_station_id && alsoStationId === mainId) {
    throw bad('"Also works" is at that station. Change "Also works" first.');
  }

  const keys = Object.keys(f).filter(k => f[k] !== before[k]);
  if (keys.length === 0) return { staff: before, changed: false };
  return withTransaction(db, () => {
    db.prepare(`UPDATE staff SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => f[k]), id);
    const after = getStaff(db, id);
    log(db, ctx, 'staff', id, 'UPDATE', before, after);
    return { staff: after, changed: true };
  });
}

// --- sub-stations and standing access ---

function idList(value, label) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(`${label} must be a list`);
  return [...new Set(value.map(v => {
    const id = parseId(v, label);
    if (id === null) throw bad(`${label}: not a valid choice`);
    return id;
  }))];
}

const rowsOf = (db, staffId) =>
  db.prepare('SELECT * FROM staff_stations WHERE staff_id = ? ORDER BY kind, station_id').all(staffId);

/**
 * What setStations would add and remove, without writing: { added, removed },
 * each [{ station, kind }]. The route checks manage_staff at every station's
 * site with it before saving (ADR-133).
 */
function planStations(db, staffId, { subs, access } = {}) {
  if (!getStaff(db, staffId)) throw fail(404, 'No such person');
  const wanted = [
    ...idList(subs, 'Sub-stations').map(id => ({ id, kind: SUB })),
    ...idList(access, 'Standing access').map(id => ({ id, kind: ACCESS })),
  ];
  const current = rowsOf(db, staffId);
  const has = (list, id, kind) => list.some(r => (r.station_id ?? r.id) === id && r.kind === kind);
  const stationOf = id => {
    const station = getStation(db, id);
    if (!station) throw fail(404, 'No such station');
    return station;
  };
  return {
    added: wanted.filter(w => !has(current, w.id, w.kind)).map(w => ({ station: stationOf(w.id), kind: w.kind })),
    removed: current.filter(r => !has(wanted, r.station_id, r.kind)).map(r => ({ station: stationOf(r.station_id), kind: r.kind, row: r })),
  };
}

/**
 * Saves a person's full lists of sub-station and standing-access station ids.
 * Standing access is refused on a kitchen station (kitchen sheets are
 * pick-only, ADR-011). A new cover goes last in that station's cover order.
 * Returns { changed }.
 */
function setStations(db, staffId, lists = {}, ctx = {}) {
  const { added, removed } = planStations(db, staffId, lists);
  for (const id of idList(lists.access, 'Standing access')) {
    const station = getStation(db, id);
    if (station.kitchen) {
      throw bad(`${station.name} is a kitchen station: its sheets are picked each day, never standing access. Nothing was saved.`);
    }
  }
  if (added.length === 0 && removed.length === 0) return { changed: false };
  return withTransaction(db, () => {
    for (const { row } of removed) {
      db.prepare('DELETE FROM staff_stations WHERE staff_id = ? AND station_id = ? AND kind = ?').run(staffId, row.station_id, row.kind);
      log(db, ctx, 'staff_stations', staffId, 'DELETE', { ...row }, null);
    }
    for (const { station, kind } of added) {
      const order = kind === SUB
        ? db.prepare("SELECT COALESCE(MAX(cover_order), 0) + 1 AS n FROM staff_stations WHERE station_id = ? AND kind = 'SUB'").get(station.id).n
        : null;
      db.prepare('INSERT INTO staff_stations (staff_id, station_id, kind, cover_order, both) VALUES (?, ?, ?, ?, 0)')
        .run(staffId, station.id, kind, order);
      const after = db.prepare('SELECT * FROM staff_stations WHERE staff_id = ? AND station_id = ? AND kind = ?').get(staffId, station.id, kind);
      log(db, ctx, 'staff_stations', staffId, 'CREATE', null, { ...after });
    }
    return { changed: true };
  });
}

// --- a station's covers (ADR-131) ---

const coverRow = (db, stationId, staffId) =>
  db.prepare("SELECT * FROM staff_stations WHERE station_id = ? AND staff_id = ? AND kind = 'SUB'").get(stationId, staffId);

function getCover(db, stationId, staffId) {
  if (!getStation(db, stationId)) throw fail(404, 'No such station');
  const row = coverRow(db, stationId, staffId);
  if (!row) throw fail(404, 'This person does not cover this station');
  return row;
}

const coversInOrder = (db, stationId) =>
  db.prepare(`SELECT staff_id FROM staff_stations WHERE station_id = ? AND kind = 'SUB'
               ORDER BY cover_order IS NULL, cover_order, staff_id`).all(stationId).map(r => r.staff_id);

/**
 * Moves a cover one place up or down among the station's covers (switched-off
 * people included): the list is numbered 1..n in order and the two swap. Each
 * cover whose order changes is updated and logged, in one transaction.
 */
function moveCover(db, stationId, staffId, direction, ctx = {}) {
  if (direction !== 'up' && direction !== 'down') throw bad('Move must be up or down');
  getCover(db, stationId, staffId);
  const order = coversInOrder(db, stationId);
  const at = order.indexOf(staffId);
  const to = direction === 'up' ? at - 1 : at + 1;
  if (to < 0 || to >= order.length) return { changed: false };
  [order[at], order[to]] = [order[to], order[at]];
  return withTransaction(db, () => {
    order.forEach((id, i) => {
      const before = coverRow(db, stationId, id);
      if (before.cover_order === i + 1) return;
      db.prepare("UPDATE staff_stations SET cover_order = ? WHERE station_id = ? AND staff_id = ? AND kind = 'SUB'").run(i + 1, stationId, id);
      log(db, ctx, 'staff_stations', id, 'UPDATE', { ...before }, { ...coverRow(db, stationId, id) });
    });
    return { changed: true };
  });
}

/** Ticks or unticks "Can do both" on a cover (a SUB row only). Returns { changed }. */
function setCoverBoth(db, stationId, staffId, both, ctx = {}) {
  const before = getCover(db, stationId, staffId);
  const value = parseFlag(both, 'Can do both');
  if (value === before.both) return { changed: false };
  return withTransaction(db, () => {
    db.prepare("UPDATE staff_stations SET both = ? WHERE station_id = ? AND staff_id = ? AND kind = 'SUB'").run(value, stationId, staffId);
    log(db, ctx, 'staff_stations', staffId, 'UPDATE', { ...before }, { ...coverRow(db, stationId, staffId) });
    return { changed: true };
  });
}

// --- the login link ---

/** Links a login to a person (a login belongs to at most one person). Returns { changed }. */
function linkUser(db, staffId, userId, ctx = {}) {
  const before = getStaff(db, staffId);
  if (!before) throw fail(404, 'No such person');
  const id = parseId(userId, 'Login');
  const user = id === null ? null : db.prepare('SELECT id, name, active FROM users WHERE id = ?').get(id);
  if (!user || user.active !== 1) throw bad('No such login');
  const other = db.prepare('SELECT id, name FROM staff WHERE user_id = ?').get(user.id);
  if (other && other.id !== staffId) throw bad(`The login ${user.name} is already linked to ${other.name}`);
  if (before.user_id === user.id) return { changed: false };
  return withTransaction(db, () => {
    db.prepare('UPDATE staff SET user_id = ? WHERE id = ?').run(user.id, staffId);
    log(db, ctx, 'staff', staffId, 'UPDATE', before, getStaff(db, staffId));
    return { changed: true };
  });
}

/** Unlinks a person's login; the login stays an account. Returns { changed }. */
function unlinkUser(db, staffId, ctx = {}) {
  const before = getStaff(db, staffId);
  if (!before) throw fail(404, 'No such person');
  if (before.user_id === null) return { changed: false };
  return withTransaction(db, () => {
    db.prepare('UPDATE staff SET user_id = NULL WHERE id = ?').run(staffId);
    log(db, ctx, 'staff', staffId, 'UPDATE', before, getStaff(db, staffId));
    return { changed: true };
  });
}

/** The person a login is linked to, or null. */
function staffForUser(db, userId) {
  return db.prepare('SELECT * FROM staff WHERE user_id = ?').get(userId) || null;
}

/**
 * ADR-133: the logins that may be linked at a site - active, linked to no
 * one, able to use the site (ADR-091), management (read_only) left out.
 * [{ id, name }] by name.
 */
function loginChoices(db, siteCode) {
  const rows = db.prepare(`
    SELECT u.id, u.name, r.active AS role_active, r.can_admin, r.read_only
      FROM users u JOIN roles r ON r.id = u.default_role_id
     WHERE u.active = 1 AND u.id NOT IN (SELECT user_id FROM staff WHERE user_id IS NOT NULL)
     ORDER BY LOWER(u.name), u.id`).all();
  return rows
    .map(r => ({ id: r.id, can_admin: r.role_active ? r.can_admin : 0, read_only: r.role_active ? r.read_only : 0, name: r.name }))
    .filter(u => u.read_only !== 1 && canUseSite(db, u, siteCode))
    .map(u => ({ id: u.id, name: u.name }));
}

// --- reading ---

const stationBrief = s => ({ station_id: s.id, name: s.name, site_code: s.site_code, active: s.active });

/**
 * The people whose home site is siteCode, grouped by main station in station
 * order, then by name. Each with main station, usual break, also works,
 * sub-stations and access (each with its site), login and active, and a
 * warning when the main station is switched off. activeOnly leaves out
 * switched-off people.
 */
function listStaff(db, { siteCode, activeOnly = false } = {}) {
  const people = db.prepare(`
    SELECT st.*, u.name AS login_name
      FROM staff st JOIN stations m ON m.id = st.main_station_id
      LEFT JOIN users u ON u.id = st.user_id
     WHERE m.site_code = ? ${activeOnly ? 'AND st.active = 1' : ''}
     ORDER BY m.sort_order, m.id, LOWER(st.name), st.id`).all(siteCode);
  const others = db.prepare(`
    SELECT ss.kind, ss.cover_order, ss.both, s.*
      FROM staff_stations ss JOIN stations s ON s.id = ss.station_id
     WHERE ss.staff_id = ?
     ORDER BY s.site_code = ? DESC, s.site_code, s.sort_order, s.id`);
  return people.map(p => {
    const main = getStation(db, p.main_station_id);
    const also = p.also_station_id === null ? null : getStation(db, p.also_station_id);
    const alsoShift = p.also_shift_id === null ? null : getShift(db, p.also_shift_id);
    const rows = others.all(p.id, siteCode);
    return {
      id: p.id,
      name: p.name,
      active: p.active,
      usual_break: p.usual_break,
      main_station: stationBrief(main),
      also_works: also ? { ...stationBrief(also), shift_id: alsoShift ? alsoShift.id : null, shift_name: alsoShift ? alsoShift.name : null } : null,
      subs: rows.filter(r => r.kind === SUB).map(r => ({ ...stationBrief(r), cover_order: r.cover_order, both: r.both })),
      access: rows.filter(r => r.kind === ACCESS).map(stationBrief),
      login: p.user_id === null ? null : { id: p.user_id, name: p.login_name },
      warning: main.active ? null : `${main.name} is switched off. Pick another main station.`,
    };
  });
}

/**
 * For each station of siteCode (in order), its covers in cover order, each
 * with "both", the cover's home site and whether they are on.
 */
function coversForSite(db, siteCode) {
  const covers = db.prepare(`
    SELECT ss.staff_id, ss.cover_order, ss.both, st.name, st.active, m.site_code AS home_site_code
      FROM staff_stations ss JOIN staff st ON st.id = ss.staff_id JOIN stations m ON m.id = st.main_station_id
     WHERE ss.station_id = ? AND ss.kind = 'SUB'
     ORDER BY ss.cover_order IS NULL, ss.cover_order, ss.staff_id`);
  return db.prepare('SELECT * FROM stations WHERE site_code = ? ORDER BY sort_order, id').all(siteCode).map(s => ({
    ...stationBrief(s),
    covers: covers.all(s.id).map(c => ({ ...c })),
  }));
}

module.exports = {
  SUB, ACCESS,
  getStaff, createStaff, updateStaff,
  planStations, setStations,
  getCover, moveCover, setCoverBoth,
  linkUser, unlinkUser, staffForUser, loginChoices,
  listStaff, coversForSite,
};

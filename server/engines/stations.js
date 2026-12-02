// Step roster-stations (ADR-012, ADR-037, ADR-096, ADR-107, ADR-132): the
// paper roster's rows per site - stations, each station's shift rows, and the
// sheets a station opens (a sheet may be at another site). Data only, never
// seeded: the people workbook's Stations and Shifts tabs add them, the Staff
// page changes them.
//
// Every write runs in its own transaction (withTransaction, which nests inside
// a caller's) with its activity_log row. Bad input throws an Error with a
// status (400, or 404 for a missing station, row or sheet) and writes nothing.
// `ctx` is { actor, source }: the route passes the person's name and MANUAL,
// the importer 'import-settings' and SYSTEM. Who may write
// (can(user, 'manage_staff', site)) is the route's check: the importer has no
// person.

const { withTransaction, logActivity } = require('../db/activityLog.js');
const { resolveSiteCode } = require('../db/siteAccess.js');
const { quantity, isBlank } = require('../validate.js');

const KINDS = ['OPENER', 'MID', 'CLOSER', 'NONE'];

const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = message => fail(400, message);

const getStation = (db, id) => db.prepare('SELECT * FROM stations WHERE id = ?').get(id);
const getShift = (db, id) => db.prepare('SELECT * FROM station_shifts WHERE id = ?').get(id);

// Trimmed, runs of spaces as one (so LOWER() matching equals the importer's nameKey).
const cleanName = value => String(value ?? '').trim().replace(/\s+/g, ' ');

function siteOf(db, siteCode) {
  try {
    return resolveSiteCode(db, siteCode);
  } catch (err) {
    if (/exists in both restaurants and commissaries/.test(err.message)) return null;
    throw err;
  }
}

function parseFlag(value, label) {
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  throw bad(`${label} must be on or off`);
}

function parseOrder(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n)) throw bad('Order must be a whole number');
  return n;
}

// ADR-132: the minimum box sends what was typed. validate.js' quantity(), then
// a whole number; the refusal names the station or row.
function parseMinimum(value, who) {
  const checked = quantity(value);
  if (checked.reason) throw bad(`${who}: the minimum ${checked.reason}. Nothing was saved.`);
  if (!Number.isInteger(checked.value)) throw bad(`${who}: the minimum must be a whole number. Nothing was saved.`);
  return checked.value;
}

function parseKind(value) {
  if (isBlank(value)) return 'NONE';
  const kind = String(value).trim().toUpperCase();
  if (!KINDS.includes(kind)) throw bad('Kind must be opener, mid, closer or none');
  return kind;
}

// --- stations ---

// The checked fields present in `fields` (a blank minimum is not written).
// `siteCode` and `id` are for the duplicate-name check; `label` names the
// station in a minimum refusal.
function cleanStationFields(db, fields, siteCode, id, label) {
  const out = {};
  if ('name' in fields) {
    out.name = cleanName(fields.name);
    if (!out.name) throw bad('A station needs a name');
    const other = db.prepare('SELECT id, name FROM stations WHERE site_code = ? AND LOWER(name) = LOWER(?)').get(siteCode, out.name);
    if (other && other.id !== id) throw bad(`This site already has a station called "${other.name}"`);
  }
  if ('sort_order' in fields && !isBlank(fields.sort_order)) out.sort_order = parseOrder(fields.sort_order);
  if ('kitchen' in fields) out.kitchen = parseFlag(fields.kitchen, 'Kitchen');
  if ('active' in fields) out.active = parseFlag(fields.active, 'On / off');
  if ('min_people' in fields && !isBlank(fields.min_people)) {
    out.min_people = parseMinimum(fields.min_people, out.name || label || 'The station');
  }
  return out;
}

/** fields: { site_code, name, sort_order?, kitchen?, min_people?, active? }. A new station goes last unless an order is given. */
function createStation(db, fields = {}, ctx = {}) {
  const siteCode = String(fields.site_code ?? '').trim();
  if (!siteCode || !siteOf(db, siteCode)) throw bad(siteCode ? `Unknown site "${siteCode}"` : 'Pick a site');
  const f = cleanStationFields(db, fields, siteCode, null, cleanName(fields.name));
  if (!f.name) throw bad('A station needs a name');
  if (!('sort_order' in f)) {
    f.sort_order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM stations WHERE site_code = ?').get(siteCode).n;
  }
  const row = { kitchen: 0, min_people: 1, active: 1, ...f };
  return withTransaction(db, () => {
    const id = Number(db.prepare(`INSERT INTO stations (site_code, name, sort_order, kitchen, min_people, active)
                                  VALUES (?, ?, ?, ?, ?, ?)`)
      .run(siteCode, row.name, row.sort_order, row.kitchen, row.min_people, row.active).lastInsertRowid);
    const after = getStation(db, id);
    logActivity(db, { actor: ctx.actor, entityType: 'stations', entityId: id, action: 'CREATE', before: null, after, source: ctx.source || 'MANUAL' });
    return after;
  });
}

/** Changes only the fields given (name, sort_order, kitchen, min_people, active); the site is fixed. Returns { station, changed }. */
function updateStation(db, id, fields = {}, ctx = {}) {
  const before = getStation(db, id);
  if (!before) throw fail(404, 'No such station');
  const f = cleanStationFields(db, fields, before.site_code, before.id, before.name);
  const keys = Object.keys(f).filter(k => f[k] !== before[k]);
  if (keys.length === 0) return { station: before, changed: false };
  return withTransaction(db, () => {
    db.prepare(`UPDATE stations SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => f[k]), id);
    const after = getStation(db, id);
    logActivity(db, { actor: ctx.actor, entityType: 'stations', entityId: id, action: 'UPDATE', before, after, source: ctx.source || 'MANUAL' });
    return { station: after, changed: true };
  });
}

// Moves one item a place up or down among `list` (already in order): the list
// is numbered 1..n in that order and the two swap, so ties from an import move
// too. Each row whose order changes is updated and logged, in one transaction.
function move(db, list, id, direction, table, entityType, ctx) {
  if (direction !== 'up' && direction !== 'down') throw bad('Move must be up or down');
  const at = list.findIndex(r => r.id === id);
  const to = direction === 'up' ? at - 1 : at + 1;
  if (to < 0 || to >= list.length) return { changed: false };
  const order = list.map(r => r.id);
  [order[at], order[to]] = [order[to], order[at]];
  return withTransaction(db, () => {
    const select = db.prepare(`SELECT * FROM ${table} WHERE id = ?`);
    const update = db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`);
    order.forEach((rowId, i) => {
      const before = select.get(rowId);
      if (before.sort_order === i + 1) return;
      update.run(i + 1, rowId);
      logActivity(db, { actor: ctx.actor, entityType, entityId: rowId, action: 'UPDATE', before, after: select.get(rowId), source: ctx.source || 'MANUAL' });
    });
    return { changed: true };
  });
}

/** Moves a station one place up or down among its site's stations (inactive ones included). */
function moveStation(db, id, direction, ctx = {}) {
  const station = getStation(db, id);
  if (!station) throw fail(404, 'No such station');
  const list = db.prepare('SELECT id FROM stations WHERE site_code = ? ORDER BY sort_order, id').all(station.site_code);
  return move(db, list, id, direction, 'stations', 'stations', ctx);
}

/** The sheets a station opens, any site, by site then name. */
function sheetsForStation(db, stationId) {
  return db.prepare(`SELECT d.id, d.site_code, d.category, d.engine_type, d.active
                       FROM station_sheets l JOIN sheet_definitions d ON d.id = l.sheet_definition_id
                      WHERE l.station_id = ?
                      ORDER BY d.site_code, d.category`).all(stationId);
}

/** The stations that open a sheet, by site then order. */
function stationsForSheet(db, sheetDefinitionId) {
  return db.prepare(`SELECT s.* FROM station_sheets l JOIN stations s ON s.id = l.station_id
                      WHERE l.sheet_definition_id = ?
                      ORDER BY s.site_code, s.sort_order, s.id`).all(sheetDefinitionId);
}

/**
 * A site's stations in order, each with its sheets and its shift rows in
 * order. activeOnly (default false) leaves out switched-off stations; rows
 * are the active ones unless allShifts (the Staff page shows the switched-off
 * ones greyed).
 */
function listStations(db, { siteCode, activeOnly = false, allShifts = false } = {}) {
  const stations = db.prepare(`SELECT * FROM stations WHERE site_code = ? ${activeOnly ? 'AND active = 1' : ''}
                               ORDER BY sort_order, id`).all(siteCode);
  return stations.map(s => ({
    ...s,
    sheets: sheetsForStation(db, s.id),
    shifts: listShifts(db, s.id, { activeOnly: !allShifts }),
  }));
}

/** Links a sheet to a station (idempotent). Returns { changed }. */
function linkSheet(db, stationId, sheetDefinitionId, ctx = {}) {
  if (!getStation(db, stationId)) throw fail(404, 'No such station');
  if (!db.prepare('SELECT id FROM sheet_definitions WHERE id = ?').get(sheetDefinitionId)) throw fail(404, 'No such sheet');
  const linked = db.prepare('SELECT 1 FROM station_sheets WHERE station_id = ? AND sheet_definition_id = ?').get(stationId, sheetDefinitionId);
  if (linked) return { changed: false };
  return withTransaction(db, () => {
    db.prepare('INSERT INTO station_sheets (station_id, sheet_definition_id) VALUES (?, ?)').run(stationId, sheetDefinitionId);
    const after = { station_id: stationId, sheet_definition_id: sheetDefinitionId };
    logActivity(db, { actor: ctx.actor, entityType: 'station_sheets', entityId: stationId, action: 'CREATE', before: null, after, source: ctx.source || 'MANUAL' });
    return { changed: true };
  });
}

/** Unlinks a sheet from a station (the Staff page only; the import never unlinks). Returns { changed }. */
function unlinkSheet(db, stationId, sheetDefinitionId, ctx = {}) {
  if (!getStation(db, stationId)) throw fail(404, 'No such station');
  if (!db.prepare('SELECT id FROM sheet_definitions WHERE id = ?').get(sheetDefinitionId)) throw fail(404, 'No such sheet');
  const linked = db.prepare('SELECT 1 FROM station_sheets WHERE station_id = ? AND sheet_definition_id = ?').get(stationId, sheetDefinitionId);
  if (!linked) return { changed: false };
  return withTransaction(db, () => {
    db.prepare('DELETE FROM station_sheets WHERE station_id = ? AND sheet_definition_id = ?').run(stationId, sheetDefinitionId);
    const before = { station_id: stationId, sheet_definition_id: sheetDefinitionId };
    logActivity(db, { actor: ctx.actor, entityType: 'station_sheets', entityId: stationId, action: 'DELETE', before, after: null, source: ctx.source || 'MANUAL' });
    return { changed: true };
  });
}

// --- shift rows (ADR-096) ---

function cleanShiftFields(db, fields, stationId, id, label) {
  const out = {};
  if ('name' in fields) {
    out.name = cleanName(fields.name);
    if (!out.name) throw bad('A row needs a name');
    const other = db.prepare('SELECT id, name FROM station_shifts WHERE station_id = ? AND LOWER(name) = LOWER(?)').get(stationId, out.name);
    if (other && other.id !== id) throw bad(`This station already has a row called "${other.name}"`);
  }
  if ('kind' in fields) out.kind = parseKind(fields.kind);
  if ('sort_order' in fields && !isBlank(fields.sort_order)) out.sort_order = parseOrder(fields.sort_order);
  if ('active' in fields) out.active = parseFlag(fields.active, 'On / off');
  if ('min_people' in fields && !isBlank(fields.min_people)) {
    out.min_people = parseMinimum(fields.min_people, out.name || label || 'The row');
  }
  return out;
}

/** A station's rows in order; activeOnly (default true) leaves out switched-off rows. */
function listShifts(db, stationId, { activeOnly = true } = {}) {
  return db.prepare(`SELECT * FROM station_shifts WHERE station_id = ? ${activeOnly ? 'AND active = 1' : ''}
                     ORDER BY sort_order, id`).all(stationId);
}

/** fields: { name, kind?, min_people?, sort_order?, active? }. A new row goes last unless an order is given. */
function createShift(db, stationId, fields = {}, ctx = {}) {
  if (!getStation(db, stationId)) throw fail(404, 'No such station');
  const f = cleanShiftFields(db, fields, stationId, null, cleanName(fields.name));
  if (!f.name) throw bad('A row needs a name');
  if (!('sort_order' in f)) {
    f.sort_order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM station_shifts WHERE station_id = ?').get(stationId).n;
  }
  const row = { kind: 'NONE', min_people: 1, active: 1, ...f };
  return withTransaction(db, () => {
    const id = Number(db.prepare(`INSERT INTO station_shifts (station_id, name, kind, min_people, sort_order, active)
                                  VALUES (?, ?, ?, ?, ?, ?)`)
      .run(stationId, row.name, row.kind, row.min_people, row.sort_order, row.active).lastInsertRowid);
    const after = getShift(db, id);
    logActivity(db, { actor: ctx.actor, entityType: 'station_shifts', entityId: id, action: 'CREATE', before: null, after, source: ctx.source || 'MANUAL' });
    return after;
  });
}

/** Changes only the fields given (name, kind, min_people, sort_order, active). Returns { shift, changed }. */
function updateShift(db, id, fields = {}, ctx = {}) {
  const before = getShift(db, id);
  if (!before) throw fail(404, 'No such row');
  const f = cleanShiftFields(db, fields, before.station_id, before.id, before.name);
  const keys = Object.keys(f).filter(k => f[k] !== before[k]);
  if (keys.length === 0) return { shift: before, changed: false };
  return withTransaction(db, () => {
    db.prepare(`UPDATE station_shifts SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => f[k]), id);
    const after = getShift(db, id);
    logActivity(db, { actor: ctx.actor, entityType: 'station_shifts', entityId: id, action: 'UPDATE', before, after, source: ctx.source || 'MANUAL' });
    return { shift: after, changed: true };
  });
}

/** Moves a row one place up or down among its station's rows (switched-off ones included). */
function moveShift(db, id, direction, ctx = {}) {
  const shift = getShift(db, id);
  if (!shift) throw fail(404, 'No such row');
  const list = db.prepare('SELECT id FROM station_shifts WHERE station_id = ? ORDER BY sort_order, id').all(shift.station_id);
  return move(db, list, id, direction, 'station_shifts', 'station_shifts', ctx);
}

module.exports = {
  KINDS,
  getStation, getShift,
  createStation, updateStation, moveStation, listStations,
  linkSheet, unlinkSheet, sheetsForStation, stationsForSheet,
  createShift, updateShift, moveShift, listShifts,
};

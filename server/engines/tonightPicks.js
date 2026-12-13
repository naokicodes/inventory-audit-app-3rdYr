// Step tonight-picks (ADR-014, ADR-017, ADR-037, ADR-107): who works a
// station's sheets tonight. A pick = "this person works <station>'s sheets on
// <date>"; only stations that open at least one sheet can be picked for.
//   - A kitchen station has at most one live pick per date (the Kitchen Window
//     dispatcher, ADR-014): picking someone else ends the current pick and adds
//     the new one in one transaction; saves already made keep their author.
//   - Any other station (the Commissary) takes any number of live picks (the
//     head chef's commi pick, ADR-017); removing one ends it.
// Picks are ended, never deleted, so the night's history stays.
//
// Who may pick (pick_tonight at the station's site) is checked here, like the
// roster engine checks its rights. The person must have a login, be active and
// be on duty (any slot) or a floater at the station's site that day. A kitchen
// pick for someone not on a kitchen station that day is allowed with a warning
// (ADR-014). The date is today's business date or later; no default.
//
// Every write runs in one transaction with its activity_log row. Bad input
// throws an Error with a status (400, 401, 403, 404) and writes nothing.
// `ctx` is { user, actor, source }. Made-up names only in tests.

const { withTransaction, logActivity } = require('../db/activityLog.js');
const { can } = require('../db/permissions.js');
const { businessDate } = require('../businessDay.js');
const { isIsoDate } = require('../validate.js');
const { getStation, listStations, sheetsForStation } = require('./stations.js');

const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = message => fail(400, message);

const NOT_KITCHEN_WARNING = 'not on a kitchen station today';

const getPick = (db, id) => db.prepare('SELECT * FROM night_picks WHERE id = ?').get(id);

function checkDate(value, today) {
  const date = value === undefined || value === null ? '' : String(value).trim();
  if (!date) throw bad('Pick a date');
  if (!isIsoDate(date)) throw bad('date must be a date like 2026-11-22');
  if (date < today) throw bad('That day has passed. Pick for today or later.');
  return date;
}

const mayPick = (db, user, siteCode) => can(db, user, 'pick_tonight', siteCode);

// The roster rows that put a person at a site on a date: ON_DUTY (any slot) or
// FLOATER, at that site.
const onSite = (db, siteCode, date) => db.prepare(`SELECT DISTINCT staff_id FROM roster_entries
  WHERE business_date = ? AND site_code = ? AND status IN ('ON_DUTY', 'FLOATER')`).all(date, siteCode).map(r => r.staff_id);

// Is the person on duty at any kitchen station that day (at any site)?
const onKitchen = (db, staffId, date) => !!db.prepare(`SELECT 1 FROM roster_entries e JOIN stations s ON s.id = e.station_id
  WHERE e.business_date = ? AND e.staff_id = ? AND e.status = 'ON_DUTY' AND s.kitchen = 1`).get(date, staffId);

const wholeId = value => (/^\d+$/.test(String(value ?? '').trim()) ? Number(value) : null);

/** The live and ended picks of one station on a date, newest first, with names. */
function picksFor(db, stationId, date) {
  return db.prepare(`SELECT p.*, s.name AS staff_name, s.active AS staff_active,
                            pb.name AS picked_by, eb.name AS ended_by
                       FROM night_picks p
                       JOIN staff s ON s.id = p.staff_id
                       LEFT JOIN users pb ON pb.id = p.picked_by_user_id
                       LEFT JOIN users eb ON eb.id = p.ended_by_user_id
                      WHERE p.station_id = ? AND p.business_date = ?
                      ORDER BY p.id DESC`).all(stationId, date);
}

/**
 * The tonight panel's read: the site's active stations that open a sheet, each
 * with its live picks and its ended ones, plus who can be picked. Anyone who
 * can use the site may read; `can_pick` says whether the viewer may change it.
 */
function getTonight(db, user, siteCode, date) {
  const stations = listStations(db, { siteCode, activeOnly: true })
    .filter(s => s.sheets.length > 0);
  const out = stations.map(s => {
    const picks = picksFor(db, s.id, date);
    const live = picks.filter(p => p.ended_at === null).map(p => ({
      id: p.id, staff_id: p.staff_id, name: p.staff_name, picked_by: p.picked_by, created_at: p.created_at,
      ...(p.staff_active === 1 ? {} : { inactive: true, warning: 'no longer active' }),
      ...(s.kitchen === 1 && !onKitchen(db, p.staff_id, date) ? { warning: NOT_KITCHEN_WARNING } : {}),
    }));
    const ended = picks.filter(p => p.ended_at !== null).map(p => ({
      id: p.id, staff_id: p.staff_id, name: p.staff_name, picked_by: p.picked_by, created_at: p.created_at,
      ended_at: p.ended_at, ended_by: p.ended_by,
    }));
    return { id: s.id, name: s.name, kitchen: s.kitchen, sheets: s.sheets.length, live, ended };
  });
  const candidates = onSite(db, siteCode, date)
    .map(id => db.prepare('SELECT id, name, user_id, active FROM staff WHERE id = ?').get(id))
    .filter(p => p && p.active === 1 && p.user_id !== null)
    .map(p => ({ id: p.id, name: p.name, not_kitchen: !onKitchen(db, p.id, date) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { site_code: siteCode, date, can_pick: mayPick(db, user, siteCode), stations: out, candidates };
}

/**
 * Picks `fields.staff_id` for `fields.station_id` on `fields.date`. A kitchen
 * station's live pick is ended first (the same transaction). Returns
 * { pick, ended: [ids], warning? }.
 */
function addPick(db, fields = {}, ctx = {}, today = businessDate(new Date())) {
  if (!ctx.user) throw fail(401, 'Log in first');
  const stationId = wholeId(fields.station_id);
  const station = stationId === null ? null : getStation(db, stationId);
  if (!station) throw fail(404, 'No such station');
  if (!mayPick(db, ctx.user, station.site_code)) throw fail(403, `You cannot pick tonight's people at ${station.site_code}.`);
  const date = checkDate(fields.date, today);
  if (station.active !== 1) throw bad(`${station.name} is switched off`);
  if (sheetsForStation(db, station.id).length === 0) throw bad(`${station.name} does not open any sheet`);
  const staffId = wholeId(fields.staff_id);
  const person = staffId === null ? null : db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
  if (!person) throw fail(404, 'No such person');
  if (person.active !== 1) throw bad(`${person.name} is not active`);
  if (person.user_id === null) throw bad(`${person.name} has no login yet`);
  if (!onSite(db, station.site_code, date).includes(person.id)) {
    throw bad(`${person.name} is not on duty at ${station.site_code} on ${date}`);
  }
  const live = db.prepare('SELECT * FROM night_picks WHERE station_id = ? AND business_date = ? AND ended_at IS NULL').all(station.id, date);
  if (live.some(p => p.staff_id === person.id)) throw bad(`${person.name} is already picked for ${station.name}`);
  const warning = station.kitchen === 1 && !onKitchen(db, person.id, date) ? NOT_KITCHEN_WARNING : null;
  return withTransaction(db, () => {
    const ended = [];
    if (station.kitchen === 1) {
      for (const old of live) {
        db.prepare("UPDATE night_picks SET ended_at = datetime('now'), ended_by_user_id = ? WHERE id = ?").run(ctx.user.id, old.id);
        logActivity(db, { actor: ctx.actor, entityType: 'night_picks', entityId: old.id, action: 'UPDATE', before: old, after: getPick(db, old.id), source: ctx.source || 'MANUAL' });
        ended.push(old.id);
      }
    }
    const id = Number(db.prepare(`INSERT INTO night_picks (business_date, station_id, staff_id, picked_by_user_id)
                                  VALUES (?, ?, ?, ?)`).run(date, station.id, person.id, ctx.user.id).lastInsertRowid);
    const pick = getPick(db, id);
    logActivity(db, { actor: ctx.actor, entityType: 'night_picks', entityId: id, action: 'CREATE', before: null, after: pick, source: ctx.source || 'MANUAL' });
    return { pick, ended, ...(warning ? { warning } : {}) };
  });
}

/** Ends a live pick (the commi's [x]). Returns { pick }. */
function endPick(db, id, ctx = {}) {
  if (!ctx.user) throw fail(401, 'Log in first');
  const before = wholeId(id) === null ? null : getPick(db, wholeId(id));
  if (!before) throw fail(404, 'No such pick');
  const station = getStation(db, before.station_id);
  if (!mayPick(db, ctx.user, station.site_code)) throw fail(403, `You cannot pick tonight's people at ${station.site_code}.`);
  if (before.ended_at !== null) throw bad('That pick has already ended');
  return withTransaction(db, () => {
    db.prepare("UPDATE night_picks SET ended_at = datetime('now'), ended_by_user_id = ? WHERE id = ?").run(ctx.user.id, before.id);
    const pick = getPick(db, before.id);
    logActivity(db, { actor: ctx.actor, entityType: 'night_picks', entityId: before.id, action: 'UPDATE', before, after: pick, source: ctx.source || 'MANUAL' });
    return { pick };
  });
}

module.exports = { getTonight, addPick, endPick, NOT_KITCHEN_WARNING };

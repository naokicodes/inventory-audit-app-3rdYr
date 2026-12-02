// Step roster-week (ADR-013, ADR-037, ADR-096, ADR-107, ADR-129, ADR-130,
// ADR-133): the weekly roster - each person's day (on duty at a station and
// its row, or a day off), more jobs on the same day, Start the week (last
// week's day offs), a note for the day, and the short rows ("Needs you").
// Weeks run Monday to Sunday (businessDay.js' mondayOf).
//
// A person's day is slot 1; slot 2, 3 and so on are more jobs that day, each
// ON_DUTY at another row or station, only while slot 1 is ON_DUTY. Setting
// slot 1 to anything but ON_DUTY, or removing it, removes the other jobs in
// the same transaction.
//
// Who may change an entry (ADR-107, said exactly in ADR-133) is checked here,
// because it depends on the jobs before and after the change:
//   - roster_all at the person's home site changes all their entries;
//   - roster_kitchen changes an entry when every station it touches, before
//     and after, is a kitchen station at a site where the editor has
//     roster_kitchen; and sets or removes the day off of a person whose main
//     station is a kitchen station, with roster_kitchen at their home site.
//     A change that would remove a non-kitchen job is refused, naming it.
// Start the week and the day note need roster_all at the site: the route's
// check.
//
// Every write runs in one transaction (withTransaction) with its activity_log
// rows (before / after). Bad input throws an Error with a status (400, 403,
// 404) and writes nothing. `ctx` is { user, actor, source }: the logged-in
// user (for the rights and updated_by_user_id), their name and MANUAL.

const { withTransaction, logActivity } = require('../db/activityLog.js');
const { resolveSiteCode } = require('../db/siteAccess.js');
const { can } = require('../db/permissions.js');
const { mondayOf } = require('../businessDay.js');
const { isIsoDate } = require('../validate.js');
const { getStation, getShift, listShifts } = require('./stations.js');
const { getStaff } = require('./staff.js');

// All six from day one, so roster-day-status needs no migration. This step
// sets the first two.
const STATUSES = ['ON_DUTY', 'REST_DAY', 'LEAVE', 'SICK_LEAVE', 'ABSENT', 'FLOATER'];
const SET_HERE = ['ON_DUTY', 'REST_DAY'];

const DAY_MS = 24 * 60 * 60 * 1000;

const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = message => fail(400, message);

const isBlank = value => value === undefined || value === null || String(value).trim() === '';
const textOrNull = value => (isBlank(value) ? null : String(value).trim().replace(/\s+/g, ' '));

/** date + n days (YYYY-MM-DD). */
function addDays(date, n) {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + n * DAY_MS).toISOString().slice(0, 10);
}

/** The seven dates of the week starting `monday`. */
const weekDates = monday => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

function checkDate(value, label = 'date') {
  if (!isIsoDate(value)) throw bad(`${label} must be a date like 2026-11-22`);
  return value;
}

// A whole-number id, or null for blank.
function parseId(value, label) {
  if (isBlank(value)) return null;
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isInteger(n) || n <= 0) throw bad(`${label}: not a valid choice`);
  return n;
}

function parseSlot(value) {
  if (isBlank(value)) return 1;
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isInteger(n) || n < 1) throw bad('slot must be a whole number from 1');
  return n;
}

function checkSite(db, siteCode) {
  const code = String(siteCode ?? '').trim();
  if (!code) throw bad('Pick a site');
  let found;
  try { found = resolveSiteCode(db, code); } catch { found = null; }
  if (!found) throw bad(`Unknown site "${code}"`);
  return code;
}

const homeSiteOf = (db, person) => getStation(db, person.main_station_id).site_code;

const dayRows = (db, staffId, date) =>
  db.prepare('SELECT * FROM roster_entries WHERE staff_id = ? AND business_date = ? ORDER BY slot').all(staffId, date);

function log(db, ctx, entityId, action, before, after, entityType = 'roster_entries') {
  logActivity(db, { actor: ctx.actor, entityType, entityId, action, before, after, source: ctx.source || 'MANUAL' });
}

// --- who may change what (ADR-107, ADR-133) ---

/**
 * Throws 401 / 403 unless ctx.user may make a change to `person` that touches
 * `before` (entries removed or replaced) and `after` (entries written), each
 * { status, station_id }.
 */
function checkRights(db, user, person, before, after) {
  if (!user) throw fail(401, 'Log in first');
  const home = homeSiteOf(db, person);
  if (can(db, user, 'roster_all', home)) return;
  const refuse = message => { throw fail(403, message); };
  const anyKitchen = [home, ...[...before, ...after].filter(e => e.station_id).map(e => getStation(db, e.station_id).site_code)]
    .some(code => can(db, user, 'roster_kitchen', code));
  if (!anyKitchen) refuse(`You cannot change ${person.name}'s roster.`);
  const main = getStation(db, person.main_station_id);
  const check = (entry, removing) => {
    if (entry.station_id) {
      const station = getStation(db, entry.station_id);
      if (!station.kitchen) {
        refuse(removing
          ? `This removes ${person.name}'s ${station.name} job. You can change kitchen jobs only.`
          : `You can place people at kitchen stations only. ${station.name} is not one.`);
      }
      if (!can(db, user, 'roster_kitchen', station.site_code)) refuse(`You cannot change the roster at ${station.site_code}.`);
    } else if (entry.status === 'REST_DAY') {
      if (!main.kitchen || !can(db, user, 'roster_kitchen', home)) refuse(`You can set day offs for kitchen people only. ${person.name} is not one.`);
    } else {
      refuse(`You cannot change ${person.name}'s roster.`);
    }
  };
  for (const entry of before) check(entry, true);
  for (const entry of after) check(entry, false);
}

// --- one entry ---

/** The entry with its station, row, "changed by" and closed_yesterday (ADR-096). */
function entryView(db, row) {
  const station = row.station_id === null ? null : getStation(db, row.station_id);
  const shift = row.station_shift_id === null ? null : getShift(db, row.station_shift_id);
  const by = row.updated_by_user_id === null ? null : db.prepare('SELECT name FROM users WHERE id = ?').get(row.updated_by_user_id);
  return {
    ...row,
    station_name: station ? station.name : null,
    station_active: station ? station.active : null,
    station_kitchen: station ? station.kitchen : null,
    shift_name: shift ? shift.name : null,
    shift_kind: shift ? shift.kind : null,
    shift_active: shift ? shift.active : null,
    changed_by: by ? by.name : null,
    closed_yesterday: closedYesterday(db, row, shift),
  };
}

// An OPENER row for someone who had a CLOSER row the day before (Monday: last
// Sunday). Shown, never refused.
function closedYesterday(db, row, shift) {
  if (!shift || shift.kind !== 'OPENER' || row.status !== 'ON_DUTY') return false;
  return Boolean(db.prepare(`
    SELECT 1 FROM roster_entries e JOIN station_shifts sh ON sh.id = e.station_shift_id
     WHERE e.staff_id = ? AND e.business_date = ? AND e.status = 'ON_DUTY' AND sh.kind = 'CLOSER'`)
    .get(row.staff_id, addDays(row.business_date, -1)));
}

// ON_DUTY: an active station, and its row when it has active rows (the row
// must be that station's and on). Returns { station, shiftId }.
function checkPlacement(db, fields) {
  const stationId = parseId(fields.station_id, 'Station');
  const shiftId = parseId(fields.station_shift_id, 'Row');
  if (stationId === null) throw bad('Pick a station');
  const station = getStation(db, stationId);
  if (!station) throw fail(404, 'No such station');
  if (!station.active) throw bad(`${station.name} is switched off. Pick a station that is on.`);
  if (shiftId === null) {
    if (listShifts(db, station.id).length > 0) throw bad(`${station.name} has rows: pick the row`);
    return { station, shiftId: null };
  }
  const shift = getShift(db, shiftId);
  if (!shift || shift.station_id !== station.id) throw bad(`That row is not at ${station.name}`);
  if (!shift.active) throw bad(`${shift.name} is switched off. Pick a row that is on.`);
  return { station, shiftId };
}

// Two jobs on one day are at another row, or another station when it has no rows.
function sameJob(a, b) {
  if (a.station_id !== b.station_id) return false;
  return a.station_shift_id === b.station_shift_id;
}

/**
 * Sets one job of a person's day. fields: { staff_id, date, slot (default 1),
 * status, station_id, station_shift_id, break_text, note }. A hand change sets
 * filled = 0. Returns { entry, removed: [the other jobs removed] }.
 */
function setEntry(db, fields = {}, ctx = {}) {
  const staffId = parseId(fields.staff_id, 'Person');
  if (staffId === null) throw bad('Pick a person');
  const person = getStaff(db, staffId);
  if (!person) throw fail(404, 'No such person');
  const date = checkDate(fields.date);
  const slot = parseSlot(fields.slot);
  const status = String(fields.status ?? '').trim().toUpperCase();
  if (!STATUSES.includes(status)) throw bad('Pick On duty or Day off');
  if (!SET_HERE.includes(status)) throw bad('Only On duty or Day off can be set here');
  if (!person.active) throw bad(`${person.name} is switched off.`);

  let next;
  if (status === 'ON_DUTY') {
    const { station, shiftId } = checkPlacement(db, fields);
    next = { status, station_id: station.id, station_shift_id: shiftId, site_code: station.site_code,
      break_text: textOrNull(fields.break_text), note: textOrNull(fields.note) };
  } else {
    if (!isBlank(fields.station_id) || !isBlank(fields.station_shift_id)) throw bad('A day off has no station');
    if (slot !== 1) throw bad('A day off is the whole day');
    next = { status, station_id: null, station_shift_id: null, site_code: homeSiteOf(db, person),
      break_text: null, note: textOrNull(fields.note) };
  }

  const rows = dayRows(db, staffId, date);
  const current = rows.find(r => r.slot === slot) || null;
  if (slot > 1) {
    const first = rows.find(r => r.slot === 1);
    if (!first || first.status !== 'ON_DUTY') throw bad(`Put ${person.name} on duty first, then add another job`);
    const top = Math.max(...rows.map(r => r.slot));
    if (!current && slot !== top + 1) throw bad('Add the next job');
  }
  // Slot 1 off duty removes the day's other jobs; they stay otherwise.
  const removed = slot === 1 && status !== 'ON_DUTY' ? rows.filter(r => r.slot !== 1) : [];
  const kept = rows.filter(r => r.slot !== slot && !removed.includes(r));
  const clash = kept.find(r => sameJob(r, next));
  if (clash) {
    const name = next.station_shift_id ? getShift(db, next.station_shift_id).name : getStation(db, next.station_id).name;
    throw bad(`${person.name} already works ${name} that day`);
  }

  checkRights(db, ctx.user, person, [...(current ? [current] : []), ...removed], [next]);

  return withTransaction(db, () => {
    for (const r of removed) {
      db.prepare('DELETE FROM roster_entries WHERE id = ?').run(r.id);
      log(db, ctx, r.id, 'DELETE', r, null);
    }
    const userId = ctx.user ? ctx.user.id : null;
    let id;
    if (current) {
      db.prepare(`UPDATE roster_entries SET site_code = ?, station_id = ?, station_shift_id = ?, status = ?, reason = NULL,
                    covering_staff_id = NULL, break_text = ?, note = ?, filled = 0, updated_by_user_id = ?, updated_at = datetime('now')
                  WHERE id = ?`)
        .run(next.site_code, next.station_id, next.station_shift_id, next.status, next.break_text, next.note, userId, current.id);
      id = current.id;
    } else {
      id = Number(db.prepare(`INSERT INTO roster_entries (business_date, staff_id, slot, site_code, station_id, station_shift_id, status,
                                reason, covering_staff_id, break_text, note, filled, updated_by_user_id, updated_at)
                              VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 0, ?, datetime('now'))`)
        .run(date, staffId, slot, next.site_code, next.station_id, next.station_shift_id, next.status, next.break_text, next.note, userId)
        .lastInsertRowid);
    }
    const after = db.prepare('SELECT * FROM roster_entries WHERE id = ?').get(id);
    log(db, ctx, id, current ? 'UPDATE' : 'CREATE', current, after);
    return { entry: entryView(db, after), removed: removed.map(r => entryView(db, r)) };
  });
}

/**
 * Removes one job (DELETE /api/roster/entry): slot 1 removes the day's entry
 * with its other jobs (back to "not set"); a later slot only itself.
 * Returns { removed }.
 */
function deleteEntry(db, fields = {}, ctx = {}) {
  const staffId = parseId(fields.staff_id, 'Person');
  if (staffId === null) throw bad('Pick a person');
  const person = getStaff(db, staffId);
  if (!person) throw fail(404, 'No such person');
  const date = checkDate(fields.date);
  const slot = parseSlot(fields.slot);
  const rows = dayRows(db, staffId, date);
  const target = rows.find(r => r.slot === slot);
  if (!target) throw fail(404, 'Nothing is set there');
  const removed = slot === 1 ? rows : [target];
  checkRights(db, ctx.user, person, removed, []);
  return withTransaction(db, () => {
    for (const r of removed) {
      db.prepare('DELETE FROM roster_entries WHERE id = ?').run(r.id);
      log(db, ctx, r.id, 'DELETE', r, null);
    }
    return { removed: removed.map(r => r.slot) };
  });
}

// --- the week ---

/**
 * Start the week (ADR-107, C-12): for each active person of the site, last
 * week's REST_DAY goes onto the same weekday of this week when that person
 * has no entry that day. Refused once the week has a day off at the site.
 * `date` is any date in the week. Returns { monday, copied }.
 */
function startWeek(db, siteCode, date, ctx = {}) {
  const site = checkSite(db, siteCode);
  const monday = mondayOf(checkDate(date, 'monday'));
  const dates = weekDates(monday);
  const already = db.prepare(`SELECT 1 FROM roster_entries WHERE site_code = ? AND status = 'REST_DAY'
                               AND business_date BETWEEN ? AND ?`).get(site, dates[0], dates[6]);
  if (already) throw bad('Day offs are already set for this week');
  const people = db.prepare(`SELECT st.id FROM staff st JOIN stations m ON m.id = st.main_station_id
                              WHERE m.site_code = ? AND st.active = 1 ORDER BY st.id`).all(site);
  const userId = ctx.user ? ctx.user.id : null;
  return withTransaction(db, () => {
    let copied = 0;
    for (const { id } of people) {
      for (const day of dates) {
        const last = db.prepare("SELECT 1 FROM roster_entries WHERE staff_id = ? AND business_date = ? AND status = 'REST_DAY'")
          .get(id, addDays(day, -7));
        if (!last || dayRows(db, id, day).length > 0) continue;
        const newId = Number(db.prepare(`INSERT INTO roster_entries (business_date, staff_id, slot, site_code, status, filled,
                                            updated_by_user_id, updated_at)
                                          VALUES (?, ?, 1, ?, 'REST_DAY', 0, ?, datetime('now'))`)
          .run(day, id, site, userId).lastInsertRowid);
        log(db, ctx, newId, 'CREATE', null, db.prepare('SELECT * FROM roster_entries WHERE id = ?').get(newId));
        copied++;
      }
    }
    return { monday, copied };
  });
}

/** The note for a site's day (ADR-107): saved, replaced, or removed by a blank. Returns { note }. */
function setDayNote(db, { site, date, note } = {}, ctx = {}) {
  const code = checkSite(db, site);
  const day = checkDate(date);
  const text = isBlank(note) ? null : String(note).trim();
  const current = db.prepare('SELECT rowid AS row_id, * FROM roster_day_notes WHERE site_code = ? AND business_date = ?').get(code, day);
  const userId = ctx.user ? ctx.user.id : null;
  const snapshot = r => (r ? { site_code: r.site_code, business_date: r.business_date, note: r.note,
    updated_by_user_id: r.updated_by_user_id, updated_at: r.updated_at } : null);
  if (text === null) {
    if (!current) return { note: null };
    return withTransaction(db, () => {
      db.prepare('DELETE FROM roster_day_notes WHERE site_code = ? AND business_date = ?').run(code, day);
      log(db, ctx, current.row_id, 'DELETE', snapshot(current), null, 'roster_day_notes');
      return { note: null };
    });
  }
  return withTransaction(db, () => {
    if (current) {
      db.prepare("UPDATE roster_day_notes SET note = ?, updated_by_user_id = ?, updated_at = datetime('now') WHERE site_code = ? AND business_date = ?")
        .run(text, userId, code, day);
    } else {
      db.prepare("INSERT INTO roster_day_notes (site_code, business_date, note, updated_by_user_id, updated_at) VALUES (?, ?, ?, ?, datetime('now'))")
        .run(code, day, text, userId);
    }
    const after = db.prepare('SELECT rowid AS row_id, * FROM roster_day_notes WHERE site_code = ? AND business_date = ?').get(code, day);
    log(db, ctx, after.row_id, current ? 'UPDATE' : 'CREATE', snapshot(current), snapshot(after), 'roster_day_notes');
    return { note: after.note };
  });
}

/**
 * The short rows of a site's day (ADR-133), for "Needs you" and roster-fill:
 * each active row (or a station without active rows, by its own minimum) with
 * fewer people on duty there that day than its minimum. A minimum of 0 is
 * never short; a person with two jobs counts at each. In station order.
 * [{ station_id, station_name, station_shift_id, row_name, minimum, on_duty }]
 */
function shortRows(db, siteCode, date) {
  const stations = db.prepare('SELECT * FROM stations WHERE site_code = ? AND active = 1 ORDER BY sort_order, id').all(siteCode);
  const atRow = db.prepare(`SELECT COUNT(DISTINCT staff_id) AS n FROM roster_entries
                             WHERE business_date = ? AND status = 'ON_DUTY' AND station_shift_id = ?`);
  const atStation = db.prepare(`SELECT COUNT(DISTINCT staff_id) AS n FROM roster_entries
                                 WHERE business_date = ? AND status = 'ON_DUTY' AND station_id = ?`);
  const out = [];
  for (const s of stations) {
    const rows = listShifts(db, s.id);
    if (rows.length === 0) {
      const n = atStation.get(date, s.id).n;
      if (s.min_people > 0 && n < s.min_people) {
        out.push({ station_id: s.id, station_name: s.name, station_shift_id: null, row_name: null, minimum: s.min_people, on_duty: n });
      }
      continue;
    }
    for (const r of rows) {
      const n = atRow.get(date, r.id).n;
      if (r.min_people > 0 && n < r.min_people) {
        out.push({ station_id: s.id, station_name: s.name, station_shift_id: r.id, row_name: r.name, minimum: r.min_people, on_duty: n });
      }
    }
  }
  return out;
}

/**
 * A site's week (ADR-133). `date` is any date in it.
 *   stations - the site's stations in order (switched-off ones only when an
 *              entry this week is on them), each with its active rows, its
 *              minimum and its covers' ids in cover order;
 *   people   - the site's active people, its switched-off people with an
 *              entry this week, and visitors placed at the site this week;
 *              grouped by main station (home people first), then by name;
 *   entries  - every slot of those people this week, wherever it is;
 *   day_notes - { date: note }; short - { date: shortRows }.
 */
function getWeek(db, siteCode, date) {
  const site = checkSite(db, siteCode);
  const monday = mondayOf(checkDate(date));
  const dates = weekDates(monday);
  const [from, to] = [dates[0], dates[6]];

  const used = new Set(db.prepare(`SELECT DISTINCT station_id FROM roster_entries
                                     WHERE business_date BETWEEN ? AND ? AND station_id IS NOT NULL`).all(from, to).map(r => r.station_id));
  const covers = db.prepare(`SELECT staff_id FROM staff_stations WHERE station_id = ? AND kind = 'SUB'
                              ORDER BY cover_order IS NULL, cover_order, staff_id`);
  const stations = db.prepare('SELECT * FROM stations WHERE site_code = ? ORDER BY sort_order, id').all(site)
    .filter(s => s.active || used.has(s.id))
    .map(s => ({
      id: s.id, name: s.name, kitchen: s.kitchen, min_people: s.min_people, active: s.active, sort_order: s.sort_order,
      rows: listShifts(db, s.id).map(r => ({ id: r.id, name: r.name, kind: r.kind, min_people: r.min_people })),
      covers: covers.all(s.id).map(c => c.staff_id),
    }));

  const people = db.prepare(`
    SELECT st.id, st.name, st.active, st.usual_break, st.main_station_id, m.name AS main_station_name,
           m.kitchen AS main_kitchen, m.site_code AS home_site
      FROM staff st JOIN stations m ON m.id = st.main_station_id
     WHERE (m.site_code = ? AND st.active = 1)
        OR (m.site_code = ? AND st.id IN (SELECT staff_id FROM roster_entries WHERE business_date BETWEEN ? AND ?))
        OR st.id IN (SELECT staff_id FROM roster_entries WHERE site_code = ? AND business_date BETWEEN ? AND ?)
     ORDER BY m.site_code = ? DESC, m.site_code, m.sort_order, m.id, LOWER(st.name), st.id`)
    .all(site, site, from, to, site, from, to, site);
  const subsOf = db.prepare(`SELECT station_id FROM staff_stations WHERE staff_id = ? AND kind = 'SUB'
                              ORDER BY cover_order IS NULL, cover_order, station_id`);
  const ids = people.map(p => p.id);
  const entries = ids.length === 0 ? [] : db.prepare(`
    SELECT * FROM roster_entries WHERE business_date BETWEEN ? AND ? AND staff_id IN (${ids.map(() => '?').join(',')})
     ORDER BY business_date, staff_id, slot`).all(from, to, ...ids).map(r => entryView(db, r));

  const day_notes = {};
  for (const n of db.prepare('SELECT business_date, note FROM roster_day_notes WHERE site_code = ? AND business_date BETWEEN ? AND ?')
    .all(site, from, to)) day_notes[n.business_date] = n.note;
  const short = {};
  for (const d of dates) short[d] = shortRows(db, site, d);

  return {
    site_code: site,
    monday,
    dates,
    stations,
    people: people.map(p => ({ ...p, visitor: p.home_site !== site, subs: subsOf.all(p.id).map(r => r.station_id) })),
    entries,
    day_notes,
    short,
  };
}

/** True when the site has any entry in the week after the one holding `date`. */
function nextWeekHasEntries(db, siteCode, date) {
  const next = addDays(mondayOf(checkDate(date)), 7);
  return Boolean(db.prepare('SELECT 1 FROM roster_entries WHERE site_code = ? AND business_date BETWEEN ? AND ?')
    .get(siteCode, next, addDays(next, 6)));
}

module.exports = {
  STATUSES,
  addDays, weekDates,
  checkRights,
  setEntry, deleteEntry,
  startWeek, setDayNote,
  shortRows, getWeek, nextWeekHasEntries,
};

// Step roster-week (ADR-013, ADR-037, ADR-096, ADR-107, ADR-129, ADR-130,
// ADR-133): the weekly roster - each person's day (on duty at a station and
// its row, or a day off), more jobs on the same day, Start the week (last
// week's day offs), a note for the day, and the short rows ("Needs you").
// Weeks run Monday to Sunday (businessDay.js' mondayOf).
// Step roster-day-status (ADR-096, ADR-107, ADR-129, ADR-130): absent (with
// its cover in one Save), leave and sick leave over dates, floater, covering
// someone, swap days, the day's totals (headCount) and the month counts.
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
//     roster_kitchen; and sets or removes the day off - and (ADR-136) the
//     Absent, Sick and Leave - of a person whose main station is a kitchen
//     station, with roster_kitchen at their home site.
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
const { mondayOf, businessDate } = require('../businessDay.js');
const { isIsoDate } = require('../validate.js');
const { getStation, getShift, listShifts } = require('./stations.js');
const { getStaff } = require('./staff.js');

// All six from day one (roster-week); roster-day-status sets the other four.
// Every status but ON_DUTY is the whole day (slot 1) with no station, at the
// person's home site.
const STATUSES = ['ON_DUTY', 'REST_DAY', 'LEAVE', 'SICK_LEAVE', 'ABSENT', 'FLOATER'];
const LEAVES = ['LEAVE', 'SICK_LEAVE'];
// The words a refusal uses for a whole-day status.
const WHOLE_DAY = { REST_DAY: 'A day off', LEAVE: 'Leave', SICK_LEAVE: 'Sick leave', ABSENT: 'Absent', FLOATER: 'A floater' };
const LOWER_WORD = { REST_DAY: 'on a day off', LEAVE: 'on leave', SICK_LEAVE: 'on sick leave', ABSENT: 'absent', FLOATER: 'a floater' };
// The whole-day statuses roster_kitchen may set for kitchen people at its
// site (ADR-107 day offs; ADR-136 Absent, Sick and Leave), with the word a
// refusal uses. Floater stays with roster_all.
const KITCHEN_WHOLE_DAY = { REST_DAY: 'day offs', ABSENT: 'absences', SICK_LEAVE: 'sick leave', LEAVE: 'leave' };
// A sanity bound against nonsense dates, not a policy: leave has no cap
// (Cowork 2026-12-03, issue #120), but a year and a day is a typo.
const MAX_LEAVE_DAYS = 366;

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
    } else if (KITCHEN_WHOLE_DAY[entry.status]) {
      // ADR-136: Absent, Sick and Leave reach as far as day offs.
      if (!main.kitchen || !can(db, user, 'roster_kitchen', home)) {
        refuse(`You can set ${KITCHEN_WHOLE_DAY[entry.status]} for kitchen people only. ${person.name} is not one.`);
      }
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

// The person for `value`, or a 400 / 404.
function personOf(db, value, label = 'Person') {
  const id = parseId(value, label);
  if (id === null) throw bad(`Pick a ${label.toLowerCase()}`);
  const person = getStaff(db, id);
  if (!person) throw fail(404, 'No such person');
  return person;
}

// The entry of whoever covers `staffId` that day (ON_DUTY with
// covering_staff_id = staffId), in any slot - a "both" cover sits in a later
// slot (ADR-131; issue #126, roster-fill-ii decision 4) - lowest slot first,
// or null.
const coverEntryOf = (db, staffId, date) => db.prepare(`SELECT * FROM roster_entries WHERE business_date = ? AND covering_staff_id = ?
  AND status = 'ON_DUTY' ORDER BY slot, id`).get(date, staffId) || null;

// "Dan still covers Ana" for the covers left behind when `person` stops being
// absent on `dates` (their cover's entry is not changed), or null.
function leftCovers(db, person, dates) {
  const names = [...new Set(dates.map(d => coverEntryOf(db, person.id, d)).filter(Boolean).map(c => getStaff(db, c.staff_id).name))];
  return names.length ? `${names.join(' and ')} still ${names.length > 1 ? 'cover' : 'covers'} ${person.name}: change ${names.length > 1 ? 'them' : names[0]} on their own sheet` : null;
}

const jobName = (db, job) => (job.station_shift_id ? getShift(db, job.station_shift_id).name : getStation(db, job.station_id).name);

/**
 * Writes one slot of a person's day: updates `current` or inserts a new row,
 * with its activity_log row. A hand change sets filled = 0. Inside a
 * transaction. `next` has site_code, station_id, station_shift_id, status,
 * reason, covering_staff_id, break_text, note. Returns the row written.
 */
function putRow(db, ctx, current, { date, staffId, slot }, next) {
  const userId = ctx.user ? ctx.user.id : null;
  const values = [next.site_code, next.station_id ?? null, next.station_shift_id ?? null, next.status, next.reason ?? null,
    next.covering_staff_id ?? null, next.break_text ?? null, next.note ?? null, userId];
  let id;
  if (current) {
    db.prepare(`UPDATE roster_entries SET site_code = ?, station_id = ?, station_shift_id = ?, status = ?, reason = ?,
                  covering_staff_id = ?, break_text = ?, note = ?, filled = 0, updated_by_user_id = ?, updated_at = datetime('now')
                WHERE id = ?`).run(...values, current.id);
    id = current.id;
  } else {
    id = Number(db.prepare(`INSERT INTO roster_entries (business_date, staff_id, slot, site_code, station_id, station_shift_id, status,
                              reason, covering_staff_id, break_text, note, filled, updated_by_user_id, updated_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, datetime('now'))`)
      .run(date, staffId, slot, ...values).lastInsertRowid);
  }
  const after = db.prepare('SELECT * FROM roster_entries WHERE id = ?').get(id);
  log(db, ctx, id, current ? 'UPDATE' : 'CREATE', current, after);
  return after;
}

function removeRows(db, ctx, rows) {
  for (const r of rows) {
    db.prepare('DELETE FROM roster_entries WHERE id = ?').run(r.id);
    log(db, ctx, r.id, 'DELETE', r, null);
  }
}

// A whole-day entry (every status but ON_DUTY) at the person's home site.
const wholeDay = (db, person, status, reason, note) => ({ status, station_id: null, station_shift_id: null,
  site_code: homeSiteOf(db, person), reason, covering_staff_id: null, break_text: null, note });

/**
 * The covered person's "also works" job (ADR-107, C-16 item 4), as an ON_DUTY
 * placement covering them, or null: none set, its station or row switched
 * off, or already one of `jobs`.
 */
function alsoJob(db, covered, jobs) {
  if (!covered.also_station_id) return null;
  const station = getStation(db, covered.also_station_id);
  if (!station || !station.active) return null;
  const shift = covered.also_shift_id ? getShift(db, covered.also_shift_id) : null;
  if (covered.also_shift_id && (!shift || !shift.active)) return null;
  const job = { status: 'ON_DUTY', station_id: station.id, station_shift_id: shift ? shift.id : null, site_code: station.site_code,
    reason: null, covering_staff_id: covered.id, break_text: null, note: null };
  return jobs.some(j => sameJob(j, job)) ? null : job;
}

/**
 * Sets one job of a person's day. fields: { staff_id, date, slot (default 1),
 * status, station_id, station_shift_id, break_text, note, reason,
 * covering_staff_id }. ON_DUTY is a job at a station; any other status is the
 * whole day (slot 1, no station). Leave needs a reason. Covering someone is
 * ON_DUTY with covering_staff_id: another person, whose own entry is not
 * changed (`warning` says so when they are on duty that day); the cover also
 * gets that person's "also works" job as another placement (ADR-107).
 * Returns { entry, removed: [the other jobs removed], added, warning }.
 */
function setEntry(db, fields = {}, ctx = {}) {
  const person = personOf(db, fields.staff_id);
  const staffId = person.id;
  const date = checkDate(fields.date);
  const slot = parseSlot(fields.slot);
  const status = String(fields.status ?? '').trim().toUpperCase();
  if (!STATUSES.includes(status)) throw bad('Pick On duty, Day off, Absent, Sick leave, Leave or Floater');
  if (!person.active) throw bad(`${person.name} is switched off.`);
  const reason = textOrNull(fields.reason);
  if (status === 'LEAVE' && !reason) throw bad('Leave needs a reason');
  const coveringId = parseId(fields.covering_staff_id, 'Covering');
  let covered = null;
  if (coveringId !== null) {
    if (status !== 'ON_DUTY') throw bad('Covering is only for someone on duty');
    if (coveringId === staffId) throw bad('Covering is for another person');
    covered = getStaff(db, coveringId);
    if (!covered) throw fail(404, 'No such person to cover');
    if (!covered.active) throw bad(`${covered.name} is switched off.`);
  }

  let next;
  if (status === 'ON_DUTY') {
    const { station, shiftId } = checkPlacement(db, fields);
    next = { status, station_id: station.id, station_shift_id: shiftId, site_code: station.site_code, reason: null,
      covering_staff_id: coveringId, break_text: textOrNull(fields.break_text), note: textOrNull(fields.note) };
  } else {
    if (!isBlank(fields.station_id) || !isBlank(fields.station_shift_id)) throw bad(`${WHOLE_DAY[status]} has no station`);
    if (slot !== 1) throw bad(`${WHOLE_DAY[status]} is the whole day`);
    next = wholeDay(db, person, status, reason, textOrNull(fields.note));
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
  if (kept.some(r => sameJob(r, next))) throw bad(`${person.name} already works ${jobName(db, next)} that day`);
  const extra = covered ? alsoJob(db, covered, [...kept, next]) : null;

  checkRights(db, ctx.user, person, [...(current ? [current] : []), ...removed], [next, ...(extra ? [extra] : [])]);

  const coveredFirst = covered ? dayRows(db, covered.id, date).find(r => r.slot === 1) : null;
  const onDutyWarning = coveredFirst && coveredFirst.status === 'ON_DUTY' ? `${covered.name} is on duty that day` : null;
  // An absent person set to something else: their cover's entry stays, and the sheet says so.
  const coverWarning = slot === 1 && current && current.status === 'ABSENT' && status !== 'ABSENT' ? leftCovers(db, person, [date]) : null;
  const warning = [onDutyWarning, coverWarning].filter(Boolean).join('. ') || null;

  return withTransaction(db, () => {
    removeRows(db, ctx, removed);
    const after = putRow(db, ctx, current, { date, staffId, slot }, next);
    let added = null;
    if (extra) {
      const top = Math.max(slot, ...kept.map(r => r.slot));
      added = entryView(db, putRow(db, ctx, null, { date, staffId, slot: top + 1 }, extra));
    }
    return { entry: entryView(db, after), removed: removed.map(r => entryView(db, r)), added, warning };
  });
}

/**
 * Leave or sick leave from one day to another (ADR-096): one entry a day,
 * replacing whatever the day had (every slot), in one transaction with its
 * activity_log rows. fields: { staff_id, from, to (default from), type
 * (LEAVE | SICK_LEAVE), reason (required for LEAVE) }.
 * Returns { from, to, days, replaced: placements replaced }.
 */
function setLeave(db, fields = {}, ctx = {}) {
  const person = personOf(db, fields.staff_id);
  const from = checkDate(fields.from, 'from');
  const to = isBlank(fields.to) ? from : checkDate(fields.to, 'to');
  if (to < from) throw bad('The last day is before the first');
  const type = String(fields.type ?? 'LEAVE').trim().toUpperCase();
  if (!LEAVES.includes(type)) throw bad('Pick Leave or Sick leave');
  if (!person.active) throw bad(`${person.name} is switched off.`);
  const reason = textOrNull(fields.reason);
  if (type === 'LEAVE' && !reason) throw bad('Leave needs a reason');
  const dates = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (dates.length === MAX_LEAVE_DAYS) throw bad(`That is more than ${MAX_LEAVE_DAYS} days. Check the dates.`);
    dates.push(d);
  }
  const before = dates.flatMap(d => dayRows(db, person.id, d));
  const next = wholeDay(db, person, type, reason, null);
  checkRights(db, ctx.user, person, before, [next]);
  // Absent days that had a cover: the cover's entry stays, and the sheet says so.
  const warning = leftCovers(db, person, before.filter(r => r.slot === 1 && r.status === 'ABSENT').map(r => r.business_date));
  return withTransaction(db, () => {
    for (const date of dates) {
      const rows = before.filter(r => r.business_date === date);
      removeRows(db, ctx, rows.filter(r => r.slot !== 1));
      putRow(db, ctx, rows.find(r => r.slot === 1) || null, { date, staffId: person.id, slot: 1 }, next);
    }
    return { from, to, days: dates.length, replaced: before.filter(r => r.status === 'ON_DUTY').length, ...(warning ? { warning } : {}) };
  });
}

/**
 * Absent, with its cover in the same Save (ADR-130). fields: { staff_id,
 * date, reason, cover_staff_id (blank: nobody) }. The absent person's day
 * becomes ABSENT (their other jobs go). The cover takes the absent person's
 * first job, ON_DUTY with covering_staff_id: the cover's own first job moves
 * there (or their day off goes), their other jobs stay, and they also get the
 * absent person's "also works" job (ADR-107). One transaction: a refusal
 * writes neither. Someone already absent keeps the cover they have: the same
 * cover (or none named) leaves that entry alone; a different one is refused,
 * since the job now sits on the first cover's entry (change it on their own
 * sheet). Returns { entry, cover, moved_from, added }.
 */
function setAbsent(db, fields = {}, ctx = {}) {
  const person = personOf(db, fields.staff_id);
  const date = checkDate(fields.date);
  if (!person.active) throw bad(`${person.name} is switched off.`);
  const coverId = parseId(fields.cover_staff_id, 'Cover');
  const rows = dayRows(db, person.id, date);
  const first = rows.find(r => r.slot === 1) || null;
  const next = wholeDay(db, person, 'ABSENT', textOrNull(fields.reason), null);

  let cover = null;
  let plan = null;
  // Already absent with a cover: that cover stays.
  const held = first && first.status === 'ABSENT' ? coverEntryOf(db, person.id, date) : null;
  if (coverId === person.id) throw bad('Pick someone else to cover');
  if (held && coverId !== null && coverId !== held.staff_id) {
    const name = getStaff(db, held.staff_id).name;
    throw bad(`${name} already covers ${person.name}. Change ${name} on their own sheet.`);
  }
  if (coverId !== null && !held) {
    cover = getStaff(db, coverId);
    if (!cover) throw fail(404, 'No such person to cover');
    if (!cover.active) throw bad(`${cover.name} is switched off.`);
    if (!first || first.status !== 'ON_DUTY') throw bad(`${person.name} is not on duty that day: there is no job to cover`);
    const station = getStation(db, first.station_id);
    const shift = first.station_shift_id ? getShift(db, first.station_shift_id) : null;
    if (!station.active || (shift && !shift.active)) throw bad(`${jobName(db, first)} is switched off. Set the cover on their own sheet.`);
    const coverRows = dayRows(db, cover.id, date);
    const coverFirst = coverRows.find(r => r.slot === 1) || null;
    if (coverFirst && !['ON_DUTY', 'REST_DAY'].includes(coverFirst.status)) {
      throw bad(`${cover.name} is ${LOWER_WORD[coverFirst.status]} that day`);
    }
    const job = { status: 'ON_DUTY', station_id: first.station_id, station_shift_id: first.station_shift_id, site_code: first.site_code,
      reason: null, covering_staff_id: person.id, break_text: first.break_text, note: null };
    // The cover's other jobs stay, except one that is now the same job.
    const coverRemoved = coverRows.filter(r => r.slot !== 1 && sameJob(r, job));
    const coverKept = coverRows.filter(r => r.slot !== 1 && !coverRemoved.includes(r));
    const extra = alsoJob(db, person, [job, ...coverKept]);
    plan = { coverFirst, coverRemoved, coverKept, job, extra };
    checkRights(db, ctx.user, cover, [...(coverFirst ? [coverFirst] : []), ...coverRemoved], [job, ...(extra ? [extra] : [])]);
  }
  checkRights(db, ctx.user, person, rows, [next]);

  return withTransaction(db, () => {
    removeRows(db, ctx, rows.filter(r => r.slot !== 1));
    const entry = entryView(db, putRow(db, ctx, first, { date, staffId: person.id, slot: 1 }, next));
    if (!plan) return { entry, cover: held ? entryView(db, held) : null, moved_from: null, added: null };
    removeRows(db, ctx, plan.coverRemoved);
    const after = putRow(db, ctx, plan.coverFirst, { date, staffId: cover.id, slot: 1 }, plan.job);
    let added = null;
    if (plan.extra) {
      const top = Math.max(1, ...plan.coverKept.map(r => r.slot));
      added = entryView(db, putRow(db, ctx, null, { date, staffId: cover.id, slot: top + 1 }, plan.extra));
    }
    const movedFrom = plan.coverFirst && plan.coverFirst.status === 'ON_DUTY' ? entryView(db, plan.coverFirst) : null;
    return { entry, cover: entryView(db, after), moved_from: movedFrom, added };
  });
}

/**
 * Swap days (ADR-130): two people trade their entries (every slot: station,
 * row, status, break) on `date` and on `other_date` (default the same day).
 * On a day-off swap each takes the other's day off. One transaction, one
 * activity_log row for each entry changed. fields: { staff_id, date,
 * other_staff_id, other_date }. Returns { swapped }.
 */
function swapDays(db, fields = {}, ctx = {}) {
  const a = personOf(db, fields.staff_id);
  const b = personOf(db, fields.other_staff_id, 'Other person');
  if (a.id === b.id) throw bad('Pick someone else to swap with');
  const date = checkDate(fields.date);
  const otherDate = isBlank(fields.other_date) ? date : checkDate(fields.other_date, 'other_date');
  for (const p of [a, b]) if (!p.active) throw bad(`${p.name} is switched off.`);
  const days = date === otherDate ? [date] : [date, otherDate];
  const aRows = days.flatMap(d => dayRows(db, a.id, d));
  const bRows = days.flatMap(d => dayRows(db, b.id, d));
  if (!aRows.length && !bRows.length) throw bad(`Neither ${a.name} nor ${b.name} is set on those days`);
  // Swap days stays with roster_all at both people's home sites (ADR-136).
  if (!ctx.user) throw fail(401, 'Log in first');
  for (const p of [a, b]) {
    if (!can(db, ctx.user, 'roster_all', homeSiteOf(db, p))) throw fail(403, `Swapping days needs the full roster switch for ${p.name}.`);
  }
  checkRights(db, ctx.user, a, aRows, bRows);
  checkRights(db, ctx.user, b, bRows, aRows);
  const userId = ctx.user ? ctx.user.id : null;
  const move = db.prepare(`UPDATE roster_entries SET staff_id = ?, slot = ?, site_code = ?, covering_staff_id = ?, filled = 0,
                             updated_by_user_id = ?, updated_at = datetime('now') WHERE id = ?`);
  // An entry keeps its station's site; a whole-day entry takes its new person's home site.
  const moveTo = (row, to) => {
    move.run(to.id, row.slot, row.station_id ? row.site_code : homeSiteOf(db, to),
      row.covering_staff_id === to.id ? null : row.covering_staff_id, userId, row.id);
    log(db, ctx, row.id, 'UPDATE', row, db.prepare('SELECT * FROM roster_entries WHERE id = ?').get(row.id));
  };
  return withTransaction(db, () => {
    // Park a's rows on high slots so the two sets never meet on (date, person, slot).
    for (const r of aRows) db.prepare('UPDATE roster_entries SET slot = ? WHERE id = ?').run(r.slot + 1000, r.id);
    for (const r of bRows) moveTo(r, a);
    for (const r of aRows) moveTo(r, b);
    return { swapped: aRows.length + bRows.length };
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

// --- the Day offs view (step roster-dayoffs, 2026-12-07) ---

// What the Day offs view sets, and the most changes one Save sends.
const DAY_OFF_STATUSES = ['REST_DAY', 'LEAVE'];
const MAX_DAY_OFF_CHANGES = 500;

/**
 * The Day offs view's one Save (POST /api/roster/day-offs). fields: { site,
 * monday (any date in the week shown), changes: [{ staff_id, date, status:
 * REST_DAY | LEAVE | null, reason }] }. Each change, in order, through the
 * existing rules: REST_DAY / LEAVE as setEntry slot 1 (it replaces the day's
 * jobs; LEAVE needs a reason), null as deleteEntry slot 1, only when that day
 * is REST_DAY or LEAVE. One transaction (setEntry and deleteEntry join it):
 * any refusal saves nothing. Refused: an empty list, more than 500 changes,
 * the same person and date twice, a person who is not one of the site's home
 * people. Rights per entry, as setEntry and deleteEntry check them. A change
 * may fall outside the week (Schedule off runs on).
 * Returns getWeek(site, monday) with replaced: [{ date, staff_id, name }] (the
 * on-duty days a day off or leave replaced) and, when an absent day with a
 * cover was replaced, leftCovers' warning.
 */
function setDayOffs(db, fields = {}, ctx = {}) {
  const site = checkSite(db, fields.site);
  const monday = mondayOf(checkDate(fields.monday, 'monday'));
  if (!ctx.user) throw fail(401, 'Log in first');
  const changes = fields.changes;
  if (!Array.isArray(changes) || changes.length === 0) throw bad('Nothing to save');
  if (changes.length > MAX_DAY_OFF_CHANGES) throw bad(`At most ${MAX_DAY_OFF_CHANGES} changes in one Save`);
  const seen = new Set();
  const plan = changes.map((change) => {
    if (!change || typeof change !== 'object' || Array.isArray(change)) throw bad('Each change needs a person and a date');
    const person = personOf(db, change.staff_id);
    const date = checkDate(change.date);
    const status = isBlank(change.status) ? null : String(change.status).trim().toUpperCase();
    if (status !== null && !DAY_OFF_STATUSES.includes(status)) throw bad('Pick Day off or Leave');
    if (homeSiteOf(db, person) !== site) throw bad(`${person.name} is not one of ${site}'s people`);
    const key = `${person.id}|${date}`;
    if (seen.has(key)) throw bad(`${person.name} is in this Save twice for ${date}`);
    seen.add(key);
    const reason = textOrNull(change.reason);
    if (status === 'LEAVE' && !reason) throw bad(`Leave needs a reason (${person.name}, ${date})`);
    return { person, date, status, reason };
  });
  return withTransaction(db, () => {
    const replaced = [];
    const warnings = new Set();
    for (const { person, date, status, reason } of plan) {
      const first = dayRows(db, person.id, date).find(r => r.slot === 1) || null;
      if (status === null) {
        if (!first) throw bad(`${person.name} has nothing set on ${date}`);
        if (!DAY_OFF_STATUSES.includes(first.status)) {
          throw bad(`${person.name} is ${first.status === 'ON_DUTY' ? 'on duty' : LOWER_WORD[first.status]} on ${date}: only a day off or leave is removed here`);
        }
        deleteEntry(db, { staff_id: person.id, date, slot: 1 }, ctx);
      } else {
        const out = setEntry(db, { staff_id: person.id, date, slot: 1, status, reason }, ctx);
        if (first && first.status === 'ON_DUTY') replaced.push({ date, staff_id: person.id, name: person.name });
        if (out.warning) warnings.add(out.warning);
      }
    }
    const warning = [...warnings].join('. ');
    return { ...getWeek(db, site, monday), replaced, ...(warning ? { warning } : {}) };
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
 * The day's totals at a site (ADR-096, ADR-107): people, not entries - each
 * person counts once, by their first job's site (slot 1), so a visitor
 * placed here counts here and a home person working elsewhere does not.
 *   present - ON_DUTY + FLOATER (the staff-meal prefill, ADR-027);
 *   day_off - REST_DAY; leave - LEAVE + SICK_LEAVE (sick_leave is its part);
 *   absent, floater; head_count - present + day_off + leave + absent
 *   (roster-fill-ii decision 2: an absent person is still on the roster).
 * roster_set is false when the site has no entry that day ("Roster not set
 * for this day"; all totals 0). A switched-off person counts on past days
 * only. OJT are never on the roster (ADR-037).
 */
function headCount(db, siteCode, date, today = businessDate(new Date())) {
  const site = checkSite(db, siteCode);
  const day = checkDate(date);
  const rows = db.prepare(`SELECT e.status, st.active FROM roster_entries e JOIN staff st ON st.id = e.staff_id
                            WHERE e.business_date = ? AND e.slot = 1 AND e.site_code = ?`).all(day, site)
    .filter(r => r.active || day < today);
  const n = status => rows.filter(r => r.status === status).length;
  const out = {
    present: n('ON_DUTY') + n('FLOATER'),
    day_off: n('REST_DAY'),
    leave: n('LEAVE') + n('SICK_LEAVE'),
    sick_leave: n('SICK_LEAVE'),
    absent: n('ABSENT'),
    floater: n('FLOATER'),
  };
  out.head_count = out.present + out.day_off + out.leave + out.absent;
  out.roster_set = Boolean(db.prepare('SELECT 1 FROM roster_entries WHERE business_date = ? AND site_code = ?').get(day, site));
  return out;
}

/**
 * Each home person's Absent, Leave and Sick days in the month the week of
 * `date` mostly falls in (ADR-129, ADR-130; Cowork 2026-12-03, issue #120): a
 * week over two months counts the month with at least 4 of its 7 days, which
 * is always the month of its Thursday. { month: 'YYYY-MM', by_staff: { id:
 * { absent, leave, sick_leave } } }, only people with any. The route shows
 * them to roster makers and management only.
 */
function monthCounts(db, siteCode, date) {
  const site = checkSite(db, siteCode);
  const month = addDays(mondayOf(checkDate(date)), 3).slice(0, 7);
  const rows = db.prepare(`
    SELECT e.staff_id, e.status, COUNT(*) AS n FROM roster_entries e
      JOIN staff st ON st.id = e.staff_id JOIN stations m ON m.id = st.main_station_id
     WHERE m.site_code = ? AND e.slot = 1 AND e.status IN ('ABSENT', 'LEAVE', 'SICK_LEAVE')
       AND e.business_date BETWEEN ? AND ?
     GROUP BY e.staff_id, e.status`).all(site, `${month}-01`, `${month}-31`);
  const by_staff = {};
  for (const r of rows) {
    const counts = by_staff[r.staff_id] || (by_staff[r.staff_id] = { absent: 0, leave: 0, sick_leave: 0 });
    counts[r.status.toLowerCase()] = r.n;
  }
  return { month, by_staff };
}

/**
 * A site's week (ADR-133). `date` is any date in it.
 *   stations - the site's stations in order (switched-off ones only when an
 *              entry this week is on them), each with its active rows, its
 *              minimum and its covers' ids in cover order;
 *   people   - the site's active people, its switched-off people with an
 *              entry this week, and visitors placed at the site this week;
 *              grouped by main station (home people first), then by name;
 *              then (roster-day-status, the 2026-12-03 follow-up) the
 *              site's covers from other restaurants not placed here this
 *              week, cover_only with covers_here (station ids), and none of
 *              their entries;
 *   entries  - every slot of those people this week, wherever it is;
 *   day_notes - { date: note }; short - { date: shortRows };
 *   totals   - { date: headCount };
 *   swaps    - [{ date, staff_id, with_staff_id }], each swap on both
 *              people's affected days (from activity_log).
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

  // A standing cover at one of this site's stations whose home is elsewhere
  // and who is not already listed: shown on People, read only here.
  const listed = new Set(ids);
  const coverOnly = db.prepare(`
    SELECT st.id, st.name, st.active, st.usual_break, st.main_station_id, m.name AS main_station_name,
           m.kitchen AS main_kitchen, m.site_code AS home_site, s.id AS cover_station_id
      FROM staff_stations ss JOIN stations s ON s.id = ss.station_id
      JOIN staff st ON st.id = ss.staff_id JOIN stations m ON m.id = st.main_station_id
     WHERE ss.kind = 'SUB' AND s.site_code = ? AND s.active = 1 AND st.active = 1 AND m.site_code <> ?
     ORDER BY m.site_code, LOWER(st.name), st.id, s.sort_order, s.id`).all(site, site)
    .filter(p => !listed.has(p.id));
  const covering = new Map();
  for (const { cover_station_id, ...p } of coverOnly) {
    if (!covering.has(p.id)) covering.set(p.id, { ...p, covers_here: [] });
    covering.get(p.id).covers_here.push(cover_station_id);
  }

  // Swaps (ADR-130) leave no mark on the entries themselves: swapDays logs
  // each moved entry as an activity_log UPDATE whose before and after name
  // different people. Each swap shows on both people's affected days.
  const swapSeen = new Set();
  const swaps = [];
  for (const s of db.prepare(`
    SELECT json_extract(after, '$.business_date') AS date, json_extract(before, '$.staff_id') AS a, json_extract(after, '$.staff_id') AS b
      FROM activity_log
     WHERE entity_type = 'roster_entries' AND action = 'UPDATE'
       AND json_extract(after, '$.business_date') BETWEEN ? AND ?
       AND json_extract(before, '$.staff_id') <> json_extract(after, '$.staff_id')
     ORDER BY id`).all(from, to)) {
    for (const [staffId, withId] of [[s.a, s.b], [s.b, s.a]]) {
      const key = `${s.date}|${staffId}|${withId}`;
      if (swapSeen.has(key) || !listed.has(staffId)) continue;
      swapSeen.add(key);
      swaps.push({ date: s.date, staff_id: staffId, with_staff_id: withId });
    }
  }

  const day_notes = {};
  for (const n of db.prepare('SELECT business_date, note FROM roster_day_notes WHERE site_code = ? AND business_date BETWEEN ? AND ?')
    .all(site, from, to)) day_notes[n.business_date] = n.note;
  const short = {};
  const totals = {};
  for (const d of dates) {
    short[d] = shortRows(db, site, d);
    totals[d] = headCount(db, site, d);
  }

  return {
    site_code: site,
    monday,
    dates,
    stations,
    people: [
      ...people.map(p => ({ ...p, visitor: p.home_site !== site, subs: subsOf.all(p.id).map(r => r.station_id) })),
      ...[...covering.values()].map(p => ({ ...p, visitor: true, cover_only: true, subs: subsOf.all(p.id).map(r => r.station_id) })),
    ],
    entries,
    day_notes,
    short,
    totals,
    swaps,
  };
}

/** True when the site has any entry in the week after the one holding `date`. */
function nextWeekHasEntries(db, siteCode, date) {
  const next = addDays(mondayOf(checkDate(date)), 7);
  return Boolean(db.prepare('SELECT 1 FROM roster_entries WHERE site_code = ? AND business_date BETWEEN ? AND ?')
    .get(siteCode, next, addDays(next, 6)));
}

// --- Fill (step roster-fill: ADR-096, ADR-107, ADR-130, ADR-131 and the
// 2026-12-04 block) ---
//
// Fill places, day by day from Monday, every active person whose home site is
// the site and who has no entry that day; nobody else gets anything from Fill
// (a cover from another restaurant, anyone placed by hand). An existing entry
// is never changed. Each day is planned in memory, then written (filled = 1,
// a CREATE activity_log row each) before the next day is planned, so "closed
// yesterday" reads the day Fill just wrote. The same input always gives the
// same result: every choice below ends in a fixed order (row order, name, id).

// A person away from their station that day, for a cover (2026-12-04): a
// floater is at work but at no station.
const AWAY = ['REST_DAY', 'LEAVE', 'SICK_LEAVE', 'ABSENT', 'FLOATER'];

const byName = (a, b) => {
  const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return x < y ? -1 : x > y ? 1 : a.id - b.id;
};

// The counting key of a job, as shortRows counts: a row by its id; a station
// without active rows by the station.
const jobKey = (stationId, shiftId, rowless) => (rowless || !shiftId ? `s${stationId}` : `r${shiftId}`);

/**
 * The site's active stations in order, each with its active rows; a station
 * without rows is one row (its own minimum, kind NONE). Each row: { key,
 * index, station, shift, kind, min }.
 */
function fillLayout(db, site) {
  return db.prepare('SELECT * FROM stations WHERE site_code = ? AND active = 1 ORDER BY sort_order, id').all(site).map(station => {
    const shifts = listShifts(db, station.id);
    const rows = shifts.length
      ? shifts.map((shift, index) => ({ key: `r${shift.id}`, index, station, shift, kind: shift.kind, min: shift.min_people }))
      : [{ key: `s${station.id}`, index: 0, station, shift: null, kind: 'NONE', min: station.min_people }];
    return { station, rows };
  });
}

/**
 * Plans and writes one day of Fill. Returns { written: entries written,
 * unplaced: [{ date, staff_id, name, reason }] }.
 * `layout` is fillLayout's; `people` the site's active home people by name.
 */
function fillDay(db, ctx, layout, people, day) {
  const userId = ctx.user ? ctx.user.id : null;
  const stationOf = new Map(layout.map(s => [s.station.id, s]));
  const rowOf = new Map(layout.flatMap(s => s.rows.map(r => [r.key, r])));
  const existing = db.prepare('SELECT * FROM roster_entries WHERE business_date = ? ORDER BY staff_id, slot').all(day);
  const taken = new Set(existing.map(e => e.staff_id));

  // People on duty at each row (any slot, anyone - visitors too), as shortRows counts.
  const count = new Map();
  const add = (key, id) => {
    if (!count.has(key)) count.set(key, new Map());
    const m = count.get(key);
    m.set(id, (m.get(id) || 0) + 1);
  };
  const drop = (key, id) => {
    const m = count.get(key);
    if (m.get(id) > 1) m.set(id, m.get(id) - 1); else m.delete(id);
  };
  const n = key => (count.has(key) ? count.get(key).size : 0);
  for (const e of existing) {
    if (e.status !== 'ON_DUTY' || e.station_id === null) continue;
    const s = stationOf.get(e.station_id);
    add(jobKey(e.station_id, e.station_shift_id, s && s.rows[0].shift === null), e.staff_id);
  }

  // The rest rule (ADR-096): yesterday's closer (any slot; Monday reads last
  // Sunday) is never placed on an opener row.
  const closed = new Set(db.prepare(`SELECT DISTINCT e.staff_id FROM roster_entries e JOIN station_shifts sh ON sh.id = e.station_shift_id
                                      WHERE e.business_date = ? AND e.status = 'ON_DUTY' AND sh.kind = 'CLOSER'`)
    .all(addDays(day, -1)).map(r => r.staff_id));
  const allowed = (p, kind) => !(kind === 'OPENER' && closed.has(p.id));

  // The plan: staff id -> { person, jobs: [{ key, station_id, shift_id, kind, covering }], kept, moved }.
  const plan = new Map();
  const hasJob = (entry, key) => entry.jobs.some(j => j.key === key);
  const job = (row, covering = null) => ({ key: row.key, station_id: row.station.id, shift_id: row.shift ? row.shift.id : null,
    site_code: row.station.site_code, kind: row.kind, covering });
  const moveFirst = (entry, row, covering = null) => {
    drop(entry.jobs[0].key, entry.person.id);
    entry.jobs[0] = { ...job(row, covering), break_text: entry.jobs[0].break_text };
    add(row.key, entry.person.id);
  };
  const addJob = (entry, j) => { entry.jobs.push(j); add(j.key, entry.person.id); };

  // Rows by need: furthest below its minimum, then the fewest people, then row order.
  const neediest = rows => [...rows].sort((a, b) => (b.min - n(b.key)) - (a.min - n(a.key)) || n(a.key) - n(b.key) || a.index - b.index)[0];

  // A person's ON_DUTY job at `s` on `date` that has a row (lowest slot first), or null.
  const jobAt = (p, date, s) => db.prepare(`SELECT e.station_shift_id, sh.kind FROM roster_entries e JOIN station_shifts sh ON sh.id = e.station_shift_id
                                             WHERE e.staff_id = ? AND e.business_date = ? AND e.status = 'ON_DUTY' AND e.station_id = ?
                                             ORDER BY e.slot LIMIT 1`).get(p.id, date, s.station.id) || null;
  // Row choice (ADR-131 then ADR-107): last week's same-weekday row; else
  // yesterday's row; else the neediest allowed row of yesterday's kind. Null
  // when none applies.
  function preferred(p, s) {
    if (s.rows[0].shift === null) return null;
    const lastWeek = jobAt(p, addDays(day, -7), s);
    const lastRow = lastWeek && rowOf.get(`r${lastWeek.station_shift_id}`);
    if (lastRow && allowed(p, lastRow.kind)) return lastRow;
    const yesterday = jobAt(p, addDays(day, -1), s);
    if (!yesterday) return null;
    const yRow = rowOf.get(`r${yesterday.station_shift_id}`);
    if (yRow && allowed(p, yRow.kind)) return yRow;
    const same = s.rows.filter(r => r.kind === yesterday.kind && allowed(p, r.kind));
    return same.length ? neediest(same) : null;
  }

  // Who Fill tried and could not place (roster-fill-ii decision 1).
  const unplaced = [];
  // 1-2. Free people go to their main station: those with a kept row first, then by name.
  const free = people.filter(p => !taken.has(p.id) && stationOf.has(p.main_station_id));
  const keeps = new Set(free.filter(p => preferred(p, stationOf.get(p.main_station_id))).map(p => p.id));
  for (const p of [...free.filter(x => keeps.has(x.id)), ...free.filter(x => !keeps.has(x.id))]) {
    const s = stationOf.get(p.main_station_id);
    const kept = preferred(p, s);
    const row = kept || neediest(s.rows.filter(r => allowed(p, r.kind)));
    if (!row) {
      const barred = s.rows.length > 0 && closed.has(p.id) && s.rows.every(r => !allowed(p, r.kind));
      unplaced.push({ date: day, staff_id: p.id, name: p.name, reason: barred ? 'closed last night' : 'no open row' });
      continue;
    }
    const entry = { person: p, jobs: [{ ...job(row), break_text: p.usual_break || null }], kept: Boolean(kept), moved: false };
    plan.set(p.id, entry);
    add(row.key, p.id);
  }

  // "Also works" (ADR-107; also_station_id, with also_shift_id when that
  // station has rows; it may be at another restaurant) for `owner`, worked by
  // `entry`'s person: a job, or null when switched off, not allowed by the
  // rest rule, or already one of their jobs.
  function alsoWorks(owner, entry, covering = null) {
    if (!owner.also_station_id) return null;
    const station = getStation(db, owner.also_station_id);
    if (!station || !station.active) return null;
    const rows = listShifts(db, station.id);
    let shift = null;
    if (owner.also_shift_id) {
      shift = getShift(db, owner.also_shift_id);
      if (!shift || !shift.active || shift.station_id !== station.id) return null;
    } else if (rows.length) {
      return null;
    }
    const kind = shift ? shift.kind : 'NONE';
    if (!allowed(entry.person, kind)) return null;
    const key = jobKey(station.id, shift ? shift.id : null, rows.length === 0);
    if (hasJob(entry, key)) return null;
    return { key, station_id: station.id, shift_id: shift ? shift.id : null, site_code: station.site_code, kind, covering };
  }

  // 3. Also works: the next slot.
  for (const entry of plan.values()) {
    const extra = alsoWorks(entry.person, entry);
    if (extra) addJob(entry, extra);
  }

  // Fill-placed people whose first job is on a row above its minimum, best
  // donors first: the most above, then row order; unkept before kept; name.
  const donors = (filter) => [...plan.values()]
    .filter(e => { const r = rowOf.get(e.jobs[0].key); return r && n(r.key) > r.min && filter(e, r); })
    .sort((a, b) => {
      const [ra, rb] = [rowOf.get(a.jobs[0].key), rowOf.get(b.jobs[0].key)];
      return (n(rb.key) - rb.min) - (n(ra.key) - ra.min) || ra.station.sort_order - rb.station.sort_order
        || ra.station.id - rb.station.id || ra.index - rb.index || Number(a.kept) - Number(b.kept) || byName(a.person, b.person);
    });

  // 4. Balance: a short row takes from another row of the same station above its minimum.
  for (const s of layout) {
    for (const row of s.rows) {
      while (n(row.key) < row.min) {
        const [take] = donors((e, r) => r.station.id === s.station.id && r.key !== row.key && allowed(e.person, row.kind) && !hasJob(e, row.key));
        if (!take) break;
        moveFirst(take, row);
      }
    }
  }

  // Who a cover at `s` covers: its main person away that day (slot 1 is a
  // day off, leave, sick, absent or floater), first by name, not yet
  // covered by anyone; or null.
  const covered = new Set(existing.filter(e => e.covering_staff_id !== null).map(e => e.covering_staff_id));
  const firstOf = new Map(existing.filter(e => e.slot === 1).map(e => [e.staff_id, e]));
  const awayAt = s => db.prepare('SELECT * FROM staff WHERE main_station_id = ? AND active = 1').all(s.station.id).sort(byName)
    .find(p => firstOf.has(p.id) && AWAY.includes(firstOf.get(p.id).status) && !covered.has(p.id)) || null;
  // The station's covers in cover_order, then by name, who are in the plan.
  const coversOf = s => db.prepare(`SELECT ss.staff_id, ss.cover_order, ss.both, st.name FROM staff_stations ss JOIN staff st ON st.id = ss.staff_id
                                     WHERE ss.station_id = ? AND ss.kind = 'SUB'`).all(s.station.id)
    .sort((a, b) => (a.cover_order === null) - (b.cover_order === null) || (a.cover_order || 0) - (b.cover_order || 0)
      || byName({ name: a.name, id: a.staff_id }, { name: b.name, id: b.staff_id }))
    .filter(c => plan.has(c.staff_id)).map(c => ({ entry: plan.get(c.staff_id), both: c.both }));
  // The cover takes the away person's "also works" too (C-16 item 4).
  const takeOver = (away, entry) => (away ? alsoWorks(away, entry, away.id) : null);

  // 5. Covers (ADR-131): a row still short, in station order, takes a cover.
  for (const s of layout) {
    for (const row of s.rows) {
      while (n(row.key) < row.min) {
        const away = awayAt(s);
        let done = false;
        for (const { entry } of coversOf(s)) {
          const cur = rowOf.get(entry.jobs[0].key);
          if (entry.moved || !cur || cur.station.id === s.station.id || !allowed(entry.person, row.kind) || hasJob(entry, row.key)) continue;
          // The also works they would take over, once their first job is on `row`.
          const extra = takeOver(away, { person: entry.person, jobs: [job(row), ...entry.jobs.slice(1)] });
          let ok = n(cur.key) > cur.min || Boolean(extra && extra.key === cur.key);
          if (!ok) {
            // One make-room move: someone else of the cover's station, from a row above its minimum, takes the cover's row.
            const [helper] = donors((e, r) => e !== entry && r.station.id === cur.station.id && r.key !== cur.key
              && allowed(e.person, cur.kind) && !hasJob(e, cur.key));
            if (helper) { moveFirst(helper, cur); ok = true; }
          }
          if (!ok) continue;
          moveFirst(entry, row, away ? away.id : null);
          entry.moved = true;
          const also = takeOver(away, entry);
          if (also) addJob(entry, also);
          if (away) covered.add(away.id);
          done = true;
          break;
        }
        if (!done) break;
      }
    }
  }

  // 5b. Both (ADR-131): a row still short takes, as an extra job, the first
  // cover marked "both" for that station, who keeps their own row. At most
  // one such job per cover per day (#122): the next row takes the next "both"
  // cover, or stays short.
  const bothDone = new Set();
  for (const s of layout) {
    for (const row of s.rows) {
      while (n(row.key) < row.min) {
        const away = awayAt(s);
        const pick = coversOf(s).find(c => c.both && !bothDone.has(c.entry.person.id)
          && allowed(c.entry.person, row.kind) && !hasJob(c.entry, row.key));
        if (!pick) break;
        bothDone.add(pick.entry.person.id);
        addJob(pick.entry, job(row, away ? away.id : null));
        const also = takeOver(away, pick.entry);
        if (also) addJob(pick.entry, also);
        if (away) covered.add(away.id);
      }
    }
  }

  // Write the day.
  const insert = db.prepare(`INSERT INTO roster_entries (business_date, staff_id, slot, site_code, station_id, station_shift_id, status,
                               covering_staff_id, break_text, filled, updated_by_user_id, updated_at)
                             VALUES (?, ?, ?, ?, ?, ?, 'ON_DUTY', ?, ?, 1, ?, datetime('now'))`);
  let written = 0;
  for (const p of people) {
    const entry = plan.get(p.id);
    if (!entry) continue;
    entry.jobs.forEach((j, i) => {
      const id = Number(insert.run(day, p.id, i + 1, j.site_code, j.station_id, j.shift_id, j.covering, j.break_text || null, userId).lastInsertRowid);
      log(db, ctx, id, 'CREATE', null, db.prepare('SELECT * FROM roster_entries WHERE id = ?').get(id));
      written++;
    });
  }
  return { written, unplaced };
}

// Fill and Undo Fill need roster_all at the site (the route checks it too).
function checkFillRights(db, user, site) {
  if (!user) throw fail(401, 'Log in first');
  if (!can(db, user, 'roster_all', site)) throw fail(403, 'You cannot set up the roster at this site.');
}

/**
 * Fill the week (step roster-fill). `date` is any date in the week. One
 * transaction: a refusal or an error writes nothing. Returns { monday,
 * placed: entries written, shorts: [shortRows' shape + date, missing],
 * unplaced: [{ date, staff_id, name, reason }] } - each person Fill tried and
 * could not place: "closed last night" when the rest rule barred every row of
 * their main station, else "no open row" (roster-fill-ii decision 1).
 */
function fillWeek(db, siteCode, date, ctx = {}) {
  const site = checkSite(db, siteCode);
  const monday = mondayOf(checkDate(date, 'monday'));
  checkFillRights(db, ctx.user, site);
  const dates = weekDates(monday);
  const layout = fillLayout(db, site);
  const people = db.prepare(`SELECT st.* FROM staff st JOIN stations m ON m.id = st.main_station_id
                              WHERE m.site_code = ? AND st.active = 1`).all(site).sort(byName);
  if (layout.length === 0 || people.length === 0) throw bad('Add stations and staff first');
  return withTransaction(db, () => {
    let placed = 0;
    const unplaced = [];
    for (const day of dates) {
      const done = fillDay(db, ctx, layout, people, day);
      placed += done.written;
      unplaced.push(...done.unplaced);
    }
    const shorts = dates.flatMap(d => shortRows(db, site, d).map(s => ({ ...s, date: d, missing: s.minimum - s.on_duty })));
    return { monday, placed, shorts, unplaced };
  });
}

/**
 * Undo Fill: removes the week's filled = 1 entries of the site's people
 * (2026-12-04): a Fill-made slot 1 stays when that person-day has a hand-made
 * job (filled = 0), so no slot 2 or later is left without slot 1. One
 * transaction, a DELETE activity_log row each. Returns { monday, removed }.
 */
function undoFill(db, siteCode, date, ctx = {}) {
  const site = checkSite(db, siteCode);
  const monday = mondayOf(checkDate(date, 'monday'));
  checkFillRights(db, ctx.user, site);
  const dates = weekDates(monday);
  const rows = db.prepare(`SELECT e.* FROM roster_entries e JOIN staff st ON st.id = e.staff_id JOIN stations m ON m.id = st.main_station_id
                            WHERE m.site_code = ? AND e.business_date BETWEEN ? AND ? ORDER BY e.business_date, e.staff_id, e.slot`)
    .all(site, dates[0], dates[6]);
  const days = new Map();
  for (const r of rows) {
    const k = `${r.business_date}|${r.staff_id}`;
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(r);
  }
  const gone = [];
  for (const list of days.values()) {
    const byHand = list.some(r => r.filled === 0);
    gone.push(...list.filter(r => r.filled === 1 && !(r.slot === 1 && byHand)));
  }
  return withTransaction(db, () => {
    removeRows(db, ctx, gone);
    return { monday, removed: gone.length };
  });
}

module.exports = {
  STATUSES,
  addDays, weekDates,
  checkRights,
  setEntry, deleteEntry, setLeave, setAbsent, swapDays, setDayOffs,
  startWeek, setDayNote,
  fillWeek, undoFill,
  shortRows, headCount, monthCounts, getWeek, nextWeekHasEntries,
};

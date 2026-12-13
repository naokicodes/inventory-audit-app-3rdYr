// Step roster-week (ADR-096, ADR-107, ADR-129, ADR-130, ADR-133): the Roster
// page's reads and writes. Scoped paths only, never a bare router.use.
//
// Reads (ADR-133): a login, and a site the person can use (management and
// admins every site) - 401 logged out, 403 another restaurant.
// Writes: a person's entry is checked by the engine (roster_all at their home
// site, or roster_kitchen on kitchen jobs - roster.js' checkRights); Start
// the week and the day note need roster_all at that site.
// Step roster-day-status: the head count read; leave, absent (with its
// cover) and swap days, each checked by the engine like an entry.

const express = require('express');
const db = require('../db/connection.js');
const { can } = require('../db/permissions.js');
const { canUseSite } = require('../db/siteAccess.js');
const { businessDate } = require('../businessDay.js');
const { isIsoDate } = require('../validate.js');
const stations = require('../engines/stations.js');
const roster = require('../engines/roster.js');
const tonight = require('../engines/tonightPicks.js');

const router = express.Router();

const ctx = req => ({ user: req.user, actor: req.user.name, source: 'MANUAL' });
const pick = (body, keys) => Object.fromEntries(keys.filter(k => k in (body || {})).map(k => [k, body[k]]));
const ENTRY_FIELDS = ['staff_id', 'date', 'slot', 'status', 'station_id', 'station_shift_id', 'break_text', 'note',
  'reason', 'covering_staff_id'];
const NOT_YOURS = "This restaurant isn't one of yours.";

// Runs one engine call and answers; an engine refusal is its status and message.
function answer(res, fn) {
  try {
    res.json({ ok: true, ...fn() });
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
}

const siteCodes = () => db.prepare('SELECT code FROM restaurants UNION SELECT code FROM commissaries ORDER BY code')
  .all().map(r => r.code).filter(code => code !== null);

// The stations the viewer may place people at, with their active rows: with
// roster_all at the site, every active station of every site (a person may
// work another restaurant that day); otherwise the kitchen stations of the
// sites where the viewer has roster_kitchen.
function stationChoices(user, site) {
  const all = can(db, user, 'roster_all', site);
  return siteCodes().flatMap(code => {
    const kitchenHere = can(db, user, 'roster_kitchen', code);
    if (!all && !kitchenHere) return [];
    return stations.listStations(db, { siteCode: code, activeOnly: true })
      .filter(s => all || s.kitchen)
      .map(s => ({
        id: s.id, site_code: s.site_code, name: s.name, kitchen: s.kitchen,
        rows: s.shifts.map(r => ({ id: r.id, name: r.name, kind: r.kind })),
      }));
  });
}

// The read's site, or answers 401 / 400 / 403 and returns null (ADR-133:
// a login and a site the person can use).
function readSite(req, res) {
  if (!req.user) { res.status(401).json({ error: 'Log in to see this' }); return null; }
  const site = req.query.site === undefined ? '' : String(req.query.site).trim();
  if (!site) { res.status(400).json({ error: 'site is required' }); return null; }
  if (!canUseSite(db, req.user, site)) { res.status(403).json({ error: NOT_YOURS }); return null; }
  return site;
}

// GET /api/roster/week?site=&date= (any date in the week; default today's
// business date). The engine's week plus who may change what. Each home
// person's month counts (the month holding most of the week's days: 4 of 7
// wins, issue #120) only for a viewer with roster_all at the site, or
// management (read_only); for anyone else the field is left out (ADR-130).
router.get('/roster/week', (req, res) => {
  const site = readSite(req, res);
  if (!site) return;
  const today = businessDate(new Date());
  const date = req.query.date ? String(req.query.date) : today;
  answer(res, () => {
    const week = roster.getWeek(db, site, date);
    const canAll = can(db, req.user, 'roster_all', site);
    const canKitchen = can(db, req.user, 'roster_kitchen', site);
    const counts = canAll || req.user.read_only === 1 ? roster.monthCounts(db, site, date) : null;
    const none = { absent: 0, leave: 0, sick_leave: 0 };
    return {
      ...week,
      business_date: today,
      can_edit_all: canAll,
      can_edit_kitchen: canKitchen,
      can_manage_staff: can(db, req.user, 'manage_staff', site),
      next_week_has_entries: roster.nextWeekHasEntries(db, site, date),
      ...(counts ? { counts_month: counts.month } : {}),
      // Per person: 'all' (roster_all at their home site), 'kitchen'
      // (roster_kitchen: kitchen jobs at kitchen stations, and, for kitchen
      // people with roster_kitchen at their home site, Day off, Absent, Sick
      // and Leave, ADR-136), or null. The server checks every change again
      // (checkRights in the engine).
      // A cover from another restaurant gets no controls here (edited at
      // home); the engine's rights check is the same for them as for any
      // visitor placed here.
      people: week.people.map(p => ({
        ...p,
        can_edit: p.cover_only ? null : can(db, req.user, 'roster_all', p.home_site) ? 'all'
          : (canKitchen || can(db, req.user, 'roster_kitchen', p.home_site) ? 'kitchen' : null),
        ...(counts && !p.visitor ? { month_counts: counts.by_staff[p.id] || none } : {}),
      })),
      station_choices: canAll || canKitchen ? stationChoices(req.user, site) : [],
    };
  });
});

// GET /api/roster/head-count?site=&date= (default today's business date):
// the day's totals; present is the staff-meal prefill (ADR-027).
router.get('/roster/head-count', (req, res) => {
  const site = readSite(req, res);
  if (!site) return;
  const date = req.query.date ? String(req.query.date) : businessDate(new Date());
  answer(res, () => ({ site_code: site, date, ...roster.headCount(db, site, date) }));
});

// Body { staff_id, date, slot (default 1), status, station_id,
// station_shift_id, break_text, note }.
router.put('/roster/entry', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  answer(res, () => roster.setEntry(db, pick(req.body, ENTRY_FIELDS), ctx(req)));
});

// Body { staff_id, date, slot }: removes that job; slot 1 the whole day.
router.delete('/roster/entry', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  answer(res, () => roster.deleteEntry(db, pick(req.body, ['staff_id', 'date', 'slot']), ctx(req)));
});

// Body { staff_id, from, to, type (LEAVE | SICK_LEAVE), reason }: one entry a
// day, replacing what the days had. The engine checks the rights.
router.post('/roster/leave', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  answer(res, () => roster.setLeave(db, pick(req.body, ['staff_id', 'from', 'to', 'type', 'reason']), ctx(req)));
});

// Body { staff_id, date, reason, cover_staff_id (blank: nobody) }: absent and
// the cover's entry in one transaction.
router.post('/roster/absent', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  answer(res, () => roster.setAbsent(db, pick(req.body, ['staff_id', 'date', 'reason', 'cover_staff_id']), ctx(req)));
});

// Body { staff_id, date, other_staff_id, other_date }: the two trade their
// entries on both days.
router.post('/roster/swap', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  answer(res, () => roster.swapDays(db, pick(req.body, ['staff_id', 'date', 'other_staff_id', 'other_date']), ctx(req)));
});

// Step roster-dayoffs. Body { site, monday, changes: [{ staff_id, date,
// status: REST_DAY | LEAVE | null, reason }] }: the Day offs view's one Save,
// all or nothing. The engine checks each entry's rights as setEntry does.
router.post('/roster/day-offs', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  const body = req.body || {};
  answer(res, () => roster.setDayOffs(db, { site: body.site, monday: body.monday, changes: body.changes }, ctx(req)));
});

// Answers 401 / 403 and returns false unless the person has roster_all at site.
function rosterAll(req, res, site) {
  if (!req.user) { res.status(401).json({ error: 'Log in first' }); return false; }
  if (!can(db, req.user, 'roster_all', site)) {
    res.status(403).json({ error: 'You cannot set up the roster at this site.' });
    return false;
  }
  return true;
}

// Body { site, monday } (any date in the week).
router.post('/roster/start-week', (req, res) => {
  const body = req.body || {};
  const site = String(body.site ?? '').trim();
  if (!rosterAll(req, res, site)) return;
  answer(res, () => roster.startWeek(db, site, body.monday, ctx(req)));
});

// Step roster-fill. Body { site, monday } (any date in the week): Fill places
// the week -> { placed, shorts }; Undo Fill removes what Fill made that nobody
// has changed since -> { removed }. One transaction each.
router.post('/roster/fill', (req, res) => {
  const body = req.body || {};
  const site = String(body.site ?? '').trim();
  if (!rosterAll(req, res, site)) return;
  answer(res, () => roster.fillWeek(db, site, body.monday, ctx(req)));
});

router.post('/roster/undo-fill', (req, res) => {
  const body = req.body || {};
  const site = String(body.site ?? '').trim();
  if (!rosterAll(req, res, site)) return;
  answer(res, () => roster.undoFill(db, site, body.monday, ctx(req)));
});

// Body { site, date, note }: a blank note removes it.
router.put('/roster/day-note', (req, res) => {
  const body = req.body || {};
  const site = String(body.site ?? '').trim();
  if (!rosterAll(req, res, site)) return;
  answer(res, () => roster.setDayNote(db, { site, date: body.date, note: body.note }, ctx(req)));
});

// Step tonight-picks. GET /api/tonight?site&date (default today's business
// date): the stations that open sheets, their live and ended picks and who can
// be picked. A login and a site the person can use (ADR-133); without
// pick_tonight the panel is read-only (can_pick false).
router.get('/tonight', (req, res) => {
  const site = readSite(req, res);
  if (!site) return;
  const date = req.query.date ? String(req.query.date) : businessDate(new Date());
  if (!isIsoDate(date)) return res.status(400).json({ error: 'date must be a date like 2026-11-22' });
  answer(res, () => tonight.getTonight(db, req.user, site, date));
});

// Body { station_id, staff_id, date }: the engine checks pick_tonight at the
// station's site. A kitchen station's live pick is ended in the same Save.
router.post('/tonight/picks', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  answer(res, () => tonight.addPick(db, pick(req.body, ['station_id', 'staff_id', 'date']), ctx(req)));
});

router.post('/tonight/picks/:id/end', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  answer(res, () => tonight.endPick(db, req.params.id, ctx(req)));
});

module.exports = router;

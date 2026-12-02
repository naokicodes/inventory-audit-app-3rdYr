// Step roster-week (ADR-096, ADR-107, ADR-129, ADR-130, ADR-133): the Roster
// page's reads and writes. Scoped paths only, never a bare router.use.
//
// Reads (ADR-133): a login, and a site the person can use (management and
// admins every site) - 401 logged out, 403 another restaurant.
// Writes: a person's entry is checked by the engine (roster_all at their home
// site, or roster_kitchen on kitchen jobs - roster.js' checkRights); Start
// the week and the day note need roster_all at that site.

const express = require('express');
const db = require('../db/connection.js');
const { can } = require('../db/permissions.js');
const { canUseSite } = require('../db/siteAccess.js');
const { businessDate } = require('../businessDay.js');
const stations = require('../engines/stations.js');
const roster = require('../engines/roster.js');

const router = express.Router();

const ctx = req => ({ user: req.user, actor: req.user.name, source: 'MANUAL' });
const pick = (body, keys) => Object.fromEntries(keys.filter(k => k in (body || {})).map(k => [k, body[k]]));
const ENTRY_FIELDS = ['staff_id', 'date', 'slot', 'status', 'station_id', 'station_shift_id', 'break_text', 'note'];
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

// GET /api/roster/week?site=&date= (any date in the week; default today's
// business date). The engine's week plus who may change what.
router.get('/roster/week', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in to see this' });
  const site = req.query.site === undefined ? '' : String(req.query.site).trim();
  if (!site) return res.status(400).json({ error: 'site is required' });
  if (!canUseSite(db, req.user, site)) return res.status(403).json({ error: NOT_YOURS });
  const today = businessDate(new Date());
  const date = req.query.date ? String(req.query.date) : today;
  answer(res, () => {
    const week = roster.getWeek(db, site, date);
    const canAll = can(db, req.user, 'roster_all', site);
    const canKitchen = can(db, req.user, 'roster_kitchen', site);
    return {
      ...week,
      business_date: today,
      can_edit_all: canAll,
      can_edit_kitchen: canKitchen,
      can_manage_staff: can(db, req.user, 'manage_staff', site),
      next_week_has_entries: roster.nextWeekHasEntries(db, site, date),
      // Per person: 'all' (roster_all at their home site), 'kitchen'
      // (roster_kitchen here or at their home site: kitchen jobs and kitchen
      // people's day offs), or null. The server checks every change again.
      people: week.people.map(p => ({
        ...p,
        can_edit: can(db, req.user, 'roster_all', p.home_site) ? 'all'
          : (canKitchen || can(db, req.user, 'roster_kitchen', p.home_site) ? 'kitchen' : null),
      })),
      station_choices: canAll || canKitchen ? stationChoices(req.user, site) : [],
    };
  });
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

// Body { site, date, note }: a blank note removes it.
router.put('/roster/day-note', (req, res) => {
  const body = req.body || {};
  const site = String(body.site ?? '').trim();
  if (!rosterAll(req, res, site)) return;
  answer(res, () => roster.setDayNote(db, { site, date: body.date, note: body.note }, ctx(req)));
});

module.exports = router;

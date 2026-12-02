// Step roster-stations (ADR-096, ADR-107, ADR-132): the Staff page's
// Stations section. Anyone may read a site's stations; every write needs
// can(user, 'manage_staff', <the station's site>) - 401 logged out, 403
// without it. Each write is one transaction with its activity_log row (the
// engine's). Scoped paths only, never a bare router.use.
//
// Step roster-staff (ADR-133): the People section. The list is read by a
// logged-in person who can use the site (ADR-091); a person's own fields and
// login need manage_staff at their home site (and at a new main station's
// site); a sub-station or access, and a station's cover order, need it at
// THAT station's site.

const express = require('express');
const db = require('../db/connection.js');
const { can } = require('../db/permissions.js');
const { canUseSite } = require('../db/siteAccess.js');
const stations = require('../engines/stations.js');
const staff = require('../engines/staff.js');

const router = express.Router();

const ctx = req => ({ actor: req.user.name, source: 'MANUAL' });
const pick = (body, keys) => Object.fromEntries(keys.filter(k => k in (body || {})).map(k => [k, body[k]]));
const STATION_FIELDS = ['name', 'sort_order', 'kitchen', 'min_people', 'active'];
const SHIFT_FIELDS = ['name', 'kind', 'min_people', 'sort_order', 'active'];
const STAFF_FIELDS = ['name', 'main_station_id', 'usual_break', 'also_station_id', 'also_shift_id', 'active'];
const NOT_STAFF_HERE = 'You cannot change staff at this site.';

// Answers 401 / 403 and returns false unless the person manages staff at siteCode.
function allowed(req, res, siteCode, refusal = 'You cannot change stations at this site.') {
  if (!req.user) { res.status(401).json({ error: 'Log in first' }); return false; }
  if (!can(db, req.user, 'manage_staff', siteCode)) {
    res.status(403).json({ error: refusal });
    return false;
  }
  return true;
}

// Runs one engine write and answers; an engine refusal is its status and message.
function answer(res, fn) {
  try {
    res.json({ ok: true, ...fn() });
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
}

// The station named by :id, or null after answering 401 (logged out, checked
// first so every write answers the same) or 404.
function stationOr404(req, res) {
  if (!req.user) { res.status(401).json({ error: 'Log in first' }); return null; }
  const station = stations.getStation(db, Number(req.params.id));
  if (!station) res.status(404).json({ error: 'No such station' });
  return station || null;
}

// { stations, can_manage, sheet_choices }. sheet_choices (every active sheet,
// any site) fills the page's link picker and is sent only with can_manage.
router.get('/stations', (req, res) => {
  const site = req.query.site === undefined ? '' : String(req.query.site).trim();
  if (!site) return res.status(400).json({ error: 'site is required' });
  const canManage = can(db, req.user, 'manage_staff', site);
  res.json({
    stations: stations.listStations(db, { siteCode: site, allShifts: true }),
    can_manage: canManage,
    sheet_choices: canManage
      ? db.prepare('SELECT id, site_code, category FROM sheet_definitions WHERE active = 1 ORDER BY site_code, category').all()
      : [],
  });
});

router.post('/stations', (req, res) => {
  const site = String((req.body && req.body.site_code) ?? '').trim();
  if (!allowed(req, res, site)) return;
  answer(res, () => ({ station: stations.createStation(db, pick(req.body, ['site_code', ...STATION_FIELDS]), ctx(req)) }));
});

// Body: the fields to change, or { move: 'up' | 'down' } (one transaction).
router.put('/stations/:id', (req, res) => {
  const station = stationOr404(req, res);
  if (!station || !allowed(req, res, station.site_code)) return;
  const body = req.body || {};
  answer(res, () => ('move' in body
    ? stations.moveStation(db, station.id, body.move, ctx(req))
    : stations.updateStation(db, station.id, pick(body, STATION_FIELDS), ctx(req))));
});

// Body { sheet_definition_id }: the station opens that sheet (any site).
router.post('/stations/:id/sheets', (req, res) => {
  const station = stationOr404(req, res);
  if (!station || !allowed(req, res, station.site_code)) return;
  answer(res, () => stations.linkSheet(db, station.id, Number(req.body && req.body.sheet_definition_id), ctx(req)));
});

router.delete('/stations/:id/sheets/:sheetId', (req, res) => {
  const station = stationOr404(req, res);
  if (!station || !allowed(req, res, station.site_code)) return;
  answer(res, () => stations.unlinkSheet(db, station.id, Number(req.params.sheetId), ctx(req)));
});

router.post('/stations/:id/shifts', (req, res) => {
  const station = stationOr404(req, res);
  if (!station || !allowed(req, res, station.site_code)) return;
  answer(res, () => ({ shift: stations.createShift(db, station.id, pick(req.body, SHIFT_FIELDS), ctx(req)) }));
});

// Body: the fields to change, or { move: 'up' | 'down' } (one transaction).
router.put('/stations/:id/shifts/:shiftId', (req, res) => {
  const station = stationOr404(req, res);
  if (!station || !allowed(req, res, station.site_code)) return;
  const shift = stations.getShift(db, Number(req.params.shiftId));
  if (!shift || shift.station_id !== station.id) return res.status(404).json({ error: 'No such row' });
  const body = req.body || {};
  answer(res, () => ('move' in body
    ? stations.moveShift(db, shift.id, body.move, ctx(req))
    : stations.updateShift(db, shift.id, pick(body, SHIFT_FIELDS), ctx(req))));
});

// --- people (step roster-staff, ADR-133) ---

const siteCodes = () => db.prepare('SELECT code FROM restaurants UNION SELECT code FROM commissaries ORDER BY code')
  .all().map(r => r.code).filter(code => code !== null);

// The active stations, with their active rows, of every site where the
// person has manage_staff: the pickers for main station, also works,
// sub-stations and access.
function stationChoices(user) {
  return siteCodes().filter(code => can(db, user, 'manage_staff', code)).flatMap(code =>
    stations.listStations(db, { siteCode: code, activeOnly: true }).map(s => ({
      id: s.id, site_code: s.site_code, name: s.name, kitchen: s.kitchen,
      shifts: s.shifts.map(r => ({ id: r.id, name: r.name })),
    })));
}

// The person named by :id, or null after answering 401 (logged out) or 404.
function staffOr404(req, res) {
  if (!req.user) { res.status(401).json({ error: 'Log in first' }); return null; }
  const person = staff.getStaff(db, Number(req.params.id));
  if (!person) res.status(404).json({ error: 'No such person' });
  return person || null;
}

const homeSite = person => stations.getStation(db, person.main_station_id).site_code;

// { staff, covers, can_manage, station_choices, login_choices }. The choices
// are sent only with can_manage.
router.get('/staff', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in to see this' });
  const site = req.query.site === undefined ? '' : String(req.query.site).trim();
  if (!site) return res.status(400).json({ error: 'site is required' });
  if (!canUseSite(db, req.user, site)) return res.status(403).json({ error: "This restaurant isn't one of yours." });
  const canManage = can(db, req.user, 'manage_staff', site);
  res.json({
    staff: staff.listStaff(db, { siteCode: site }),
    covers: staff.coversForSite(db, site),
    can_manage: canManage,
    station_choices: canManage ? stationChoices(req.user) : [],
    login_choices: canManage ? staff.loginChoices(db, site) : [],
  });
});

// Body: { name, main_station_id, usual_break? }. manage_staff at the main
// station's site. The Roster page's "Add person" (roster-week) uses it too.
router.post('/staff', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Log in first' });
  const body = req.body || {};
  const id = Number(body.main_station_id);
  const station = Number.isInteger(id) ? stations.getStation(db, id) : null;
  if (!station) return res.status(400).json({ error: 'Pick a main station' });
  if (!allowed(req, res, station.site_code, NOT_STAFF_HERE)) return;
  answer(res, () => ({ staff: staff.createStaff(db, pick(body, ['name', 'main_station_id', 'usual_break']), ctx(req)) }));
});

// Body: the fields to change. manage_staff at the home site; a main station
// at another site also needs it there.
router.put('/staff/:id', (req, res) => {
  const person = staffOr404(req, res);
  if (!person || !allowed(req, res, homeSite(person), NOT_STAFF_HERE)) return;
  const body = req.body || {};
  if ('main_station_id' in body) {
    const next = stations.getStation(db, Number(body.main_station_id));
    if (next && !allowed(req, res, next.site_code, `You cannot move staff to ${next.site_code}.`)) return;
  }
  answer(res, () => staff.updateStaff(db, person.id, pick(body, STAFF_FIELDS), ctx(req)));
});

// Body: { subs: [station ids], access: [station ids] }, the full lists. Each
// station added or removed needs manage_staff at that station's site
// (ADR-133); one that does not refuses the whole save, naming it.
router.put('/staff/:id/stations', (req, res) => {
  const person = staffOr404(req, res);
  if (!person) return;
  const body = req.body || {};
  // Both full lists, always: a missing one would clear that kind.
  if (!Array.isArray(body.subs) || !Array.isArray(body.access)) {
    return res.status(400).json({ error: 'Send both lists: subs and access. Nothing was saved.' });
  }
  const lists = { subs: body.subs, access: body.access };
  let plan;
  try {
    plan = staff.planStations(db, person.id, lists);
  } catch (err) {
    if (!err.status) throw err;
    return res.status(err.status).json({ error: err.message });
  }
  for (const { station } of [...plan.added, ...plan.removed]) {
    if (!can(db, req.user, 'manage_staff', station.site_code)) {
      return res.status(403).json({
        error: `You cannot change staff at ${station.site_code}, so ${station.name} cannot be added or removed. Nothing was saved.`,
      });
    }
  }
  answer(res, () => staff.setStations(db, person.id, lists, ctx(req)));
});

// Body: { user_id }: one of the home site's login choices (ADR-133); any
// other login is refused by name.
router.put('/staff/:id/login', (req, res) => {
  const person = staffOr404(req, res);
  if (!person) return;
  const site = homeSite(person);
  if (!allowed(req, res, site, NOT_STAFF_HERE)) return;
  const userId = Number((req.body || {}).user_id);
  if (person.user_id !== null && person.user_id === userId) return res.json({ ok: true, changed: false });
  if (!staff.loginChoices(db, site).some(u => u.id === userId)) {
    const login = Number.isInteger(userId) ? db.prepare('SELECT name FROM users WHERE id = ?').get(userId) : null;
    return res.status(400).json({ error: login ? `The login ${login.name} cannot be linked here.` : 'No such login' });
  }
  answer(res, () => staff.linkUser(db, person.id, userId, ctx(req)));
});

router.delete('/staff/:id/login', (req, res) => {
  const person = staffOr404(req, res);
  if (!person || !allowed(req, res, homeSite(person), NOT_STAFF_HERE)) return;
  answer(res, () => staff.unlinkUser(db, person.id, ctx(req)));
});

// Body: { move: 'up' | 'down' } or { both: true | false }. manage_staff at
// the station's site.
router.put('/stations/:id/covers/:staffId', (req, res) => {
  const station = stationOr404(req, res);
  if (!station || !allowed(req, res, station.site_code, NOT_STAFF_HERE)) return;
  const body = req.body || {};
  const staffId = Number(req.params.staffId);
  if ('move' in body) return answer(res, () => staff.moveCover(db, station.id, staffId, body.move, ctx(req)));
  if ('both' in body) return answer(res, () => staff.setCoverBoth(db, station.id, staffId, body.both, ctx(req)));
  res.status(400).json({ error: 'Say move or both' });
});

module.exports = router;

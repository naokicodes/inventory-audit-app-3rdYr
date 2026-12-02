// Step roster-stations (ADR-096, ADR-107, ADR-132): the Staff page's
// Stations section. Anyone may read a site's stations; every write needs
// can(user, 'manage_staff', <the station's site>) - 401 logged out, 403
// without it. Each write is one transaction with its activity_log row (the
// engine's). Scoped paths only, never a bare router.use.

const express = require('express');
const db = require('../db/connection.js');
const { can } = require('../db/permissions.js');
const stations = require('../engines/stations.js');

const router = express.Router();

const ctx = req => ({ actor: req.user.name, source: 'MANUAL' });
const pick = (body, keys) => Object.fromEntries(keys.filter(k => k in (body || {})).map(k => [k, body[k]]));
const STATION_FIELDS = ['name', 'sort_order', 'kitchen', 'min_people', 'active'];
const SHIFT_FIELDS = ['name', 'kind', 'min_people', 'sort_order', 'active'];

// Answers 401 / 403 and returns false unless the person manages staff at siteCode.
function allowed(req, res, siteCode) {
  if (!req.user) { res.status(401).json({ error: 'Log in first' }); return false; }
  if (!can(db, req.user, 'manage_staff', siteCode)) {
    res.status(403).json({ error: 'You cannot change stations at this site.' });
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

module.exports = router;

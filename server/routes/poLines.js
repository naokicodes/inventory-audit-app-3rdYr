// Step po-lines (ADR-120, ADR-143): a day's order per restaurant (the Order
// page under Buying). Scoped paths only, never a bare router.use.
//
// Reads: as requireSiteAccess - logged out passes, a login needs a site it
// may use (403 otherwise); no costs. Writes: a login (401), then the
// write_po switch at the line's restaurant (permissions.can) or admin, and
// never a read-only login (ADR-084) - 403 otherwise.

const express = require('express');
const db = require('../db/connection.js');
const { withTransaction } = require('../db/activityLog.js');
const { can, isAdmin } = require('../db/permissions.js');
const { canUseSite } = require('../db/siteAccess.js');
const { businessDate } = require('../businessDay.js');
const poLines = require('../engines/poLines.js');
const { listSuppliers } = require('../engines/suppliers.js');

const router = express.Router();

const NOT_YOURS = "This restaurant isn't one of yours.";
const NO_SWITCH = 'You need the Write the order switch.';
const LINE_FIELDS = ['site', 'for_date', 'side_item_id', 'item_name', 'block', 'qty_ordered', 'unit', 'on_hand', 'supplier_id'];
const EDIT_FIELDS = ['item_name', 'block', 'qty_ordered', 'unit', 'on_hand', 'supplier_id'];

const ctx = req => ({ actor: req.user.name, userId: req.user.id, source: 'MANUAL' });
const pick = (body, keys) => {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  return Object.fromEntries(keys.filter(k => k in b).map(k => [k, b[k]]));
};

const mayWrite = (user, site) => Boolean(user)
  && (user.read_only !== 1 || user.can_admin === 1)
  && (isAdmin(db, user) || can(db, user, 'write_po', site));

// The next business day: the paper order is written after closing (ADR-120).
function nextBusinessDay(today) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Runs one engine call in a transaction and answers; an engine refusal is its status and message.
function write(res, fn) {
  try {
    res.json({ ok: true, ...withTransaction(db, fn) });
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
}

// ADR-074: an id in the path is one whole number above 0, small enough to be
// exact (a run of hundreds of digits is refused, not rounded).
function wholeId(req, res, next) {
  const id = req.params.id;
  if (!/^\d{1,15}$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) < 1) {
    return res.status(400).json({ error: 'id must be one whole number' });
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Log in first.' });
  next();
}

// GET /api/po-lines?site=&date= (date left out = the next business day).
// Every line of the day, removed ones too (the page strikes them through),
// the blocks in order, the open lines per supplier, and - for the form - the
// blocks a typed line may pick, the catalog and the suppliers that are on.
router.get('/po-lines', (req, res) => {
  const site = req.query.site === undefined ? '' : String(req.query.site).trim();
  const today = businessDate(new Date());
  const date = req.query.date === undefined || req.query.date === '' ? nextBusinessDay(today) : String(req.query.date);
  let day;
  try {
    day = poLines.linesFor(db, site, date, { withCancelled: true });
  } catch (err) {
    if (!err.status) throw err;
    return res.status(err.status).json({ error: err.message });
  }
  if (req.user && !canUseSite(db, req.user, site)) return res.status(403).json({ error: NOT_YOURS });
  res.json({
    site,
    date,
    today,
    can_write: mayWrite(req.user, site),
    lines: day.lines,
    blocks: day.blocks,
    by_supplier: poLines.countsBySupplier(day.lines),
    block_choices: poLines.blockChoices(db, site),
    catalog: poLines.catalog(db),
    suppliers: listSuppliers(db).filter(s => s.active === 1).map(s => ({ id: s.id, name: s.name })),
  });
});

router.post('/po-lines', requireLogin, (req, res) => {
  const fields = pick(req.body, LINE_FIELDS);
  const site = typeof fields.site === 'string' ? fields.site.trim() : '';
  // A site that is not a restaurant is the engine's 400, before the switch.
  if (site && db.prepare('SELECT 1 FROM restaurants WHERE code = ? AND active = 1').get(site)
    && !mayWrite(req.user, site)) {
    return res.status(403).json({ error: NO_SWITCH });
  }
  write(res, () => ({ line: poLines.addLine(db, fields, ctx(req)) }));
});

// The line's own restaurant decides the switch; no line is 404.
function lineSwitch(req, res, next) {
  const line = db.prepare('SELECT site_code FROM po_lines WHERE id = ?').get(Number(req.params.id));
  if (!line) return res.status(404).json({ error: 'No such line.' });
  if (!mayWrite(req.user, line.site_code)) return res.status(403).json({ error: NO_SWITCH });
  next();
}

router.put('/po-lines/:id', requireLogin, wholeId, lineSwitch, (req, res) => write(res, () =>
  poLines.updateLine(db, Number(req.params.id), pick(req.body, EDIT_FIELDS), ctx(req))));

router.post('/po-lines/:id/cancel', requireLogin, wholeId, lineSwitch, (req, res) => write(res, () =>
  poLines.cancelLine(db, Number(req.params.id), ctx(req))));

module.exports = router;

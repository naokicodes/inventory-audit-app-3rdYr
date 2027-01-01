// Step purchaser-run (ADR-117, ADR-122, ADR-123): the purchaser's run (the
// Purchases page under Buying). Scoped paths only, never a bare router.use.
//
// Every route needs a login (401): a run is a person's. Reads: the run's own
// purchaser, check_runs (any site), an admin and read-only roles. Writes: the
// run's own purchaser (purchase at any site) on today's or yesterday's business
// day, or an admin on any run and day; never a read-only login (ADR-084).
// Checking: check_runs or an admin. Anyone else 403.

const path = require('path');
const express = require('express');
const db = require('../db/connection.js');
const { resolveDbPath } = require('../db/dbPath.js');
const { withTransaction } = require('../db/activityLog.js');
const { canAnySite, isAdmin } = require('../db/permissions.js');
const { businessDate } = require('../businessDay.js');
const { isIsoDate, isBlank } = require('../validate.js');
const runs = require('../engines/purchaseRuns.js');

const router = express.Router();

const NO_SWITCH = 'You need the Purchases switch.';
const TOO_OLD = "Only today's or yesterday's run can be changed.";
const CASH_FIELDS = ['cash_given', 'cash_counted'];
const RECEIPT_FIELDS = ['supplier_id', 'store_name', 'for_site', 'total'];
const LINE_FIELDS = ['amount', 'for_site', 'note', 'person'];

const ctx = req => ({ actor: req.user.name, userId: req.user.id, source: 'MANUAL' });
const body = req => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const pick = (from, keys) => Object.fromEntries(keys.filter(k => k in from).map(k => [k, from[k]]));
const refuse = (status, message) => Object.assign(new Error(message), { status });
const today = () => businessDate(new Date());

function dayBefore(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// --- who may ---
const readOnly = user => user.read_only === 1 && !isAdmin(db, user);
const mayCheck = user => isAdmin(db, user) || (!readOnly(user) && canAnySite(db, user, 'check_runs'));
const mayReadAll = user => readOnly(user) || mayCheck(user);
// Types runs of their own.
const hasRun = user => isAdmin(db, user) || (!readOnly(user) && canAnySite(db, user, 'purchase'));
const mayRead = (user, ownerId) => mayReadAll(user) || (ownerId === user.id && hasRun(user));

// Null when this person may change that run, else the refusal.
function writeRefusal(user, ownerId, date) {
  if (isAdmin(db, user)) return null;
  if (ownerId !== user.id || !hasRun(user)) return refuse(403, NO_SWITCH);
  if (date !== today() && date !== dayBefore(today())) return refuse(400, TOO_OLD);
  return null;
}
function requireWrite(user, ownerId, date) {
  const refusal = writeRefusal(user, ownerId, date);
  if (refusal) throw refusal;
}

function requireLogin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Log in first.' });
  next();
}

// Runs fn and sends what it returns; a refusal is its status and message.
function answer(res, fn) {
  let out;
  try {
    out = fn();
  } catch (err) {
    if (!err.status) throw err;
    return res.status(err.status).json({ error: err.message });
  }
  if (out !== undefined) res.json(out);
}
const write = (res, fn) => answer(res, () => ({ ok: true, ...withTransaction(db, fn) }));

// ADR-074: an id is one whole number above 0, small enough to be exact.
function wholeId(raw, name) {
  const id = /^\d{1,15}$/.test(String(raw)) ? Number(raw) : 0;
  if (id < 1) throw refuse(400, `${name} must be one whole number`);
  return id;
}

// Whose run, and which day: left out = mine, today.
function target(req, from) {
  const userId = isBlank(from.user_id) ? req.user.id : wholeId(from.user_id, 'user_id');
  const date = isBlank(from.date) ? today() : from.date;
  if (!isIsoDate(date)) throw refuse(400, 'Pick a real date.');
  return { userId, date };
}

// A receipt or line that is still on, with its run's person and day.
function ownedRow(table, id, what) {
  const row = db.prepare(`
    SELECT t.*, r.user_id AS owner_id, r.business_date AS run_date
      FROM ${table} t JOIN purchase_runs r ON r.id = t.run_id
     WHERE t.id = ? AND t.active = 1`).get(id);
  if (!row) throw refuse(404, `No such ${what}.`);
  return row;
}

// The photo's address changes with the photo, so a phone never shows an old one.
function receiptView({ photo_path: photo, paid_from_till: till, ...receipt }) {
  return { ...receipt, photo_url: photo ? `/api/purchase-receipts/${receipt.id}/photo?v=${photo.slice(-12, -4)}` : null };
}

// --- reads ---

// GET /api/purchases?date=&user_id= - one run with its rows and summary (run
// null when nothing was typed yet), and what the page's forms need.
const NO_RUN = { cash_given_cents: null, cash_counted_cents: null, receipts: [], lines: [] };
router.get('/purchases', requireLogin, (req, res) => answer(res, () => {
  const { userId, date } = target(req, req.query);
  if (!mayRead(req.user, userId)) throw refuse(403, NO_SWITCH);
  const person = db.prepare('SELECT id, name FROM users WHERE id = ?').get(userId);
  if (!person) throw refuse(404, 'No such person.');
  const run = runs.runOf(db, userId, date);
  const canWrite = !writeRefusal(req.user, userId, date) && !(run && run.checked_by_user_id !== null);
  const people = db.prepare('SELECT id, name FROM users WHERE active = 1 ORDER BY name').all();
  return {
    date,
    today: today(),
    person,
    has_run: hasRun(req.user),
    can_see_day: mayReadAll(req.user),
    can_check: mayCheck(req.user),
    can_write: canWrite,
    run: run && { ...run, receipts: run.receipts.map(receiptView) },
    summary: run ? run.summary : runs.summary(NO_RUN),
    restaurants: db.prepare('SELECT code, name, active FROM restaurants ORDER BY id').all(),
    stores: canWrite ? runs.stores(db) : [],
    names: canWrite ? people.map(p => p.name) : [], // suggested for a cash out
    people: isAdmin(db, req.user) ? people : [],    // the "For" box
  };
}));

// GET /api/purchases/day?date= - every run of a day as a card.
router.get('/purchases/day', requireLogin, (req, res) => answer(res, () => {
  if (!mayReadAll(req.user)) throw refuse(403, NO_SWITCH);
  const { date } = target(req, { date: req.query.date });
  return {
    date,
    today: today(),
    has_run: hasRun(req.user),
    runs: runs.runsOn(db, date).map(r => ({
      id: r.id,
      user_id: r.user_id,
      user_name: r.user_name,
      checked_by_name: r.checked_by_name,
      checked_at: r.checked_at,
      receipts: r.receipts.length,
      no_photo: r.summary.no_photo,
      spent_cents: r.summary.spent_cents,
      left_cents: r.summary.left_cents,
      counted_cents: r.summary.counted_cents,
      short_cents: r.summary.short_cents,
    })),
  };
}));

// --- writes ---

// To the run named by user_id and date in the body.
const runWrite = fn => (req, res) => write(res, () => {
  const sent = body(req);
  const whose = target(req, sent);
  requireWrite(req.user, whose.userId, whose.date);
  return fn(whose, sent, ctx(req));
});
router.put('/purchases/cash', requireLogin, runWrite((whose, sent, by) => {
  runs.setCash(db, { ...whose, ...pick(sent, CASH_FIELDS) }, by);
}));
router.post('/purchases/receipts', requireLogin, runWrite((whose, sent, by) => ({
  receipt: receiptView(runs.addReceipt(db, { ...whose, ...pick(sent, RECEIPT_FIELDS) }, by)),
})));
router.post('/purchases/lines', requireLogin, runWrite((whose, sent, by) => ({
  line: runs.addLine(db, { ...whose, ...pick(sent, ['kind', ...LINE_FIELDS]) }, by),
})));

// To one receipt or line: its own run decides who may.
const rowWrite = (table, what, fn) => (req, res) => write(res, () => {
  const row = ownedRow(table, wholeId(req.params.id, 'id'), what);
  requireWrite(req.user, row.owner_id, row.run_date);
  return fn(row.id, req, ctx(req));
});
router.put('/purchases/receipts/:id', requireLogin, rowWrite('purchase_receipts', 'receipt', (id, req, by) => ({
  receipt: receiptView(runs.updateReceipt(db, id, pick(body(req), RECEIPT_FIELDS), by)),
})));
router.delete('/purchases/receipts/:id', requireLogin, rowWrite('purchase_receipts', 'receipt',
  (id, req, by) => runs.removeReceipt(db, id, by)));
router.put('/purchases/lines/:id', requireLogin, rowWrite('purchase_run_lines', 'line', (id, req, by) => ({
  line: runs.updateLine(db, id, pick(body(req), LINE_FIELDS), by),
})));
router.delete('/purchases/lines/:id', requireLogin, rowWrite('purchase_run_lines', 'line',
  (id, req, by) => runs.removeLine(db, id, by)));

for (const action of ['check', 'uncheck']) {
  router.post(`/purchases/:id/${action}`, requireLogin, (req, res) => write(res, () => {
    if (!mayCheck(req.user)) throw refuse(403, NO_SWITCH);
    const run = runs[action](db, wholeId(req.params.id, 'id'), ctx(req));
    return { run: { id: run.id, checked_by_name: run.checked_by_name, checked_at: run.checked_at } };
  }));
}

// --- photos (ADR-122): a JPEG as the request's body, kept beside the database ---
const dataDir = () => path.dirname(resolveDbPath());
const readJpeg = express.raw({ type: 'image/jpeg', limit: '3mb' });

// Who may is asked before the body is read, and again inside the write.
function mayPhoto(req, res, next) {
  answer(res, () => {
    const row = ownedRow('purchase_receipts', wholeId(req.params.id, 'id'), 'receipt');
    requireWrite(req.user, row.owner_id, row.run_date);
    next();
  });
}
function readPhoto(req, res, next) {
  readJpeg(req, res, err => {
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That photo is too big.' });
    next(err);
  });
}
router.put('/purchase-receipts/:id/photo', requireLogin, mayPhoto, readPhoto,
  rowWrite('purchase_receipts', 'receipt', (id, req, by) => ({
    receipt: receiptView(runs.setPhoto(db, id, req.body, dataDir(), by)),
  })));

router.get('/purchase-receipts/:id/photo', requireLogin, (req, res, next) => answer(res, () => {
  const row = ownedRow('purchase_receipts', wholeId(req.params.id, 'id'), 'receipt');
  if (!mayRead(req.user, row.owner_id)) throw refuse(403, NO_SWITCH);
  if (!row.photo_path) throw refuse(404, 'No photo.');
  res.sendFile(row.photo_path, {
    root: dataDir(), cacheControl: false, headers: { 'Cache-Control': 'private, max-age=3600' },
  }, err => {
    if (!err || res.headersSent) return;
    if (err.status === 404) return res.status(404).json({ error: 'No photo.' });
    next(err);
  });
}));

module.exports = router;

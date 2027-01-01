// Step purchaser-run (ADR-117, ADR-122, ADR-126, ADR-153): a purchaser's run -
// the cash given, the receipts, fares, tips, other buys and cash outs, the cash
// counted - one per person and business day.
//
// The only writer of purchase_runs, purchase_receipts and purchase_run_lines.
// Writes take `db` and never open a transaction: the route wraps each call in
// withTransaction, so a change and its activity_log row are saved together. Bad
// input throws an Error with a `status`. Money is whole centavos, typed as
// pesos; what was spent, the cash left and the short are worked out on every
// read, never stored (rule 4). Who may do what is the route's job; a checked
// run is refused here (409), inside the transaction that would change it.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { logActivity } = require('../db/activityLog.js');
const { isIsoDate, isBlank } = require('../validate.js');

const KINDS = ['FARE', 'TIP', 'OTHER', 'CASH_OUT'];
const MAX_CENTS = 1000000 * 100;
const STORE_MAX = 60;
const PERSON_MAX = 40;
const BAD_AMOUNT = 'Type an amount like 1250 or 1250.50.';
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);

const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = message => fail(400, message);
const notFound = message => fail(404, message);
const clean = value => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

// Pesos as typed ("1250", "1250.5", "1250.50") to whole centavos. Worked out on
// the digits, never by multiplying a decimal.
function toCents(value) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) throw bad(BAD_AMOUNT);
  const cents = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
  if (cents > MAX_CENTS) throw bad(BAD_AMOUNT);
  return cents;
}

const RUN_SQL = `
  SELECT r.*, u.name AS user_name, c.name AS checked_by_name
    FROM purchase_runs r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN users c ON c.id = r.checked_by_user_id`;
const getRun = (db, id) => db.prepare(`${RUN_SQL} WHERE r.id = ?`).get(id);
const findRun = (db, userId, date) => db.prepare(`${RUN_SQL} WHERE r.user_id = ? AND r.business_date = ?`).get(userId, date);
const rawRow = (db, table, id) => ({ ...db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) });

function log(db, ctx, entityType, entityId, action, before, after) {
  logActivity(db, { actor: ctx.actor, source: ctx.source || 'MANUAL', entityType, entityId, action, before, after });
}

// A checked run takes no change but its uncheck.
function refuseChecked(run) {
  if (run && run.checked_by_user_id !== null) {
    throw fail(409, `Checked by ${run.checked_by_name}. Ask ${run.checked_by_name} to uncheck it.`);
  }
}

// The person's run of the day, made when there is none yet. Called by writes
// only: a read uses runOf, which makes nothing.
function runFor(db, userId, date, ctx = {}) {
  if (!isIsoDate(date)) throw bad('Pick a real date.');
  const found = findRun(db, userId, date);
  if (found) {
    refuseChecked(found);
    return found;
  }
  if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(userId)) throw bad('Pick a person from the list.');
  const id = Number(db.prepare(
    'INSERT INTO purchase_runs (user_id, business_date, created_by_user_id) VALUES (?, ?, ?)'
  ).run(userId, date, ctx.userId ?? null).lastInsertRowid);
  log(db, ctx, 'purchase_runs', id, 'CREATE', null, rawRow(db, 'purchase_runs', id));
  return getRun(db, id);
}

// An active restaurant's code; a row keeps one switched off after it was typed.
function checkSite(db, value, current) {
  const code = typeof value === 'string' ? value.trim() : '';
  if (code !== '' && code === current) return code;
  if (!code || !db.prepare('SELECT 1 FROM restaurants WHERE code = ? AND active = 1').get(code)) throw bad('Pick the restaurant.');
  return code;
}

// A supplier's id or a typed name, never both. A row keeps a supplier switched
// off after it was picked.
function checkStore(db, fields, currentSupplierId) {
  const typed = clean(fields.store_name);
  if (isBlank(fields.supplier_id)) {
    if (!typed) throw bad('Pick or type the store.');
    if (typed.length > STORE_MAX) throw bad(`Keep the store name to ${STORE_MAX} characters.`);
    return { supplier_id: null, store_name: typed };
  }
  const id = Number(fields.supplier_id);
  const supplier = Number.isSafeInteger(id) ? db.prepare('SELECT id, active FROM suppliers WHERE id = ?').get(id) : undefined;
  if (typed || !supplier || (supplier.active !== 1 && supplier.id !== currentSupplierId)) throw bad('Pick or type the store.');
  return { supplier_id: supplier.id, store_name: null };
}

function checkPerson(value) {
  const person = clean(value);
  if (!person || person.length > PERSON_MAX) throw bad('Type who took the cash.');
  return person;
}

// What may change in a row once it is made. Spelled out, so the write-path
// audit sees every column.
const UPDATE = {
  purchase_runs: `UPDATE purchase_runs SET cash_given_cents = :cash_given_cents, cash_counted_cents = :cash_counted_cents,
    checked_by_user_id = :checked_by_user_id, checked_at = :checked_at WHERE id = :id`,
  purchase_receipts: `UPDATE purchase_receipts SET supplier_id = :supplier_id, store_name = :store_name, for_site = :for_site,
    total_cents = :total_cents, photo_path = :photo_path, active = :active WHERE id = :id`,
  purchase_run_lines: `UPDATE purchase_run_lines SET amount_cents = :amount_cents, for_site = :for_site, person = :person,
    note = :note, active = :active WHERE id = :id`,
};
function update(db, table, row) {
  const columns = [...UPDATE[table].matchAll(/:(\w+)/g)].map(m => m[1]);
  db.prepare(UPDATE[table]).run(Object.fromEntries(columns.map(column => [column, row[column]])));
}

// No change writes nothing and logs nothing.
function applyChanges(db, ctx, table, before, next) {
  if (Object.keys(next).every(key => next[key] === before[key])) return;
  const after = { ...before, ...next };
  update(db, table, after);
  log(db, ctx, table, before.id, 'UPDATE', before, after);
}

// Asked before a new row's own checks: a checked run answers 409 to anything.
const refuseIfChecked = (db, userId, date) => refuseChecked(findRun(db, userId, date));

// Cash given and cash counted; only the one that was sent changes, a blank
// clears it.
function setCash(db, { userId, date, ...fields }, ctx) {
  refuseIfChecked(db, userId, date);
  const next = {};
  for (const [field, column] of [['cash_given', 'cash_given_cents'], ['cash_counted', 'cash_counted_cents']]) {
    if (field in fields) next[column] = isBlank(fields[field]) ? null : toCents(fields[field]);
  }
  if (!Object.keys(next).length) throw bad(BAD_AMOUNT);
  const run = runFor(db, userId, date, ctx);
  applyChanges(db, ctx, 'purchase_runs', rawRow(db, 'purchase_runs', run.id), next);
  return getRun(db, run.id);
}

// A receipt or line of an unchecked run; 404 when it is not there or was removed.
function openRow(db, table, id, what) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND active = 1 AND run_id IS NOT NULL`).get(id);
  if (!row) throw notFound(`No such ${what}.`);
  refuseChecked(getRun(db, row.run_id));
  return { ...row };
}

function removeRow(db, table, id, what, ctx) {
  const row = openRow(db, table, id, what);
  update(db, table, { ...row, active: 0 });
  log(db, ctx, table, id, 'DELETE', row, null);
}

// The fields are checked before the run is made, so a refused first line leaves
// no empty run.
function addReceipt(db, { userId, date, ...fields }, ctx) {
  refuseIfChecked(db, userId, date);
  const store = checkStore(db, fields);
  const site = checkSite(db, fields.for_site);
  const total = toCents(fields.total);
  const run = runFor(db, userId, date, ctx);
  const id = Number(db.prepare(`
    INSERT INTO purchase_receipts (run_id, supplier_id, store_name, for_site, business_date, total_cents, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(run.id, store.supplier_id, store.store_name, site, run.business_date, total, ctx.userId ?? null).lastInsertRowid);
  const row = rawRow(db, 'purchase_receipts', id);
  log(db, ctx, 'purchase_receipts', id, 'CREATE', null, row);
  return row;
}

function updateReceipt(db, id, fields, ctx) {
  const row = openRow(db, 'purchase_receipts', id, 'receipt');
  const next = {};
  if ('supplier_id' in fields || 'store_name' in fields) Object.assign(next, checkStore(db, fields, row.supplier_id));
  if ('for_site' in fields) next.for_site = checkSite(db, fields.for_site, row.for_site);
  if ('total' in fields) next.total_cents = toCents(fields.total);
  applyChanges(db, ctx, 'purchase_receipts', row, next);
  return rawRow(db, 'purchase_receipts', id);
}

const removeReceipt = (db, id, ctx) => removeRow(db, 'purchase_receipts', id, 'receipt', ctx);

// A cash out names a person and no restaurant (ADR-126); the others the reverse.
function addLine(db, { userId, date, ...fields }, ctx) {
  refuseIfChecked(db, userId, date);
  if (!KINDS.includes(fields.kind)) throw bad('Pick fare, tip, other or cash out.');
  const cashOut = fields.kind === 'CASH_OUT';
  const person = cashOut ? checkPerson(fields.person) : null;
  const site = cashOut ? null : checkSite(db, fields.for_site);
  const amount = toCents(fields.amount);
  const run = runFor(db, userId, date, ctx);
  const id = Number(db.prepare(`
    INSERT INTO purchase_run_lines (run_id, kind, amount_cents, for_site, person, note) VALUES (?, ?, ?, ?, ?, ?)
  `).run(run.id, fields.kind, amount, site, person, clean(fields.note) || null).lastInsertRowid);
  const row = rawRow(db, 'purchase_run_lines', id);
  log(db, ctx, 'purchase_run_lines', id, 'CREATE', null, row);
  return row;
}

// The kind stays as it was added.
function updateLine(db, id, fields, ctx) {
  const row = openRow(db, 'purchase_run_lines', id, 'line');
  const next = {};
  if ('amount' in fields) next.amount_cents = toCents(fields.amount);
  if ('note' in fields) next.note = clean(fields.note) || null;
  if (row.kind === 'CASH_OUT') {
    if ('person' in fields) next.person = checkPerson(fields.person);
  } else if ('for_site' in fields) {
    next.for_site = checkSite(db, fields.for_site, row.for_site);
  }
  applyChanges(db, ctx, 'purchase_run_lines', row, next);
  return rawRow(db, 'purchase_run_lines', id);
}

const removeLine = (db, id, ctx) => removeRow(db, 'purchase_run_lines', id, 'line', ctx);

// Checked once: a second supervisor's tap keeps the first name and time.
function check(db, runId, ctx) {
  const run = getRun(db, runId);
  if (!run) throw notFound('No such run.');
  if (run.checked_by_user_id === null) {
    const { now } = db.prepare("SELECT datetime('now') AS now").get();
    applyChanges(db, ctx, 'purchase_runs', rawRow(db, 'purchase_runs', runId), { checked_by_user_id: ctx.userId, checked_at: now });
  }
  return getRun(db, runId);
}

function uncheck(db, runId, ctx) {
  if (!getRun(db, runId)) throw notFound('No such run.');
  applyChanges(db, ctx, 'purchase_runs', rawRow(db, 'purchase_runs', runId), { checked_by_user_id: null, checked_at: null });
  return getRun(db, runId);
}

// What a run adds up to, in centavos. `run` holds cash_given_cents,
// cash_counted_cents, receipts and lines (runOf). Cash left needs the cash
// given, the short needs the cash counted too: null until then. A short above 0
// is missing cash, below 0 is over.
const LINE_GROUP = { FARE: 'fares', TIP: 'tips', OTHER: 'other' };
function summary(run) {
  const sites = {};
  let cashOut = 0;
  const add = (code, group, cents) => {
    sites[code] ??= { receipts: 0, fares: 0, tips: 0, other: 0, subtotal: 0 };
    sites[code][group] += cents;
    sites[code].subtotal += cents;
  };
  for (const r of run.receipts) add(r.for_site, 'receipts', r.total_cents);
  for (const l of run.lines) {
    if (l.kind === 'CASH_OUT') cashOut += l.amount_cents;
    else add(l.for_site, LINE_GROUP[l.kind], l.amount_cents);
  }
  const spent = Object.values(sites).reduce((sum, s) => sum + s.subtotal, cashOut);
  const left = run.cash_given_cents === null ? null : run.cash_given_cents - spent;
  const counted = run.cash_counted_cents;
  return {
    sites,
    cash_out_cents: cashOut,
    spent_cents: spent,
    left_cents: left,
    counted_cents: counted,
    short_cents: left === null || counted === null ? null : left - counted,
    no_photo: run.receipts.filter(r => !r.photo_path).length,
  };
}

function withRows(db, run) {
  const receipts = db.prepare(`
    SELECT r.*, COALESCE(s.name, r.store_name) AS store
      FROM purchase_receipts r LEFT JOIN suppliers s ON s.id = r.supplier_id
     WHERE r.run_id = ? AND r.active = 1 ORDER BY r.id`).all(run.id);
  const lines = db.prepare('SELECT * FROM purchase_run_lines WHERE run_id = ? AND active = 1 ORDER BY id').all(run.id);
  const full = { ...run, receipts, lines };
  return { ...full, summary: summary(full) };
}

// One person's run of a day with its rows and summary, or null. Makes nothing.
function runOf(db, userId, date) {
  const run = findRun(db, userId, date);
  return run ? withRows(db, run) : null;
}

// Every run of a day, by the person's name.
function runsOn(db, date) {
  return db.prepare(`${RUN_SQL} WHERE r.business_date = ? ORDER BY LOWER(u.name), r.id`).all(date).map(run => withRows(db, run));
}

// The suppliers that are on, the ones with the most receipts first.
function stores(db) {
  return db.prepare(`
    SELECT s.id, s.name
      FROM suppliers s LEFT JOIN purchase_receipts r ON r.supplier_id = s.id AND r.active = 1
     WHERE s.active = 1
     GROUP BY s.id ORDER BY COUNT(r.id) DESC, LOWER(s.name)`).all();
}

// Photos are files beside the database, never in it (ADR-122). Keeps this one
// under <dataDir>/photos/YYYY/MM and its relative path on the receipt. An older
// photo's file stays (the log holds both paths).
function setPhoto(db, id, data, dataDir, ctx) {
  const row = openRow(db, 'purchase_receipts', id, 'receipt');
  if (!Buffer.isBuffer(data) || !data.subarray(0, 3).equals(JPEG_START)) throw bad('That is not a photo.');
  const [year, month] = row.business_date.split('-');
  const relative = `photos/${year}/${month}/receipt-${id}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  const file = path.join(dataDir, relative);
  const part = `${file}.part`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(part, data);
    fs.renameSync(part, file);
  } catch (err) {
    try { fs.rmSync(part, { force: true }); } catch { /* the first error is the one that matters */ }
    console.error(`The photo of receipt ${id} was not written:`, err);
    throw fail(507, err.code === 'ENOSPC' ? 'The disk is full.' : 'The photo could not be kept on the PC.');
  }
  try {
    applyChanges(db, ctx, 'purchase_receipts', row, { photo_path: relative });
  } catch (err) {
    try { fs.rmSync(file, { force: true }); } catch { /* as above */ }
    throw err;
  }
  return rawRow(db, 'purchase_receipts', id);
}

module.exports = {
  toCents, runFor, runOf, runsOn, setCash, addReceipt, updateReceipt, removeReceipt,
  addLine, updateLine, removeLine, check, uncheck, summary, stores, setPhoto,
};

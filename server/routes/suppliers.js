// Step suppliers (ADR-119, ADR-143): the supplier list and each item's main
// and backup supplier. Reads are open (a catalog read, ADR-043) and carry no
// cost; every write needs a login and the edit_suppliers switch at any site
// (permissions.canAnySite). Scoped paths only, never a bare router.use.

const express = require('express');
const db = require('../db/connection.js');
const { withTransaction } = require('../db/activityLog.js');
const { canAnySite } = require('../db/permissions.js');
const suppliers = require('../engines/suppliers.js');

const router = express.Router();

const ctx = req => ({ actor: req.user.name, source: 'MANUAL' });
const pick = (body, keys) => Object.fromEntries(keys.filter(k => k in (body || {})).map(k => [k, body[k]]));

// A read-only login (management) is refused every write (ADR-084), even if a
// switch were turned on for its role; an admin is never refused.
const mayEdit = user => Boolean(user)
  && (user.read_only !== 1 || user.can_admin === 1)
  && canAnySite(db, user, 'edit_suppliers');

// 401 logged out, 403 without the switch or read-only.
function requireEditSuppliers(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Log in first.' });
  if (!mayEdit(req.user)) {
    return res.status(403).json({ error: 'You need the Edit suppliers switch.' });
  }
  next();
}

// ADR-074: an id in the path is one whole number above 0.
function wholeId(req, res, next) {
  if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1) {
    return res.status(400).json({ error: 'id must be one whole number' });
  }
  next();
}

function write(res, fn) {
  try {
    res.json({ ok: true, ...withTransaction(db, fn) });
  } catch (err) {
    if (!err.status) throw err;
    res.status(err.status).json({ error: err.message });
  }
}

router.get('/suppliers', (req, res) => res.json({ suppliers: suppliers.listSuppliers(db) }));

// can_edit tells the page whether to open the dropdowns.
router.get('/suppliers/board', (req, res) => res.json({
  ...suppliers.board(db),
  can_edit: mayEdit(req.user),
}));

router.post('/suppliers', requireEditSuppliers, (req, res) => write(res, () => ({
  supplier: suppliers.createSupplier(db, pick(req.body, ['name', 'kind']), ctx(req)),
})));

router.put('/suppliers/:id', requireEditSuppliers, wholeId, (req, res) => write(res, () =>
  suppliers.updateSupplier(db, Number(req.params.id), pick(req.body, ['name', 'kind', 'active']), ctx(req))));

// Body { main_supplier_id, backup_supplier_id }; null main = Any shop.
// A body without main_supplier_id is refused, so a stray empty PUT never
// reads as Any shop and clears an item.
router.put('/side-items/:id/suppliers', requireEditSuppliers, wholeId, (req, res) => write(res, () => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (!('main_supplier_id' in body)) {
    throw Object.assign(new Error('main_supplier_id is required (null for Any shop).'), { status: 400 });
  }
  const { main_supplier_id, backup_supplier_id } = body;
  return suppliers.setItemSuppliers(db, Number(req.params.id),
    { main: main_supplier_id, backup: backup_supplier_id }, ctx(req));
}));

module.exports = router;

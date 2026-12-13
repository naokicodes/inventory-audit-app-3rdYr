// Step suppliers (ADR-119, ADR-123, ADR-143): the supplier list, and each side
// item's main and backup supplier. The page sets them from dropdowns.
//
// Like sideItems.js, every write helper writes its activity_log row but opens
// no transaction: the route wraps it (withTransaction), so the write and its
// log land together. Bad input throws an Error with status 400 and writes
// nothing. No cost leaves this file (ADR-060).

const { logActivity } = require('../db/activityLog.js');

const KINDS = ['DELIVERS', 'PICKUP'];
// A supplier's kind sets how the item is bought (ADR-119).
const HOW_BOUGHT = { DELIVERS: 'SUPPLIER', PICKUP: 'BUYER' };

const bad = message => Object.assign(new Error(message), { status: 400 });
const notFound = message => Object.assign(new Error(message), { status: 404 });

// Same name key as sideItems: lowercase, trimmed, inner spaces collapsed.
const nameKey = name => String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const cleanName = name => String(name ?? '').trim().replace(/\s+/g, ' ');

const getSupplier = (db, id) => db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);

function checkKind(kind) {
  if (!KINDS.includes(kind)) throw bad('The kind must be DELIVERS or PICKUP.');
  return kind;
}

function checkName(db, name, exceptId = null) {
  const clean = cleanName(name);
  if (!clean) throw bad('A supplier needs a name.');
  const key = nameKey(clean);
  const other = db.prepare('SELECT id, name FROM suppliers').all()
    .find(s => nameKey(s.name) === key && s.id !== exceptId);
  if (other) throw bad(`There is already a supplier called ${other.name}.`);
  return clean;
}

function parseActive(value) {
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  throw bad('On / off must be true or false.');
}

function createSupplier(db, { name, kind }, { actor = null, source = 'MANUAL' } = {}) {
  const clean = checkName(db, name);
  const k = checkKind(kind);
  const id = Number(db.prepare('INSERT INTO suppliers (name, kind) VALUES (?, ?)').run(clean, k).lastInsertRowid);
  const after = getSupplier(db, id);
  logActivity(db, { actor, entityType: 'suppliers', entityId: id, action: 'CREATE', before: null, after, source });
  return after;
}

// Changes only the fields given. No change writes nothing, not even a log row.
function updateSupplier(db, id, fields, { actor = null, source = 'MANUAL' } = {}) {
  const before = getSupplier(db, id);
  if (!before) throw notFound('No such supplier.');
  const f = {};
  if ('name' in fields) f.name = checkName(db, fields.name, id);
  if ('kind' in fields) f.kind = checkKind(fields.kind);
  if ('active' in fields) f.active = parseActive(fields.active);
  const keys = Object.keys(f).filter(k => f[k] !== before[k]);
  if (keys.length === 0) return { supplier: before, changed: false };
  const next = { ...before, ...f };
  db.prepare('UPDATE suppliers SET name = ?, kind = ?, active = ? WHERE id = ?')
    .run(next.name, next.kind, next.active, id);
  const after = getSupplier(db, id);
  logActivity(db, { actor, entityType: 'suppliers', entityId: id, action: 'UPDATE', before, after, source });
  if (after.kind !== before.kind) carryKindOver(db, after, { actor, source });
  return { supplier: after, changed: true };
}

// A kind change carries over (ADR-119, issue #145): every item whose main is
// this supplier gets the new kind's how_bought, with one side_item_suppliers
// log row per item whose tag changed. Backup-only items keep theirs. An item
// the commi sends is left alone, as setItemSuppliers refuses it.
function carryKindOver(db, supplier, { actor, source }) {
  const howBought = HOW_BOUGHT[supplier.kind];
  const items = db.prepare(`
    SELECT i.id, i.how_bought, l.main_supplier_id, l.backup_supplier_id
      FROM side_item_suppliers l JOIN side_items i ON i.id = l.side_item_id
     WHERE l.main_supplier_id = ? AND COALESCE(i.how_bought, '') <> 'COMMI'
     ORDER BY i.id`).all(supplier.id);
  const setTag = db.prepare('UPDATE side_items SET how_bought = ? WHERE id = ?');
  for (const item of items) {
    if (item.how_bought === howBought) continue;
    setTag.run(howBought, item.id);
    const link = { main_supplier_id: item.main_supplier_id, backup_supplier_id: item.backup_supplier_id };
    logActivity(db, {
      actor, entityType: 'side_item_suppliers', entityId: item.id, action: 'UPDATE',
      before: { ...link, how_bought: item.how_bought }, after: { ...link, how_bought: howBought }, source,
    });
  }
}

// The suppliers, active first then by name, with how many items each is main for.
function listSuppliers(db) {
  return db.prepare(`
    SELECT s.id, s.name, s.kind, s.active,
           (SELECT COUNT(*) FROM side_item_suppliers l JOIN side_items i ON i.id = l.side_item_id
             WHERE l.main_supplier_id = s.id AND i.active = 1
               AND COALESCE(i.how_bought, '') <> 'COMMI') AS main_count
      FROM suppliers s
     ORDER BY s.active DESC, LOWER(s.name)`).all();
}

// The page's data: { suppliers, items }. Items are the active side items not
// bought from the commi, by name, with the distinct categories of their active
// sheet links. No costs.
function board(db) {
  const items = db.prepare(`
    SELECT i.id, i.name, i.main_unit,
           l.main_supplier_id, l.backup_supplier_id
      FROM side_items i LEFT JOIN side_item_suppliers l ON l.side_item_id = i.id
     WHERE i.active = 1 AND COALESCE(i.how_bought, '') <> 'COMMI'
     ORDER BY LOWER(i.name), i.id`).all();
  const cats = db.prepare(`
    SELECT DISTINCT l.side_item_id AS id, d.category
      FROM side_item_sheets l JOIN sheet_definitions d ON d.id = l.sheet_id
     WHERE l.active = 1
     ORDER BY d.category`).all();
  const byItem = new Map();
  for (const c of cats) {
    if (!byItem.has(c.id)) byItem.set(c.id, []);
    byItem.get(c.id).push(c.category);
  }
  return {
    suppliers: listSuppliers(db),
    items: items.map(i => ({
      id: i.id,
      name: i.name,
      main_unit: i.main_unit,
      categories: byItem.get(i.id) || [],
      main_supplier_id: i.main_supplier_id ?? null,
      backup_supplier_id: i.backup_supplier_id ?? null,
    })),
  };
}

// A switched-off supplier keeps the items it has (in the same slot) but takes
// no new ones.
function checkSupplierId(db, value, currentId) {
  const supplier = Number.isInteger(value) && value > 0 ? getSupplier(db, value) : null;
  if (!supplier) throw bad('No such supplier.');
  if (supplier.active !== 1 && supplier.id !== currentId) throw bad('That supplier is switched off.');
  return supplier;
}

const orNull = v => (v === undefined || v === null || v === '' ? null : v);

// { main, backup } are supplier ids or null. main null (Any shop / unsort)
// clears both and leaves how_bought as it was. A main sets how_bought from its
// kind (DELIVERS -> SUPPLIER, PICKUP -> BUYER). An item the commi sends is refused.
function setItemSuppliers(db, itemId, { main = null, backup = null } = {}, { actor = null, source = 'MANUAL' } = {}) {
  const item = db.prepare('SELECT * FROM side_items WHERE id = ?').get(itemId);
  if (!item) throw notFound('No such item.');
  if (item.how_bought === 'COMMI') throw bad('This item comes from the commi.');
  const mainId = orNull(main);
  let backupId = orNull(backup);
  const before = db.prepare('SELECT * FROM side_item_suppliers WHERE side_item_id = ?').get(itemId) || null;
  let howBought = item.how_bought;
  if (mainId === null) {
    if (backupId !== null) throw bad('Set a main supplier first.');
  } else {
    const mainSupplier = checkSupplierId(db, mainId, before ? before.main_supplier_id : null);
    howBought = HOW_BOUGHT[mainSupplier.kind];
    if (backupId !== null) {
      checkSupplierId(db, backupId, before ? before.backup_supplier_id : null);
      if (backupId === mainId) throw bad('The backup must be another supplier.');
    }
  }
  if (mainId === null) backupId = null;
  const was = {
    main_supplier_id: before ? before.main_supplier_id : null,
    backup_supplier_id: before ? before.backup_supplier_id : null,
  };
  const result = { changed: false, how_bought: howBought, main_supplier_id: mainId, backup_supplier_id: backupId };
  if (was.main_supplier_id === mainId && was.backup_supplier_id === backupId && howBought === item.how_bought) {
    return result;
  }
  db.prepare(`
    INSERT INTO side_item_suppliers (side_item_id, main_supplier_id, backup_supplier_id, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(side_item_id) DO UPDATE SET main_supplier_id = excluded.main_supplier_id,
      backup_supplier_id = excluded.backup_supplier_id, updated_at = excluded.updated_at
  `).run(itemId, mainId, backupId);
  if (howBought !== item.how_bought) {
    db.prepare('UPDATE side_items SET how_bought = ? WHERE id = ?').run(howBought, itemId);
  }
  logActivity(db, {
    actor, entityType: 'side_item_suppliers', entityId: itemId, action: before ? 'UPDATE' : 'CREATE',
    before: before ? { ...was, how_bought: item.how_bought } : null,
    after: { main_supplier_id: mainId, backup_supplier_id: backupId, how_bought: howBought }, source,
  });
  return { ...result, changed: true };
}

module.exports = { KINDS, createSupplier, updateSupplier, listSuppliers, board, setItemSuppliers };

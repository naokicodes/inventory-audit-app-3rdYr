// Step po-lines (ADR-120, ADR-143): a day's order per restaurant, typed line by
// line. Each line is a catalog side item or a typed name, an amount and unit,
// on hand (optional) and a supplier (the item's main to start, or Any shop).
//
// Like suppliers.js, every write helper writes its activity_log row (before and
// after, ADR-021) but opens no transaction: the route wraps it
// (withTransaction), so the write and its log land together. Bad input throws
// an Error with status 400 and writes nothing; a received or removed line
// refuses edits with 409. No cost leaves this file (ADR-060).
//
// Blocks: a catalog line's block is its item's first sheet category (this
// restaurant's SIDE sheets first, then any site's, else "Other"); a typed line
// picks one of this restaurant's SIDE sheet categories, "Meat" or "Other".

const { logActivity } = require('../db/activityLog.js');
const { quantity, isIsoDate, isBlank } = require('../validate.js');

const STATUSES = ['ORDERED', 'RECEIVED', 'WAITING', 'CANCELLED'];
const MEAT = 'Meat';
const OTHER = 'Other';
const NAME_MAX = 60;
const UNIT_MAX = 20;

const bad = message => Object.assign(new Error(message), { status: 400 });
const notFound = message => Object.assign(new Error(message), { status: 404 });
const conflict = message => Object.assign(new Error(message), { status: 409 });

const clean = text => String(text ?? '').trim().replace(/\s+/g, ' ');
// validate.quantity's reason for a number over its limit (100000).
const tooLarge = q => Boolean(q.reason) && q.reason.startsWith('is too large');
const unitKey = unit => clean(unit).toLowerCase();

const getLine = (db, id) => db.prepare('SELECT * FROM po_lines WHERE id = ?').get(id);

/** The site code if it is an active restaurant's, else 400. */
function checkSite(db, site) {
  const code = typeof site === 'string' ? site.trim() : '';
  const row = code ? db.prepare('SELECT code FROM restaurants WHERE code = ? AND active = 1').get(code) : null;
  if (!row) throw bad('Pick a restaurant.');
  return row.code;
}

function checkDate(date) {
  if (!isIsoDate(date)) throw bad('Pick a real date.');
  return date;
}

/** This restaurant's active SIDE sheet categories, in sheet order. */
function siteCategories(db, site) {
  return db.prepare(`
    SELECT category FROM sheet_definitions
     WHERE site_code = ? AND engine_type = 'SIDE' AND active = 1
     ORDER BY id`).all(site).map(r => r.category);
}

/** The blocks a typed line may pick: the site's categories, then Meat and Other. */
function blockChoices(db, site) {
  const cats = siteCategories(db, site).filter(c => c !== MEAT && c !== OTHER);
  return [...cats, MEAT, OTHER];
}

function checkBlock(db, site, block) {
  if (isBlank(block)) return OTHER;
  const value = typeof block === 'string' ? block.trim() : null;
  if (!value || !blockChoices(db, site).includes(value)) throw bad('Pick the block.');
  return value;
}

/** A catalog item's block: its first active sheet category here, then anywhere, else Other. */
function itemBlock(db, site, itemId) {
  const first = sql => db.prepare(sql).get(itemId, site);
  const here = first(`
    SELECT d.category FROM side_item_sheets l JOIN sheet_definitions d ON d.id = l.sheet_id
     WHERE l.side_item_id = ? AND d.site_code = ? AND l.active = 1 AND d.active = 1
     ORDER BY d.id, l.sort_order LIMIT 1`);
  if (here) return here.category;
  const anywhere = db.prepare(`
    SELECT d.category FROM side_item_sheets l JOIN sheet_definitions d ON d.id = l.sheet_id
     WHERE l.side_item_id = ? AND l.active = 1 AND d.active = 1
     ORDER BY d.id, l.sort_order LIMIT 1`).get(itemId);
  return anywhere ? anywhere.category : OTHER;
}

// ADR-074: an id is a JSON whole number above 0; the page sends numbers, so a
// digit string is refused too (as suppliers' 2026-12-13b block); else null.
const wholeNumber = value => (Number.isInteger(value) && value > 0 ? value : null);

function activeItem(db, value) {
  const id = wholeNumber(value);
  const item = id ? db.prepare('SELECT id, name, main_unit, active FROM side_items WHERE id = ?').get(id) : null;
  if (!item || item.active !== 1) throw bad('Pick an item from the list.');
  return item;
}

function checkTypedName(name) {
  const value = clean(name);
  if (!value) throw bad('Type the item name.');
  if (value.length > NAME_MAX) throw bad(`Keep the item name to ${NAME_MAX} characters.`);
  return value;
}

/** The amount to buy: above 0, at most three decimals. */
function checkQty(value) {
  const q = quantity(value);
  if (tooLarge(q)) throw bad('The amount is too large - check it.');
  if (q.reason || q.value <= 0) throw bad('The amount must be a number above 0.');
  if (Math.abs(q.value * 1000 - Math.round(q.value * 1000)) > 1e-6) throw bad('Use at most three decimals in the amount.');
  return q.value;
}

function checkOnHand(value) {
  if (isBlank(value)) return null;
  const q = quantity(value);
  if (tooLarge(q)) throw bad('On hand is too large - check it.');
  if (q.reason) throw bad('On hand must be a number, 0 or more.');
  return q.value;
}

/** A catalog item's main unit or one of its units; any short text for a typed name. */
function checkUnit(db, itemId, unit) {
  const value = unitKey(unit);
  if (itemId === null) {
    if (!value) throw bad('Type the unit.');
    if (value.length > UNIT_MAX) throw bad(`Keep the unit to ${UNIT_MAX} characters.`);
    return value;
  }
  const units = itemUnits(db, itemId);
  if (!units.includes(value)) throw bad(`Pick one of this item's units: ${units.join(', ')}.`);
  return value;
}

function itemUnits(db, itemId) {
  const item = db.prepare('SELECT main_unit FROM side_items WHERE id = ?').get(itemId);
  const others = db.prepare('SELECT unit FROM side_item_units WHERE side_item_id = ? ORDER BY id').all(itemId).map(r => r.unit);
  return [item.main_unit, ...others.filter(u => u !== item.main_unit)];
}

/** null (Any shop) or an active supplier; a switched-off one only if it is already this line's. */
function checkSupplier(db, value, currentId = null) {
  if (isBlank(value)) return null;
  const id = wholeNumber(value);
  const supplier = id ? db.prepare('SELECT id, active FROM suppliers WHERE id = ?').get(id) : null;
  if (!supplier) throw bad('No such supplier.');
  if (supplier.active !== 1 && supplier.id !== currentId) throw bad('That supplier is switched off.');
  return supplier.id;
}

/** The item's main supplier if it is on, else null (Any shop). */
function mainSupplier(db, itemId) {
  const row = db.prepare(`
    SELECT s.id FROM side_item_suppliers l JOIN suppliers s ON s.id = l.main_supplier_id
     WHERE l.side_item_id = ? AND s.active = 1`).get(itemId);
  return row ? row.id : null;
}

function checkOneOf(fields) {
  const hasItem = !isBlank(fields.side_item_id);
  const hasName = !isBlank(fields.item_name);
  if (hasItem === hasName) throw bad('Pick an item from the list or type a name, not both.');
  return hasItem;
}

/**
 * Adds a line. fields: site, for_date, side_item_id | item_name, qty_ordered,
 * unit, on_hand, supplier_id (left out = the item's main; null = Any shop),
 * block (typed lines only; ignored for a catalog line). opts: { actor, userId, source }.
 */
function addLine(db, fields, { actor = null, userId = null, source = 'MANUAL' } = {}) {
  const f = fields || {};
  const site = checkSite(db, f.site);
  const date = checkDate(f.for_date);
  const catalog = checkOneOf(f);
  const item = catalog ? activeItem(db, f.side_item_id) : null;
  const name = catalog ? null : checkTypedName(f.item_name);
  const block = catalog ? null : checkBlock(db, site, f.block);
  const qty = checkQty(f.qty_ordered);
  const unit = checkUnit(db, item ? item.id : null, f.unit);
  const onHand = checkOnHand(f.on_hand);
  const supplier = 'supplier_id' in f ? checkSupplier(db, f.supplier_id)
    : (item ? mainSupplier(db, item.id) : null);

  const id = Number(db.prepare(`
    INSERT INTO po_lines (site_code, for_date, side_item_id, item_name, block, qty_ordered, unit, on_hand,
                          supplier_id, status, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ORDERED', ?)`)
    .run(site, date, item ? item.id : null, name, block, qty, unit, onHand, supplier, userId).lastInsertRowid);
  const after = getLine(db, id);
  logActivity(db, { actor, entityType: 'po_lines', entityId: id, action: 'CREATE', before: null, after, source });
  return after;
}

function openLine(db, id) {
  const line = getLine(db, id);
  if (!line) throw notFound('No such line.');
  if (line.status === 'RECEIVED') throw conflict('This line is already received.');
  if (line.status === 'CANCELLED') throw conflict('This line was removed.');
  return line;
}

/**
 * Changes the fields given: qty_ordered, unit, on_hand, supplier_id, and for a
 * typed line item_name and block. The item and the day stay (remove the line
 * and add another to change them). No change writes nothing.
 */
function updateLine(db, id, fields, { actor = null, source = 'MANUAL' } = {}) {
  const before = openLine(db, id);
  const f = fields || {};
  const typed = before.side_item_id === null;
  const next = {};
  if ('qty_ordered' in f) next.qty_ordered = checkQty(f.qty_ordered);
  if ('unit' in f) next.unit = checkUnit(db, before.side_item_id, f.unit);
  if ('on_hand' in f) next.on_hand = checkOnHand(f.on_hand);
  if ('supplier_id' in f) next.supplier_id = checkSupplier(db, f.supplier_id, before.supplier_id);
  if (typed && 'item_name' in f) next.item_name = checkTypedName(f.item_name);
  // The line's own block stays allowed even after its category is switched off
  // (the page sends it back unchanged on every edit); any other block is checked.
  if (typed && 'block' in f) {
    const sent = typeof f.block === 'string' ? f.block.trim() : null;
    next.block = sent && sent === before.block ? before.block : checkBlock(db, before.site_code, f.block);
  }

  const changed = Object.keys(next).filter(k => next[k] !== before[k]);
  if (changed.length === 0) return { line: before, changed: false };
  db.prepare(`UPDATE po_lines SET ${changed.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .run(...changed.map(k => next[k]), id);
  const after = getLine(db, id);
  logActivity(db, { actor, entityType: 'po_lines', entityId: id, action: 'UPDATE', before, after, source });
  return { line: after, changed: true };
}

/** Removes a line: it stays, CANCELLED, and the log keeps who and when. */
function cancelLine(db, id, { actor = null, source = 'MANUAL' } = {}) {
  const before = openLine(db, id);
  db.prepare("UPDATE po_lines SET status = 'CANCELLED', updated_at = datetime('now') WHERE id = ?").run(id);
  const after = getLine(db, id);
  logActivity(db, { actor, entityType: 'po_lines', entityId: id, action: 'UPDATE', before, after, source });
  return { line: after };
}

/**
 * The day's lines at `site`, each with its block, display name, supplier name
 * and status, blocks in order (this restaurant's sheet categories, Meat,
 * Other, then any other category a catalog item brings), lines in the order
 * they were added. Cancelled lines are left out unless withCancelled; each
 * carries removed_by (the log's actor) and removed_at.
 */
function linesFor(db, site, date, { withCancelled = false } = {}) {
  const code = checkSite(db, site);
  checkDate(date);
  const rows = db.prepare(`
    SELECT p.*, i.name AS catalog_name, s.name AS supplier_name
      FROM po_lines p
      LEFT JOIN side_items i ON i.id = p.side_item_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.site_code = ? AND p.for_date = ? ${withCancelled ? '' : "AND p.status <> 'CANCELLED'"}
     ORDER BY p.id`).all(code, date);
  const lastActor = db.prepare(`
    SELECT actor FROM activity_log WHERE entity_type = 'po_lines' AND entity_id = ? ORDER BY id DESC LIMIT 1`);
  const lines = rows.map(r => ({
    id: r.id,
    site_code: r.site_code,
    for_date: r.for_date,
    side_item_id: r.side_item_id,
    item_name: r.item_name,
    name: r.side_item_id === null ? r.item_name : r.catalog_name,
    block: r.side_item_id === null ? (r.block || OTHER) : itemBlock(db, code, r.side_item_id),
    qty_ordered: r.qty_ordered,
    unit: r.unit,
    on_hand: r.on_hand,
    supplier_id: r.supplier_id,
    supplier_name: r.supplier_name ?? null,
    status: r.status,
    created_at: r.created_at,
    updated_at: r.updated_at,
    removed_by: r.status === 'CANCELLED' ? (lastActor.get(r.id) || {}).actor ?? null : null,
    removed_at: r.status === 'CANCELLED' ? r.updated_at : null,
  }));
  const order = blockChoices(db, code);
  const extra = [...new Set(lines.map(l => l.block))].filter(b => !order.includes(b)).sort();
  const blocks = [...order, ...extra];
  lines.sort((a, b) => blocks.indexOf(a.block) - blocks.indexOf(b.block) || a.id - b.id);
  return { lines, blocks };
}

/** The open lines per supplier ("Any shop" for none), biggest first, then by name. */
function countsBySupplier(lines) {
  const counts = new Map();
  for (const l of lines) {
    if (l.status === 'CANCELLED') continue;
    const key = l.supplier_name || 'Any shop';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count }))
    .sort((a, b) => (a.name === 'Any shop') - (b.name === 'Any shop') || b.count - a.count || a.name.localeCompare(b.name));
}

/** The find box's list: active side items with their units and main supplier. No costs. */
function catalog(db) {
  const items = db.prepare('SELECT id, name, main_unit FROM side_items WHERE active = 1 ORDER BY LOWER(name), id').all();
  return items.map(i => ({
    id: i.id,
    name: i.name,
    units: itemUnits(db, i.id),
    main_supplier_id: mainSupplier(db, i.id),
  }));
}

module.exports = {
  STATUSES, MEAT, OTHER,
  addLine, updateLine, cancelLine, linesFor, countsBySupplier, catalog, blockChoices,
};

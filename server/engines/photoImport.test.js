// Tests for step photo-import (ADR-147). A throwaway database file in the OS
// temp dir (DB_PATH, set before the connection opens) - never the live
// inventory.db. Each test uses its own items, so the order does not matter;
// writes are dated today, because importLines reads the real business date.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-import-test-'));
process.env.DB_PATH = path.join(DB_DIR, 'test.db');
const db = require('../db/connection.js');
const { businessDate } = require('../businessDay.js');
const { ensureRoleDefaults } = require('../db/permissions.js');
const { withTransaction, logActivity } = require('../db/activityLog.js');
const { recordRecount } = require('./monthOpening.js');
const { saveCount } = require('./blindCount.js');
const { getAdjustmentsTotal } = require('./auditEngine.js');
const { parseLines, previewLines, importLines, pasteError } = require('./photoImport.js');

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const TODAY = businessDate(new Date());
const one = (sql, ...params) => ({ ...db.prepare(sql).get(...params) });
const all = (sql, ...params) => db.prepare(sql).all(...params).map(r => ({ ...r }));

db.prepare("INSERT INTO restaurants (id, name, code) VALUES (1, 'Restaurant A', 'RA'), (2, 'Food Court', 'FC')").run();
db.prepare("INSERT INTO restaurants (id, name, code, active) VALUES (3, 'Closed Place', 'CP', 0)").run();
const role = (name, flags) => Number(db.prepare(
  'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, ?, ?)'
).run(name, ...flags).lastInsertRowid);
const adminRole = role('admin', [1, 1, 1, 0]);
const chefRole = role('head-chef', [1, 1, 0, 0]);
ensureRoleDefaults(db);
const person = (name, roleId, flags, sites = []) => {
  const id = Number(db.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId).lastInsertRowid);
  for (const code of sites) db.prepare('INSERT INTO user_sites (user_id, site_code) VALUES (?, ?)').run(id, code);
  return { id, name, ...flags };
};
const ada = person('Ada', adminRole, { can_admin: 1, read_only: 0 });
const bea = person('Bea', adminRole, { can_admin: 1, read_only: 0 });
const hugo = person('Hugo', chefRole, { can_admin: 0, read_only: 0 }, ['RA', 'FC']);

let code = 0;
const meat = (name, { restaurant = 1, opened = true, active = 1 } = {}) => {
  const id = Number(db.prepare("INSERT INTO meats (restaurant_id, meat_code, name, unit, active) VALUES (?, ?, ?, 'kg', ?)")
    .run(restaurant, `M${++code}`, name, active).lastInsertRowid);
  if (opened) recordRecount(db, 'restaurant', restaurant, id, TODAY, 10);
  return id;
};
const dish = (name, { restaurant = 1, prep = 'BATCH_PREPPED' } = {}) => Number(db.prepare(
  'INSERT INTO dishes (restaurant_id, dish_code, name, prep_type) VALUES (?, ?, ?, ?)'
).run(restaurant, `D${++code}`, name, prep).lastInsertRowid);
const typeId = name => db.prepare('SELECT id FROM adjustment_types WHERE name = ?').get(name).id;

const line = (...cells) => cells.join('\t');
const today = (...cells) => line(TODAY, ...cells);
const preview = (text, user = ada) => previewLines(db, user, parseLines(text));
const statusOf = (text, user) => preview(text, user).map(r => r.status);
const importText = (text, user = ada) => importLines(db, user, text);
const reasonOf = (text, user) => {
  const [row] = preview(text, user);
  assert.strictEqual(row.status, 'NOT_IMPORTED');
  return row.reason;
};
const logs = (type, id) => all('SELECT actor, action, source, before, after FROM activity_log WHERE entity_type = ? AND entity_id = ? ORDER BY id', type, id);

// What the pages write, for "a person entered it".
const staffCount = (meatId, quantity, user = hugo) => saveCount(db, {
  restaurantId: 1, date: TODAY, kind: 'MEAT', itemId: meatId, quantity, remark: null, touched: true, user,
}, () => db.prepare(`
  INSERT INTO ending_actual (restaurant_id, meat_id, business_date, quantity, created_by, created_by_user_id) VALUES (1, ?, ?, ?, ?, ?)
  ON CONFLICT(restaurant_id, meat_id, business_date) DO UPDATE SET quantity = excluded.quantity, created_by = excluded.created_by, created_by_user_id = excluded.created_by_user_id
`).run(meatId, TODAY, quantity, user.name, user.id));
const staffReceipt = (meatId, quantity, source = 'DIRECT') => Number(db.prepare(`
  INSERT INTO stock_receipts (restaurant_id, meat_id, business_date, quantity, source, created_by, created_by_user_id) VALUES (1, ?, ?, ?, ?, 'Hugo', ?)
`).run(meatId, TODAY, quantity, source, hugo.id).lastInsertRowid);
const staffAdjustment = (meatId, quantity, type, linked = null) => Number(db.prepare(`
  INSERT INTO adjustments (restaurant_id, meat_id, business_date, quantity, adjustment_type_id, linked_adjustment_id, created_by_user_id) VALUES (1, ?, ?, ?, ?, ?, ?)
`).run(meatId, TODAY, quantity, typeId(type), linked, hugo.id).lastInsertRowid);
const receipts = meatId => all('SELECT * FROM stock_receipts WHERE meat_id = ? AND deleted_at IS NULL ORDER BY id', meatId);
const adjustments = meatId => all('SELECT * FROM adjustments WHERE meat_id = ? ORDER BY id', meatId);

// ---------- The lines ----------

const D = '2026-12-20';
const parsedOne = text => parseLines(text, '2026-12-24')[0];

test('parsing: the header and blank lines are skipped, and a line keeps its place in the paste', () => {
  const lines = parseLines(`\nDate\tsite\titem\twhat\tnumber\r\n\r\n${line(D, 'RA', 'Beef', 'end', '4.5', '', 'a note', 'https://x/y')}\n \t \n`, '2026-12-24');
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].line, 4);
  assert.strictEqual(lines[0].what, 'END');
  assert.strictEqual(lines[0].number, 4.5);
  assert.strictEqual(lines[0].note, 'a note');
  assert.strictEqual(lines[0].photo, 'https://x/y');
  assert.strictEqual(lines[0].error, undefined);
});

test('parsing: dates - not real, after today, and before the first of last month', () => {
  assert.match(parsedOne(line('2026-02-30', 'RA', 'Beef', 'END', '1')).error, /is not a date/);
  assert.strictEqual(parsedOne(line('2026-12-25', 'RA', 'Beef', 'END', '1')).error, '2026-12-25 is outside last month and this month');
  assert.strictEqual(parsedOne(line('2026-10-31', 'RA', 'Beef', 'END', '1')).error, '2026-10-31 is outside last month and this month');
  assert.strictEqual(parsedOne(line('2026-11-01', 'RA', 'Beef', 'END', '1')).error, undefined);
  assert.strictEqual(parsedOne(line('2026-12-24', 'RA', 'Beef', 'END', '1')).error, undefined);
  // January looks back into the year before.
  assert.strictEqual(parseLines(line('2026-12-01', 'RA', 'Beef', 'END', '1'), '2027-01-05')[0].error, undefined);
  assert.match(parseLines(line('2026-11-30', 'RA', 'Beef', 'END', '1'), '2027-01-05')[0].error, /outside last month/);
});

test('parsing: columns, what, number, note and photo length', () => {
  assert.strictEqual(parsedOne(line(D, 'RA', 'Beef', 'END')).error, 'too few columns');
  assert.strictEqual(parsedOne(line(D, 'RA', 'Beef', 'END', '1', '', '', '', 'x')).error, 'too many columns');
  assert.strictEqual(parsedOne(line(D, 'RA', 'Beef', 'END', '1', '', '', '', '')).error, undefined);
  assert.match(parsedOne(line(D, 'RA', 'Beef', 'POS', '1')).error, /not END, NEW, OUT or MOVE/);
  for (const bad of ['', '1,5', '-1', 'x', '100001']) {
    assert.match(parsedOne(line(D, 'RA', 'Beef', 'END', bad)).error, /^the number (must be|is too large)/, bad);
  }
  assert.match(parsedOne(line(D, 'RA', 'Beef', 'END', '1', '', 'n'.repeat(201))).error, /note is longer/);
  assert.match(parsedOne(line(D, 'RA', 'Beef', 'END', '1', '', '', 'p'.repeat(501))).error, /photo link is longer/);
  assert.match(parsedOne(line(D, 'RA', 'Beef', 'END', '1', 'Wastage')).error, /END leaves it empty/);
  assert.match(parsedOne(line(D, 'RA', 'Beef', 'OUT', '1')).error, /needs its type/);
});

test('parsing: MOVE - the same number, " = 2", a bad into number, a one-sided 0', () => {
  assert.deepStrictEqual(parsedOne(line(D, 'RA', 'Whole', 'MOVE', '1', 'Half')).into, { name: 'Half', number: 1 });
  assert.deepStrictEqual(parsedOne(line(D, 'RA', 'Whole', 'MOVE', '1', 'Half = 2')).into, { name: 'Half', number: 2 });
  assert.match(parsedOne(line(D, 'RA', 'Whole', 'MOVE', '1', 'Half = 2,5')).error, /the number after/);
  assert.match(parsedOne(line(D, 'RA', 'Whole', 'MOVE', '1', 'Half = 0')).error, /both above 0, or both 0/);
  assert.match(parsedOne(line(D, 'RA', 'Whole', 'MOVE', '1')).error, /needs the meat/);
  assert.deepStrictEqual(parsedOne(line(D, 'RA', 'Whole', 'MOVE', '0', 'Half')).into, { name: 'Half', number: 0 });
});

test('a paste: empty, over 2000 lines (the header not counted), over 200 KB', () => {
  assert.strictEqual(pasteError(' \n'), 'Paste the lines first.');
  assert.strictEqual(pasteError(undefined), 'Paste the lines first.');
  const row = line(D, 'RA', 'Beef', 'END', '1');
  assert.strictEqual(pasteError(['date', ...Array(2000).fill(row)].join('\n')), null);
  assert.strictEqual(pasteError(Array(2001).fill(row).join('\n')), 'Paste at most 2000 lines at a time.');
  assert.strictEqual(pasteError('x'.repeat(200 * 1024 + 1)), 'Paste at most 2000 lines at a time.');
});

// ---------- Names ----------

test('names: code or name, any capitals and spaces; unknown or inactive ones are not imported', () => {
  meat('Pork  Belly');
  meat('Old Cut', { active: 0 });
  assert.deepStrictEqual(statusOf([today('ra', 'pork belly', 'END', '1')].join('\n')), ['NEW']);
  assert.deepStrictEqual(statusOf(today('restaurant  a', ' PORK   BELLY ', 'END', '1')), ['NEW']);
  assert.match(reasonOf(today('XX', 'Pork Belly', 'END', '1')), /no active restaurant is called "XX"/);
  assert.match(reasonOf(today('CP', 'Pork Belly', 'END', '1')), /no active restaurant/);
  assert.match(reasonOf(today('RA', 'Old Cut', 'END', '1')), /RA has no active dish or meat called "Old Cut"/);
  assert.match(reasonOf(today('FC', 'Pork Belly', 'END', '1')), /FC has no active/);
});

test('a dish and a meat with one name need dish: or meat: in front', () => {
  const fish = meat('Pompano');
  const plate = dish('Pompano', { prep: 'DIRECT' });
  assert.strictEqual(reasonOf(today('RA', 'Pompano', 'END', '3')), 'a dish and a meat have this name - put dish: or meat: in front');
  assert.strictEqual(importText([today('RA', 'meat: Pompano', 'END', '3'), today('RA', 'DISH:pompano', 'END', '4')].join('\n')).imported, 2);
  assert.strictEqual(one('SELECT quantity FROM ending_actual WHERE meat_id = ?', fish).quantity, 3);
  assert.strictEqual(one('SELECT portions_counted FROM portion_ending_actual WHERE dish_id = ?', plate).portions_counted, 4);
});

test('two lines for the same number are both refused, naming the lines; nothing is guessed', () => {
  const id = meat('Twice');
  const text = [today('RA', 'Twice', 'END', '3'), today('RA', 'twice', 'END', '5'), today('RA', 'Twice', 'NEW', '1')].join('\n');
  const rows = preview(text);
  assert.deepStrictEqual(rows.map(r => r.status), ['NOT_IMPORTED', 'NOT_IMPORTED', 'NEW']);
  assert.strictEqual(rows[0].reason, 'lines 1, 2 are for the same number - keep one');
  const done = importText(text);
  assert.strictEqual(done.imported, 1);
  assert.deepStrictEqual(done.notImported.map(r => r.line), [1, 2]);
  assert.strictEqual(all('SELECT 1 FROM ending_actual WHERE meat_id = ?', id).length, 0);
  // Two OUTs of different types are two numbers.
  assert.deepStrictEqual(statusOf([today('RA', 'Twice', 'OUT', '1', 'Wastage'), today('RA', 'Twice', 'OUT', '1', 'Spoilage')].join('\n')), ['NEW', 'NEW']);
});

// ---------- END ----------

test('END of a meat: New with its IMPORT row, pasted again Same, a new number Changed with a second history row', () => {
  const id = meat('Beef End');
  const history = () => all('SELECT quantity, remark, entry_type, user_id, user_name FROM count_entries WHERE item_id = ? AND kind = \'MEAT\' ORDER BY id', id);
  const before = one('SELECT COUNT(*) AS n FROM count_entries').n;
  const text = today('RA', 'Beef End', 'END', '4.5', '', 'from page 2', 'https://photos/1');
  assert.deepStrictEqual(statusOf(text), ['NEW']);
  assert.strictEqual(one('SELECT COUNT(*) AS n FROM count_entries').n, before, 'a preview writes nothing');

  assert.deepStrictEqual(importText(text), { imported: 1, steppedAside: 0, same: 0, differences: [], notImported: [] });
  const stored = one('SELECT quantity, notes, photo_path, created_by, created_by_user_id FROM ending_actual WHERE meat_id = ?', id);
  assert.deepStrictEqual(stored, { quantity: 4.5, notes: 'from page 2', photo_path: 'https://photos/1', created_by: 'IMPORT:photo', created_by_user_id: ada.id });
  assert.deepStrictEqual(history(), [{ quantity: 4.5, remark: 'from page 2', entry_type: 'IMPORT', user_id: ada.id, user_name: 'Ada' }]);

  assert.deepStrictEqual(importText(text), { imported: 0, steppedAside: 0, same: 1, differences: [], notImported: [] });
  assert.strictEqual(history().length, 1);

  const [changed] = preview(today('RA', 'Beef End', 'END', '6'), bea);
  assert.strictEqual(changed.status, 'CHANGED');
  assert.strictEqual(changed.stored, '4.5');
  assert.strictEqual(changed.who, 'photo import, Ada');
  importText(today('RA', 'Beef End', 'END', '6'), bea);
  assert.deepStrictEqual(history().map(h => [h.quantity, h.entry_type, h.user_name]), [[4.5, 'IMPORT', 'Ada'], [6, 'IMPORT', 'Bea']]);
  assert.strictEqual(one('SELECT notes FROM ending_actual WHERE meat_id = ?', id).notes, 'from page 2', 'no note keeps the remark');
});

test("END: a person's count stays and is listed with both numbers; the same number is Same", () => {
  const id = meat('Beef Staff');
  staffCount(id, 7);
  const [row] = preview(today('RA', 'Beef Staff', 'END', '5'));
  assert.strictEqual(row.status, 'STAFF');
  assert.strictEqual(row.difference, `${TODAY} RA Beef Staff END: photo 5, stored 7 (Hugo)`);
  const done = importText(today('RA', 'Beef Staff', 'END', '5'));
  assert.strictEqual(done.imported, 0);
  assert.deepStrictEqual(done.differences, [row.difference]);
  assert.strictEqual(one('SELECT quantity FROM ending_actual WHERE meat_id = ?', id).quantity, 7);
  assert.deepStrictEqual(statusOf(today('RA', 'Beef Staff', 'END', '7')), ['SAME']);
});

test("END: a person's count after an import makes it theirs, and open recount orders are left alone", () => {
  const id = meat('Beef After');
  db.prepare(`INSERT INTO recount_orders (restaurant_id, business_date, kind, item_id, ordered_by_user_id, assigned_user_id) VALUES (1, ?, 'MEAT', ?, ?, ?)`)
    .run(TODAY, id, ada.id, ada.id);
  importText(today('RA', 'Beef After', 'END', '3'));
  assert.strictEqual(one('SELECT status FROM recount_orders WHERE item_id = ?', id).status, 'OPEN');
  assert.strictEqual(staffCount(id, 4), 'EDIT');
  assert.deepStrictEqual(statusOf(today('RA', 'Beef After', 'END', '3')), ['STAFF']);
});

test('END: 0 is a count and is written; a meat with no month opening is not imported; a dish has none', () => {
  const id = meat('Beef Zero');
  assert.strictEqual(importText(today('RA', 'Beef Zero', 'END', '0')).imported, 1);
  assert.strictEqual(one('SELECT quantity FROM ending_actual WHERE meat_id = ?', id).quantity, 0);
  meat('Beef Closed', { opened: false });
  assert.match(reasonOf(today('RA', 'Beef Closed', 'END', '1')), /^Beef Closed has no month opening for [A-Z][a-z]+ \d{4}$/);
  assert.deepStrictEqual(statusOf(today('RA', 'Beef Closed', 'NEW', '1')), ['NEW']);
});

test('END of a dish: portion_ending_actual with the photo, and its IMPORT row holds the note', () => {
  const id = dish('Lumpia');
  importText(today('RA', 'Lumpia', 'END', '12', '', 'tray 2', 'https://photos/2'));
  assert.deepStrictEqual(one('SELECT portions_counted, photo_path, created_by, created_by_user_id FROM portion_ending_actual WHERE dish_id = ?', id),
    { portions_counted: 12, photo_path: 'https://photos/2', created_by: 'IMPORT:photo', created_by_user_id: ada.id });
  assert.deepStrictEqual(one("SELECT entry_type, remark FROM count_entries WHERE kind = 'PORTION' AND item_id = ?", id), { entry_type: 'IMPORT', remark: 'tray 2' });
});

// ---------- NEW ----------

test("NEW of a dish: a Sync batch stock row is replaced, a person's prepped is listed, a 0 clears only the import's own", () => {
  const synced = dish('Synced');
  db.prepare("INSERT INTO prepped (restaurant_id, dish_id, business_date, portions_produced, created_by) VALUES (1, ?, ?, 8, 'SYSTEM:sync-batch-stock')").run(synced, TODAY);
  const [guess] = preview(today('RA', 'Synced', 'NEW', '10'));
  assert.deepStrictEqual([guess.status, guess.stored, guess.who], ['REPLACES', '8', 'Sync batch stock']);
  importText(today('RA', 'Synced', 'NEW', '10'));
  const row = one('SELECT id, portions_produced, created_by, created_by_user_id FROM prepped WHERE dish_id = ?', synced);
  assert.deepStrictEqual([row.portions_produced, row.created_by, row.created_by_user_id], [10, 'IMPORT:photo', ada.id]);
  const [log] = logs('prepped', row.id);
  assert.deepStrictEqual([log.actor, log.action, log.source, JSON.parse(log.before).portions_produced], ['Ada', 'UPDATE', 'MANUAL', 8]);
  assert.deepStrictEqual(statusOf(today('RA', 'Synced', 'NEW', '0')), ['CHANGED']);

  const typed = dish('Typed');
  db.prepare('INSERT INTO prepped (restaurant_id, dish_id, business_date, portions_produced, created_by_user_id) VALUES (1, ?, ?, 6, ?)').run(typed, TODAY, hugo.id);
  assert.deepStrictEqual(importText(today('RA', 'Typed', 'NEW', '9')).differences, [`${TODAY} RA Typed NEW: photo 9, stored 6 (Hugo)`]);
  assert.strictEqual(one('SELECT portions_produced FROM prepped WHERE dish_id = ?', typed).portions_produced, 6);

  const none = dish('Untouched');
  assert.deepStrictEqual(statusOf(today('RA', 'Untouched', 'NEW', '0')), ['SAME']);
  importText(today('RA', 'Untouched', 'NEW', '0'));
  assert.strictEqual(all('SELECT 1 FROM prepped WHERE dish_id = ?', none).length, 0);
});

test('NEW of a meat: a DIRECT receipt with its log; Changed in place; a 0 soft-deletes it', () => {
  const id = meat('Beef New');
  importText(today('RA', 'Beef New', 'NEW', '20', '', 'two boxes', 'https://photos/3'));
  const [receipt] = receipts(id);
  assert.deepStrictEqual([receipt.quantity, receipt.source, receipt.notes, receipt.photo_path, receipt.created_by, receipt.created_by_user_id],
    [20, 'DIRECT', 'From the landing photo - two boxes', 'https://photos/3', 'IMPORT:photo', ada.id]);
  assert.deepStrictEqual(statusOf(today('RA', 'Beef New', 'NEW', '20')), ['SAME']);
  importText(today('RA', 'Beef New', 'NEW', '22'), bea);
  assert.deepStrictEqual(receipts(id).map(r => [r.id, r.quantity, r.notes]), [[receipt.id, 22, 'From the landing photo']]);
  assert.strictEqual(importText(today('RA', 'Beef New', 'NEW', '0')).imported, 1);
  assert.strictEqual(receipts(id).length, 0);
  assert.deepStrictEqual(logs('stock_receipts', receipt.id).map(l => [l.actor, l.action, l.source]),
    [['Ada', 'CREATE', 'MANUAL'], ['Bea', 'UPDATE', 'MANUAL'], ['Ada', 'DELETE', 'MANUAL']]);
  assert.deepStrictEqual(statusOf(today('RA', 'Beef New', 'NEW', '0')), ['SAME']);
});

test("NEW of a meat beside a shipment: listed, nothing written; an earlier import's receipt steps aside", () => {
  const shipped = meat('Beef Shipped');
  staffReceipt(shipped, 15, 'COMMISSARY');
  staffReceipt(shipped, 5);
  const done = importText(today('RA', 'Beef Shipped', 'NEW', '18'));
  assert.deepStrictEqual(done.differences, [`${TODAY} RA Beef Shipped NEW: photo 18, stored 20 (shipment by Hugo, Hugo)`]);
  assert.strictEqual(receipts(shipped).length, 2);
  assert.deepStrictEqual(statusOf(today('RA', 'Beef Shipped', 'NEW', '20')), ['SAME']);

  const both = meat('Beef Both');
  importText(today('RA', 'Beef Both', 'NEW', '9'));
  staffReceipt(both, 9);
  const text = today('RA', 'Beef Both', 'NEW', '9');
  assert.deepStrictEqual(statusOf(text), ['STEPS_ASIDE']);
  const aside = importText(text);
  assert.deepStrictEqual([aside.imported, aside.steppedAside, aside.differences.length], [0, 1, 1]);
  assert.deepStrictEqual(receipts(both).map(r => r.created_by), ['Hugo'], 'the day is counted once');
  assert.deepStrictEqual(statusOf(text), ['SAME']);
});

test("NEW of a meat: an imported receipt a person changed on Stock Receipts is theirs from then on", () => {
  const id = meat('Beef Edited');
  importText(today('RA', 'Beef Edited', 'NEW', '10'));
  const [before] = receipts(id);
  // What PATCH /api/stock-receipts/:id writes: created_by stays as it was.
  withTransaction(db, () => {
    db.prepare('UPDATE stock_receipts SET quantity = 12 WHERE id = ?').run(before.id);
    logActivity(db, { actor: 'Hugo', entityType: 'stock_receipts', entityId: before.id, action: 'UPDATE', before, after: { ...before, quantity: 12 }, source: 'MANUAL' });
  });
  const done = importText(today('RA', 'Beef Edited', 'NEW', '10'));
  assert.deepStrictEqual(done.differences, [`${TODAY} RA Beef Edited NEW: photo 10, stored 12 (Hugo)`]);
  assert.strictEqual(receipts(id)[0].quantity, 12);
});

// ---------- OUT ----------

test('OUT of a meat: New, Same, Changed in place, and 0 over its own row; a 0 with nothing stored writes nothing', () => {
  const id = meat('Beef Out');
  const out = n => today('RA', 'Beef Out', 'OUT', n, 'staff meal / in-house', 'crew');
  assert.deepStrictEqual(statusOf(out('0')), ['SAME']);
  importText(out('0'));
  assert.strictEqual(adjustments(id).length, 0);
  importText(out('2'));
  const [row] = adjustments(id);
  assert.deepStrictEqual([row.quantity, row.adjustment_type_id, row.notes, row.created_by, row.created_by_user_id],
    [2, typeId('Staff Meal / In-House'), 'crew', 'IMPORT:photo', ada.id]);
  assert.deepStrictEqual(statusOf(out('2')), ['SAME']);
  importText(out('3'));
  assert.deepStrictEqual(adjustments(id).map(a => [a.id, a.quantity]), [[row.id, 3]]);
  assert.strictEqual(importText(out('0')).imported, 1);
  assert.deepStrictEqual(adjustments(id).map(a => a.quantity), [0]);
  assert.deepStrictEqual(statusOf(out('0')), ['SAME']);
  assert.deepStrictEqual(statusOf(out('4')), ['CHANGED']);
});

test("OUT: a person's adjustment of that type is listed; another type is shown beside it and does not block", () => {
  const id = meat('Beef Waste');
  staffAdjustment(id, 1.5, 'Wastage');
  const [waste, spoil] = preview([today('RA', 'Beef Waste', 'OUT', '2', 'Wastage'), today('RA', 'Beef Waste', 'OUT', '1', 'Spoilage')].join('\n'));
  assert.strictEqual(waste.status, 'STAFF');
  assert.strictEqual(waste.difference, `${TODAY} RA Beef Waste OUT: photo 2, stored 1.5 (Hugo)`);
  assert.deepStrictEqual(waste.beside, []);
  assert.strictEqual(spoil.status, 'NEW');
  assert.deepStrictEqual(spoil.beside, ['Wastage 1.5 (Hugo)']);
});

test("OUT: a person's entry after an import - the import's own row steps aside", () => {
  const id = meat('Beef Aside');
  const text = today('RA', 'Beef Aside', 'OUT', '2', 'Wastage');
  importText(text);
  staffAdjustment(id, 2, 'Wastage');
  assert.deepStrictEqual(statusOf(text), ['STEPS_ASIDE']);
  assert.strictEqual(importText(text).steppedAside, 1);
  assert.deepStrictEqual(adjustments(id).map(a => a.quantity), [0, 2]);
  assert.deepStrictEqual(statusOf(text), ['SAME']);
});

test("OUT: a type needing locations or a conversion target, an unknown type, and a dish's OUT are not imported", () => {
  meat('Beef Types');
  dish('Sisig');
  assert.match(reasonOf(today('RA', 'Beef Types', 'OUT', '1', 'Allocation / Transfer')), /needs its locations/);
  assert.match(reasonOf(today('RA', 'Beef Types', 'OUT', '1', 'Portion Conversion')), /write it as a MOVE/);
  assert.match(reasonOf(today('RA', 'Beef Types', 'OUT', '1', 'Gift')), /no active adjustment type is called "Gift"/);
  assert.strictEqual(reasonOf(today('RA', 'Sisig', 'OUT', '1', 'Wastage')), "a dish's in-house waits on portion-out (ADR-147)");
  assert.strictEqual(reasonOf(today('RA', 'Sisig', 'MOVE', '1', 'Beef Types')), "a dish's in-house waits on portion-out (ADR-147)");
});

// ---------- MOVE ----------

test('MOVE writes the two linked rows (+1 and -2), Same, Changed, and 0 clears the pair', () => {
  const whole = meat('Whole Chicken');
  const half = meat('Half');
  importText(today('RA', 'Whole Chicken', 'MOVE', '1', 'Half = 2', 'cut'));
  const [from] = adjustments(whole);
  const [to] = adjustments(half);
  assert.deepStrictEqual([from.quantity, from.linked_adjustment_id, to.quantity, to.linked_adjustment_id], [1, null, -2, from.id]);
  for (const r of [from, to]) assert.deepStrictEqual([r.adjustment_type_id, r.notes, r.created_by, r.created_by_user_id], [typeId('Portion Conversion'), 'cut', 'IMPORT:photo', ada.id]);
  assert.deepStrictEqual([getAdjustmentsTotal(db, 1, whole, TODAY), getAdjustmentsTotal(db, 1, half, TODAY)], [1, -2], 'the audit reads both');
  assert.deepStrictEqual(statusOf(today('RA', 'Whole Chicken', 'MOVE', '1', 'Half = 2')), ['SAME']);
  assert.deepStrictEqual(statusOf(today('RA', 'Whole Chicken', 'MOVE', '1', 'Half = 3')), ['CHANGED']);
  importText(today('RA', 'Whole Chicken', 'MOVE', '2', 'Half = 4'));
  assert.deepStrictEqual([adjustments(whole).map(a => a.quantity), adjustments(half).map(a => a.quantity)], [[2], [-4]]);
  importText(today('RA', 'Whole Chicken', 'MOVE', '0', 'Half'));
  assert.deepStrictEqual([adjustments(whole).map(a => a.quantity), adjustments(half).map(a => a.quantity)], [[0], [0]]);
  assert.deepStrictEqual(statusOf(today('RA', 'Whole Chicken', 'MOVE', '0', 'Half')), ['SAME']);
});

test("MOVE: a person's conversion between the same two meats is theirs, and after an import the pair steps aside", () => {
  const a = meat('Jowl');
  const b = meat('Dinuguan');
  const text = today('RA', 'Jowl', 'MOVE', '3', 'Dinuguan');
  importText(text);
  const from = staffAdjustment(a, 3, 'Portion Conversion');
  staffAdjustment(b, -5, 'Portion Conversion', from);
  const [row] = preview(text);
  assert.strictEqual(row.status, 'STEPS_ASIDE');
  assert.strictEqual(row.difference, `${TODAY} RA Jowl MOVE: photo 3, stored 3 = 5 (Hugo)`);
  importText(text);
  assert.deepStrictEqual([adjustments(a).map(r => r.quantity), adjustments(b).map(r => r.quantity)], [[0, 3], [0, -5]]);
  assert.deepStrictEqual(statusOf(text), ['STAFF']);
});

test('MOVE: into itself, into an unknown meat, and with the Portion Conversion type off', () => {
  meat('Loin');
  meat('Chops');
  assert.match(reasonOf(today('RA', 'Loin', 'MOVE', '1', 'Loin')), /a different meat/);
  assert.match(reasonOf(today('RA', 'Loin', 'MOVE', '1', 'Nothing')), /no active meat called "Nothing"/);
  db.prepare("UPDATE adjustment_types SET active = 0 WHERE name = 'Portion Conversion'").run();
  try {
    assert.strictEqual(reasonOf(today('RA', 'Loin', 'MOVE', '1', 'Chops')), 'the Portion Conversion type is missing');
  } finally {
    db.prepare("UPDATE adjustment_types SET active = 1 WHERE name = 'Portion Conversion'").run();
  }
});

// ---------- One transaction, and who may ----------

test('a failure on the last line leaves nothing written', () => {
  const id = meat('Beef Rollback');
  meat('Beef Breaks');
  const breaks = one("SELECT id FROM meats WHERE name = 'Beef Breaks'").id;
  db.exec(`CREATE TRIGGER photo_import_break BEFORE INSERT ON ending_actual WHEN NEW.meat_id = ${breaks} BEGIN SELECT RAISE(ABORT, 'broken on purpose'); END`);
  const logRows = one('SELECT COUNT(*) AS n FROM activity_log').n;
  try {
    assert.throws(() => importText([
      today('RA', 'Beef Rollback', 'END', '1'), today('RA', 'Beef Rollback', 'NEW', '2'),
      today('RA', 'Beef Rollback', 'OUT', '1', 'Wastage'), today('RA', 'Beef Breaks', 'END', '1'),
    ].join('\n')), /broken on purpose/);
  } finally {
    db.exec('DROP TRIGGER photo_import_break');
  }
  assert.strictEqual(all('SELECT 1 FROM ending_actual WHERE meat_id = ?', id).length, 0);
  assert.strictEqual(all('SELECT 1 FROM count_entries WHERE item_id = ? AND kind = \'MEAT\'', id).length, 0);
  assert.strictEqual(receipts(id).length, 0);
  assert.strictEqual(adjustments(id).length, 0);
  assert.strictEqual(one('SELECT COUNT(*) AS n FROM activity_log').n, logRows);
});

test('a staff save between Preview and Import: the staff number stays', () => {
  const id = meat('Beef Race');
  const text = today('RA', 'Beef Race', 'END', '5');
  assert.deepStrictEqual(statusOf(text), ['NEW']);
  staffCount(id, 6);
  const done = importText(text);
  assert.deepStrictEqual([done.imported, done.differences.length], [0, 1]);
  assert.strictEqual(one('SELECT quantity FROM ending_actual WHERE meat_id = ?', id).quantity, 6);
});

test('a line at a site without the switch is not allowed, and says nothing about what is stored there', () => {
  const id = meat('Beef Secret');
  staffCount(id, 7);
  const [row] = preview(today('RA', 'Beef Secret', 'END', '5'), hugo);
  assert.strictEqual(row.reason, 'not allowed at RA');
  assert.deepStrictEqual([row.stored, row.who, row.difference], [null, null, null]);
});

(async () => {
  console.log('Photo Import Tests (step photo-import)\n');
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`  PASS: ${name}`);
      passed++;
    } catch (err) {
      console.log(`  FAIL: ${name}`);
      console.log(`    ${err.message}`);
      failed++;
    }
  }
  db.close();
  fs.rmSync(DB_DIR, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

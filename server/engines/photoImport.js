// Step photo-import (ADR-147): the numbers read from the landing photos, pasted
// as tab-separated lines, checked, then written on one press.
//
//   parseLines(text, today)       the lines, each with its number and any error
//   previewLines(db, user, lines) one result per line, repeats of the same
//                                 number joined into one; writes nothing
//   importLines(db, user, text)   parses and checks again inside ONE transaction
//                                 and writes the New, Changed, Replaces and
//                                 Steps aside lines
//
// A person's number always stays. Every data row written here has created_by
// 'IMPORT:photo'; an ending is the import's own when its newest count_entries
// row is 'IMPORT', and a receipt while every activity_log row since it was
// written carries `imported`. Rule 13: a photo is a link kept as text, never read.
//
// Every helper takes the db handle first, like logActivity in activityLog.js.

const { withTransaction, logActivity } = require('../db/activityLog.js');
const { can } = require('../db/permissions.js');
const { businessDate } = require('../businessDay.js');
const { quantity, isIsoDate } = require('../validate.js');
const { isBlocked } = require('./monthOpening.js');
const { saveImportedCount, IMPORT_MARK } = require('./blindCount.js');

const SYNC_MARK = 'SYSTEM:sync-batch-stock';
const WHATS = ['END', 'NEW', 'OUT', 'MOVE'];
const MAX_LINES = 2000;
const MAX_BYTES = 200 * 1024;
const MAX_NOTE = 200;
const MAX_PHOTO = 500;
const EMPTY = 'Paste the lines first.';
const TOO_MUCH = 'Paste at most 2000 lines at a time.';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Names match ignoring capitals and repeated spaces.
const norm = s => String(s).trim().replace(/\s+/g, ' ').toLowerCase();
const same = (a, b) => Math.abs(a - b) < 1e-6; // sums of decimals
const sum = rows => rows.reduce((total, r) => total + r.quantity, 0);
const fmt = n => String(Math.round(n * 1000) / 1000);
const pairText = (from, into) => (same(from, into) ? fmt(from) : `${fmt(from)} = ${fmt(into)}`);

// ---------- The lines ----------

// The non-blank lines with their place in the paste, the header left out.
function dataLines(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
    .map((raw, i) => ({ line: i + 1, raw }))
    .filter(l => l.raw.trim() !== '');
  if (lines.length && /^\s*date/i.test(lines[0].raw)) lines.shift();
  return lines;
}

/** Why this paste cannot be read at all, or null. */
function pasteError(text) {
  if (typeof text !== 'string' || text.trim() === '') return EMPTY;
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES || dataLines(text).length > MAX_LINES) return TOO_MUCH;
  return null;
}

function dateError(date, today) {
  if (!isIsoDate(date)) return `"${date}" is not a date like 2026-12-14`;
  const [year, month] = today.split('-').map(Number);
  const firstOfLastMonth = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
  return date > today || date < firstOfLastMonth ? `${date} is outside last month and this month` : null;
}

// MOVE's sixth column: "Half", or "Half = 2" when it became another number
// (`given`: the line says that number itself).
function parseInto(text, number) {
  const at = text.lastIndexOf(' = ');
  if (at === -1) return { name: text, number, given: false };
  const checked = quantity(text.slice(at + 3).trim());
  if (checked.reason) return { error: `the number after " = " ${checked.reason}` };
  return { name: text.slice(0, at).trim(), number: checked.value, given: true };
}

function parseLine({ line, raw }, today) {
  const cells = raw.split('\t').map(c => c.trim());
  const [date = '', site = '', item = '', whatText = '', numberText = '', sixth = '', note = '', photo = ''] = cells;
  const parsed = { line, date, site, item, what: whatText.toUpperCase(), numberText, sixth, note, photo };
  const refuse = error => ({ ...parsed, error });

  if (cells.length < 5) return refuse('too few columns');
  if (cells.slice(8).some(c => c !== '')) return refuse('too many columns');
  const badDate = dateError(date, today);
  if (badDate) return refuse(badDate);
  if (!WHATS.includes(parsed.what)) return refuse(`"${whatText}" is not END, NEW, OUT or MOVE`);
  const checked = quantity(numberText);
  if (checked.reason) return refuse(`the number ${checked.reason}`);
  parsed.number = checked.value;
  if (note.length > MAX_NOTE) return refuse(`the note is longer than ${MAX_NOTE} characters`);
  if (photo.length > MAX_PHOTO) return refuse(`the photo link is longer than ${MAX_PHOTO} characters`);

  if (parsed.what === 'END' || parsed.what === 'NEW') {
    return sixth === '' ? parsed : refuse(`the sixth column is only for OUT and MOVE - ${parsed.what} leaves it empty`);
  }
  if (parsed.what === 'OUT') return sixth === '' ? refuse('an OUT needs its type') : parsed;
  const into = parseInto(sixth, parsed.number);
  if (into.error) return refuse(into.error);
  if (into.name === '') return refuse('a MOVE needs the meat it went into');
  if ((parsed.number === 0) !== (into.number === 0)) return refuse("a MOVE's two numbers are both above 0, or both 0");
  return { ...parsed, into };
}

function parseLines(text, today = businessDate(new Date())) {
  return dataLines(text).map(l => parseLine(l, today));
}

// ---------- Names to rows ----------

// Everything the lines name, read once per check.
function lookups(db, user) {
  const restaurants = db.prepare('SELECT id, code, name FROM restaurants WHERE active = 1').all();
  const types = db.prepare('SELECT id, name, requires_transfer_locations, requires_conversion_target FROM adjustment_types WHERE active = 1').all();
  const items = new Map(); // restaurant id -> { MEAT: rows, PORTION: rows }
  const allowed = new Map(); // site code -> true/false
  return {
    sites: text => {
      const byCode = restaurants.filter(r => norm(r.code) === norm(text));
      return byCode.length ? byCode : restaurants.filter(r => norm(r.name) === norm(text));
    },
    allowed: code => {
      if (!allowed.has(code)) allowed.set(code, can(db, user, 'import_photos', code));
      return allowed.get(code);
    },
    type: text => types.find(t => norm(t.name) === norm(text)) || null,
    conversion: types.find(t => t.name === 'Portion Conversion') || null,
    items: (restaurantId, kind, text) => {
      if (!items.has(restaurantId)) {
        items.set(restaurantId, {
          MEAT: db.prepare('SELECT id, name FROM meats WHERE restaurant_id = ? AND active = 1').all(restaurantId),
          PORTION: db.prepare('SELECT id, name, prep_type FROM dishes WHERE restaurant_id = ? AND active = 1').all(restaurantId),
        });
      }
      return items.get(restaurantId)[kind].filter(i => norm(i.name) === norm(text));
    },
  };
}

// The item a line names: { kind, item } or { error }.
function findItem(find, restaurant, text) {
  const prefix = /^(dish|meat)\s*:\s*(.*)$/i.exec(text);
  const name = prefix ? prefix[2] : text;
  const only = prefix ? prefix[1].toLowerCase() : null;
  const meats = only === 'dish' ? [] : find.items(restaurant.id, 'MEAT', name);
  const dishes = only === 'meat' ? [] : find.items(restaurant.id, 'PORTION', name);
  if (meats.length && dishes.length) return { error: 'a dish and a meat have this name - put dish: or meat: in front' };
  if (meats.length + dishes.length === 0) return { error: `${restaurant.code} has no active ${only || 'dish or meat'} called "${name}"` };
  if (meats.length + dishes.length > 1) return { error: `${restaurant.code} has two ${meats.length ? 'meats' : 'dishes'} called "${name}"` };
  if (meats.length) return { kind: 'MEAT', item: meats[0] };
  // The Landing and the audit read batch-prepped dishes only.
  if (dishes[0].prep_type !== 'BATCH_PREPPED') return { error: `${dishes[0].name} is made to order; the app does not count it` };
  return { kind: 'PORTION', item: dishes[0] };
}

// One parsed line -> the line with the rows it names, or with `reason`.
function resolve(find, parsed) {
  const row = { ...parsed, reason: parsed.error || null };
  if (row.reason) return row;
  const refuse = reason => ({ ...row, reason });

  const [restaurant, another] = find.sites(row.site);
  if (!restaurant) return refuse(`no active restaurant is called "${row.site}"`);
  if (another) return refuse(`two restaurants are called "${row.site}" - use the code`);
  row.restaurant = restaurant;
  if (!find.allowed(restaurant.code)) return refuse(`not allowed at ${restaurant.code}`);
  const found = findItem(find, restaurant, row.item);
  if (found.error) return refuse(found.error);
  row.kind = found.kind;
  row.target = found.item;

  if (row.what === 'END' || row.what === 'NEW') return row;
  if (row.kind === 'PORTION') return refuse("a dish's in-house waits on portion-out (ADR-147)");
  if (row.what === 'OUT') {
    const type = find.type(row.sixth);
    if (!type) return refuse(`no active adjustment type is called "${row.sixth}"`);
    if (type.requires_transfer_locations === 1) return refuse(`${type.name} needs its locations - enter it on Allocations`);
    if (type.requires_conversion_target === 1) return refuse(`${type.name} needs the meat it went into - write it as a MOVE`);
    return { ...row, type };
  }
  if (!find.conversion) return refuse('the Portion Conversion type is missing');
  const name = row.into.name.replace(/^meat\s*:\s*/i, '');
  const into = find.items(restaurant.id, 'MEAT', name);
  if (into.length === 0) return refuse(`${restaurant.code} has no active meat called "${name}"`);
  if (into.length > 1) return refuse(`${restaurant.code} has two meats called "${name}"`);
  if (into[0].id === row.target.id) return refuse('a MOVE goes into a different meat');
  return { ...row, type: find.conversion, into: { ...into[0], number: row.into.number, given: row.into.given } };
}

// Decimals added up, without 0.30000000000000004.
const total = numbers => Number(numbers.reduce((n, x) => n + x, 0).toFixed(6));

// One number per restaurant, day, item and what (and OUT's type, MOVE's into).
// Lines for the same one become one line (Decisions 2026-12-27): NEW, OUT and
// MOVE are added together, equal ENDs count once. Two different ENDs, or MOVEs
// where only some say " = n", are all refused: which is right is not guessed.
function joinRepeats(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.reason) continue;
    const key = [row.restaurant.id, row.date, row.kind, row.target.id, row.what,
      row.what === 'OUT' ? row.type.id : '', row.what === 'MOVE' ? row.into.id : ''].join('|');
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  const joined = new Set();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [first, ...others] = group;
    const lines = `lines ${group.map(r => r.line).join(', ')}`;
    const refuse = reason => { for (const row of group) row.reason = reason; };
    if (first.what === 'END') {
      if (others.some(r => !same(r.number, first.number))) {
        refuse(`${lines} give two ENDs for ${first.target.name} on ${first.date} - keep one`);
        continue;
      }
      first.repeats = `${lines}, the same number`;
    } else {
      if (first.what === 'MOVE' && others.some(r => r.into.given !== first.into.given)) {
        refuse(`${lines} - give = n on every line or on none`);
        continue;
      }
      const added = total(group.map(r => r.number));
      const into = first.what === 'MOVE' ? total(group.map(r => r.into.number)) : 0;
      const tooLarge = quantity(added).reason || quantity(into).reason;
      if (tooLarge) {
        refuse(`${lines} added together: the number ${tooLarge}`);
        continue;
      }
      first.number = added;
      if (first.what === 'MOVE') first.into = { ...first.into, number: into };
      first.repeats = `${lines} added`;
    }
    // Every added line keeps its note; the same ending's note is not said twice.
    const notes = group.map(r => r.note).filter(Boolean);
    first.note = (first.what === 'END' ? [...new Set(notes)] : notes).join('; ');
    first.photo = (group.find(r => r.photo) || first).photo;
    for (const row of others) joined.add(row);
  }
  return rows.filter(row => !joined.has(row));
}

// ---------- Whose number it is ----------

const NOBODY = 'not logged in';
const names = rows => [...new Set(rows)].join(', ');

function userName(db, id) {
  const user = id ? db.prepare('SELECT name FROM users WHERE id = ?').get(id) : null;
  return user ? user.name : null;
}
const enteredBy = (db, row) => userName(db, row.created_by_user_id) || row.created_by || NOBODY;
const importedBy = name => `photo import, ${name || NOBODY}`;

// What is stored for an END: { own | person } or {}.
function storedEnding(db, row) {
  const [table, column, itemColumn] = row.kind === 'MEAT'
    ? ['ending_actual', 'quantity', 'meat_id'] : ['portion_ending_actual', 'portions_counted', 'dish_id'];
  const stored = db.prepare(`
    SELECT ${column} AS quantity, created_by, created_by_user_id FROM ${table}
     WHERE restaurant_id = ? AND ${itemColumn} = ? AND business_date = ?
  `).get(row.restaurant.id, row.target.id, row.date);
  if (!stored) return {};
  const newest = db.prepare(`
    SELECT entry_type, user_name FROM count_entries
     WHERE restaurant_id = ? AND business_date = ? AND kind = ? AND item_id = ? ORDER BY id DESC LIMIT 1
  `).get(row.restaurant.id, row.date, row.kind, row.target.id);
  if (newest && newest.entry_type === 'IMPORT') {
    return { own: { quantity: stored.quantity, who: importedBy(newest.user_name) } };
  }
  return { person: { quantity: stored.quantity, who: (newest && newest.user_name) || enteredBy(db, stored) } };
}

// A dish's NEW: { own | guess | person }, each with the row, or {}.
function storedPrepped(db, row) {
  const stored = db.prepare('SELECT * FROM prepped WHERE restaurant_id = ? AND dish_id = ? AND business_date = ?')
    .get(row.restaurant.id, row.target.id, row.date);
  if (!stored) return {};
  const found = { quantity: stored.portions_produced, rows: [stored] };
  if (stored.created_by === IMPORT_MARK) return { own: { ...found, who: importedBy(userName(db, stored.created_by_user_id)) } };
  if (stored.created_by === SYNC_MARK) return { guess: { ...found, who: 'Sync batch stock' } };
  return { person: { ...found, who: enteredBy(db, stored) } };
}

// Stock Receipts lets a person change a receipt without touching its
// created_by. The import's own log rows carry `imported`, so a receipt whose
// newest log row does not was changed by a person since: it is theirs.
function changedByPerson(db, receipt) {
  const newest = db.prepare(`
    SELECT actor, after FROM activity_log WHERE entity_type = 'stock_receipts' AND entity_id = ? ORDER BY id DESC LIMIT 1
  `).get(receipt.id);
  if (!newest || (newest.after && JSON.parse(newest.after).imported)) return null;
  return { who: newest.actor || NOBODY };
}

// The import's own receipts that a person took off a day on Stock Receipts,
// deleted or moved to another day: "restaurant|meat|day" -> what they did. The
// import's own withdrawals carry `imported` in their log rows.
function removedReceipts(db) {
  const removed = new Map();
  const changes = db.prepare(`
    SELECT l.timestamp, l.actor, l.action, l.before, l.after, r.restaurant_id, r.meat_id
      FROM activity_log l JOIN stock_receipts r ON r.id = l.entity_id
     WHERE l.entity_type = 'stock_receipts' AND l.action IN ('UPDATE', 'DELETE') AND r.created_by = ? ORDER BY l.id
  `).all(IMPORT_MARK);
  for (const change of changes) {
    const after = change.after ? JSON.parse(change.after) : null;
    if (after && after.imported) continue;
    const day = JSON.parse(change.before).business_date;
    if (change.action === 'UPDATE' && after.business_date === day) continue;
    const who = change.actor || NOBODY;
    removed.set(`${change.restaurant_id}|${change.meat_id}|${day}`, change.action === 'DELETE'
      ? `deleted by ${who} on ${businessDate(new Date(`${change.timestamp.replace(' ', 'T')}Z`))}`
      : `moved to ${after.business_date} by ${who}`);
  }
  return removed;
}

// A meat's NEW: the import's own receipt and every other receipt of that day.
// With none left, a person who deleted or moved the import's own is the one who
// decided: nothing came in that day.
function storedReceipts(db, row, removed) {
  const receipts = db.prepare(`
    SELECT * FROM stock_receipts WHERE restaurant_id = ? AND meat_id = ? AND business_date = ? AND deleted_at IS NULL ORDER BY id
  `).all(row.restaurant.id, row.target.id, row.date);
  const own = [];
  const person = [];
  const who = [];
  for (const r of receipts) {
    const changed = r.created_by === IMPORT_MARK ? changedByPerson(db, r) : null;
    if (r.created_by === IMPORT_MARK && !changed) { own.push(r); continue; }
    person.push(r);
    if (changed) who.push(changed.who);
    else if (r.source === 'COMMISSARY') who.push(`shipment by ${enteredBy(db, r)}`);
    else who.push(enteredBy(db, r));
  }
  const gone = receipts.length ? null : removed.get(`${row.restaurant.id}|${row.target.id}|${row.date}`);
  if (gone) return { own: null, person: { quantity: 0, text: null, who: gone, difference: `photo ${fmt(row.number)}, ${gone}` } };
  return {
    own: own.length ? { quantity: sum(own), rows: own, who: importedBy(userName(db, own[0].created_by_user_id)) } : null,
    person: person.length ? { quantity: sum(person), who: names(who) } : null,
  };
}

// An OUT: the adjustments of that meat, day and type.
function storedAdjustments(db, row) {
  const found = db.prepare(`
    SELECT * FROM adjustments WHERE restaurant_id = ? AND meat_id = ? AND business_date = ? AND adjustment_type_id = ? ORDER BY id
  `).all(row.restaurant.id, row.target.id, row.date, row.type.id);
  const own = found.filter(a => a.created_by === IMPORT_MARK);
  const person = found.filter(a => a.created_by !== IMPORT_MARK);
  return {
    own: own.length ? { quantity: sum(own), rows: own, who: importedBy(userName(db, own[0].created_by_user_id)) } : null,
    person: person.length ? { quantity: sum(person), who: names(person.map(a => enteredBy(db, a))) } : null,
  };
}

// A MOVE: the linked pairs from this meat into that one, that day. The second
// row of a pair holds the into number as a negative (allocations.js). A person's
// conversion the other way round is also theirs (Decisions 2026-12-27), unless
// the photo's own number is 0: that says nothing went either way.
function storedMoves(db, row) {
  const pairs = db.prepare(`
    SELECT f.id AS from_id, t.id AS to_id, f.quantity, -t.quantity AS into_quantity, f.created_by, f.created_by_user_id
      FROM adjustments t JOIN adjustments f ON f.id = t.linked_adjustment_id
     WHERE f.restaurant_id = ? AND f.meat_id = ? AND t.meat_id = ? AND f.business_date = ? ORDER BY f.id
  `);
  const forward = pairs.all(row.restaurant.id, row.target.id, row.into.id, row.date);
  const back = pairs.all(row.restaurant.id, row.into.id, row.target.id, row.date);
  const byPerson = p => p.created_by !== IMPORT_MARK;
  const found = list => ({ quantity: sum(list), into: list.reduce((n, p) => n + p.into_quantity, 0), rows: list });
  const own = forward.filter(p => !byPerson(p));
  let person = null;
  if (forward.some(byPerson)) {
    const theirs = forward.filter(byPerson);
    person = { ...found(theirs), who: names(theirs.map(p => enteredBy(db, p))) };
  } else if (row.number !== 0 && back.some(byPerson)) {
    const theirs = found(back.filter(byPerson));
    const who = names(theirs.rows.map(p => enteredBy(db, p)));
    const other = `${row.into.name} into ${row.target.name}`;
    person = {
      ...theirs,
      otherWay: true,
      who: `${who}, ${other}`,
      difference: `${who} entered ${other}; the photo says ${row.target.name} into ${row.into.name}`,
    };
  }
  return { own: own.length ? { ...found(own), who: importedBy(userName(db, own[0].created_by_user_id)) } : null, person };
}

// A person's other adjustments of that meat that day: shown, never blocking.
function besideIt(db, row) {
  const linked = row.what === 'MOVE' ? row.stored.pairIds : new Set();
  return db.prepare(`
    SELECT a.*, t.name AS type_name FROM adjustments a JOIN adjustment_types t ON t.id = a.adjustment_type_id
     WHERE a.restaurant_id = ? AND a.meat_id = ? AND a.business_date = ? AND a.quantity <> 0 ORDER BY a.id
  `).all(row.restaurant.id, row.target.id, row.date)
    .filter(a => a.created_by !== IMPORT_MARK && !linked.has(a.id) && !(row.what === 'OUT' && a.adjustment_type_id === row.type.id))
    .map(a => `${a.type_name} ${fmt(a.quantity)} (${enteredBy(db, a)})`);
}

const readStored = (db, row, removed) => {
  if (row.what === 'END') return storedEnding(db, row);
  if (row.what === 'NEW') return row.kind === 'MEAT' ? storedReceipts(db, row, removed) : storedPrepped(db, row);
  return row.what === 'OUT' ? storedAdjustments(db, row) : storedMoves(db, row);
};

// Sets row.status, and row.shown (the stored number the preview names).
function compare(db, row, removed) {
  if (row.what === 'END' && row.kind === 'MEAT' && isBlocked(db, 'restaurant', row.restaurant.id, row.target.id, row.date)) {
    const [year, month] = row.date.split('-').map(Number);
    row.reason = `${row.target.name} has no month opening for ${MONTHS[month - 1]} ${year}`;
    return;
  }
  const stored = readStored(db, row, removed);
  const matches = s => !s.otherWay && same(s.quantity, row.number) && (row.what !== 'MOVE' || same(s.into, row.into.number));
  // An own adjustment already set to 0 counts nothing, so it never steps aside.
  const ownCounts = stored.own && (row.what === 'NEW' || !same(stored.own.quantity, 0) || (stored.own.into && !same(stored.own.into, 0)));
  row.own = stored.own || stored.guess || null;
  row.shown = stored.person || stored.own || stored.guess || null;

  if (stored.person) row.status = ownCounts && row.what !== 'END' ? 'STEPS_ASIDE' : (matches(stored.person) ? 'SAME' : 'STAFF');
  else if (stored.guess) row.status = 'REPLACES';
  else if (stored.own) row.status = matches(stored.own) ? 'SAME' : 'CHANGED';
  // On paper a blank and a 0 look alike: only an END of 0 is a count.
  else row.status = row.number === 0 && row.what !== 'END' ? 'SAME' : 'NEW';

  if (row.what === 'OUT' || row.what === 'MOVE') {
    const pairs = row.what === 'MOVE' && stored.person ? stored.person.rows : [];
    row.stored = { pairIds: new Set(pairs.flatMap(p => [p.from_id, p.to_id])) };
    row.beside = besideIt(db, row);
  }
}

// Every line, resolved, repeats joined, and compared with what is stored now.
function check(db, user, lines) {
  const find = lookups(db, user);
  const rows = joinRepeats(lines.map(l => resolve(find, l)));
  const removed = removedReceipts(db);
  for (const row of rows) {
    if (!row.reason) compare(db, row, removed);
    if (row.reason) row.status = 'NOT_IMPORTED';
  }
  return rows;
}

const photoText = row => (row.what === 'MOVE' ? pairText(row.number, row.into.number) : fmt(row.number));
const storedText = row => {
  if (!row.shown || row.shown.text === null) return null;
  return row.what === 'MOVE' ? pairText(row.shown.quantity, row.shown.into) : fmt(row.shown.quantity);
};
const isDifference = row => row.status === 'STAFF' || row.status === 'STEPS_ASIDE';
const differenceText = row => `${row.date} ${row.restaurant.code} ${row.target.name} ${row.what}: `
  + (row.shown.difference || `photo ${photoText(row)}, stored ${storedText(row)} (${row.shown.who})`);

// Under END, NEW, OUT or MOVE: OUT's type, MOVE's into, and any repeats joined.
function detailText(row) {
  let text = '';
  if (row.what === 'OUT') text = row.type ? row.type.name : row.sixth;
  if (row.what === 'MOVE') text = `into ${row.into && row.into.id ? row.into.name : row.sixth}`;
  if (!row.repeats) return text;
  return text ? `${text} (${row.repeats})` : row.repeats;
}

// What the page shows for one line (repeats joined into one show as one). A
// refused line shows only its own text.
function publicRow(row) {
  const refused = row.status === 'NOT_IMPORTED';
  return {
    line: row.line,
    date: row.date,
    site: row.restaurant ? row.restaurant.code : row.site,
    restaurant: row.restaurant ? row.restaurant.name : null,
    item: row.target ? row.target.name : row.item,
    kind: row.kind || null,
    what: row.what,
    detail: detailText(row),
    photo: refused ? row.numberText : photoText(row),
    status: row.status,
    reason: row.reason,
    stored: refused ? null : storedText(row),
    who: refused || !row.shown ? null : row.shown.who,
    beside: refused ? [] : (row.beside || []),
    difference: isDifference(row) ? differenceText(row) : null,
  };
}

function previewLines(db, user, lines) {
  return check(db, user, lines).map(publicRow);
}

// ---------- Writing ----------

const receiptRow = (db, id) => db.prepare('SELECT * FROM stock_receipts WHERE id = ?').get(id);
const receiptNote = row => (row.note ? `From the landing photo - ${row.note}` : 'From the landing photo');

// Every log row the import writes carries `imported`, a withdrawal's too: that
// is how a person's change or delete of its receipt is told apart.
function logReceipt(db, user, id, action, before) {
  const after = { ...receiptRow(db, id), imported: true };
  logActivity(db, { actor: user.name, entityType: 'stock_receipts', entityId: id, action, before, after, source: 'MANUAL' });
}

// Soft delete only, as Stock Receipts deletes.
function withdrawReceipts(db, user, receipts) {
  for (const before of receipts) {
    db.prepare(`UPDATE stock_receipts SET deleted_at = datetime('now') WHERE id = ?`).run(before.id);
    logReceipt(db, user, before.id, 'DELETE', before);
  }
}

function writeReceipt(db, user, row) {
  if (row.status === 'STEPS_ASIDE' || (row.own && row.number === 0)) return withdrawReceipts(db, user, row.own.rows);
  if (row.own) {
    const before = row.own.rows[0];
    db.prepare('UPDATE stock_receipts SET quantity = ?, notes = ?, photo_path = ?, created_by_user_id = ? WHERE id = ?')
      .run(row.number, receiptNote(row), row.photo || null, user.id, before.id);
    return logReceipt(db, user, before.id, 'UPDATE', before);
  }
  const id = Number(db.prepare(`
    INSERT INTO stock_receipts (restaurant_id, meat_id, business_date, quantity, source, commissary_meat_id, notes, photo_path, created_by, created_by_user_id)
    VALUES (?, ?, ?, ?, 'DIRECT', NULL, ?, ?, ?, ?)
  `).run(row.restaurant.id, row.target.id, row.date, row.number, receiptNote(row), row.photo || null, IMPORT_MARK, user.id).lastInsertRowid);
  return logReceipt(db, user, id, 'CREATE', null);
}

function writePrepped(db, user, row) {
  const before = row.own ? row.own.rows[0] : null;
  if (before) {
    db.prepare('UPDATE prepped SET portions_produced = ?, created_by = ?, created_by_user_id = ? WHERE id = ?')
      .run(row.number, IMPORT_MARK, user.id, before.id);
  } else {
    db.prepare('INSERT INTO prepped (restaurant_id, dish_id, business_date, portions_produced, created_by, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.restaurant.id, row.target.id, row.date, row.number, IMPORT_MARK, user.id);
  }
  const after = db.prepare('SELECT * FROM prepped WHERE restaurant_id = ? AND dish_id = ? AND business_date = ?')
    .get(row.restaurant.id, row.target.id, row.date);
  logActivity(db, {
    actor: user.name, entityType: 'prepped', entityId: after.id, action: before ? 'UPDATE' : 'CREATE', before, after, source: 'MANUAL',
  });
}

// Allocations writes no activity_log row for an adjustment, so neither does
// the import (adjustments are on scope.md's deferred list).
function writeOut(db, user, row) {
  const setZero = db.prepare('UPDATE adjustments SET quantity = 0 WHERE id = ?');
  if (row.status === 'STEPS_ASIDE') return row.own.rows.forEach(a => setZero.run(a.id));
  if (row.own) {
    return db.prepare('UPDATE adjustments SET quantity = ?, notes = ?, created_by_user_id = ? WHERE id = ?')
      .run(row.number, row.note || null, user.id, row.own.rows[0].id);
  }
  return db.prepare(`
    INSERT INTO adjustments (restaurant_id, meat_id, business_date, quantity, adjustment_type_id, notes, created_by, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(row.restaurant.id, row.target.id, row.date, row.number, row.type.id, row.note || null, IMPORT_MARK, user.id);
}

// The pair POST /api/allocations/conversion writes: + leaves the item, - goes
// into the other one, whose row links back to the first.
function writeMove(db, user, row) {
  const setZero = db.prepare('UPDATE adjustments SET quantity = 0 WHERE id = ?');
  if (row.status === 'STEPS_ASIDE') return row.own.rows.forEach(p => { setZero.run(p.from_id); setZero.run(p.to_id); });
  const into = row.into.number === 0 ? 0 : -row.into.number;
  if (row.own) {
    const change = db.prepare('UPDATE adjustments SET quantity = ?, notes = ?, created_by_user_id = ? WHERE id = ?');
    change.run(row.number, row.note || null, user.id, row.own.rows[0].from_id);
    return change.run(into, row.note || null, user.id, row.own.rows[0].to_id);
  }
  const insert = db.prepare(`
    INSERT INTO adjustments (restaurant_id, meat_id, business_date, quantity, adjustment_type_id, linked_adjustment_id, notes, created_by, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const put = (meatId, number, linkedId) => insert.run(row.restaurant.id, meatId, row.date, number, row.type.id, linkedId,
    row.note || null, IMPORT_MARK, user.id).lastInsertRowid;
  return put(row.into.id, into, put(row.target.id, row.number, null));
}

function writeRow(db, user, row) {
  if (row.what === 'END') {
    return saveImportedCount(db, {
      restaurantId: row.restaurant.id, date: row.date, kind: row.kind, itemId: row.target.id,
      quantity: row.number, note: row.note, photo: row.photo, user,
    });
  }
  if (row.what === 'NEW') return row.kind === 'MEAT' ? writeReceipt(db, user, row) : writePrepped(db, user, row);
  return row.what === 'OUT' ? writeOut(db, user, row) : writeMove(db, user, row);
}

/**
 * Parses and checks again and writes, all in one transaction: a staff save
 * since the preview is seen here, and a failure on any line writes nothing.
 * Returns { imported, steppedAside, same, differences, notImported }:
 * differences are the text lines for our workbook, notImported { line, reason }.
 */
function importLines(db, user, text) {
  return withTransaction(db, () => {
    const rows = check(db, user, parseLines(text));
    const count = status => rows.filter(r => r.status === status).length;
    for (const row of rows) {
      if (['NEW', 'CHANGED', 'REPLACES', 'STEPS_ASIDE'].includes(row.status)) writeRow(db, user, row);
    }
    return {
      imported: count('NEW') + count('CHANGED') + count('REPLACES'),
      steppedAside: count('STEPS_ASIDE'),
      same: count('SAME'),
      differences: rows.filter(isDifference).map(differenceText),
      notImported: rows.filter(r => r.reason).map(r => ({ line: r.line, reason: r.reason })),
    };
  });
}

module.exports = { parseLines, previewLines, importLines, pasteError, MAX_LINES, MAX_BYTES };

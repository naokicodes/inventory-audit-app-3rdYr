// Tests for step 20c's POST /api/commissary/shipments - mirrors
// commissary.js's exact route logic (not a live Express server) against a
// real in-memory node:sqlite DB, same approach as stockReceipts.test.js /
// commands.test.js. NOT a live-server run - see docs/session-status.md's
// step 20c entry for why (no network this session for npm install, so no
// Express available to boot a real server; same limitation steps 12-19's
// sessions hit before step 20b's git access came back).

const { DatabaseSync } = require('node:sqlite');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { withTransaction, logActivity } = require('../db/activityLog.js');
const { computeCommissaryDailyAudit, computeCommissaryMeatAudit, getCommissaryBackedUp, getCommissaryUsage } = require('../engines/commissaryAuditEngine.js');
const { computeYieldRow } = require('../engines/commissaryYieldEngine.js');
const { recordRecount, isBlocked } = require('../engines/monthOpening.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.log(`  FAIL: ${name}`);
    console.log(`    ${err.message}`);
    failed++;
  }
}

console.log('Commissary Route Tests (step 20c: shipment write route)\n');

const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(schema);

// ---- seed fixtures ----
// Restaurant A (FC's own catalog, keeping it simple): Bagnet + Sisig, both
// active, plus one inactive meat to confirm it's rejected as a line target.
db.prepare(`INSERT INTO restaurants (id, name, code) VALUES (1, 'FC', 'FC')`).run();
db.prepare(`INSERT INTO restaurants (id, name, code, active) VALUES (2, 'Closed Branch', 'CB', 0)`).run();
db.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (1, 1, 'M01', 'Bagnet', 'kg')`).run();
db.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (2, 1, 'M02', 'Sisig', 'kg')`).run();
db.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit, active) VALUES (3, 1, 'M03', 'Retired Cut', 'kg', 0)`).run();
db.prepare(`INSERT INTO meats (id, restaurant_id, meat_code, name, unit) VALUES (4, 2, 'M01', 'Some Meat', 'kg')`).run();
db.prepare(`INSERT INTO commissaries (id, code, name) VALUES (1, 'COM-A', 'Commissary A')`).run();
// Step 23b-iv: a second commissary, for the commissary_id filter tests -
// its own separately-catalogued meat, not reused from Commissary A's.
db.prepare(`INSERT INTO commissaries (id, code, name) VALUES (2, 'COM-B', 'Commissary B')`).run();
db.prepare(`INSERT INTO meat_types (id, name) VALUES (1, 'Jowl')`).run();
db.prepare(`INSERT INTO meat_types (id, name, active) VALUES (2, 'Retired Type', 0)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct, meat_type_id) VALUES (1, 1, 'CM01', 'Jowl', 'kg', 0.2, 1)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct, active) VALUES (2, 1, 'CM02', 'Retired Meat', 'kg', 0.2, 0)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (3, 2, 'CM01', 'Beef Cut', 'kg', 0.2)`).run();

// Mirrors GET /api/commissary/meats (step 23b-iv: optional commissary_id
// filter; step 23c-ii-c: commissary_id + joined commissary_code/
// commissary_name, via LEFT JOIN so a dangling commissary_id degrades
// instead of dropping the row)
function listCommissaryMeats({ commissary_id } = {}) {
  const clauses = ['cm.active = 1'];
  const params = [];
  if (commissary_id) { clauses.push('cm.commissary_id = ?'); params.push(Number(commissary_id)); }
  return db.prepare(
    `SELECT cm.id, cm.code, cm.name, cm.unit, cm.allowed_leeway_pct, cm.cost_per_unit, cm.meat_type_id,
            cm.commissary_id, c.code as commissary_code, c.name as commissary_name
     FROM commissary_meats cm
     LEFT JOIN commissaries c ON c.id = cm.commissary_id
     WHERE ${clauses.join(' AND ')} ORDER BY cm.code`
  ).all(...params);
}

// Mirrors GET /api/commissary/yield-log (step 23b-v: optional commissary_id,
// via a join to commissary_meats since the log row has no commissary_id
// column of its own)
function listYieldLog({ business_date, commissary_meat_id, commissary_id } = {}) {
  const clauses = ['cyl.deleted_at IS NULL'];
  const params = [];
  if (business_date) { clauses.push('cyl.business_date = ?'); params.push(business_date); }
  if (commissary_meat_id) { clauses.push('cyl.commissary_meat_id = ?'); params.push(Number(commissary_meat_id)); }
  if (commissary_id) { clauses.push('cm.commissary_id = ?'); params.push(Number(commissary_id)); }

  const ids = db.prepare(`
    SELECT cyl.id
    FROM commissary_yield_log cyl
    JOIN commissary_meats cm ON cm.id = cyl.commissary_meat_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY cyl.created_at DESC, cyl.id DESC
  `).all(...params);

  return ids.map(({ id }) => computeYieldRow(db, id));
}

function getReceiptRow(id) {
  return db.prepare('SELECT * FROM stock_receipts WHERE id = ?').get(id);
}
function getShipmentWithLines(shipmentId) {
  const shipment = db.prepare('SELECT * FROM commissary_shipments WHERE id = ?').get(shipmentId);
  const lines = db.prepare('SELECT * FROM commissary_shipment_lines WHERE shipment_id = ?').all(shipmentId);
  return { ...shipment, lines };
}

// Mirrors POST /api/commissary/shipments
function createShipment({ commissary_meat_id, restaurant_id, business_date, total_quantity, notes, actor, lines }) {
  if (!commissary_meat_id || !restaurant_id || !business_date
      || total_quantity === undefined || total_quantity === null || total_quantity === '') {
    return { status: 400, error: 'commissary_meat_id, restaurant_id, business_date, and total_quantity are required' };
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    return { status: 400, error: 'At least one output line is required' };
  }
  for (const line of lines) {
    if (!line || !line.meat_id || line.quantity === undefined || line.quantity === null || line.quantity === '') {
      return { status: 400, error: 'Each line requires meat_id and quantity' };
    }
  }

  const commissaryMeat = db.prepare('SELECT id FROM commissary_meats WHERE id = ? AND active = 1').get(commissary_meat_id);
  if (!commissaryMeat) return { status: 400, error: 'Unknown or inactive commissary_meat_id' };
  const restaurant = db.prepare('SELECT id FROM restaurants WHERE id = ? AND active = 1').get(restaurant_id);
  if (!restaurant) return { status: 400, error: 'Unknown or inactive restaurant_id' };

  for (const line of lines) {
    const meat = db.prepare('SELECT id FROM meats WHERE id = ? AND restaurant_id = ? AND active = 1').get(line.meat_id, restaurant_id);
    if (!meat) return { status: 400, error: `meat_id ${line.meat_id} is not an active meat belonging to restaurant_id ${restaurant_id}` };
  }

  const shipmentId = withTransaction(db, () => {
    const shipmentResult = db.prepare(`
      INSERT INTO commissary_shipments (commissary_meat_id, restaurant_id, business_date, total_quantity, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(commissary_meat_id, restaurant_id, business_date, Number(total_quantity), notes || null, actor || null);

    const newShipmentId = shipmentResult.lastInsertRowid;

    for (const line of lines) {
      db.prepare(`
        INSERT INTO commissary_shipment_lines (shipment_id, meat_id, quantity)
        VALUES (?, ?, ?)
      `).run(newShipmentId, line.meat_id, Number(line.quantity));

      const receiptResult = db.prepare(`
        INSERT INTO stock_receipts (restaurant_id, meat_id, business_date, quantity, source, commissary_meat_id, notes, created_by)
        VALUES (?, ?, ?, ?, 'COMMISSARY', ?, ?, ?)
      `).run(restaurant_id, line.meat_id, business_date, Number(line.quantity), commissary_meat_id, notes || null, actor || null);

      const after = getReceiptRow(receiptResult.lastInsertRowid);
      logActivity(db, {
        actor: actor || null,
        entityType: 'stock_receipts',
        entityId: receiptResult.lastInsertRowid,
        action: 'CREATE',
        before: null,
        after,
        source: 'MANUAL'
      });
    }

    return newShipmentId;
  });

  return { status: 200, id: shipmentId };
}

// ---- tests ----

test('missing required top-level fields is rejected', () => {
  const r = createShipment({ commissary_meat_id: 1, restaurant_id: 1, business_date: '2026-08-29', total_quantity: '', lines: [{ meat_id: 1, quantity: 1 }] });
  assert.strictEqual(r.status, 400);
});

test('no lines is rejected', () => {
  const r = createShipment({ commissary_meat_id: 1, restaurant_id: 1, business_date: '2026-08-29', total_quantity: 10, lines: [] });
  assert.strictEqual(r.status, 400);
});

test('a line missing quantity is rejected', () => {
  const r = createShipment({ commissary_meat_id: 1, restaurant_id: 1, business_date: '2026-08-29', total_quantity: 10, lines: [{ meat_id: 1 }] });
  assert.strictEqual(r.status, 400);
});

test('unknown commissary_meat_id is rejected', () => {
  const r = createShipment({ commissary_meat_id: 999, restaurant_id: 1, business_date: '2026-08-29', total_quantity: 10, lines: [{ meat_id: 1, quantity: 5 }] });
  assert.strictEqual(r.status, 400);
});

test('inactive commissary_meat_id is rejected', () => {
  const r = createShipment({ commissary_meat_id: 2, restaurant_id: 1, business_date: '2026-08-29', total_quantity: 10, lines: [{ meat_id: 1, quantity: 5 }] });
  assert.strictEqual(r.status, 400);
});

test('unknown restaurant_id is rejected', () => {
  const r = createShipment({ commissary_meat_id: 1, restaurant_id: 999, business_date: '2026-08-29', total_quantity: 10, lines: [{ meat_id: 1, quantity: 5 }] });
  assert.strictEqual(r.status, 400);
});

test('inactive (closed) restaurant_id is rejected', () => {
  const r = createShipment({ commissary_meat_id: 1, restaurant_id: 2, business_date: '2026-08-29', total_quantity: 10, lines: [{ meat_id: 4, quantity: 5 }] });
  assert.strictEqual(r.status, 400);
});

test('a line meat_id belonging to a DIFFERENT restaurant than the shipment is rejected', () => {
  // meat_id 4 belongs to restaurant 2, shipment targets restaurant 1
  const r = createShipment({ commissary_meat_id: 1, restaurant_id: 1, business_date: '2026-08-29', total_quantity: 10, lines: [{ meat_id: 4, quantity: 5 }] });
  assert.strictEqual(r.status, 400);
});

test('a line meat_id that is inactive is rejected', () => {
  const r = createShipment({ commissary_meat_id: 1, restaurant_id: 1, business_date: '2026-08-29', total_quantity: 10, lines: [{ meat_id: 3, quantity: 5 }] });
  assert.strictEqual(r.status, 400);
});

let shipmentId;
test('a valid shipment with two output lines is created', () => {
  const r = createShipment({
    commissary_meat_id: 1, restaurant_id: 1, business_date: '2026-08-29', total_quantity: 10, actor: 'tester',
    lines: [{ meat_id: 1, quantity: 4 }, { meat_id: 2, quantity: 5 }]
  });
  assert.strictEqual(r.status, 200);
  shipmentId = r.id;
});

test('the shipment row and both lines were written', () => {
  const shipment = getShipmentWithLines(shipmentId);
  assert.strictEqual(shipment.commissary_meat_id, 1);
  assert.strictEqual(shipment.restaurant_id, 1);
  assert.strictEqual(shipment.total_quantity, 10);
  assert.strictEqual(shipment.lines.length, 2);
});

test('sum of line quantities is allowed to differ from total_quantity (4 + 5 = 9, not 10) - no reconciliation enforced', () => {
  const shipment = getShipmentWithLines(shipmentId);
  const lineSum = shipment.lines.reduce((s, l) => s + l.quantity, 0);
  assert.strictEqual(lineSum, 9);
  assert.notStrictEqual(lineSum, shipment.total_quantity);
});

test('each line wrote its own stock_receipts row for the destination restaurant, source=COMMISSARY', () => {
  const receipts = db.prepare(`
    SELECT * FROM stock_receipts WHERE restaurant_id = 1 AND business_date = '2026-08-29' AND source = 'COMMISSARY' ORDER BY meat_id
  `).all();
  assert.strictEqual(receipts.length, 2);
  assert.strictEqual(receipts[0].meat_id, 1);
  assert.strictEqual(receipts[0].quantity, 4);
  assert.strictEqual(receipts[0].commissary_meat_id, 1);
  assert.strictEqual(receipts[1].meat_id, 2);
  assert.strictEqual(receipts[1].quantity, 5);
});

test('each stock_receipts write got its own activity_log CREATE row', () => {
  const receipts = db.prepare(`SELECT id FROM stock_receipts WHERE restaurant_id = 1 AND business_date = '2026-08-29' AND source = 'COMMISSARY'`).all();
  for (const r of receipts) {
    const entries = db.prepare(`SELECT action FROM activity_log WHERE entity_type = 'stock_receipts' AND entity_id = ?`).all(r.id);
    assert.deepStrictEqual(entries.map(e => e.action), ['CREATE']);
  }
});

test('commissary_shipments/commissary_shipment_lines themselves get NO activity_log entries (not in rule 9 scope)', () => {
  const entries = db.prepare(`SELECT * FROM activity_log WHERE entity_type IN ('commissary_shipments', 'commissary_shipment_lines')`).all();
  assert.strictEqual(entries.length, 0);
});

test('the new stock_receipts rows feed getNewStock for the destination restaurant/meat/date', () => {
  const row = db.prepare(`
    SELECT SUM(quantity) as qty FROM stock_receipts
    WHERE restaurant_id = 1 AND meat_id = 1 AND business_date = '2026-08-29' AND deleted_at IS NULL
  `).get();
  assert.strictEqual(row.qty, 4);
});

test('a failed line (inactive meat) rolls back the whole transaction - no partial shipment row, no partial stock_receipts row', () => {
  const before = db.prepare(`SELECT COUNT(*) as c FROM commissary_shipments`).get().c;
  const beforeReceipts = db.prepare(`SELECT COUNT(*) as c FROM stock_receipts`).get().c;

  const r = createShipment({
    commissary_meat_id: 1, restaurant_id: 1, business_date: '2026-08-30', total_quantity: 10, actor: 'tester',
    lines: [{ meat_id: 1, quantity: 2 }, { meat_id: 3, quantity: 1 }] // meat_id 3 is inactive
  });
  assert.strictEqual(r.status, 400);

  // Rejected before the transaction even starts (up-front validation), so
  // nothing should have been written at all.
  assert.strictEqual(db.prepare(`SELECT COUNT(*) as c FROM commissary_shipments`).get().c, before);
  assert.strictEqual(db.prepare(`SELECT COUNT(*) as c FROM stock_receipts`).get().c, beforeReceipts);
});

// ---- shipment presets ("quick formulas") tests ----
// Mirrors GET/POST/PUT /api/commissary/shipment-presets - closes out
// step 20's deferred piece. Same mirrored-logic approach as the
// shipment tests above.

function getPresetWithLines(presetId) {
  const preset = db.prepare('SELECT * FROM commissary_shipment_presets WHERE id = ?').get(presetId);
  if (!preset) return null;
  const lines = db.prepare('SELECT * FROM commissary_shipment_preset_lines WHERE preset_id = ?').all(presetId);
  return { ...preset, lines };
}

function listPresetsForPair(commissary_meat_id, restaurant_id) {
  if (!commissary_meat_id || !restaurant_id) {
    return { status: 400, error: 'commissary_meat_id and restaurant_id are required' };
  }
  const ids = db.prepare(`
    SELECT id FROM commissary_shipment_presets
    WHERE commissary_meat_id = ? AND restaurant_id = ? AND active = 1
    ORDER BY name
  `).all(commissary_meat_id, restaurant_id);
  return { status: 200, presets: ids.map(({ id }) => getPresetWithLines(id)) };
}

// Mirrors POST /api/commissary/shipment-presets
function createPreset({ commissary_meat_id, restaurant_id, name, lines }) {
  if (!commissary_meat_id || !restaurant_id || !name) {
    return { status: 400, error: 'commissary_meat_id, restaurant_id, and name are required' };
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    return { status: 400, error: 'At least one preset line is required' };
  }
  for (const line of lines) {
    if (!line || !line.meat_id || line.default_quantity === undefined || line.default_quantity === null || line.default_quantity === '') {
      return { status: 400, error: 'Each line requires meat_id and default_quantity' };
    }
  }
  const commissaryMeat = db.prepare('SELECT id FROM commissary_meats WHERE id = ? AND active = 1').get(commissary_meat_id);
  if (!commissaryMeat) return { status: 400, error: 'Unknown or inactive commissary_meat_id' };
  const restaurant = db.prepare('SELECT id FROM restaurants WHERE id = ? AND active = 1').get(restaurant_id);
  if (!restaurant) return { status: 400, error: 'Unknown or inactive restaurant_id' };
  for (const line of lines) {
    const meat = db.prepare('SELECT id FROM meats WHERE id = ? AND restaurant_id = ? AND active = 1').get(line.meat_id, restaurant_id);
    if (!meat) return { status: 400, error: `meat_id ${line.meat_id} is not an active meat belonging to restaurant_id ${restaurant_id}` };
  }

  const presetId = withTransaction(db, () => {
    const result = db.prepare(`
      INSERT INTO commissary_shipment_presets (commissary_meat_id, restaurant_id, name)
      VALUES (?, ?, ?)
    `).run(commissary_meat_id, restaurant_id, name);
    const newPresetId = result.lastInsertRowid;
    for (const line of lines) {
      db.prepare(`
        INSERT INTO commissary_shipment_preset_lines (preset_id, meat_id, default_quantity)
        VALUES (?, ?, ?)
      `).run(newPresetId, line.meat_id, Number(line.default_quantity));
    }
    return newPresetId;
  });

  return { status: 200, id: presetId };
}

// Mirrors PUT /api/commissary/shipment-presets/:id
function updatePreset(id, { name, active, lines }) {
  const existing = db.prepare('SELECT * FROM commissary_shipment_presets WHERE id = ?').get(id);
  if (!existing) return { status: 404, error: 'Preset not found' };

  if (lines !== undefined) {
    if (!Array.isArray(lines) || lines.length === 0) {
      return { status: 400, error: 'At least one preset line is required' };
    }
    for (const line of lines) {
      if (!line || !line.meat_id || line.default_quantity === undefined || line.default_quantity === null || line.default_quantity === '') {
        return { status: 400, error: 'Each line requires meat_id and default_quantity' };
      }
      const meat = db.prepare('SELECT id FROM meats WHERE id = ? AND restaurant_id = ? AND active = 1').get(line.meat_id, existing.restaurant_id);
      if (!meat) return { status: 400, error: `meat_id ${line.meat_id} is not an active meat belonging to restaurant_id ${existing.restaurant_id}` };
    }
  }

  withTransaction(db, () => {
    db.prepare(`UPDATE commissary_shipment_presets SET name = ?, active = ? WHERE id = ?`)
      .run(name !== undefined ? name : existing.name, active !== undefined ? (active ? 1 : 0) : existing.active, id);
    if (lines !== undefined) {
      db.prepare('DELETE FROM commissary_shipment_preset_lines WHERE preset_id = ?').run(id);
      for (const line of lines) {
        db.prepare(`
          INSERT INTO commissary_shipment_preset_lines (preset_id, meat_id, default_quantity)
          VALUES (?, ?, ?)
        `).run(id, line.meat_id, Number(line.default_quantity));
      }
    }
  });

  return { status: 200 };
}

test('preset list requires both commissary_meat_id and restaurant_id', () => {
  const r = listPresetsForPair(null, 1);
  assert.strictEqual(r.status, 400);
});

test('preset list for a pair with no presets returns an empty array', () => {
  const r = listPresetsForPair(1, 1);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.presets, []);
});

test('creating a preset with missing name is rejected', () => {
  const r = createPreset({ commissary_meat_id: 1, restaurant_id: 1, lines: [{ meat_id: 1, default_quantity: 3 }] });
  assert.strictEqual(r.status, 400);
});

test('creating a preset with no lines is rejected', () => {
  const r = createPreset({ commissary_meat_id: 1, restaurant_id: 1, name: 'Standard split', lines: [] });
  assert.strictEqual(r.status, 400);
});

test('creating a preset for an inactive commissary meat is rejected', () => {
  const r = createPreset({ commissary_meat_id: 2, restaurant_id: 1, name: 'Bad', lines: [{ meat_id: 1, default_quantity: 3 }] });
  assert.strictEqual(r.status, 400);
});

test('creating a preset with a line meat from a different restaurant is rejected', () => {
  const r = createPreset({ commissary_meat_id: 1, restaurant_id: 1, name: 'Bad', lines: [{ meat_id: 4, default_quantity: 3 }] });
  assert.strictEqual(r.status, 400);
});

let presetId;
test('a valid preset with two lines is created', () => {
  const r = createPreset({
    commissary_meat_id: 1, restaurant_id: 1, name: 'Standard Jowl split',
    lines: [{ meat_id: 1, default_quantity: 4 }, { meat_id: 2, default_quantity: 5 }]
  });
  assert.strictEqual(r.status, 200);
  presetId = r.id;
});

test('the preset and both lines were written, and active defaults to 1', () => {
  const preset = getPresetWithLines(presetId);
  assert.strictEqual(preset.commissary_meat_id, 1);
  assert.strictEqual(preset.restaurant_id, 1);
  assert.strictEqual(preset.active, 1);
  assert.strictEqual(preset.lines.length, 2);
});

test('the list route now returns this preset for its exact (commissary_meat_id, restaurant_id) pair', () => {
  const r = listPresetsForPair(1, 1);
  assert.strictEqual(r.presets.length, 1);
  assert.strictEqual(r.presets[0].id, presetId);
});

test('the list route returns nothing for a different pair', () => {
  const r = listPresetsForPair(1, 2);
  assert.strictEqual(r.presets.length, 0);
});

test('editing a nonexistent preset is rejected', () => {
  const r = updatePreset(999, { name: 'x' });
  assert.strictEqual(r.status, 404);
});

test('editing just the name leaves lines untouched', () => {
  const r = updatePreset(presetId, { name: 'Renamed split' });
  assert.strictEqual(r.status, 200);
  const preset = getPresetWithLines(presetId);
  assert.strictEqual(preset.name, 'Renamed split');
  assert.strictEqual(preset.lines.length, 2);
});

test('editing lines fully replaces the old set', () => {
  const r = updatePreset(presetId, { lines: [{ meat_id: 1, default_quantity: 7 }] });
  assert.strictEqual(r.status, 200);
  const preset = getPresetWithLines(presetId);
  assert.strictEqual(preset.lines.length, 1);
  assert.strictEqual(preset.lines[0].default_quantity, 7);
});

test('editing lines with an inactive meat is rejected and leaves the old lines intact', () => {
  const before = getPresetWithLines(presetId).lines.length;
  const r = updatePreset(presetId, { lines: [{ meat_id: 3, default_quantity: 1 }] });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(getPresetWithLines(presetId).lines.length, before);
});

test('deactivating a preset (active: false) removes it from the pair listing', () => {
  const r = updatePreset(presetId, { active: false });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(getPresetWithLines(presetId).active, 0);
  const list = listPresetsForPair(1, 1);
  assert.strictEqual(list.presets.length, 0);
});

test('deactivated presets are excluded from the pair listing but a NEW active preset for the same pair still shows', () => {
  const r2 = createPreset({
    commissary_meat_id: 1, restaurant_id: 1, name: 'Second formula',
    lines: [{ meat_id: 2, default_quantity: 2 }]
  });
  assert.strictEqual(r2.status, 200);
  const list = listPresetsForPair(1, 1);
  assert.strictEqual(list.presets.length, 1);
  assert.strictEqual(list.presets[0].id, r2.id);
});

// ---- Mirrors GET/POST/PUT /api/commissary/conversion-standards - item
// 5 of the 2026-08-29 "Future considerations" list. See
// session-status.md's item 5 entry for the full design reasoning.
//
// Step 23b (2026-08-31): the table is now keyed by meat_type_id, not
// commissary_meat_id. listStandardsForPair keeps its PUBLIC signature
// (commissaryMeatId, restaurantId) - same as the real GET route - and
// resolves internally via that meat's tag. createStandard/updateStandard
// mirror POST/PUT, whose own contracts did change (POST now takes
// meat_type_id directly).

function listStandardsForPair(commissaryMeatId, restaurantId) {
  if (!commissaryMeatId || !restaurantId) {
    return { status: 400, error: 'commissary_meat_id and restaurant_id are required' };
  }
  const commissaryMeat = db.prepare('SELECT meat_type_id FROM commissary_meats WHERE id = ?').get(commissaryMeatId);
  if (!commissaryMeat || commissaryMeat.meat_type_id === null) {
    return { status: 200, rows: [] };
  }
  const rows = db.prepare(`
    SELECT cs.id, cs.meat_type_id, cs.restaurant_id, cs.meat_id,
           m.meat_code, m.name as meat_name, cs.ratio_per_unit, cs.notes, cs.active
    FROM commissary_conversion_standards cs
    JOIN meats m ON m.id = cs.meat_id
    WHERE cs.meat_type_id = ? AND cs.restaurant_id = ? AND cs.active = 1
    ORDER BY m.meat_code
  `).all(commissaryMeat.meat_type_id, restaurantId);
  return { status: 200, rows };
}

function createStandard({ meat_type_id, restaurant_id, meat_id, ratio_per_unit, notes }) {
  if (!meat_type_id || !restaurant_id || !meat_id
      || ratio_per_unit === undefined || ratio_per_unit === null || ratio_per_unit === '') {
    return { status: 400, error: 'meat_type_id, restaurant_id, meat_id, and ratio_per_unit are required' };
  }
  if (Number(ratio_per_unit) <= 0) {
    return { status: 400, error: 'ratio_per_unit must be positive' };
  }
  const meatType = db.prepare('SELECT id FROM meat_types WHERE id = ? AND active = 1').get(meat_type_id);
  if (!meatType) return { status: 400, error: 'Unknown or inactive meat_type_id' };
  const restaurant = db.prepare('SELECT id FROM restaurants WHERE id = ? AND active = 1').get(restaurant_id);
  if (!restaurant) return { status: 400, error: 'Unknown or inactive restaurant_id' };
  const meat = db.prepare('SELECT id FROM meats WHERE id = ? AND restaurant_id = ? AND active = 1').get(meat_id, restaurant_id);
  if (!meat) return { status: 400, error: `meat_id ${meat_id} is not an active meat belonging to restaurant_id ${restaurant_id}` };
  const existing = db.prepare(`
    SELECT id FROM commissary_conversion_standards WHERE meat_type_id = ? AND restaurant_id = ? AND meat_id = ?
  `).get(meat_type_id, restaurant_id, meat_id);
  if (existing) return { status: 400, error: 'A standard for this exact pairing already exists - edit it instead of creating another' };

  const result = db.prepare(`
    INSERT INTO commissary_conversion_standards (meat_type_id, restaurant_id, meat_id, ratio_per_unit, notes)
    VALUES (?, ?, ?, ?, ?)
  `).run(meat_type_id, restaurant_id, meat_id, Number(ratio_per_unit), notes || null);
  return { status: 200, ok: true, id: result.lastInsertRowid };
}

function updateStandard(id, { ratio_per_unit, notes, active }) {
  const existing = db.prepare('SELECT * FROM commissary_conversion_standards WHERE id = ?').get(id);
  if (!existing) return { status: 404, error: 'Conversion standard not found' };
  if (ratio_per_unit !== undefined && Number(ratio_per_unit) <= 0) {
    return { status: 400, error: 'ratio_per_unit must be positive' };
  }
  db.prepare(`UPDATE commissary_conversion_standards SET ratio_per_unit = ?, notes = ?, active = ? WHERE id = ?`).run(
    ratio_per_unit !== undefined ? Number(ratio_per_unit) : existing.ratio_per_unit,
    notes !== undefined ? notes : existing.notes,
    active !== undefined ? (active ? 1 : 0) : existing.active,
    id
  );
  return { status: 200, ok: true };
}

test('standards list requires both commissary_meat_id and restaurant_id', () => {
  const r = listStandardsForPair(null, 1);
  assert.strictEqual(r.status, 400);
});

test('standards list for a pair with none returns an empty array', () => {
  const r = listStandardsForPair(1, 2);
  assert.deepStrictEqual(r.rows, []);
});

test('creating a standard with missing ratio_per_unit is rejected', () => {
  const r = createStandard({ meat_type_id: 1, restaurant_id: 1, meat_id: 1 });
  assert.strictEqual(r.status, 400);
});

test('a zero or negative ratio_per_unit is rejected', () => {
  const r1 = createStandard({ meat_type_id: 1, restaurant_id: 1, meat_id: 1, ratio_per_unit: 0 });
  assert.strictEqual(r1.status, 400);
  const r2 = createStandard({ meat_type_id: 1, restaurant_id: 1, meat_id: 1, ratio_per_unit: -0.3 });
  assert.strictEqual(r2.status, 400);
});

test('creating a standard for an inactive meat_type is rejected', () => {
  const r = createStandard({ meat_type_id: 2, restaurant_id: 1, meat_id: 1, ratio_per_unit: 0.3 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /meat_type_id/);
});

test('creating a standard with a meat from a different restaurant is rejected', () => {
  const r = createStandard({ meat_type_id: 1, restaurant_id: 1, meat_id: 4, ratio_per_unit: 0.3 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /not an active meat belonging to restaurant_id/);
});

test('a valid standard is created - the real Jowl-to-Bagnet example, 0.3 units per kg', () => {
  const r = createStandard({ meat_type_id: 1, restaurant_id: 1, meat_id: 1, ratio_per_unit: 0.3, notes: 'from contractor spec' });
  assert.strictEqual(r.ok, true);
  const row = db.prepare('SELECT * FROM commissary_conversion_standards WHERE id = ?').get(r.id);
  assert.strictEqual(row.ratio_per_unit, 0.3);
  assert.strictEqual(row.active, 1, 'active defaults to 1');
});

test('creating a second standard for the exact same pairing is rejected', () => {
  const r = createStandard({ meat_type_id: 1, restaurant_id: 1, meat_id: 1, ratio_per_unit: 0.5 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /already exists/);
});

test('a standard for a different meat under the same meat type/restaurant is a separate, valid row', () => {
  const r = createStandard({ meat_type_id: 1, restaurant_id: 1, meat_id: 2, ratio_per_unit: 0.25 });
  assert.strictEqual(r.ok, true);
});

test('the list route now returns both standards for this pair, ordered by meat_code', () => {
  const r = listStandardsForPair(1, 1);
  assert.strictEqual(r.rows.length, 2);
  assert.strictEqual(r.rows[0].meat_code, 'M01');
  assert.strictEqual(r.rows[1].meat_code, 'M02');
});

test('editing a nonexistent standard is rejected', () => {
  const r = updateStandard(9999, { ratio_per_unit: 0.4 });
  assert.strictEqual(r.status, 404);
});

test('editing ratio_per_unit to zero is rejected, existing value untouched', () => {
  const existingId = db.prepare(`
    SELECT id FROM commissary_conversion_standards WHERE meat_type_id = 1 AND restaurant_id = 1 AND meat_id = 1
  `).get().id;
  const r = updateStandard(existingId, { ratio_per_unit: 0 });
  assert.strictEqual(r.status, 400);
  const row = db.prepare('SELECT * FROM commissary_conversion_standards WHERE id = ?').get(existingId);
  assert.strictEqual(row.ratio_per_unit, 0.3, 'the bad edit must not have taken effect - still the original 0.3');
});

test('deactivating a standard removes it from the pair listing', () => {
  const before = listStandardsForPair(1, 1);
  const targetId = before.rows[0].id;
  const r = updateStandard(targetId, { active: false });
  assert.strictEqual(r.status, 200);
  const after = listStandardsForPair(1, 1);
  assert.strictEqual(after.rows.length, before.rows.length - 1);
});

test('the implied-input math this feature exists for: ratio_per_unit correctly inverts to an implied input amount', () => {
  // The real point of this table: given a shipment line's OUTPUT
  // quantity and the pairing's ratio (output units per unit of input),
  // the form should be able to compute the IMPLIED input. This is a
  // pure arithmetic check on the stored number, not a new endpoint -
  // the division happens client-side per session-status.md's item 5
  // ("live on the shipment form"), this just confirms the stored ratio
  // supports it correctly for the real Jowl->Bagnet example.
  const row = db.prepare(`
    SELECT ratio_per_unit FROM commissary_conversion_standards WHERE meat_type_id = 1 AND restaurant_id = 1 AND meat_id = 2
  `).get();
  const outputQuantity = 3; // e.g. 3 Sisig units on a shipment line
  const impliedInputKg = outputQuantity / row.ratio_per_unit;
  assert.strictEqual(row.ratio_per_unit, 0.25);
  assert.strictEqual(impliedInputKg, 12, '3 units at 0.25 units/kg implies 12kg of input');
});

console.log('\nCommissary Route Tests (GET /commissary/meats: step 23b-iv optional commissary_id filter)\n');

test('omitted commissary_id returns every active meat across every commissary, exactly as before', () => {
  const rows = listCommissaryMeats();
  // CM01 (Commissary A, id 1) + CM01 (Commissary B, id 3) - CM02 (id 2) is inactive, correctly excluded.
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual(rows.map(r => r.id).sort(), [1, 3]);
});

test('a commissary_id filters to only that commissary\'s meats', () => {
  const rows = listCommissaryMeats({ commissary_id: 1 });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].id, 1);
  assert.strictEqual(rows[0].meat_type_id, 1, 'meat_type_id (added by 23c-i-b) must still be present in the filtered response');
});

test('a second commissary\'s meats are excluded when filtering to the first', () => {
  const rows = listCommissaryMeats({ commissary_id: 1 });
  assert.ok(!rows.some(r => r.id === 3), 'Commissary B\'s meat must not appear when filtering to Commissary A');
});

test('filtering to the second commissary returns only its own meat', () => {
  const rows = listCommissaryMeats({ commissary_id: 2 });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].id, 3);
  assert.strictEqual(rows[0].code, 'CM01', 'same code as Commissary A\'s own CM01 - codes are unique per commissary, not globally');
});

test('an unknown commissary_id returns an empty array, not an error', () => {
  const rows = listCommissaryMeats({ commissary_id: 9999 });
  assert.deepStrictEqual(rows, []);
});

console.log('\nCommissary Route Tests (GET /commissary/meats: step 23c-ii-c commissary identity)\n');

test('the joined commissary_id/commissary_code/commissary_name come back populated and correct', () => {
  const rows = listCommissaryMeats({ commissary_id: 1 });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_id, 1);
  assert.strictEqual(rows[0].commissary_code, 'COM-A');
  assert.strictEqual(rows[0].commissary_name, 'Commissary A');
});

test('a second commissary\'s meat gets its own correct commissary identity', () => {
  const rows = listCommissaryMeats({ commissary_id: 2 });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_id, 2);
  assert.strictEqual(rows[0].commissary_code, 'COM-B');
  assert.strictEqual(rows[0].commissary_name, 'Commissary B');
});


console.log('\nCommissary Route Tests (GET /commissary/daily-audit and GET /commissary/yield-log: step 23b-v optional commissary_id filter)\n');

// Fixtures for this block: commissary meat id 1 (Jowl, Commissary A, id 1)
// and id 3 (Beef Cut, Commissary B, id 2) already exist from the 23b-iv
// block above. commissary meat id 1 gets a yield log row and an opening
// stock so computeCommissaryDailyAudit has something other than
// MISSING_BEGINNING_STOCK to report - not required for the filter itself,
// but makes the fixture more representative.
db.prepare(`INSERT INTO commissary_opening_stock (commissary_meat_id, business_date, quantity) VALUES (1, '2026-08-01', 10)`).run();
db.prepare(`INSERT INTO commissary_yield_log (commissary_meat_id, business_date, raw_weight_in, backed_weight_out) VALUES (1, '2026-08-01', 5, 4)`).run();
db.prepare(`INSERT INTO commissary_yield_log (commissary_meat_id, business_date, raw_weight_in, backed_weight_out) VALUES (3, '2026-08-01', 2, 1.5)`).run();

test('daily-audit: omitted commissary_id lists every active commissary meat across every commissary, unchanged', () => {
  const rows = computeCommissaryDailyAudit(db, '2026-08-01');
  assert.strictEqual(rows.length, 2); // meat id 1 (Commissary A) + meat id 3 (Commissary B) - meat id 2 is inactive
});

test('daily-audit: a commissary_id filters to only that commissary\'s meats', () => {
  const rows = computeCommissaryDailyAudit(db, '2026-08-01', null, 1);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_meat_id, 1);
});

test('daily-audit: a second commissary\'s meats are excluded when filtering to the first', () => {
  const rows = computeCommissaryDailyAudit(db, '2026-08-01', null, 1);
  assert.ok(!rows.some(r => r.commissary_meat_id === 3));
});

test('daily-audit: filtering to the second commissary returns only its own meat', () => {
  const rows = computeCommissaryDailyAudit(db, '2026-08-01', null, 2);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_meat_id, 3);
});

test('daily-audit: combining commissary_meat_id with a commissary_id it does not belong to returns nothing', () => {
  const rows = computeCommissaryDailyAudit(db, '2026-08-01', 1, 2);
  assert.strictEqual(rows.length, 0);
});

test('daily-audit: combining commissary_meat_id with its own correct commissary_id returns exactly that meat', () => {
  const rows = computeCommissaryDailyAudit(db, '2026-08-01', 1, 1);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_meat_id, 1);
});

test('yield-log: omitted commissary_id lists every non-deleted row across every commissary, unchanged', () => {
  const rows = listYieldLog();
  assert.strictEqual(rows.length, 2);
});

test('yield-log: a commissary_id filters to only that commissary\'s rows (via the commissary_meats join)', () => {
  const rows = listYieldLog({ commissary_id: 1 });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_meat_id, 1);
});

test('yield-log: a second commissary\'s rows are excluded when filtering to the first', () => {
  const rows = listYieldLog({ commissary_id: 1 });
  assert.ok(!rows.some(r => r.commissary_meat_id === 3));
});

test('yield-log: filtering to the second commissary returns only its own row', () => {
  const rows = listYieldLog({ commissary_id: 2 });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_meat_id, 3);
});

test('yield-log: combining commissary_meat_id with a commissary_id it does not belong to returns nothing', () => {
  const rows = listYieldLog({ commissary_meat_id: 1, commissary_id: 2 });
  assert.strictEqual(rows.length, 0);
});

test('yield-log: combining commissary_meat_id with its own correct commissary_id returns exactly that row', () => {
  const rows = listYieldLog({ commissary_meat_id: 1, commissary_id: 1 });
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].commissary_meat_id, 1);
});

console.log('\nCommissary Route Tests (GET /commissary/meats: step 23c-ii-c dangling commissary_id)\n');

test('a meat with a dangling commissary_id is still returned, with null commissary_code/commissary_name, not dropped', () => {
  // SQLite doesn't enforce FKs unless PRAGMA foreign_keys=ON, so this IS
  // reachable in practice - toggle it off just for this one insert to
  // construct the scenario, same as dashboard.test.js's dangling
  // meat_type_id case. This is the whole reason the route uses a LEFT
  // JOIN instead of an INNER JOIN - an INNER JOIN would silently drop
  // this row instead. Placed at the very end of the file, after every
  // other test that relies on the earlier fixtures' unfiltered counts,
  // so this one extra row doesn't perturb them.
  db.exec('PRAGMA foreign_keys = OFF');
  db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (8, 9999, 'CM99', 'Ghost Meat', 'kg', 0.2)`).run();
  db.exec('PRAGMA foreign_keys = ON');

  const rows = listCommissaryMeats();
  const ghostRow = rows.find(r => r.id === 8);
  assert.ok(ghostRow, 'the meat with a dangling commissary_id must still be returned, not silently dropped');
  assert.strictEqual(ghostRow.commissary_id, 9999);
  assert.strictEqual(ghostRow.commissary_code, null);
  assert.strictEqual(ghostRow.commissary_name, null);
});

console.log('\nCommissary Route Tests (24b-iv: yield-log write path - output_commissary_meat_id / input_quantity)\n');

// Dedicated fixtures, per the 24a-b isolation rule - not reused from any
// earlier block. All under Commissary A (id 1) except id 24, which is under
// Commissary B (id 2) specifically to exercise the cross-commissary
// rejection. Ids 20-24 and business dates 2026-09-10 onward are unused
// anywhere else in this file.
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (20, 1, 'CM20', 'Raw Chicken (unit)', 'unit', 0.1)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (21, 1, 'CM21', 'Processed Chicken', 'kg', 0.1)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (22, 1, 'CM22', 'Raw Belly (kg)', 'kg', 0.1)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct, active) VALUES (23, 1, 'CM23', 'Retired Output', 'kg', 0.1, 0)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (24, 2, 'CM24', 'Other Commissary Output', 'kg', 0.1)`).run();
// 24d-i: a second unit-tracked meat in Commissary A, for the unit-to-unit rejection.
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (25, 1, 'CM25', 'Portioned Chicken (unit)', 'unit', 0.1)`).run();

// Mirrors validateYieldOutputAndInputQty in commissary.js (24b-iv + 24d-i)
const YIELD_WEIGHT_EPSILON = 1e-9;
function validateYieldOutputAndInputQty(sourceMeat, outputCommissaryMeatId, inputQuantity, rawWeightIn, backedWeightOut, miscutWeight) {
  if (!Number.isFinite(rawWeightIn) || !Number.isFinite(backedWeightOut) || !Number.isFinite(miscutWeight)) {
    return 'raw_weight_in, backed_weight_out, and miscut_weight must be finite numbers';
  }
  if (miscutWeight < 0) return 'miscut_weight cannot be negative';
  let effectiveOutputMeat = sourceMeat;
  if (outputCommissaryMeatId !== null) {
    const outputMeat = db.prepare('SELECT * FROM commissary_meats WHERE id = ? AND active = 1').get(outputCommissaryMeatId);
    if (!outputMeat) return 'Unknown or inactive output_commissary_meat_id';
    if (outputMeat.commissary_id !== sourceMeat.commissary_id) return 'output_commissary_meat_id must belong to the same commissary as the input meat';
    effectiveOutputMeat = outputMeat;
  }
  if (effectiveOutputMeat.unit !== 'kg') {
    return 'the yield output meat must be kg-tracked - choose a kg output meat (create one in the catalog first if none exists)';
  }
  if (inputQuantity === null) {
    if (sourceMeat.unit === 'unit') return 'input_quantity is required when the source meat is unit-tracked (unit)';
  } else if (inputQuantity <= 0) {
    return 'input_quantity must be positive';
  }
  if (backedWeightOut + miscutWeight > rawWeightIn + YIELD_WEIGHT_EPSILON) {
    return 'backed_weight_out plus miscut_weight cannot exceed raw_weight_in';
  }
  return null;
}

// Mirrors POST /api/commissary/yield-log (24b-iv + 24d-i)
function createYieldLogEvent({ commissary_meat_id, business_date, raw_weight_in, backed_weight_out, output_commissary_meat_id, input_quantity, miscut_weight, notes, actor }) {
  if (!commissary_meat_id || !business_date || raw_weight_in === undefined || raw_weight_in === null || raw_weight_in === ''
      || backed_weight_out === undefined || backed_weight_out === null || backed_weight_out === '') {
    return { status: 400, error: 'commissary_meat_id, business_date, raw_weight_in, and backed_weight_out are required' };
  }
  const meat = db.prepare('SELECT * FROM commissary_meats WHERE id = ?').get(commissary_meat_id);
  if (!meat) return { status: 400, error: 'Unknown commissary_meat_id' };

  const outputId = (output_commissary_meat_id !== undefined && output_commissary_meat_id !== null && output_commissary_meat_id !== '') ? output_commissary_meat_id : null;
  const inputQty = (input_quantity !== undefined && input_quantity !== null && input_quantity !== '') ? Number(input_quantity) : null;
  const miscutWeight = (miscut_weight !== undefined && miscut_weight !== null && miscut_weight !== '') ? Number(miscut_weight) : 0;

  const err = validateYieldOutputAndInputQty(meat, outputId, inputQty, Number(raw_weight_in), Number(backed_weight_out), miscutWeight);
  if (err) return { status: 400, error: err };

  const id = withTransaction(db, () => {
    const result = db.prepare(`
      INSERT INTO commissary_yield_log (commissary_meat_id, business_date, raw_weight_in, backed_weight_out, miscut_weight, output_commissary_meat_id, input_quantity, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(commissary_meat_id, business_date, Number(raw_weight_in), Number(backed_weight_out), miscutWeight, outputId, inputQty, notes || null, actor || null);
    const after = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(result.lastInsertRowid);
    logActivity(db, { actor: actor || null, entityType: 'commissary_yield_log', entityId: result.lastInsertRowid, action: 'CREATE', before: null, after, source: 'MANUAL' });
    return result.lastInsertRowid;
  });
  return { status: 200, id };
}

// Mirrors PATCH /api/commissary/yield-log/:id (24b-iv + 24d-i)
function patchYieldLogEvent(id, { raw_weight_in, backed_weight_out, business_date, output_commissary_meat_id, input_quantity, miscut_weight, notes, actor }) {
  const existing = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(id);
  if (!existing || existing.deleted_at) return { status: 404, error: 'Yield log entry not found' };

  const nextRawIn = raw_weight_in !== undefined && raw_weight_in !== null && raw_weight_in !== '' ? Number(raw_weight_in) : existing.raw_weight_in;
  const nextBackedOut = backed_weight_out !== undefined && backed_weight_out !== null && backed_weight_out !== '' ? Number(backed_weight_out) : existing.backed_weight_out;
  const nextMiscut = miscut_weight !== undefined && miscut_weight !== null && miscut_weight !== '' ? Number(miscut_weight) : existing.miscut_weight;
  const nextDate = business_date || existing.business_date;
  const nextNotes = notes !== undefined ? (notes || null) : existing.notes;
  const nextOutputId = output_commissary_meat_id !== undefined
    ? (output_commissary_meat_id === null || output_commissary_meat_id === '' ? null : output_commissary_meat_id)
    : existing.output_commissary_meat_id;
  const nextInputQty = input_quantity !== undefined
    ? (input_quantity === null || input_quantity === '' ? null : Number(input_quantity))
    : existing.input_quantity;

  const meat = db.prepare('SELECT * FROM commissary_meats WHERE id = ?').get(existing.commissary_meat_id);
  const err = validateYieldOutputAndInputQty(meat, nextOutputId, nextInputQty, nextRawIn, nextBackedOut, nextMiscut);
  if (err) return { status: 400, error: err };

  withTransaction(db, () => {
    db.prepare(`
      UPDATE commissary_yield_log SET raw_weight_in = ?, backed_weight_out = ?, miscut_weight = ?, business_date = ?, output_commissary_meat_id = ?, input_quantity = ?, notes = ?
      WHERE id = ?
    `).run(nextRawIn, nextBackedOut, nextMiscut, nextDate, nextOutputId, nextInputQty, nextNotes, id);
    const after = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(id);
    logActivity(db, { actor: actor || null, entityType: 'commissary_yield_log', entityId: id, action: 'UPDATE', before: existing, after, source: 'MANUAL' });
  });
  return { status: 200, id };
}

test('a same-meat kg event with no output/input_quantity given stays fully NULL (behavior unchanged)', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-10', raw_weight_in: 10, backed_weight_out: 9 });
  assert.strictEqual(r.status, 200);
  const row = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(r.id);
  assert.strictEqual(row.output_commissary_meat_id, null);
  assert.strictEqual(row.input_quantity, null);
});

test('a cross-meat output in the same commissary is accepted', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-11', raw_weight_in: 10, backed_weight_out: 9, output_commissary_meat_id: 21 });
  assert.strictEqual(r.status, 200);
  const row = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(r.id);
  assert.strictEqual(row.output_commissary_meat_id, 21);
});

test('an output in a different commissary is rejected', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-12', raw_weight_in: 10, backed_weight_out: 9, output_commissary_meat_id: 24 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /same commissary/);
});

test('an inactive output is rejected', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-13', raw_weight_in: 10, backed_weight_out: 9, output_commissary_meat_id: 23 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /Unknown or inactive/);
});

test('an output equal to the input meat itself is accepted', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-14', raw_weight_in: 10, backed_weight_out: 9, output_commissary_meat_id: 22 });
  assert.strictEqual(r.status, 200);
});

test('a unit-tracked source with no input_quantity is rejected', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 20, business_date: '2026-09-15', raw_weight_in: 32.5, backed_weight_out: 32.5, output_commissary_meat_id: 21 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /input_quantity is required/);
});

test('a kg source with no input_quantity is accepted (NULL means same as raw_weight_in)', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-16', raw_weight_in: 10, backed_weight_out: 9 });
  assert.strictEqual(r.status, 200);
});

test('input_quantity, when given, must be positive', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-17', raw_weight_in: 10, backed_weight_out: 9, input_quantity: 0 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /positive/);
});

let unitYieldId;
test('the real unit-in/kg-out case: 40 chickens weighing 32.5 kg in, 30 kg processed out, both numbers recorded', () => {
  const r = createYieldLogEvent({
    commissary_meat_id: 20, business_date: '2026-09-18', raw_weight_in: 32.5, backed_weight_out: 30,
    output_commissary_meat_id: 21, input_quantity: 40
  });
  assert.strictEqual(r.status, 200);
  unitYieldId = r.id;
  const row = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(r.id);
  assert.strictEqual(row.input_quantity, 40);
  assert.strictEqual(row.raw_weight_in, 32.5);
});

test('the engine debits the COUNT from the unit-tracked input, not the weighed kg', () => {
  const usage = getCommissaryUsage(db, 20, '2026-09-18');
  assert.strictEqual(usage, 40, 'must debit 40 (input_quantity), not 32.5 (raw_weight_in)');
});

test('the engine credits the weighed kg to the output meat, not the input meat', () => {
  const creditedToOutput = getCommissaryBackedUp(db, 21, '2026-09-18');
  assert.strictEqual(creditedToOutput, 30);
  const creditedToInput = getCommissaryBackedUp(db, 20, '2026-09-18');
  assert.strictEqual(creditedToInput, 0, 'the input meat itself must NOT be credited when output_commissary_meat_id points elsewhere');
});

test('PATCH with an absent key keeps the existing output_commissary_meat_id and input_quantity', () => {
  const r = patchYieldLogEvent(unitYieldId, { notes: 'just a note change' });
  assert.strictEqual(r.status, 200);
  const row = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(unitYieldId);
  assert.strictEqual(row.output_commissary_meat_id, 21);
  assert.strictEqual(row.input_quantity, 40);
  assert.strictEqual(row.notes, 'just a note change');
});

test('PATCH with output_commissary_meat_id: null explicitly clears it (kg source)', () => {
  const kgRow = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-20', raw_weight_in: 10, backed_weight_out: 9, output_commissary_meat_id: 21, input_quantity: 10 });
  assert.strictEqual(kgRow.status, 200);
  const r = patchYieldLogEvent(kgRow.id, { output_commissary_meat_id: null });
  assert.strictEqual(r.status, 200);
  const row = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(kgRow.id);
  assert.strictEqual(row.output_commissary_meat_id, null);
  assert.strictEqual(row.input_quantity, 10, 'input_quantity must be untouched by clearing the unrelated output field');
});

test('PATCH clearing the output on a unit-tracked source is rejected (24b-v) - old value untouched', () => {
  const r = patchYieldLogEvent(unitYieldId, { output_commissary_meat_id: null });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /must be kg-tracked/);
  const row = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(unitYieldId);
  assert.strictEqual(row.output_commissary_meat_id, 21, 'the rejected PATCH must not have taken effect');
});

test('PATCH cannot clear input_quantity on a unit-tracked source - rejected, old value untouched', () => {
  const before = db.prepare('SELECT input_quantity FROM commissary_yield_log WHERE id = ?').get(unitYieldId).input_quantity;
  const r = patchYieldLogEvent(unitYieldId, { input_quantity: null });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /input_quantity is required/);
  const after = db.prepare('SELECT input_quantity FROM commissary_yield_log WHERE id = ?').get(unitYieldId).input_quantity;
  assert.strictEqual(after, before, 'the rejected PATCH must not have taken effect');
});

test('PATCH can clear input_quantity on a kg-tracked source', () => {
  const kgRow = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-19', raw_weight_in: 10, backed_weight_out: 9, input_quantity: 10 });
  assert.strictEqual(kgRow.status, 200);
  const r = patchYieldLogEvent(kgRow.id, { input_quantity: null });
  assert.strictEqual(r.status, 200);
  const row = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(kgRow.id);
  assert.strictEqual(row.input_quantity, null);
});

console.log('\nCommissary Route Tests (24d-i: kg-output guard + miscut_weight + coherence guard)\n');

test('a unit-tracked source with a blank output is rejected - it would credit kg onto a count (24b-v)', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 20, business_date: '2026-09-21', raw_weight_in: 32.5, backed_weight_out: 28, input_quantity: 40 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /must be kg-tracked/);
  const n = db.prepare(`SELECT COUNT(*) AS n FROM commissary_yield_log WHERE commissary_meat_id = 20 AND business_date = '2026-09-21'`).get().n;
  assert.strictEqual(n, 0, 'nothing written');
});

test('a unit-tracked source with an explicit same-meat output is rejected too', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 20, business_date: '2026-09-21', raw_weight_in: 32.5, backed_weight_out: 28, input_quantity: 40, output_commissary_meat_id: 20 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /must be kg-tracked/);
});

test('unit source -> unit output is rejected (unit-to-unit yield does not occur)', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 20, business_date: '2026-09-21', raw_weight_in: 32.5, backed_weight_out: 28, input_quantity: 40, output_commissary_meat_id: 25 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /must be kg-tracked/);
});

test('a kg source -> unit output is rejected (the effective output is what must be kg)', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-21', raw_weight_in: 10, backed_weight_out: 9, output_commissary_meat_id: 25 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /must be kg-tracked/);
});

test('miscut_weight defaults to 0 when absent', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-22', raw_weight_in: 10, backed_weight_out: 8 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(r.id).miscut_weight, 0);
});

test('backed + miscut > raw is rejected on POST', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-23', raw_weight_in: 10, backed_weight_out: 8, miscut_weight: 2.5 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /cannot exceed raw_weight_in/);
});

test('backed > raw with no miscut is rejected on POST', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-23', raw_weight_in: 10, backed_weight_out: 10.5 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /cannot exceed raw_weight_in/);
});

test('backed + miscut exactly equal to raw is accepted (float-safe: 0.1 + 0.2 vs 0.3)', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-23', raw_weight_in: 0.3, backed_weight_out: 0.1, miscut_weight: 0.2 });
  assert.strictEqual(r.status, 200);
});

test('a within-gap miscut is accepted and leaves loss % / Status / excess IDENTICAL to a miscut-0 row', () => {
  const noMiscut = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-24', raw_weight_in: 10, backed_weight_out: 7 });
  const withMiscut = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-24', raw_weight_in: 10, backed_weight_out: 7, miscut_weight: 1.5 });
  assert.strictEqual(noMiscut.status, 200);
  assert.strictEqual(withMiscut.status, 200);
  assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(withMiscut.id).miscut_weight, 1.5);
  const a = computeYieldRow(db, noMiscut.id);
  const b = computeYieldRow(db, withMiscut.id);
  assert.strictEqual(b.actualLossPct, a.actualLossPct);
  assert.strictEqual(b.status, a.status);
  assert.strictEqual(b.excessLoss, a.excessLoss);
  assert.strictEqual(b.status, 'Review', 'a 30% loss vs a 10% leeway is still Review - miscut is not subtracted from loss');
});

test('the ledger credit is unchanged by miscut - backed_weight_out only', () => {
  // two rows on 2026-09-24, both backed 7 kg -> 14; miscut is not credited
  assert.strictEqual(getCommissaryBackedUp(db, 22, '2026-09-24'), 14);
});

let miscutRowId;
test('PATCH absent miscut_weight keeps the current value', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-25', raw_weight_in: 10, backed_weight_out: 7, miscut_weight: 1 });
  assert.strictEqual(r.status, 200);
  miscutRowId = r.id;
  const p = patchYieldLogEvent(miscutRowId, { notes: 'note only' });
  assert.strictEqual(p.status, 200);
  assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(miscutRowId).miscut_weight, 1);
});

test('PATCH can set miscut_weight within the gap', () => {
  const p = patchYieldLogEvent(miscutRowId, { miscut_weight: 3 });
  assert.strictEqual(p.status, 200);
  assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(miscutRowId).miscut_weight, 3);
});

test('PATCH raising miscut past the gap is rejected - old value untouched', () => {
  const p = patchYieldLogEvent(miscutRowId, { miscut_weight: 3.5 });
  assert.strictEqual(p.status, 400);
  assert.match(p.error, /cannot exceed raw_weight_in/);
  assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(miscutRowId).miscut_weight, 3);
});

test('PATCH raising backed_weight_out re-validates against the stored miscut', () => {
  const p = patchYieldLogEvent(miscutRowId, { backed_weight_out: 8 });
  assert.strictEqual(p.status, 400);
  assert.match(p.error, /cannot exceed raw_weight_in/);
  assert.strictEqual(db.prepare('SELECT backed_weight_out FROM commissary_yield_log WHERE id = ?').get(miscutRowId).backed_weight_out, 7);
});

test('POST miscut_weight null or empty string stores 0', () => {
  for (const sentinel of [null, '']) {
    const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-26', raw_weight_in: 10, backed_weight_out: 8, miscut_weight: sentinel });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(r.id).miscut_weight, 0);
  }
});

test('PATCH miscut_weight null or empty string keeps the current value', () => {
  for (const sentinel of [null, '']) {
    const p = patchYieldLogEvent(miscutRowId, { miscut_weight: sentinel });
    assert.strictEqual(p.status, 200);
    assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(miscutRowId).miscut_weight, 3);
  }
});

test('a negative miscut_weight is rejected on POST, even when backed + miscut <= raw', () => {
  const r = createYieldLogEvent({ commissary_meat_id: 22, business_date: '2026-09-26', raw_weight_in: 10, backed_weight_out: 11, miscut_weight: -2 });
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /miscut_weight cannot be negative/);
});

test('a negative miscut_weight is rejected on PATCH - old value untouched', () => {
  const p = patchYieldLogEvent(miscutRowId, { miscut_weight: -1 });
  assert.strictEqual(p.status, 400);
  assert.match(p.error, /miscut_weight cannot be negative/);
  assert.strictEqual(db.prepare('SELECT miscut_weight FROM commissary_yield_log WHERE id = ?').get(miscutRowId).miscut_weight, 3);
});

test('a non-numeric weight is a 400 on POST, not a 500 (each of the three fields)', () => {
  const base = { commissary_meat_id: 22, business_date: '2026-09-26', raw_weight_in: 10, backed_weight_out: 8, miscut_weight: 1 };
  const before = db.prepare('SELECT COUNT(*) AS n FROM commissary_yield_log').get().n;
  for (const field of ['raw_weight_in', 'backed_weight_out', 'miscut_weight']) {
    const r = createYieldLogEvent({ ...base, [field]: 'abc' });
    assert.strictEqual(r.status, 400, field);
    assert.match(r.error, /must be finite numbers/);
  }
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM commissary_yield_log').get().n, before);
});

test('a non-numeric weight is a 400 on PATCH - row untouched (each of the three fields)', () => {
  const before = db.prepare('SELECT raw_weight_in, backed_weight_out, miscut_weight FROM commissary_yield_log WHERE id = ?').get(miscutRowId);
  for (const field of ['raw_weight_in', 'backed_weight_out', 'miscut_weight']) {
    const p = patchYieldLogEvent(miscutRowId, { [field]: 'abc' });
    assert.strictEqual(p.status, 400, field);
    assert.match(p.error, /must be finite numbers/);
  }
  assert.deepStrictEqual(db.prepare('SELECT raw_weight_in, backed_weight_out, miscut_weight FROM commissary_yield_log WHERE id = ?').get(miscutRowId), before);
});

console.log('\nCommissary Route Tests (24b-iv: GET /commissary/yield-log output code/name)\n');

test('GET yield-log includes the output meat code/name when set, null when not', () => {
  const withOutputRows = listYieldLog({ commissary_meat_id: 22, business_date: '2026-09-11' });
  assert.strictEqual(withOutputRows.length, 1);
  // listYieldLog above mirrors the pre-24b-iv shape (computeYieldRow only) -
  // fetch the output meat directly here the same way the real route does,
  // since listYieldLog wasn't extended (it exists purely for the 23b-v
  // filter tests above, not as a full route mirror).
  const raw = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(withOutputRows[0].id);
  const outputMeat = raw.output_commissary_meat_id
    ? db.prepare('SELECT code, name FROM commissary_meats WHERE id = ?').get(raw.output_commissary_meat_id)
    : null;
  assert.strictEqual(outputMeat.code, 'CM21');
  assert.strictEqual(outputMeat.name, 'Processed Chicken');

  const noOutputRows = listYieldLog({ commissary_meat_id: 22, business_date: '2026-09-10' });
  const raw2 = db.prepare('SELECT * FROM commissary_yield_log WHERE id = ?').get(noOutputRows[0].id);
  assert.strictEqual(raw2.output_commissary_meat_id, null);
});

console.log('\nCommissary Route Tests (25b: POST /commissary/daily-audit)\n');

// Dedicated fixtures for this block only - ids 30/31, dates no other test
// in this file touches (24a-b isolation rule). CM30 starts untracked (no
// opening this month yet, so MISSING_PERIOD_OPENING - step 26a-ii); CM31 is a control meat
// used only for the "second write is ignored" case.
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (30, 1, 'CM30', '25b Test Meat', 'kg', 0.1)`).run();
db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (31, 1, 'CM31', '25b Second Meat', 'kg', 0.1)`).run();

function computeCommissaryMeatAuditFor(commissaryMeatId, businessDate) {
  return computeCommissaryMeatAudit(db, commissaryMeatId, businessDate);
}

// Mirrors POST /api/commissary/daily-audit exactly (route logic, not a live
// server - same approach as the rest of this file). Step stale-saves
// (ADR-104): an untouched row never replaces a stored count, an absent notes
// key keeps the stored note, created_by is the logged-in name (the posted
// actor only when logged out), and saved counts the rows written. The real
// route over HTTP is exercised at the end of this file.
function postCommissaryDailyAudit({ commissary_id, business_date, rows, actor }, user = null) {
  if (!commissary_id || !business_date || !Array.isArray(rows)) {
    return { status: 400, error: 'commissary_id, business_date, and rows[] are required' };
  }

  const upsertEndingActual = db.prepare(`
    INSERT INTO commissary_ending_actual (commissary_meat_id, business_date, quantity, notes, created_by)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(commissary_meat_id, business_date) DO UPDATE SET quantity = excluded.quantity, notes = excluded.notes, created_by = excluded.created_by
  `);

  const getStored = db.prepare('SELECT notes FROM commissary_ending_actual WHERE commissary_meat_id = ? AND business_date = ?');
  const createdBy = user?.name ?? (actor || null);

  let saved = 0;
  const refused = [];
  for (const row of rows) {
    if (row.ending_actual !== null && row.ending_actual !== undefined && row.ending_actual !== '') {
      if (isBlocked(db, 'commissary', null, row.commissary_meat_id, business_date)) {
        refused.push(row.commissary_meat_id);
        continue;
      }
      const stored = getStored.get(row.commissary_meat_id, business_date);
      if (row.touched !== true && stored) continue;
      let notes;
      if (!Object.prototype.hasOwnProperty.call(row, 'notes')) notes = stored ? stored.notes : null;
      else notes = (row.notes === null || row.notes === undefined || String(row.notes).trim() === '') ? null : row.notes;
      upsertEndingActual.run(row.commissary_meat_id, business_date, Number(row.ending_actual), notes, createdBy);
      saved++;
    }
  }
  return { status: 200, ok: true, saved, refused };
}

test('400 when commissary_id is missing', () => {
  const r = postCommissaryDailyAudit({ business_date: '2026-09-05', rows: [] });
  assert.strictEqual(r.status, 400);
});

test('400 when business_date is missing', () => {
  const r = postCommissaryDailyAudit({ commissary_id: 1, rows: [] });
  assert.strictEqual(r.status, 400);
});

test('400 when rows is not an array', () => {
  const r = postCommissaryDailyAudit({ commissary_id: 1, business_date: '2026-09-05', rows: 'nope' });
  assert.strictEqual(r.status, 400);
});

test('a meat with no opening this month starts MISSING_PERIOD_OPENING before any write (step 26a-ii)', () => {
  const before = computeCommissaryMeatAuditFor(30, '2026-09-05');
  assert.strictEqual(before.status, 'MISSING_PERIOD_OPENING');
  assert.strictEqual(before.beginning, null);
  assert.strictEqual(before.endingCalculated, null);
  assert.strictEqual(before.variance, null);
});

test('while blocked, an ending for that meat is refused and the other rows in the same post still save', () => {
  recordRecount(db, 'commissary', 1, 31, '2026-09-01', 10); // meat 31 is open for September
  const r = postCommissaryDailyAudit({
    commissary_id: 1, business_date: '2026-09-05',
    rows: [{ commissary_meat_id: 30, ending_actual: 40 }, { commissary_meat_id: 31, ending_actual: 9 }]
  });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.refused, [30]);
  assert.strictEqual(r.saved, 1);
  assert.strictEqual(db.prepare('SELECT * FROM commissary_ending_actual WHERE commissary_meat_id = 30').get(), undefined);
  assert.strictEqual(db.prepare(`SELECT quantity FROM commissary_ending_actual WHERE commissary_meat_id = 31 AND business_date = '2026-09-05'`).get().quantity, 9);
});

test('a recount opening (Month opening panel) establishes a beginning for that meat, source RECOUNT', () => {
  const r = recordRecount(db, 'commissary', 1, 30, '2026-09-05', 50);
  assert.strictEqual(r.ok, true);
  const row = db.prepare('SELECT quantity, opening_source FROM commissary_opening_stock WHERE commissary_meat_id = 30').get();
  assert.strictEqual(row.quantity, 50);
  assert.strictEqual(row.opening_source, 'RECOUNT');
});

test('a second recount on the SAME date overwrites that opening (step 26a-iii upsert), no second row', () => {
  const rowsFor30 = () => db.prepare('SELECT quantity, opening_source FROM commissary_opening_stock WHERE commissary_meat_id = 30').all().map(r => ({ ...r }));
  const r = recordRecount(db, 'commissary', 1, 30, '2026-09-05', 55);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(rowsFor30(), [{ quantity: 55, opening_source: 'RECOUNT' }]);
  // Recount back to 50 - overwrites again, and the tests below expect beginning 50.
  assert.strictEqual(recordRecount(db, 'commissary', 1, 30, '2026-09-05', 50).ok, true);
  assert.deepStrictEqual(rowsFor30(), [{ quantity: 50, opening_source: 'RECOUNT' }]);
});

test('a recount for a meat of a DIFFERENT commissary is a 404, not a write', () => {
  const r = recordRecount(db, 'commissary', 2, 30, '2026-09-05', 1);
  assert.strictEqual(r.status, 404);
});

test('a recount in a DIFFERENT month for the same meat is a genuine new opening (step 26a: date-scoped)', () => {
  const r = recordRecount(db, 'commissary', 1, 30, '2026-10-02', 80);
  assert.strictEqual(r.ok, true);
  const count = db.prepare('SELECT COUNT(*) as n FROM commissary_opening_stock WHERE commissary_meat_id = 30').get();
  assert.strictEqual(count.n, 2, 'meat 30 must now have two declared openings - 09-05 and 10-02');
});

test('with a beginning now established, MISSING_BEGINNING_STOCK clears and endingCalculated computes', () => {
  const after = computeCommissaryMeatAuditFor(30, '2026-09-05');
  assert.strictEqual(after.status, 'MISSING_ACTUAL_COUNT');
  assert.strictEqual(after.beginning, 50);
  assert.strictEqual(after.endingCalculated, 50);
});

test('an ending actual (physical count) write produces a real variance', () => {
  const r = postCommissaryDailyAudit({
    commissary_id: 1, business_date: '2026-09-05',
    rows: [{ commissary_meat_id: 30, ending_actual: 45, notes: 'first count' }]
  });
  assert.strictEqual(r.status, 200);
  const audit = computeCommissaryMeatAuditFor(30, '2026-09-05');
  assert.strictEqual(audit.status, 'SHORTAGE');
  assert.strictEqual(audit.actual, 45);
  assert.strictEqual(audit.variance, 5, 'endingCalculated (50) - actual (45)');
  const row = db.prepare('SELECT notes FROM commissary_ending_actual WHERE commissary_meat_id = 30 AND business_date = ?').get('2026-09-05');
  assert.strictEqual(row.notes, 'first count');
});

test('recounting the same meat/date overwrites the prior count to a single row, not a duplicate', () => {
  const r = postCommissaryDailyAudit({
    commissary_id: 1, business_date: '2026-09-05',
    rows: [{ commissary_meat_id: 30, ending_actual: 48, notes: 'recount', touched: true }]
  });
  assert.strictEqual(r.status, 200);
  const rows = db.prepare('SELECT * FROM commissary_ending_actual WHERE commissary_meat_id = 30 AND business_date = ?').all('2026-09-05');
  assert.strictEqual(rows.length, 1, 'a recount must overwrite, not duplicate');
  assert.strictEqual(rows[0].quantity, 48);
  assert.strictEqual(rows[0].notes, 'recount');
  const audit = computeCommissaryMeatAuditFor(30, '2026-09-05');
  assert.strictEqual(audit.variance, 2, 'endingCalculated (50) - actual (48)');
});

test('blank/null fields are skipped, never written as zero', () => {
  const before = db.prepare('SELECT COUNT(*) as n FROM commissary_ending_actual WHERE commissary_meat_id = 31').get().n;
  const r = postCommissaryDailyAudit({
    commissary_id: 1, business_date: '2026-09-05',
    rows: [{ commissary_meat_id: 31, opening_stock: '5', ending_actual: null }]
  });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.saved, 0, 'saved counts only the rows written (step stale-saves)');
  const after = db.prepare('SELECT COUNT(*) as n FROM commissary_ending_actual WHERE commissary_meat_id = 31').get().n;
  assert.strictEqual(after, before, 'no row written for a blank/null ending_actual');
  const openings = db.prepare('SELECT * FROM commissary_opening_stock WHERE commissary_meat_id = 31').all();
  assert.strictEqual(openings.length, 1, 'POST no longer writes opening_stock (step 26a-ii) - only the panel\'s Sept 1 recount exists');
});

test('created_by is carried through to commissary_ending_actual', () => {
  postCommissaryDailyAudit({
    commissary_id: 1, business_date: '2026-09-07',
    actor: 'Dan',
    rows: [{ commissary_meat_id: 31, ending_actual: 12 }]
  });
  const row = db.prepare('SELECT created_by FROM commissary_ending_actual WHERE commissary_meat_id = 31 AND business_date = ?').get('2026-09-07');
  assert.strictEqual(row.created_by, 'Dan');
});

// Mirrors PATCH /api/commissary/opening-stock exactly (step 26a) - same
// mirrored-function convention as postCommissaryDailyAudit above.
function patchCommissaryOpeningStock({ commissary_meat_id, business_date, quantity }) {
  if (!commissary_meat_id || !business_date) {
    return { status: 400, error: 'commissary_meat_id and business_date are required' };
  }

  const existing = db.prepare(
    `SELECT id FROM commissary_opening_stock WHERE commissary_meat_id = ? AND business_date = ?`
  ).get(commissary_meat_id, business_date);
  if (!existing) {
    return { status: 404, error: 'No declared opening exists for this commissary meat/date to correct' };
  }

  const isClearing = quantity === null || quantity === undefined || quantity === '';
  if (!isClearing && (typeof quantity !== 'number' && isNaN(Number(quantity)))) {
    return { status: 400, error: 'quantity must be a number, or null/omitted to clear the declared opening' };
  }
  if (!isClearing && Number(quantity) < 0) {
    return { status: 400, error: 'quantity cannot be negative - an opening count is never below zero' };
  }

  if (isClearing) {
    db.prepare(`DELETE FROM commissary_opening_stock WHERE id = ?`).run(existing.id);
    return { status: 200, ok: true, cleared: true };
  }

  db.prepare(`UPDATE commissary_opening_stock SET quantity = ? WHERE id = ?`).run(Number(quantity), existing.id);
  return { status: 200, ok: true, cleared: false, quantity: Number(quantity) };
}

db.prepare(`INSERT INTO commissary_meats (id, commissary_id, code, name, unit, allowed_leeway_pct) VALUES (32, 1, 'CM32', '26a PATCH Test Meat', 'kg', 0.1)`).run();

test('PATCH commissary opening-stock: correcting an already-declared value overwrites it, one row', () => {
  assert.strictEqual(recordRecount(db, 'commissary', 1, 32, '2026-09-12', 20).ok, true);
  const result = patchCommissaryOpeningStock({ commissary_meat_id: 32, business_date: '2026-09-12', quantity: 35 });
  assert.strictEqual(result.status, 200);
  assert.strictEqual(result.quantity, 35);
  const row = db.prepare('SELECT quantity FROM commissary_opening_stock WHERE commissary_meat_id = 32 AND business_date = ?').get('2026-09-12');
  assert.strictEqual(row.quantity, 35);
  const count = db.prepare('SELECT COUNT(*) as n FROM commissary_opening_stock WHERE commissary_meat_id = 32 AND business_date = ?').get('2026-09-12');
  assert.strictEqual(count.n, 1);
});

test('PATCH commissary opening-stock: quantity null clears (deletes) the declared opening - the month is blocked again (26a-ii)', () => {
  assert.strictEqual(isBlocked(db, 'commissary', null, 32, '2026-09-20'), false);
  const result = patchCommissaryOpeningStock({ commissary_meat_id: 32, business_date: '2026-09-12', quantity: null });
  assert.strictEqual(isBlocked(db, 'commissary', null, 32, '2026-09-20'), true);
  assert.strictEqual(result.status, 200);
  assert.strictEqual(result.cleared, true);
  const row = db.prepare('SELECT * FROM commissary_opening_stock WHERE commissary_meat_id = 32 AND business_date = ?').get('2026-09-12');
  assert.strictEqual(row, undefined);
});

test('PATCH commissary opening-stock: correcting a date with no declared opening at all is a 404, not a silent create', () => {
  const result = patchCommissaryOpeningStock({ commissary_meat_id: 32, business_date: '2026-09-13', quantity: 50 });
  assert.strictEqual(result.status, 404);
  const row = db.prepare('SELECT * FROM commissary_opening_stock WHERE commissary_meat_id = 32 AND business_date = ?').get('2026-09-13');
  assert.strictEqual(row, undefined, 'must not have been created as a side effect of the failed correction');
});

test('PATCH commissary opening-stock: a negative quantity is refused (400) and the declared value is unchanged (26a-ii review)', () => {
  assert.strictEqual(recordRecount(db, 'commissary', 1, 32, '2026-09-15', 20).ok, true);
  const result = patchCommissaryOpeningStock({ commissary_meat_id: 32, business_date: '2026-09-15', quantity: -5 });
  assert.strictEqual(result.status, 400);
  const row = db.prepare('SELECT quantity FROM commissary_opening_stock WHERE commissary_meat_id = 32 AND business_date = ?').get('2026-09-15');
  assert.strictEqual(row.quantity, 20);
});

// ---------- Step stale-saves (ADR-104, I-02 = U-03): the real routes over HTTP ----------
// Same shape as server/engines/blindCount.test.js: the real commissary router
// and the currentUser middleware on an ephemeral port, against a throwaway
// database file in the OS temp dir - never the live inventory.db.
async function staleSavesOverHttp() {
  console.log('\nCommissary Route Tests (step stale-saves: real POST/GET /commissary/daily-audit)\n');
  const os = require('os');
  const express = require('express');
  const DB_FILE = path.join(os.tmpdir(), `commissary-stale-saves-test-${process.pid}-${Date.now()}.db`);
  process.env.DB_PATH = DB_FILE;
  const liveDb = require('../db/connection.js');
  const { currentUser, cookieFor } = require('./auth.js');
  const app = express();
  app.use(express.json());
  app.use('/api', currentUser);
  app.use('/api', require('./commissary.js'));
  // Step save-safety-ii (issue #105): the routes pass their errors to the
  // shared handler, mounted last as server/index.js does.
  const { apiErrorHandler, SERVER_TROUBLE, BUSY } = require('../middleware/errors.js');
  app.use(apiErrorHandler);

  const comId = Number(liveDb.prepare("INSERT INTO commissaries (code, name) VALUES ('COM-T', 'Test Commissary')").run().lastInsertRowid);
  const meat = code => Number(liveDb.prepare(
    "INSERT INTO commissary_meats (commissary_id, code, name, unit, allowed_leeway_pct) VALUES (?, ?, ?, 'kg', 5)"
  ).run(comId, code, `Test ${code}`).lastInsertRowid);
  const pork = meat('T01');
  const beef = meat('T02');
  for (const id of [pork, beef]) recordRecount(liveDb, 'commissary', comId, id, '2026-11-01', 100);
  const roleId = Number(liveDb.prepare(
    'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, 1, 1, 1, 0)'
  ).run('test-commi').lastInsertRowid);
  const user = name => Number(liveDb.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId).lastInsertRowid);
  const ana = user('Test Commi A');
  const ben = user('Test Commi B');

  const server = await new Promise(resolve => { const srv = app.listen(0, () => resolve(srv)); });
  const base = `http://localhost:${server.address().port}`;
  const DATE = '2026-11-12';
  const save = async (userId, rows, actor) => {
    const res = await fetch(base + '/api/commissary/daily-audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(userId ? { Cookie: cookieFor(userId) } : {}) },
      body: JSON.stringify({ commissary_id: comId, business_date: DATE, rows, ...(actor ? { actor } : {}) }),
    });
    assert.strictEqual(res.status, 200);
    return res.json();
  };
  const stored = id => ({ ...liveDb.prepare('SELECT quantity, notes, created_by FROM commissary_ending_actual WHERE commissary_meat_id = ? AND business_date = ?').get(id, DATE) });
  const getRows = async date => (await fetch(base + `/api/commissary/daily-audit?date=${date}&commissary_id=${comId}`, { headers: { Cookie: cookieFor(ana) } })).json();

  const httpTests = [
    ['A saves 60, corrects to 66 with a note; B posts 60 untouched plus another meat touched -> 66 and the note stay', async () => {
      await save(ana, [{ commissary_meat_id: pork, ending_actual: '60', notes: null, touched: true }]);
      await save(ana, [{ commissary_meat_id: pork, ending_actual: '66', notes: 'two bags thawing', touched: true }]);
      const r = await save(ben, [
        { commissary_meat_id: pork, ending_actual: '60', notes: null, touched: false },
        { commissary_meat_id: beef, ending_actual: '20', notes: null, touched: true },
      ]);
      assert.strictEqual(r.saved, 1);
      assert.deepStrictEqual(stored(pork), { quantity: 66, notes: 'two bags thawing', created_by: 'Test Commi A' });
      assert.strictEqual(stored(beef).quantity, 20);
    }],
    ['a second save with nothing touched keeps the note and writes nothing', async () => {
      const r = await save(ana, [
        { commissary_meat_id: pork, ending_actual: '66', notes: 'two bags thawing', touched: false },
        { commissary_meat_id: beef, ending_actual: '20', notes: null, touched: false },
      ]);
      assert.strictEqual(r.saved, 0);
      assert.strictEqual(stored(pork).notes, 'two bags thawing');
    }],
    ['a touched row without the notes key keeps the stored note', async () => {
      await save(ana, [{ commissary_meat_id: pork, ending_actual: '65', touched: true }]);
      assert.deepStrictEqual([stored(pork).quantity, stored(pork).notes], [65, 'two bags thawing']);
    }],
    ['a touched row with notes "" (or blank) clears it', async () => {
      await save(ana, [{ commissary_meat_id: pork, ending_actual: '65', notes: '', touched: true }]);
      assert.strictEqual(stored(pork).notes, null);
      await save(ana, [{ commissary_meat_id: pork, ending_actual: '65', notes: 'again', touched: true }]);
      await save(ana, [{ commissary_meat_id: pork, ending_actual: '65', notes: '   ', touched: true }]);
      assert.strictEqual(stored(pork).notes, null);
    }],
    ['a logged-in save stamps the logged-in name, not the posted actor; logged out uses the actor', async () => {
      await save(ben, [{ commissary_meat_id: beef, ending_actual: '21', notes: null, touched: true }], 'Someone Else');
      assert.strictEqual(stored(beef).created_by, 'Test Commi B');
      await save(null, [{ commissary_meat_id: beef, ending_actual: '22', notes: null, touched: true }], 'Logged Out Name');
      assert.strictEqual(stored(beef).created_by, 'Logged Out Name');
    }],
    ['the GET returns the stored note for each meat and day (null when none)', async () => {
      await save(ana, [{ commissary_meat_id: pork, ending_actual: '65', notes: 'see <b>tag</b>', touched: true }]);
      const byId = Object.fromEntries((await getRows(DATE)).map(r => [r.commissary_meat_id, r.notes]));
      assert.deepStrictEqual(byId, { [pork]: 'see <b>tag</b>', [beef]: null });
      assert.ok((await getRows('2026-11-13')).every(r => r.notes === null));
    }],
    // Step save-safety-i (rules 2 and 3).
    ['save-safety-i: three rows with the middle one "abc" give 400 naming the middle meat and save none of them', async () => {
      const lamb = meat('T03');
      recordRecount(liveDb, 'commissary', comId, lamb, '2026-11-01', 100);
      const day = '2026-11-20';
      const res = await fetch(base + '/api/commissary/daily-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieFor(ana) },
        body: JSON.stringify({ commissary_id: comId, business_date: day, rows: [
          { commissary_meat_id: pork, ending_actual: '4', touched: true },
          { commissary_meat_id: beef, ending_actual: 'abc', touched: true },
          { commissary_meat_id: lamb, ending_actual: '6', touched: true },
        ] }),
      });
      assert.strictEqual(res.status, 400);
      assert.deepStrictEqual(await res.json(), { error: 'Test T02: the count must be a number, 0 or more. Nothing was saved.', row: beef });
      assert.strictEqual(liveDb.prepare('SELECT COUNT(*) AS n FROM commissary_ending_actual WHERE business_date = ?').get(day).n, 0);
      const ok = await save(ana, [
        { commissary_meat_id: pork, ending_actual: '4', touched: true },
        { commissary_meat_id: beef, ending_actual: '1.5', touched: true },
        { commissary_meat_id: lamb, ending_actual: '0', touched: true },
      ]);
      assert.strictEqual(ok.saved, 3);
    }],
    // Decision (b), issue #103: only the rows the Save will write are checked.
    ['save-safety-i: a touched row with -3 is refused, naming it; untouched, a saved -3 neither blocks the Save nor is written', async () => {
      const day = '2026-11-21';
      liveDb.prepare('INSERT INTO commissary_ending_actual (commissary_meat_id, business_date, quantity) VALUES (?, ?, -3)').run(beef, day);
      const post = rows => fetch(base + '/api/commissary/daily-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieFor(ana) },
        body: JSON.stringify({ commissary_id: comId, business_date: day, rows }),
      });
      const rows = [
        { commissary_meat_id: pork, ending_actual: '4', touched: true },
        { commissary_meat_id: beef, ending_actual: '-3', touched: true },
      ];
      const refused = await post(rows);
      assert.strictEqual(refused.status, 400);
      assert.deepStrictEqual(await refused.json(), { error: 'Test T02: the count must be a number, 0 or more. Nothing was saved.', row: beef });
      const stored = () => liveDb.prepare('SELECT commissary_meat_id AS id, quantity FROM commissary_ending_actual WHERE business_date = ? ORDER BY id').all(day).map(r => [r.id, r.quantity]);
      assert.deepStrictEqual(stored(), [[beef, -3]]);
      rows[1].touched = false;
      const ok = await post(rows);
      assert.strictEqual(ok.status, 200);
      assert.deepStrictEqual(await ok.json(), { ok: true, saved: 1, refused: [] });
      assert.deepStrictEqual(stored(), [[beef, -3], [pork, 4]].sort((a, b) => a[0] - b[0]));
    }],
    ['save-safety-i: a shipment with a bad total or a bad line is refused, naming the field; nothing is written', async () => {
      liveDb.prepare("INSERT INTO restaurants (id, name, code) VALUES (77, 'Test Restaurant', 'TR')").run();
      const ra = Number(liveDb.prepare("INSERT INTO meats (restaurant_id, meat_code, name, unit) VALUES (77, 'R01', 'Test Belly', 'kg')").run().lastInsertRowid);
      const rb = Number(liveDb.prepare("INSERT INTO meats (restaurant_id, meat_code, name, unit) VALUES (77, 'R02', 'Test Jowl', 'kg')").run().lastInsertRowid);
      const ship = async body => {
        const res = await fetch(base + '/api/commissary/shipments', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieFor(ana) },
          body: JSON.stringify({ commissary_meat_id: pork, restaurant_id: 77, business_date: DATE, ...body }),
        });
        return { status: res.status, body: await res.json() };
      };
      const lines = second => [{ meat_id: ra, quantity: '2' }, { meat_id: rb, quantity: second }];
      assert.deepStrictEqual(await ship({ total_quantity: '5', lines: lines('abc') }), { status: 400, body: { error: 'line 2 quantity must be a number, 0 or more' } });
      assert.deepStrictEqual(await ship({ total_quantity: '-5', lines: lines('3') }), { status: 400, body: { error: 'total_quantity must be a number, 0 or more' } });
      assert.deepStrictEqual(await ship({ total_quantity: '5', lines: lines(100001) }), { status: 400, body: { error: 'line 2 quantity is too large - check it' } });
      assert.strictEqual(liveDb.prepare('SELECT COUNT(*) AS n FROM commissary_shipments').get().n, 0);
      assert.strictEqual(liveDb.prepare('SELECT COUNT(*) AS n FROM stock_receipts').get().n, 0);
      assert.strictEqual((await ship({ total_quantity: '5', lines: lines('3') })).status, 200);
    }],
    ['save-safety-i: the yield log refuses a bad weight, naming the meat and the field, on create and on edit', async () => {
      const yieldCall = async (method, url, body) => {
        const res = await fetch(base + url, {
          method, headers: { 'Content-Type': 'application/json', Cookie: cookieFor(ana) }, body: JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
      };
      const good = { commissary_meat_id: pork, business_date: DATE, raw_weight_in: '10', backed_weight_out: '8' };
      assert.deepStrictEqual(await yieldCall('POST', '/api/commissary/yield-log', { ...good, raw_weight_in: '1,5' }),
        { status: 400, body: { error: 'Test T01: the kg in must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(await yieldCall('POST', '/api/commissary/yield-log', { ...good, miscut_weight: '-1' }),
        { status: 400, body: { error: 'Test T01: the miscut must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(await yieldCall('POST', '/api/commissary/yield-log', { ...good, input_quantity: 'abc' }),
        { status: 400, body: { error: 'Test T01: how many went in must be a number, 0 or more. Nothing was saved.' } });
      assert.strictEqual(liveDb.prepare('SELECT COUNT(*) AS n FROM commissary_yield_log').get().n, 0);
      const created = await yieldCall('POST', '/api/commissary/yield-log', good);
      assert.strictEqual(created.status, 200, JSON.stringify(created.body));
      assert.deepStrictEqual(await yieldCall('PATCH', `/api/commissary/yield-log/${created.body.id}`, { backed_weight_out: 200000 }),
        { status: 400, body: { error: 'Test T01: the backed weight out is too large - check it. Nothing was saved.' } });
      assert.deepStrictEqual(await yieldCall('PATCH', `/api/commissary/yield-log/${created.body.id}`, { raw_weight_in: '1,5', notes: 'changed' }),
        { status: 400, body: { error: 'Test T01: the kg in must be a number, 0 or more. Nothing was saved.' } });
      const kept = liveDb.prepare('SELECT raw_weight_in, backed_weight_out, notes FROM commissary_yield_log WHERE id = ?').get(created.body.id);
      assert.deepStrictEqual({ ...kept }, { raw_weight_in: 10, backed_weight_out: 8, notes: null });
    }],
    // Step allocations-filter (number-boxes-ii): the Commissary page's other
    // boxes send what was typed; "1,5" is refused naming the meat and nothing
    // from that request is saved.
    ['allocations-filter: "1,5" in a commissary adjustment, a month-opening recount or an opening fix is refused by name; nothing is saved', async () => {
      const send = async (method, url, body) => {
        const res = await fetch(base + url, {
          method, headers: { 'Content-Type': 'application/json', Cookie: cookieFor(ana) }, body: JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
      };
      const adjustments = () => liveDb.prepare('SELECT COUNT(*) AS n FROM commissary_adjustments').get().n;
      const before = adjustments();
      assert.deepStrictEqual(await send('POST', '/api/commissary/adjustments', { commissary_meat_id: beef, business_date: DATE, kind: 'LOSS', quantity: '1,5' }),
        { status: 400, body: { error: 'Test T02: the quantity must be a number, 0 or more. Nothing was saved.' } });
      assert.strictEqual(adjustments(), before);
      const made = await send('POST', '/api/commissary/adjustments', { commissary_meat_id: beef, business_date: DATE, kind: 'LOSS', quantity: '2.5' });
      assert.strictEqual(made.status, 200, JSON.stringify(made.body));
      assert.deepStrictEqual(await send('PATCH', `/api/commissary/adjustments/${made.body.id}`, { quantity: '1,5', notes: 'changed' }),
        { status: 400, body: { error: 'Test T02: the quantity must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual({ ...liveDb.prepare('SELECT quantity, notes FROM commissary_adjustments WHERE id = ?').get(made.body.id) }, { quantity: 2.5, notes: null });

      const opening = () => ({ ...liveDb.prepare("SELECT quantity, opening_source FROM commissary_opening_stock WHERE commissary_meat_id = ? AND business_date = '2026-11-01'").get(beef) });
      assert.deepStrictEqual(await send('POST', '/api/commissary/month-opening', { commissary_id: comId, commissary_meat_id: beef, business_date: '2026-11-01', quantity: '1,5' }),
        { status: 400, body: { error: 'Test T02: the recount must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(await send('PATCH', '/api/commissary/opening-stock', { commissary_meat_id: beef, business_date: '2026-11-01', quantity: '1,5' }),
        { status: 400, body: { error: 'Test T02: the opening must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(await send('PATCH', '/api/commissary/opening-stock', { commissary_meat_id: beef, business_date: '2026-11-01', quantity: -1 }),
        { status: 400, body: { error: 'Test T02: the opening must be a number, 0 or more. Nothing was saved.' } });
      assert.deepStrictEqual(opening(), { quantity: 100, opening_source: 'RECOUNT' }, 'the opening is untouched, not cleared');
      assert.strictEqual((await send('PATCH', '/api/commissary/opening-stock', { commissary_meat_id: beef, business_date: '2026-11-01', quantity: '100' })).status, 200);
    }],
    // Step save-safety-ii (issue #105): a failed shipment Save answers
    // through the shared handler, never with SQLite's own words.
    ['save-safety-ii: a locked database on a shipment Save answers 503 with the busy message; nothing is written', async () => {
      const lineMeat = liveDb.prepare("SELECT id FROM meats WHERE restaurant_id = 77 AND meat_code = 'R01'").get().id;
      const shipments = () => liveDb.prepare('SELECT COUNT(*) AS n FROM commissary_shipments').get().n;
      const before = shipments();
      const realError = console.error;
      const logged = [];
      console.error = (...args) => { logged.push(args.map(String).join(' ')); };
      const other = new DatabaseSync(DB_FILE);
      other.exec('BEGIN IMMEDIATE');
      let res;
      try {
        res = await fetch(base + '/api/commissary/shipments', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieFor(ana) },
          body: JSON.stringify({ commissary_meat_id: pork, restaurant_id: 77, business_date: DATE, total_quantity: '2', lines: [{ meat_id: lineMeat, quantity: '2' }] }),
        });
      } finally {
        other.exec('ROLLBACK');
        other.close();
        console.error = realError;
      }
      assert.strictEqual(res.status, 503);
      assert.deepStrictEqual(await res.json(), { error: BUSY });
      assert.strictEqual(shipments(), before);
      assert.ok(logged.length === 1 && logged[0].startsWith('POST /api/commissary/shipments failed:'), logged.join('\n'));
    }],
    ['save-safety-ii: another error on a shipment Save answers 500 with the plain message and no SQLite text', async () => {
      const lineMeat = liveDb.prepare("SELECT id FROM meats WHERE restaurant_id = 77 AND meat_code = 'R01'").get().id;
      liveDb.exec("CREATE TEMP TRIGGER save_safety_ii_boom BEFORE INSERT ON commissary_shipments BEGIN SELECT RAISE(ABORT, 'test trigger refused the shipment'); END");
      const realError = console.error;
      const logged = [];
      console.error = (...args) => { logged.push(args.map(String).join(' ')); };
      let res;
      try {
        res = await fetch(base + '/api/commissary/shipments', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieFor(ana) },
          body: JSON.stringify({ commissary_meat_id: pork, restaurant_id: 77, business_date: DATE, total_quantity: '2', lines: [{ meat_id: lineMeat, quantity: '2' }] }),
        });
      } finally {
        console.error = realError;
        liveDb.exec('DROP TRIGGER temp.save_safety_ii_boom');
      }
      assert.strictEqual(res.status, 500);
      const text = await res.text();
      assert.deepStrictEqual(JSON.parse(text), { error: SERVER_TROUBLE });
      assert.ok(!/trigger|sqlite|Failed to/i.test(text), text);
      assert.ok(logged.length === 1 && logged[0].includes('test trigger refused the shipment'), 'the error goes to the server window');
    }],
    // Step cost-guard (ADR-060): the meat list's cost follows see_costs at
    // each row's commissary; leeway is not money and stays for everyone.
    ['cost-guard: GET /commissary/meats - logged out and a checker get no cost; a head chef at that commissary and an admin do', async () => {
      liveDb.prepare('UPDATE commissary_meats SET cost_per_unit = 150 WHERE id = ?').run(pork);
      const otherCom = Number(liveDb.prepare("INSERT INTO commissaries (code, name) VALUES ('COM-U', 'Other Commissary')").run().lastInsertRowid);
      liveDb.prepare("INSERT INTO commissary_meats (commissary_id, code, name, unit, allowed_leeway_pct, cost_per_unit) VALUES (?, 'U01', 'Other U01', 'kg', 4, 90)").run(otherCom);
      const roleOf = (name, flags) => Number(liveDb.prepare(
        'INSERT INTO roles (name, can_enter_counts, can_finalize, can_admin, read_only) VALUES (?, ?, ?, 0, 0)'
      ).run(name, ...flags).lastInsertRowid);
      const chefRole = roleOf('cost-chef', [1, 1]);
      liveDb.prepare("INSERT INTO role_capabilities (role_id, capability) VALUES (?, 'see_costs')").run(chefRole);
      const checkerRole = roleOf('cost-checker', [1, 0]);
      const member = (name, roleId) => {
        const id = Number(liveDb.prepare('INSERT INTO users (name, default_role_id) VALUES (?, ?)').run(name, roleId).lastInsertRowid);
        liveDb.prepare("INSERT INTO user_sites (user_id, site_code) VALUES (?, 'COM-T')").run(id);
        return id;
      };
      const chef = member('Cost Chef', chefRole);
      const checker = member('Cost Checker', checkerRole);
      const meats = async (userId, query = '') => {
        const res = await fetch(base + `/api/commissary/meats${query}`, { headers: userId ? { Cookie: cookieFor(userId) } : {} });
        assert.strictEqual(res.status, 200);
        return Object.fromEntries((await res.json()).map(m => [m.code, m]));
      };
      for (const query of ['', `?commissary_id=${comId}`]) {
        for (const userId of [null, checker]) {
          const rows = await meats(userId, query);
          assert.ok(rows.T01, `${userId} ${query} lists T01`);
          for (const m of Object.values(rows)) assert.ok(!('cost_per_unit' in m), `${userId} ${query} ${m.code} has a cost`);
          assert.strictEqual(rows.T01.allowed_leeway_pct, 5, 'leeway stays');
        }
      }
      const asChef = await meats(chef);
      assert.strictEqual(asChef.T01.cost_per_unit, 150, 'a head chef sees costs at their commissary');
      assert.ok(!('cost_per_unit' in asChef.U01), 'but not at a commissary they do not belong to');
      const asAdmin = await meats(ana);
      assert.deepStrictEqual([asAdmin.T01.cost_per_unit, asAdmin.U01.cost_per_unit], [150, 90]);
    }],
  ];
  try {
    for (const [name, fn] of httpTests) {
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
  } finally {
    // Close the kept-alive fetch sockets and wait, so the process never
    // exits while a handle is closing (a libuv assertion on Windows).
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    liveDb.close();
    for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) fs.rmSync(f, { force: true });
  }
}

staleSavesOverHttp().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
});

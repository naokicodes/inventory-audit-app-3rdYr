// Step fc-landing-lines: the starting data a fresh install gets - FC's 27
// paper landing lines in the paper's order, no FC dishes or recipes, and two
// meal slots for FC. Step forequarter (ADR-116): Forequarter where Shortplate
// was, for Silingan's braised beef, nilaga and Kare-Kare, and at the commissary.
//
// Runs seed.js against a scratch file in the OS temp directory, never the
// live inventory.db.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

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

console.log('Seed Data Tests\n');

const ROOT = path.join(__dirname, '..', '..');
const SEED = path.join(__dirname, 'seed.js');
const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-data-test-'));
const scratchDb = path.join(scratchDir, 'dev.db');

function runSeed() {
  const env = { ...process.env, DB_PATH: scratchDb };
  return spawnSync(process.execPath, [SEED], { cwd: ROOT, env, encoding: 'utf8' });
}

function withDb(fn) {
  const db = new DatabaseSync(scratchDb);
  try { return fn(db); } finally { db.close(); }
}

const rid = (db, code) => db.prepare('SELECT id FROM restaurants WHERE code = ?').get(code).id;

const FC_LINES = [
  'Pork Jowl', 'Paella', 'Baglaw Tuna', 'Tuna Tinola', 'Tuna Steak', 'Skewers', 'Pork Chops',
  'Beef Tapa', 'Garlic Beef', 'Bagnet', 'Laing', 'ASG', 'CPA', 'Sisig', 'Sinigang', 'Dinuguan',
  'Salpicao', 'Tinola', 'Pancit', 'Daing', 'Arrabiatta', 'Burger Patty', 'Chicken Brgr',
  'Burger Buns', 'Whole Chicken', 'Half', 'Quarter',
];

const first = runSeed();
test('a fresh seed runs cleanly', () => {
  assert.strictEqual(first.status, 0, first.stderr);
});

test("FC gets 27 active meats in the paper's order, M01 to M27", () => {
  const rows = withDb(db => db.prepare(
    'SELECT meat_code, name, unit, cost_per_unit, active FROM meats WHERE restaurant_id = ? ORDER BY meat_code'
  ).all(rid(db, 'FC')));
  assert.strictEqual(rows.length, 27);
  assert.deepStrictEqual(rows.map(r => r.name), FC_LINES);
  rows.forEach((r, i) => {
    assert.strictEqual(r.meat_code, 'M' + String(i + 1).padStart(2, '0'));
    assert.strictEqual(r.active, 1);
    assert.strictEqual(r.cost_per_unit, null);
  });
});

test('Pork Jowl is in kg, the other 26 FC lines in pieces', () => {
  const rows = withDb(db => db.prepare(
    'SELECT name, unit FROM meats WHERE restaurant_id = ? ORDER BY meat_code'
  ).all(rid(db, 'FC')));
  assert.strictEqual(rows[0].name, 'Pork Jowl');
  assert.strictEqual(rows[0].unit, 'kg');
  assert.ok(rows.slice(1).every(r => r.unit === 'unit'));
});

test('FC has no seeded dishes and no recipe lines', () => {
  withDb(db => {
    const fc = rid(db, 'FC');
    assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM dishes WHERE restaurant_id = ?').get(fc).n, 0);
    assert.strictEqual(db.prepare(
      'SELECT COUNT(*) AS n FROM recipe_bom rb JOIN dishes d ON d.id = rb.dish_id WHERE d.restaurant_id = ?'
    ).get(fc).n, 0);
  });
});

test('FC gets two meal slots, Meal 1 and Meal 2', () => {
  const names = withDb(db => db.prepare(
    "SELECT name FROM staff_meal_slots WHERE site_code = 'FC' ORDER BY sort_order"
  ).all().map(r => r.name));
  assert.deepStrictEqual(names, ['Meal 1', 'Meal 2']);
});

test('Restaurant A: M12 is Forequarter (kg), and Shortplate (M05) is gone', () => {
  withDb(db => {
    const ra = rid(db, 'RA');
    const meat = db.prepare('SELECT name, unit, cost_per_unit FROM meats WHERE restaurant_id = ? AND meat_code = ?').get(ra, 'M12');
    assert.deepStrictEqual({ ...meat }, { name: 'Forequarter', unit: 'kg', cost_per_unit: null });
    const meats = db.prepare('SELECT meat_code, name FROM meats WHERE restaurant_id = ? ORDER BY meat_code').all(ra);
    assert.strictEqual(meats.length, 11);
    assert.ok(!meats.some(m => m.meat_code === 'M05' || /shortplate|kare-kare/i.test(m.name)));
  });
});

test('the braised beef, the nilaga and Kare-Kare are portion rows, 0.3 kg of Forequarter each and nothing else', () => {
  withDb(db => {
    const ra = rid(db, 'RA');
    const lines = db.prepare(`
      SELECT d.dish_code, d.name, d.prep_type, d.cost_per_portion, m.meat_code, rb.quantity, rb.effective_until
        FROM dishes d LEFT JOIN recipe_bom rb ON rb.dish_id = d.id LEFT JOIN meats m ON m.id = rb.meat_id
       WHERE d.restaurant_id = ? AND (d.dish_code IN ('D015', 'D037', 'D044') OR m.meat_code = 'M12') ORDER BY d.dish_code
    `).all(ra).map(r => ({ ...r }));
    const line = (dish_code, name) => ({
      dish_code, name, prep_type: 'BATCH_PREPPED', cost_per_portion: null, meat_code: 'M12', quantity: 0.3, effective_until: null,
    });
    assert.deepStrictEqual(lines, [
      line('D015', 'Braised Beef Short Plate'), line('D037', 'Beef Short Plate Nilaga'), line('D044', 'Kare-Kare'),
    ]);
  });
});

test('every recipe line in the seed finds its dish and its meat', () => {
  assert.ok(!/SKIPPED/.test(first.stdout), first.stdout);
});

test('the commissary: M08 and its meat type are Forequarter, and no Shortplate is left', () => {
  withDb(db => {
    const meat = db.prepare(`
      SELECT cm.name, cm.unit, mt.name AS meat_type FROM commissary_meats cm JOIN meat_types mt ON mt.id = cm.meat_type_id WHERE cm.code = 'M08'
    `).get();
    assert.deepStrictEqual({ ...meat }, { name: 'Forequarter', unit: 'kg', meat_type: 'Forequarter' });
    for (const table of ['commissary_meats', 'meat_types']) {
      assert.strictEqual(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE name = 'Shortplate'`).get().n, 0, table);
    }
  });
});

test('Restaurant A keeps its two meal slots', () => {
  const names = withDb(db => db.prepare(
    "SELECT name FROM staff_meal_slots WHERE site_code = 'RA' ORDER BY sort_order"
  ).all().map(r => r.name));
  assert.deepStrictEqual(names, ['Afternoon', 'Evening']);
});

test('seeding twice adds nothing', () => {
  const count = () => withDb(db => ['meats', 'dishes', 'recipe_bom', 'staff_meal_slots']
    .map(t => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n));
  const before = count();
  const again = runSeed();
  assert.strictEqual(again.status, 0, again.stderr);
  assert.deepStrictEqual(count(), before);
});

fs.rmSync(scratchDir, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

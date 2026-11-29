// Step save-safety-i (rule 1): the one validator for the numbers a Save
// writes. Plain assertions, no framework, like the other test files.

const assert = require('assert');
const { quantity, isIsoDate, firstBadCount, fieldError } = require('./validate.js');
const monthOpening = require('./engines/monthOpening.js');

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

console.log('Validator Tests (step save-safety-i)\n');

test('"1.5", "12", ".5", 0 and "0" are accepted as numbers', () => {
  assert.deepStrictEqual(quantity('1.5'), { value: 1.5 });
  assert.deepStrictEqual(quantity('12'), { value: 12 });
  assert.deepStrictEqual(quantity('.5'), { value: 0.5 });
  assert.deepStrictEqual(quantity(0), { value: 0 });
  assert.deepStrictEqual(quantity('0'), { value: 0 });
  assert.deepStrictEqual(quantity(42.25), { value: 42.25 });
});

test('"-7", " ", "1,5", "abc", "" and "1e308" are refused: a number, 0 or more', () => {
  for (const bad of ['-7', ' ', '   ', '1,5', 'abc', '', '1e308', '1e5', ' 12', '0x10', '1.2.3']) {
    assert.deepStrictEqual(quantity(bad), { reason: 'must be a number, 0 or more' }, JSON.stringify(bad));
  }
});

test('Infinity, NaN, null, true, {} and [] are refused', () => {
  for (const bad of [Infinity, -Infinity, NaN, null, undefined, true, {}, [], [5]]) {
    assert.ok(quantity(bad).reason, String(bad));
  }
});

test('100001 and 1e308 (as numbers) are too large; 100000 is the ceiling', () => {
  assert.deepStrictEqual(quantity(100001), { reason: 'is too large - check it' });
  assert.deepStrictEqual(quantity('100001'), { reason: 'is too large - check it' });
  assert.deepStrictEqual(quantity(1e308), { reason: 'is too large - check it' });
  assert.deepStrictEqual(quantity(100000), { value: 100000 });
});

test('negative: -5 and "-7" are accepted; below -100000 is too large; text still refused', () => {
  assert.deepStrictEqual(quantity(-5, { negative: true }), { value: -5 });
  assert.deepStrictEqual(quantity('-7', { negative: true }), { value: -7 });
  assert.deepStrictEqual(quantity(-100001, { negative: true }), { reason: 'is too large - check it' });
  assert.deepStrictEqual(quantity('abc', { negative: true }), { reason: 'must be a number' });
});

test('max can be set; -0.5 is refused without negative', () => {
  assert.deepStrictEqual(quantity(11, { max: 10 }), { reason: 'is too large - check it' });
  assert.deepStrictEqual(quantity(-0.5), { reason: 'must be a number, 0 or more' });
});

test('isIsoDate lives here; monthOpening.js re-exports the same function', () => {
  assert.strictEqual(monthOpening.isIsoDate, isIsoDate);
  assert.strictEqual(isIsoDate('2026-11-22'), true);
  assert.strictEqual(isIsoDate('2026-11-2'), false);
  assert.strictEqual(isIsoDate('11/16/2026'), false);
  assert.strictEqual(isIsoDate(20261122), false);
});

test('save-safety-ii: isIsoDate needs a real calendar date', () => {
  for (const s of ['2026-02-30', '2026-11-31', '2026-02-29', '2026-13-01', '2026-00-10', '2026-11-00', '2026-11-16T10:00']) {
    assert.strictEqual(isIsoDate(s), false, s);
    assert.strictEqual(monthOpening.isIsoDate(s), false, `monthOpening ${s}`);
  }
  for (const s of ['2024-02-29', '2026-11-30', '2026-12-31', '2026-01-01']) {
    assert.strictEqual(isIsoDate(s), true, s);
  }
});

test('firstBadCount names the first bad row\'s item and skips blank fields', () => {
  const names = { 1: 'Whole Chicken', 2: 'Ground Beef', 3: 'Pork Belly' };
  const rows = [
    { meat_id: 1, ending_actual: '4' },
    { meat_id: 2, ending_actual: 'abc' },
    { meat_id: 3, ending_actual: '-7' },
  ];
  assert.deepStrictEqual(firstBadCount(rows, 'meat_id', [['ending_actual', 'the count']], id => names[id]), {
    error: 'Ground Beef: the count must be a number, 0 or more. Nothing was saved.',
    row: 2,
  });
  const fine = [{ meat_id: 1, ending_actual: '' }, { meat_id: 2, ending_actual: null }, { meat_id: 3 }, { meat_id: 1, ending_actual: '1.5' }];
  assert.strictEqual(firstBadCount(fine, 'meat_id', [['ending_actual', 'the count']], id => names[id]), null);
});

test('firstBadCount skips a field its writes(row) says will not be written', () => {
  const rows = [{ meat_id: 1, ending_actual: '-3', touched: false }, { meat_id: 2, ending_actual: '-3', touched: true }];
  const touched = row => row.touched === true;
  assert.deepStrictEqual(firstBadCount(rows, 'meat_id', [['ending_actual', 'the count', touched]], id => `Meat ${id}`), {
    error: 'Meat 2: the count must be a number, 0 or more. Nothing was saved.', row: 2,
  });
  assert.strictEqual(firstBadCount(rows.slice(0, 1), 'meat_id', [['ending_actual', 'the count', touched]], id => `Meat ${id}`), null);
});

test('firstBadCount: too large reads as a sentence', () => {
  const bad = firstBadCount([{ dish_id: 9, portion_actual: 100001 }], 'dish_id', [['portion_actual', 'the count']], () => 'Beef Tapa');
  assert.strictEqual(bad.error, 'Beef Tapa: the count is too large - check it. Nothing was saved.');
});

test('fieldError names the field, or gives null', () => {
  assert.strictEqual(fieldError('quantity', '-20'), 'quantity must be a number, 0 or more');
  assert.strictEqual(fieldError('raw_weight_in', 200000), 'raw_weight_in is too large - check it');
  assert.strictEqual(fieldError('quantity', '20'), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

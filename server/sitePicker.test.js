// Tests for Step site-picker (ADR-091, ADR-124): the Landing, Typed sales,
// Stock Receipts, Allocations and Dashboard list only the person's restaurants
// through one helper in public/shell.js, and a failed load never leaves
// "Loading..." on screen. A static check like uiShell.test.js. Plain
// assertions and the suite's "N passed, M failed" line.

const assert = require('assert');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const PUBLIC = join(__dirname, '..', 'public');
const read = (f) => readFileSync(join(PUBLIC, f), 'utf8');

const PICKER_PAGES = ['daily-audit.html', 'sales.html', 'stock-receipts.html', 'allocations.html'];
const HELPER_PAGES = [...PICKER_PAGES, 'dashboard.html'];
const FULL_LIST_PAGES = ['commissary-shipments.html', 'terminal.html', 'settings.html'];
const FETCHES_RESTAURANTS = /fetch\(\s*['"`]\/api\/restaurants['"`]/;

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

// The text of the { ... } block that opens at or after `from`.
function blockAt(src, from) {
  const open = src.indexOf('{', from);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}

// Every failure branch of a load: a catch block (with or without a binding,
// or a promise's .catch(() => { ... })) and an `if (!res.ok)` /
// `if (!<x>.ok)` block or one-line statement.
function failureBranches(src) {
  const out = [];
  for (const m of src.matchAll(/catch\s*(?:\([^)]*\))?\s*(?:=>\s*)?\{/g)) out.push(blockAt(src, m.index));
  for (const m of src.matchAll(/\.catch\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*\{/g)) out.push(blockAt(src, m.index));
  for (const m of src.matchAll(/if\s*\(\s*!\s*\w+\.ok\s*\)\s*/g)) {
    const after = m.index + m[0].length;
    out.push(src[after] === '{' ? blockAt(src, after) : src.slice(after, src.indexOf('\n', after)));
  }
  return out;
}

console.log('Site Picker Tests (site-picker)\n');

test('the four pages and the Dashboard use the shell helper and never fetch /api/restaurants', () => {
  for (const f of HELPER_PAGES) {
    const html = read(f);
    assert.ok(!FETCHES_RESTAURANTS.test(html), `${f} still fetches /api/restaurants`);
    assert.ok(/AppShell\.(setupRestaurants|myRestaurants)\(/.test(html), `${f} does not use the shell helper`);
  }
  for (const f of PICKER_PAGES) {
    assert.ok(/AppShell\.setupRestaurants\(/.test(read(f)), `${f}: the picker is not set up by the helper`);
  }
});

test('Shipments, the Terminal and Settings still fetch the full list themselves', () => {
  for (const f of FULL_LIST_PAGES) {
    const html = read(f);
    assert.ok(FETCHES_RESTAURANTS.test(html), `${f} no longer fetches /api/restaurants`);
    assert.ok(!/AppShell\.(setupRestaurants|myRestaurants)\(/.test(html), `${f} uses the trimmed list`);
  }
});

test('shell.js keeps only can_use rows and fetches the list once', () => {
  const js = read('shell.js');
  assert.ok(/\.filter\(\s*\(?r\)?\s*=>\s*r\.can_use === true\s*\)/.test(js), 'no can_use filter');
  assert.strictEqual([...js.matchAll(new RegExp(FETCHES_RESTAURANTS.source, 'g'))].length, 1);
});

test('shell.js wraps every localStorage read and write in try/catch, under inventory.lastRestaurantId', () => {
  const js = read('shell.js');
  assert.ok(js.includes("'inventory.lastRestaurantId'"), 'the key is not inventory.lastRestaurantId');
  const uses = js.split('\n').filter((l) => l.includes('localStorage.'));
  assert.ok(uses.length >= 2, 'expected a read and a write');
  for (const line of uses) assert.ok(/try\s*\{.*localStorage\..*\}\s*catch/.test(line), `not wrapped: ${line.trim()}`);
});

test('shell.js carries the page lines word for word', () => {
  const js = read('shell.js');
  for (const text of [
    "You're not set up for a restaurant yet. Ask a supervisor to add you.",
    'Could not load the restaurants. Try again.',
    "This restaurant isn't one of yours. Pick another.",
    'Could not load: ${',
  ]) assert.ok(js.includes(text), `missing: ${text}`);
  assert.ok(/status === 403\)\s*return siteText\.refused/.test(js), 'a 403 is not the refusal line');
});

test('no page shows "Loading..." in a load\'s failure branch', () => {
  for (const f of HELPER_PAGES) {
    const branches = failureBranches(read(f));
    for (const b of branches) assert.ok(!b.includes('Loading...'), `${f}: ${b.slice(0, 80)}`);
  }
});

test('each page\'s main data load checks res.ok before reading rows', () => {
  const loads = {
    'daily-audit.html': '/api/daily-audit/mixed?',
    'sales.html': '/api/sales?',
    'stock-receipts.html': '/api/stock-receipts?',
    'allocations.html': '/api/allocations?',
  };
  for (const [f, url] of Object.entries(loads)) {
    const html = read(f);
    const at = html.indexOf(url);
    assert.ok(at > 0, `${f}: ${url} not found`);
    const next = html.slice(at, at + 300);
    assert.ok(/if \(!res\.ok\)/.test(next), `${f}: ${url} is read without checking res.ok`);
    assert.ok(next.indexOf('res.ok') < next.indexOf('res.json()'), `${f}: res.json() before res.ok`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

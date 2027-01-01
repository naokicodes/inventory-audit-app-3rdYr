// Tests for Step ui-shell (ADR-111): every page gets its top bar and menu from
// public/shell.js, the head lines for the icon and manifest, and no inline body
// width; the manifest and its icons are real. A static check like
// selfHostFont.test.js, plus one request to the same static middleware the
// server uses. Plain assertions and the suite's "N passed, M failed" line.

const assert = require('assert');
const { readdirSync, readFileSync, existsSync, statSync } = require('node:fs');
const { join } = require('node:path');
const express = require('express');

const PUBLIC = join(__dirname, '..', 'public');
const pages = readdirSync(PUBLIC).filter((f) => f.endsWith('.html')).sort();
const read = (f) => readFileSync(join(PUBLIC, f), 'utf8');

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

// A PNG's width and height sit in its IHDR chunk, bytes 16-23.
function pngSize(file) {
  const b = readFileSync(join(PUBLIC, file));
  assert.strictEqual(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is not a PNG`);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
}

console.log('UI Shell Tests (ui-shell)\n');

test('there are 20 pages', () => {
  assert.strictEqual(pages.length, 20, pages.join(', '));
});

test('every page has one empty <nav></nav> and loads shell.js (no old link list)', () => {
  for (const f of pages) {
    const html = read(f);
    assert.strictEqual((html.match(/<nav\b/g) || []).length, 1, `${f}: one <nav>`);
    assert.ok(html.includes('<nav></nav>'), `${f}: the <nav> is not empty`);
    assert.ok(html.includes('<script src="shell.js"></script>'), `${f}: does not load shell.js`);
  }
});

test('the login page asks for the logo only', () => {
  assert.ok(/<body[^>]*data-shell="login"/.test(read('login.html')));
});

test('every href in shell.js is a file in public/; Kitchen Sales in Kitchen, Staff in Roster, Typed sales in Admin', () => {
  const js = read('shell.js');
  const hrefs = [...js.matchAll(/href: '([^']+)'/g)].map((m) => m[1]);
  assert.strictEqual(hrefs.length, 18);
  for (const h of hrefs) assert.ok(existsSync(join(PUBLIC, h)) && statSync(join(PUBLIC, h)).isFile(), `missing ${h}`);
  const kitchen = js.slice(js.indexOf("name: 'Kitchen'"), js.indexOf("name: 'Commissary'"));
  assert.ok(kitchen.includes("{ label: 'Kitchen Sales', href: 'kitchen-sales.html' }"));
  // Step roster-stations (ADR-132): a Roster group after Commissary.
  const roster = js.slice(js.indexOf("name: 'Roster'"), js.indexOf("name: 'Management'"));
  assert.ok(js.indexOf("name: 'Commissary'") < js.indexOf("name: 'Roster'"), 'Roster comes after Commissary');
  assert.ok(roster.includes("{ label: 'Staff', href: 'staff.html' }"));
  // Step roster-week (ADR-132): Roster joins the Roster group after Staff.
  assert.ok(roster.indexOf("{ label: 'Staff', href: 'staff.html' }") < roster.indexOf("{ label: 'Roster', href: 'roster.html' }"), 'Roster after Staff');
  const admin = js.slice(js.indexOf("name: 'Admin'"));
  assert.ok(admin.includes("{ label: 'Typed sales', href: 'sales.html' }"));
  // Step photo-import (ADR-147): Photo import after Typed sales.
  assert.ok(admin.indexOf("{ label: 'Typed sales', href: 'sales.html' }") < admin.indexOf("{ label: 'Photo import', href: 'photo-import.html' }"), 'Photo import after Typed sales');
  // Step suppliers (ADR-143): a Buying group between Management and Admin, with Suppliers.
  const buyingAt = js.indexOf("name: 'Buying'");
  assert.ok(js.indexOf("name: 'Management'") < buyingAt && buyingAt < js.indexOf("name: 'Admin'"), 'Buying between Management and Admin');
  const buying = js.slice(buyingAt, js.indexOf("name: 'Admin'"));
  assert.ok(buying.includes("{ label: 'Suppliers', href: 'suppliers.html' }"));
  // Step po-lines (ADR-143): Order joins Buying after Suppliers.
  assert.ok(buying.indexOf("{ label: 'Suppliers', href: 'suppliers.html' }") < buying.indexOf("{ label: 'Order', href: 'po.html' }"), 'Order after Suppliers');
  // Step purchaser-run (ADR-122): Purchases joins Buying after Order.
  assert.ok(buying.indexOf("{ label: 'Order', href: 'po.html' }") < buying.indexOf("{ label: 'Purchases', href: 'purchases.html' }"), 'Purchases after Order');
});

test('every page has the manifest, icon, apple-touch-icon and theme-color lines', () => {
  for (const f of pages) {
    const html = read(f);
    for (const line of [
      '<link rel="manifest" href="manifest.webmanifest">',
      '<link rel="icon" href="icons/favicon-32.png">',
      '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">',
      '<meta name="theme-color" content="#222121">',
    ]) assert.ok(html.includes(line), `${f}: missing ${line}`);
  }
});

test('no page keeps an inline body max-width; Home and Login narrow, the rest wide', () => {
  for (const f of pages) {
    const body = read(f).match(/<body[^>]*>/)[0];
    assert.ok(!/style=/.test(body), `${f}: ${body}`);
    assert.ok(!/\bbody\s*\{[^}]*max-width/.test(read(f)), `${f}: a <style> rule sets the body's max-width`);
    const wide = /class="page-wide"/.test(body);
    assert.strictEqual(wide, !['index.html', 'login.html'].includes(f), `${f}: ${body}`);
  }
});

test("photo-import: the Landing's history reads an IMPORT row as from the photo; counted by is a person's first count", () => {
  const html = read('daily-audit.html');
  const source = html.slice(html.indexOf('function historyText(list)'), html.indexOf('async function loadHistory()'));
  const historyText = new Function('fmt', `${source}; return historyText;`)(String);
  const entry = (entry_type, quantity, user_name) => ({ entry_type, quantity, user_name });
  assert.strictEqual(historyText([]), 'not counted');
  assert.strictEqual(historyText([entry('IMPORT', 5, 'Ada')]), 'from the photo (5), imported by Ada');
  assert.strictEqual(historyText([entry('IMPORT', 5, 'Ada'), entry('IMPORT', 6, 'Bea'), entry('EDIT', 7, 'Hugo')]),
    'from the photo (5), imported by Ada · from the photo (6), imported by Bea · changed by Hugo');
  assert.strictEqual(historyText([entry('IMPORT', 5, 'Ada'), entry('RECOUNT', 7, 'Cara')]),
    'counted by Cara (first 7) · from the photo (5), imported by Ada · recounted by Cara (7)');
  assert.strictEqual(historyText([entry('COUNT', 5, 'Cara'), entry('RECOUNT', 7, 'Dee')]), 'counted by Cara (first 5) · recounted by Dee (7)');
});

test("photo-import: the page's words, and no browser pop-ups", () => {
  const html = read('photo-import.html');
  for (const words of ["Paste the lines from our workbook's Import tab", 'Only someone with Photo import can use this page.',
    'Paste the lines first.', 'Nothing to import.', 'Checking...', 'Importing...', "Replaces the system's guess"]) {
    assert.ok(html.includes(words), words);
  }
  assert.ok(!/\b(alert|confirm|prompt)\(/.test(html));
  assert.ok(html.includes('[hidden] { display: none !important; }'), 'a display rule never shows a hidden part');
});

test('the typed sales page reads "Typed sales"', () => {
  const html = read('sales.html');
  assert.ok(html.includes('<title>Typed sales - Inventory Audit App</title>'));
  assert.ok(html.includes('<h1>Typed sales</h1>'));
});

test('the manifest parses, names the three icons, and each icon is its stated size', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.strictEqual(m.name, 'Silingan Inventory');
  assert.strictEqual(m.short_name, 'Inventory');
  assert.strictEqual(m.start_url, '/index.html');
  assert.strictEqual(m.display, 'standalone');
  assert.strictEqual(m.background_color, '#222121');
  assert.strictEqual(m.theme_color, '#222121');
  assert.deepStrictEqual(m.icons.map((i) => [i.src, i.purpose]), [
    ['icons/icon-192.png', 'any'],
    ['icons/icon-512.png', 'any'],
    ['icons/icon-maskable-512.png', 'maskable'],
  ]);
  for (const icon of m.icons) assert.strictEqual(pngSize(icon.src), icon.sizes, icon.src);
  assert.strictEqual(pngSize('icons/apple-touch-icon.png'), '180x180');
  assert.strictEqual(pngSize('icons/favicon-32.png'), '32x32');
});

test('command-panel.js no longer fetches /api/auth/me', () => {
  assert.ok(!read('command-panel.js').includes('/api/auth/me'));
});

test('shipments-error: the shipments page guards its list reads on res.ok and Array.isArray', () => {
  const html = read('commissary-shipments.html');
  const helper = html.slice(html.indexOf('async function listFrom(res)'), html.indexOf('const actorInput'));
  assert.ok(helper.includes('if (!res.ok) return [];'), 'listFrom checks res.ok');
  assert.ok(helper.includes('Array.isArray(body) ? body : []'), 'listFrom checks Array.isArray');
  const standards = html.slice(html.indexOf('async function loadStandards()'), html.indexOf('function loadSelectedPreset()'));
  assert.ok(standards.includes('currentStandards = await listFrom(res);'), 'loadStandards reads through listFrom');
  // The page parses JSON in exactly two places: saveAnswer (a Save's answer) and listFrom.
  const parses = [...html.matchAll(/\.json\(/g)].map((m) => m.index);
  const inside = (start, end) => (i) => i > html.indexOf(start) && i < html.indexOf(end);
  assert.strictEqual(parses.length, 2, `.json( appears ${parses.length} times`);
  assert.ok(inside('async function saveAnswer(res)', 'const errorText')(parses[0]), 'first .json( is in saveAnswer');
  assert.ok(inside('async function listFrom(res)', 'const actorInput')(parses[1]), 'second .json( is in listFrom');
});

test('allocations-filter: no number box on Allocations, Commissary, the Landing, Typed sales or the month-opening box', () => {
  // A number box turns "1,5" into 15 before the server sees it (#105); these
  // are text boxes with the number keypad, sending what was typed.
  for (const f of ['allocations.html', 'commissary.html', 'daily-audit.html', 'sales.html', 'month-opening.js']) {
    const text = read(f);
    assert.ok(!/type\s*=\s*["']?number/i.test(text), `${f} still has a type="number" box`);
  }
  for (const [f, boxes] of [
    ['allocations.html', ['id="new-qty"', 'id="new-converts-to-qty"']],
    ['commissary.html', ['id="adjust-qty"', 'id="new-input-qty"', 'id="new-raw"', 'id="new-backed"', 'id="new-miscut"',
      'class="edit-input-qty"', 'class="edit-raw"', 'class="edit-backed"', 'class="edit-miscut"']],
    ['month-opening.js', ['class="mo-recount"', 'class="mo-edit"']],
  ]) {
    const text = read(f);
    for (const box of boxes) {
      assert.ok(text.includes(`<input type="text" inputmode="decimal" ${box}`), `${f}: ${box} is a keypad text box`);
    }
  }
  assert.ok(read('sales.html').includes('<input type="text" inputmode="decimal" class="${sourceClass}"'), 'sales.html: the day cells are keypad text boxes');
  // What was typed is sent, never Number() of it ("1,5" would go as null and clear).
  assert.ok(!/quantity: Number\(value\)/.test(read('month-opening.js')), 'month-opening.js sends the typed text');
  assert.ok(!/typed === '' \? null : Number\(typed\)/.test(read('sales.html')), 'sales.html sends the typed text');
});

// Step roster-views (ADR-129, ADR-130): the views bar, the paper choice, the footer.
test('roster.html has the four view buttons, the three paper sizes and the "Prepared by" footer', () => {
  const html = read('roster.html');
  for (const [view, text] of [['day', 'Day'], ['3days', '3 days'], ['week', 'Week'], ['people', 'People']]) {
    assert.ok(html.includes(`<button type="button" data-view="${view}">${text}</button>`), `roster.html: the ${text} button`);
  }
  for (const size of ['<option value="A4">A4</option>', '<option value="Short">Short (8.5 x 11 in)</option>', '<option value="Long">Long (8.5 x 13 in)</option>']) {
    assert.ok(html.includes(size), `roster.html: ${size}`);
  }
  assert.ok(html.includes('Prepared by '), 'roster.html: the footer');
  assert.ok(html.includes('@media print'), 'roster.html: a print style');
  assert.ok(/size: \$\{p\.css\}/.test(html) && html.includes("css: '297mm 210mm'") && html.includes("css: '11in 8.5in'") && html.includes("css: '13in 8.5in'"), 'roster.html: landscape page sizes');
  // The remembered view and paper are read and written inside try/catch.
  assert.ok(html.includes("remembered(VIEW_KEY, ['day', '3days', 'week', 'people'], 'day')") && html.includes('remember(VIEW_KEY, next);'), 'roster.html: People is a remembered view too');
  assert.ok(/try \{\s*const v = localStorage\.getItem\(key\)/.test(html) && /try \{ localStorage\.setItem\(key, value\)/.test(html), 'roster.html: storage in try/catch');
});

// Step roster-day-status (ADR-130) and the 2026-12-03 roster-views follow-ups.
test('roster.html: the person sheet\'s statuses, the totals, the 70% print floor, the switched-off row tag, the Covers section', () => {
  const html = read('roster.html');
  for (const text of ["'Absent'", "'Sick'", "'Leave'", "'Floater'", "'Covering someone'", "'Swap days with...'", "'Who covers them?'"]) {
    assert.ok(html.includes(text), `roster.html: ${text}`);
  }
  for (const route of ['/api/roster/absent', '/api/roster/leave', '/api/roster/swap']) assert.ok(html.includes(route), `roster.html calls ${route}`);
  for (const label of ["'Present'", "'Day offs'", "'Head count'", 'Roster not set for this day']) assert.ok(html.includes(label), `roster.html: ${label}`);
  assert.ok(html.includes('const MIN_ZOOM = 0.7;') && html.includes('Math.max(MIN_ZOOM,'), 'roster.html: print shrinks to 70% at most');
  assert.ok(/\.grid tr \{ break-inside: avoid; \}/.test(html), 'roster.html: a second page breaks between rows');
  assert.ok(html.includes("textContent: 'switched off'"), 'roster.html: a switched-off row is tagged');
  assert.ok(html.includes('p.cover_only') && html.includes("textContent: 'Covers'"), 'roster.html: covers from other restaurants on People');
  assert.ok(html.includes("el('span', { className: 'tag warn', textContent: `swapped with ${nameOf(s.with_staff_id)}` })"), 'roster.html: a swap shows in amber');
  assert.ok(html.includes("[[s.staff_id, s.with_staff_id].sort((a, b) => a - b).join('|'), s]"), 'roster.html: a swap pair shows once in the day\'s changes');
});

// Issue #120 (Cowork 2026-12-03) and the PR #119 review fixes.
test('roster.html: a leave over 31 days asks "<Leave> for N days, right?" before saving; an absent person reopens with the cover; the visitor and Covers fixes', () => {
  const html = read('roster.html');
  assert.ok(html.includes('const LEAVE_ASK_DAYS = 31;') && html.includes('if (n <= LEAVE_ASK_DAYS) return go();'), 'roster.html: the 31-day question');
  assert.ok(html.includes('`${a.word} for ${a.n} days, right?`'), 'roster.html: the question\'s words');
  // Both Save paths (the person sheet and the Leave "+" sheet) go through it.
  assert.ok(html.includes("return confirmLeave(p.name, d, () => send('POST', '/api/roster/leave'") && html.includes('confirmLeave(nameOf(d.staff_id), d, () => send('), 'roster.html: both leave saves ask first');
  assert.ok(html.includes('cover_staff_id: held ? held.staff_id : null'), 'roster.html: the form loads the cover an absent person already has');
  assert.ok(html.includes("To change the cover, open ${nameOf(held.staff_id)}'s sheet."), 'roster.html: an already-covered absence shows its cover');
  assert.ok(html.includes("(p.main_kitchen && p.home_site === data.site_code)"), 'roster.html: a kitchen visitor gets no Day off, Absent, Sick or Leave');
  assert.ok(/'No staff yet'[\s\S]{0,120}awayPart\(\)/.test(html), 'roster.html: Covers shows even when the restaurant has no home staff');
});

// ADR-136: a head chef gets Absent, Sick and Leave for kitchen people; Floater and Swap stay roster_all.
test('roster.html: Absent, Sick and Leave sit with Day off; Floater and Swap need roster_all', () => {
  const html = read('roster.html');
  assert.ok(html.includes("...(canDayOff ? [['REST_DAY', 'Day off'], ['ABSENT', 'Absent'], ['SICK_LEAVE', 'Sick'], ['LEAVE', 'Leave']] : [])"));
  assert.ok(html.includes("...(all ? [['FLOATER', 'Floater']] : [])") && html.includes("...(all ? [['SWAP', 'Swap days with...']] : [])"));
});

test('the server serves manifest.webmanifest as application/manifest+json', async () => {
  // The same middleware line as server/index.js, on its own port.
  const index = readFileSync(join(__dirname, 'index.js'), 'utf8');
  assert.ok(index.includes("app.use(express.static(path.join(__dirname, '..', 'public')));"));
  const app = express();
  app.use(express.static(PUBLIC));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/manifest.webmanifest`);
    assert.strictEqual(res.status, 200);
    assert.ok(/^application\/manifest\+json/.test(res.headers.get('content-type')), res.headers.get('content-type'));
  } finally {
    server.close();
  }
});

// roster-colors (ADR-128, 2026-12-05): each roster state keeps a shape with its color.
test('roster.html: short, cover, absent, day off, leave and floater each have a shape with their color', () => {
  const html = read('roster.html');
  for (const rule of [
    '.short, button.short.unplaced { border-left: 6px solid var(--danger); }',
    '.who.short-chip { border: 2px dashed var(--danger);',
    '.change { border-left: 6px solid var(--warn); }',
    '.tag.warn { color: var(--warn-ink); background: var(--warn-tint); border-color: var(--warn);',
    '.who.absent, .card .who.absent { border: 2px solid var(--warn); }',
    '.chip.off { background: var(--paper); border-style: dashed;',
    '.chip.floater { border: 2px solid var(--ink2);',
  ]) assert.ok(html.includes(rule), `roster.html: ${rule}`);
  assert.ok(html.includes("personChip(p, p.name, 'off')") && html.includes("personChip(p, p.name, 'floater')"), 'day off and floater chips carry their kind');
});

// dark-mode (2026-12-05): one dark token set follows the device; print stays light.
test('style.css: a dark set of every color token, for screens only', () => {
  const css = readFileSync(join(PUBLIC, 'style.css'), 'utf8');
  const light = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
  const tokens = [...light.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]);
  assert.ok(tokens.length >= 17, `light tokens: ${tokens.join(' ')}`);
  const start = css.indexOf('@media screen and (prefers-color-scheme: dark)');
  assert.ok(start > 0, 'the dark block is screen only, so printing stays light');
  const dark = css.slice(start, css.indexOf('a:not([class])', start));
  assert.ok(dark.includes('color-scheme: dark'), 'dark form controls');
  for (const t of tokens) assert.ok(dark.includes(`${t}:`), `dark mode sets ${t}`);
});

test('pages and scripts draw no fixed colors outside print (dark mode needs the tokens)', () => {
  const files = [...pages, ...readdirSync(PUBLIC).filter((f) => f.endsWith('.js'))];
  for (const f of files) {
    const text = read(f).replace(/@media print \{[\s\S]*?\n    \}/g, '').replace(/<meta name="theme-color"[^>]*>/g, '');
    const hits = (text.match(/#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b(?![0-9A-Za-z-])|\b(?:color|background):\s*(?:white|black)\b/g) || [])
      .filter((h) => !/^#\d{3}$/.test(h) || /[a-f]/i.test(h));
    assert.deepStrictEqual(hits, [], `${f}: ${hits.join(', ')}`);
  }
});

(async () => {
  for (const { name, fn } of tests) {
    try { await fn(); passed++; console.log(`  ok  ${name}`); }
    catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

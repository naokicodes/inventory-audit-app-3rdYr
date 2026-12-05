// Roster screenshots for the looks pass and the mockup compare (ADR-138).
// Opens the roster on a running preview server as "Test Supervisor RA" and
// saves one full-page PNG per view and state, at 390px and at 1440px, into a
// folder OUTSIDE the repo. Prints, per picture, the sideways scroll and any
// console errors. Calls no Claude: a Cowork chat or the click-checker looks
// at the pictures. Seed first with scripts/seed-roster-demo.js.
//
//   node scripts/roster-shots.js --url http://localhost:3100 --out "%USERPROFILE%\Desktop\Naoki\AuditApp-Assets\exports\screens\roster"
//   add --scheme dark for the same pictures as a phone in dark mode sees them
//   (file names end -dark).
//
// Needs Playwright (the ui-checks step adds it to the repo; until then, once:
// `npm i --no-save playwright` and `npx playwright install chromium`).

const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const BASE = opt('url', 'http://localhost:3100').replace(/\/$/, '');
const SCHEME = opt('scheme', 'light') === 'dark' ? 'dark' : 'light';
const OUT = path.resolve(opt('out', path.join(require('os').homedir(), 'roster-screens')));
const REPO = path.resolve(__dirname, '..');
if (OUT === REPO || OUT.startsWith(REPO + path.sep)) {
  console.error('roster-shots refused: screenshots stay outside the repo (ADR-137). Pick another --out.');
  process.exit(1);
}

let playwright;
try { playwright = require('playwright'); } catch (e) {
  console.error('roster-shots: Playwright is not installed. Once: npm i --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

// Each state: a name and the clicks that reach it from the Roster page.
// The seed's week is next week, so every state starts with "next week".
const NEXT = { css: '#next-week' };
const STATES = [
  ['day-mon', [NEXT]],                                            // absent with a cover, leave, note
  ['day-wed', [NEXT, { css: '#days button:nth-child(3)' }]],      // a short row, red
  ['day-thu', [NEXT, { css: '#days button:nth-child(4)' }]],      // Fill's covers, amber
  ['sheet-absent', [NEXT, { role: 'Joy' }], true],                // the person sheet
  ['three-days', [NEXT, { css: '[data-view="3days"]' }]],
  ['week', [NEXT, { css: '[data-view="week"]' }]],
  ['people', [NEXT, { css: '[data-view="people"]' }]],
  ['next-week-steps', [NEXT, NEXT]],                              // the four steps, empty week
];
const WIDTHS = [['390', 390, 844], ['desktop', 1440, 900]];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await playwright.chromium.launch();
  let problems = 0;
  for (const [wName, w, h] of WIDTHS) {
    for (const [name, steps, viewportOnly] of STATES) {
      const context = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: SCHEME });
      const page = await context.newPage();
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(String(e)));
      const users = await (await page.request.get(`${BASE}/api/auth/users`)).json();
      const sup = users.find((u) => u.name === 'Test Supervisor RA');
      if (!sup) throw new Error('No Test Supervisor RA: run npm run seed:test and the roster seed first');
      await page.request.post(`${BASE}/api/auth/login`, { data: { user_id: sup.id } });
      await page.goto(`${BASE}/roster.html`);
      await page.waitForLoadState('networkidle');
      // Always open on the Day view.
      await page.locator('[data-view="day"]').click();
      await page.waitForLoadState('networkidle');
      for (const s of steps) {
        if (s.css) await page.locator(s.css).first().click();
        if (s.role) await page.getByRole('button', { name: new RegExp(`^${s.role}`) }).first().click();
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(300);
      }
      const file = path.join(OUT, `roster-${name}-${wName}${SCHEME === 'dark' ? '-dark' : ''}.png`);
      await page.screenshot({ path: file, fullPage: !viewportOnly });
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const bad = sideways > 0 || errors.length > 0;
      if (bad) problems++;
      console.log(`${bad ? 'CHECK' : 'ok   '} ${path.basename(file)}  sideways ${sideways}px  errors ${errors.length ? errors.join(' | ') : 'none'}`);
      await context.close();
    }
  }
  await browser.close();
  console.log(`${STATES.length * WIDTHS.length} pictures in ${OUT}; ${problems} to check.`);
  process.exit(problems ? 1 : 0);
})().catch((err) => { console.error(err.message); process.exit(1); });

// scripts/status-report.js (ADR-139): the report goes outside the repo, and an
// unreadable GitHub is named "unknown", never shown as empty.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'status-report.js');
let passed = 0, failed = 0;
const check = (name, ok) => { if (ok) passed++; else { failed++; console.log(`  FAIL ${name}`); } };
const run = (argv, env = {}) => spawnSync(process.execPath, [SCRIPT, ...argv], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, STATUS_REPORT_GH: 'gh-does-not-exist', ...env } });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'status-report-'));
try {
  let r = run(['--no-fetch', '--out', path.join(ROOT, 'status-test-out.md')]);
  check('refuses --out inside the repo', r.status === 1 && /outside the repo/.test(r.stderr));
  check('wrote nothing inside the repo', !fs.existsSync(path.join(ROOT, 'status-test-out.md')));

  r = run(['--no-fetch', '--out', path.join(ROOT, 'no-such-dir', 'x.md')]);
  check('refuses a new folder inside the repo', r.status === 1 && !fs.existsSync(path.join(ROOT, 'no-such-dir')));

  const link = path.join(tmp, 'into-repo');
  let linked = false;
  try { fs.symlinkSync(ROOT, link, 'junction'); linked = true; } catch (e) { /* no link rights: skip */ }
  if (linked) {
    r = run(['--no-fetch', '--out', path.join(link, 'status-test-out.md')]);
    check('refuses --out through a link into the repo', r.status === 1 && !fs.existsSync(path.join(ROOT, 'status-test-out.md')));
  }

  const out = path.join(tmp, 'sub', 'report.md');
  r = run(['--no-fetch', '--assets', tmp, '--inbox', tmp, '--out', out]);
  check('writes outside the repo', r.status === 0 && fs.existsSync(out));
  const text = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
  check('names unreadable GitHub data as unknown', /Could not read/.test(text) && /CI on main: unknown/.test(text));
  check('has a For Cowork section', /## For Cowork/.test(text));

  // An unanswered note is carried in full; an .answered note is not.
  fs.mkdirSync(path.join(tmp, 'exports'));
  fs.writeFileSync(path.join(tmp, 'exports', 'to-cowork-2026-01-01.md'), 'OPEN QUESTION TEXT');
  fs.writeFileSync(path.join(tmp, 'exports', 'to-cowork-2026-01-02.md'), 'DONE QUESTION TEXT');
  fs.writeFileSync(path.join(tmp, 'exports', 'to-cowork-2026-01-02.md.answered'), '');
  r = run(['--no-fetch', '--assets', tmp, '--inbox', tmp, '--out', out]);
  const text2 = fs.readFileSync(out, 'utf8');
  check('unanswered note carried in full', text2.includes('OPEN QUESTION TEXT'));
  check('answered note left out', !text2.includes('DONE QUESTION TEXT'));

  // A note rewritten after its marker counts as unanswered again, and says why.
  const stale = path.join(tmp, 'exports', 'to-cowork-2026-01-03-pr9.md');
  fs.writeFileSync(stale, 'REWRITTEN QUESTION TEXT');
  fs.writeFileSync(stale + '.answered', '');
  const past = new Date(Date.now() - 60000), now = new Date();
  fs.utimesSync(stale + '.answered', past, past);
  fs.utimesSync(stale, now, now);
  r = run(['--no-fetch', '--assets', tmp, '--inbox', tmp, '--out', out]);
  const text3 = fs.readFileSync(out, 'utf8');
  check('note newer than its marker is carried in full', text3.includes('REWRITTEN QUESTION TEXT'));
  check('note newer than its marker is flagged', text3.includes('to-cowork-2026-01-03-pr9.md (newer than its marker)'));
  check('note with a newer marker stays answered', !text3.includes('DONE QUESTION TEXT'));
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

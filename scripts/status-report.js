// Repo status report (ADR-139): where the repo stands, in one Markdown file, from
// real command output only. The same script runs on Naoki's laptop (/naoki-status,
// /naoki-qs when it stops for Cowork) and in a Cowork sandbox, so a Cowork chat
// never answers "where are we?" from a summary or from memory.
//
//   node scripts/status-report.js [--out <file>] [--assets <AuditApp-Assets folder>]
//                                 [--inbox <drop-ins folder>] [--no-fetch]
//
// Reads only: git (fetch is the one command that touches .git) and `gh api` with
// REST paths (GraphQL is not available everywhere, e.g. a Cowork sandbox). Writes
// only --out (refused inside the repo: the report can hold issue text and lives
// outside the public repo, like the screenshots). Calls no Claude.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const flag = name => args.includes(`--${name}`);
const REPO_DIR = path.resolve(__dirname, '..');
const HOME = require('os').homedir();
const ASSETS = opt('assets', path.join(HOME, 'Desktop', 'Naoki', 'AuditApp-Assets'));
const INBOX = opt('inbox', path.join(HOME, 'Desktop', 'Naoki', 'dropins'));
const OUT = opt('out');
if (OUT) {
  // Canonicalize through the nearest existing parent, so a link pointing into the repo is caught.
  let probe = path.resolve(OUT);
  const tail = [];
  while (!fs.existsSync(probe) && path.dirname(probe) !== probe) { tail.unshift(path.basename(probe)); probe = path.dirname(probe); }
  const out = path.join(fs.realpathSync(probe), ...tail);
  const repoReal = fs.realpathSync(REPO_DIR);
  const inside = p => { const r = path.relative(repoReal, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
  if (inside(out) || inside(path.resolve(OUT))) {
    console.error('status-report refused: the report goes outside the repo (ADR-139). Pick another --out.');
    process.exit(1);
  }
}

const run = (cmd, argv) => {
  try { return execFileSync(cmd, argv, { cwd: REPO_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).trim(); }
  catch (e) { return null; }
};
const git = (...a) => run('git', a);
const remote = git('remote', 'get-url', 'origin') || '';
const m = remote.match(/github\.com[/:]([^/]+)\/([^/.]+)/i);
const REPO = opt('repo', m ? `${m[1]}/${m[2]}` : 'naokicodes/inventory-audit-app-3rdYr');
const GH = process.env.STATUS_REPORT_GH || 'gh';
const api = (p) => { const s = run(GH, ['api', '-H', 'Accept: application/vnd.github+json', `repos/${REPO}/${p}`]); try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };
// List endpoints: every page, up to maxPages; null if the first page cannot be read, `partial` if a later one failed.
const apiAll = (p, maxPages = 10) => {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const got = api(`${p}${p.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    if (!Array.isArray(got)) { if (page === 1) return null; all.partial = true; return all; }
    all.push(...got);
    if (got.length < 100) return all;
  }
  all.partial = true;
  return all;
};

const lines = [];
const say = (...l) => lines.push(...l);
const day = iso => (iso || '').slice(0, 10);
const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
const quote = s => String(s || '').trim() || '(empty)';
const now = new Date();
const stamp = `${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const missing = [];

let fetchFailed = false;
if (!flag('no-fetch')) fetchFailed = run('git', ['fetch', '--quiet', '--tags', '--prune', 'origin']) === null;
if (fetchFailed) missing.push('a fresh git fetch (origin/main and tags below may be out of date)');
const mainSha = git('rev-parse', '--short', 'origin/main') || '?';
say(`# Repo status - ${stamp}, origin/main at ${mainSha}`,
  'Made by `node scripts/status-report.js` (ADR-139): every line below is command output from this run.', '');

// --- Main ---
say('## Main');
const run0 = api('actions/runs?branch=main&per_page=1');
const ci = run0 && run0.workflow_runs && run0.workflow_runs[0];
say(`- origin/main: ${git('log', '-1', '--format=%h %s', 'origin/main') || '?'}`);
say(`- CI on main: ${ci ? `${ci.status === 'completed' ? ci.conclusion : ci.status} (${ci.name}, ${ci.head_sha.slice(0, 7)}, ${day(ci.created_at)})` : (missing.push('CI on main'), 'unknown')}`);
const tags = (git('tag', '--sort=-creatordate') || '').split('\n').filter(Boolean);
const beta = tags.find(t => /^beta-/.test(t));
if (beta) {
  say(`- Newest beta tag: ${beta} (${git('log', '-1', '--format=%cs', beta)}), ${git('rev-list', '--count', `${beta}..origin/main`)} commits on main since; before it: ${tags.filter(t => t !== beta).slice(0, 2).join(', ') || 'none'}`);
} else say('- Newest beta tag: none');
const status = git('status', '-sb');
if (status) {
  const [head, ...rest] = status.split('\n');
  const changed = rest.map(l => l.slice(3)).filter(f => !f.startsWith('graphify-out/'));
  say(`- This folder: ${head.replace(/^## /, '')}; changed outside graphify-out: ${changed.length ? changed.join(', ') : 'none'}`);
}
say('- Last commits on main:', ...(git('log', '--oneline', '-10', 'origin/main') || '').split('\n').map(l => `  - ${l}`), '');

// --- Open PRs ---
const prs = apiAll('pulls?state=open') || (missing.push('open PRs'), []);
if (prs.partial) missing.push('some open PRs (too many pages)');
say(`## Open PRs (${prs.length})`);
const prDetail = new Map();
for (const pr of prs.sort((a, b) => a.number - b.number)) {
  const full = api(`pulls/${pr.number}`) || pr;
  const checks = api(`commits/${pr.head.sha}/check-runs?per_page=100`);
  const runs = (checks && checks.check_runs) || [];
  const failing = runs.filter(r => r.status === 'completed' && !['success', 'neutral', 'skipped'].includes(r.conclusion)).map(r => r.name);
  const ciText = !checks ? 'unknown' : runs.length === 0 ? 'no checks' : failing.length ? `red (${failing.join(', ')})`
    : runs.some(r => r.status !== 'completed') ? 'running' : 'green';
  const reviewsRaw = apiAll(`pulls/${pr.number}/reviews`);
  const commentsRaw = apiAll(`issues/${pr.number}/comments`);
  const filesRaw = apiAll(`pulls/${pr.number}/files`);
  const unknownParts = [!reviewsRaw && 'reviews', !commentsRaw && 'comments', !filesRaw && 'files'].filter(Boolean);
  if (unknownParts.length) missing.push(`PR #${pr.number} ${unknownParts.join(', ')}`);
  const reviews = reviewsRaw || [];
  const lastReview = reviews.filter(r => r.state !== 'COMMENTED').pop();
  const comments = commentsRaw || [];
  const files = filesRaw || [];
  prDetail.set(pr.number, { pr: full, comments, files });
  const base = pr.base.ref === 'main' ? '' : ` · base ${pr.base.ref}`;
  say(`- #${pr.number} ${pr.title} · ${pr.head.ref} @ ${pr.head.sha.slice(0, 7)}${base}${pr.draft ? ' · DRAFT' : ''}`,
    `  CI ${ciText} · review ${!reviewsRaw ? 'unknown' : lastReview ? lastReview.state.toLowerCase() : 'none'} · mergeable ${full.mergeable_state || 'unknown'} · ${filesRaw ? `${files.length} files: ${files.map(f => f.filename).join(', ')}` : 'files unknown'}${commentsRaw ? '' : ' · comments unknown'}`);
}
if (!prs.length) say('- none');
say('');

// --- Merged in the last 7 days ---
const closed = apiAll('pulls?state=closed&sort=updated&direction=desc', 3) || (missing.push('merged PRs'), []);
if (closed.partial) missing.push('some merged PRs (more than 300 recently closed)');
const week = closed.filter(p => p.merged_at && now - new Date(p.merged_at) < 7 * 864e5).sort((a, b) => b.number - a.number);
say(`## Merged in the last 7 days (${week.length})`, ...(week.length ? week.map(p => `- #${p.number} ${p.title} (${day(p.merged_at)})`) : ['- none']), '');

// --- Issues ---
const issues = (apiAll('issues?state=open') || (missing.push('issues'), [])).filter(i => !i.pull_request);
const architect = issues.filter(i => i.labels.some(l => l.name === 'needs-architect') || /\[needs-architect\]/i.test(i.title));
say(`## Issues (${issues.length} open, needs-architect ${architect.length})`,
  ...(issues.length ? issues.map(i => `- #${i.number} ${i.title}${i.labels.length ? ` [${i.labels.map(l => l.name).join(', ')}]` : ''}`) : ['- none']), '');

// --- Steps: the queue's open steps in order, with their PR ---
say('## Queue (dispatch-queue.md, steps not closed, in order)');
const queue = git('show', 'origin/main:docs/dispatch-queue.md') || '';
const qLines = queue.split('\n');
const open = [];
qLines.forEach((l, i) => {
  const h = l.match(/^### (?:[0-9a-z]+\. )?Step ([a-z0-9-]+) - (.*?)\s*(\[[^\]]*\])?\s*$/i);
  if (!h) return;
  const body = qLines.slice(i + 1, i + 4).join(' ');
  if (/\*\*CLOSED/.test(body) || /CLOSED/.test(h[3] || '')) return;
  open.push({ id: h[1], title: h[2], tag: h[3] || '' });
});
const prFor = id => prs.find(p => p.title.includes(`(${id})`) || p.head.ref.endsWith(`/${id}`));
for (const s of open.slice(0, 25)) {
  const pr = prFor(s.id);
  say(`- ${s.id}: ${s.title} ${s.tag}${pr ? ` · PR #${pr.number}` : ''}`);
}
if (open.length > 25) say(`- and ${open.length - 25} more`);
const adr = (git('ls-tree', '--name-only', 'origin/main', 'docs/decisions/') || '').split('\n').map(f => (f.match(/ADR-(\d+)/) || [])[1]).filter(Boolean).map(Number);
say(`- Newest ADR: ${adr.length ? `ADR-${Math.max(...adr)}` : 'unknown'}`, '');

// --- Inbox and notes (only where the laptop folders are reachable) ---
say('## Inbox and notes');
const ls = (dir, re) => { try { return fs.readdirSync(dir).filter(f => re.test(f)).sort(); } catch (e) { return null; } };
const waiting = ls(INBOX, /\.py$/);
const failed = ls(path.join(INBOX, 'failed'), /\.py$/);
say(`- Drop-ins waiting: ${waiting === null ? 'not reachable from here' : waiting.join(', ') || 'none'} · failed/: ${failed === null ? '-' : failed.join(', ') || 'none'}`);
const exportsDir = path.join(ASSETS, 'exports');
const notes = ls(exportsDir, /^to-cowork-.*\.md$/);
// A note is unanswered with no .answered marker, or when the note is newer than its marker
// (it was rewritten after the answer, so the old marker belongs to an older question).
const mtime = f => { try { return fs.statSync(path.join(exportsDir, f)).mtimeMs; } catch (e) { return null; } };
const noteState = n => {
  const marker = `${n}.answered`;
  const mine = mtime(n);
  if (mine === null) return null; // the note vanished after the listing
  const theirs = mtime(marker);
  if (theirs === null) return 'no marker';
  return mine > theirs ? 'newer than its marker' : null;
};
const unansweredNotes = notes === null ? null : notes.map(n => ({ n, state: noteState(n) })).filter(x => x.state);
const unanswered = unansweredNotes && unansweredNotes.map(x => x.n);
const unansweredLabel = unansweredNotes === null ? 'not reachable from here'
  : unansweredNotes.map(x => x.state === 'newer than its marker' ? `${x.n} (newer than its marker)` : x.n).join(', ') || 'none';
say(`- Code -> Cowork notes unanswered: ${unansweredLabel}`, '');

// --- For Cowork: everything that waits on a decision, in full ---
say('## For Cowork');
const waits = [];
for (const i of architect) {
  const comments = apiAll(`issues/${i.number}/comments`) || (missing.push(`issue #${i.number} comments`), []);
  waits.push(`### Issue #${i.number} - ${i.title}`, '', quote(i.body), '',
    ...comments.flatMap(c => [`**${c.user.login}, ${day(c.created_at)}:**`, '', quote(c.body), '']));
}
for (const [n, { pr, comments }] of prDetail) {
  const named = architect.some(i => new RegExp(`#${i.number}\\b`).test(`${pr.body || ''} ${comments.map(c => c.body).join(' ')}`));
  const parked = comments.filter(c => /parked|needs-architect|waiting on cowork|not in this step|contradicts/i.test(c.body || ''));
  if (!named && !parked.length) continue;
  waits.push(`### PR #${n} - ${pr.title}`, '', '**Body:**', '', quote(pr.body), '',
    ...parked.flatMap(c => [`**${c.user.login}, ${day(c.created_at)}:**`, '', quote(c.body), '']));
}
for (const n of unanswered || []) {
  waits.push(`### Note ${n}`, '', quote(fs.readFileSync(path.join(exportsDir, n), 'utf8')), '');
}
say(...(waits.length ? waits : ['Nothing waiting.']));
if (missing.length) say('', `**Could not read:** ${missing.join(', ')} (is \`gh\` logged in?). Those parts are unknown, not empty.`);

const text = lines.join('\n') + '\n';
if (OUT) {
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, text);
  console.log(`status-report: ${path.resolve(OUT)} · open PRs ${prs.length} · needs-architect ${architect.length} · For Cowork ${waits.length ? 'items waiting' : 'nothing'}`);
} else process.stdout.write(text);

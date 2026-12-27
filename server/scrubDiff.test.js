// scripts/scrub-diff.js (step dev-guards, ADR-150): private words are found in a
// branch's added lines and never printed. Runs in a temporary git repo with a
// made-up word list; the real list stays off the repo and is never read here.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'scrub-diff.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scrub-diff-'));
const repo = path.join(tmp, 'repo');
const list = path.join(tmp, 'terms.txt');
fs.mkdirSync(repo);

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

const git = (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
};
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
// A new branch from base with these files, committed.
let branches = 0;
const branch = files => {
  git('checkout', '-q', '-b', `b${++branches}`, 'base');
  for (const [file, text] of Object.entries(files)) write(file, text);
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'change');
};
const scrub = (args = ['base'], env = {}) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PRIVATE_TERMS_FILE: list, ...env } });
  return { code: r.status, out: r.stdout };
};
const PASS = { code: 0, out: 'PRIVATE WORDS: PASS\n' };
const fail = (...places) => ({ code: 1, out: places.map(p => `PRIVATE WORDS: FAIL ${p}\n`).join('') });

console.log('Scrub Diff Tests (step dev-guards)\n');

git('init', '-q');
git('checkout', '-q', '-b', 'base');
write('old.md', 'one\nZorbo was here before\nthree\nfour\n');
git('add', '-A');
git('commit', '-q', '-m', 'base');
fs.writeFileSync(list, '# made-up words\n\nZorbo\nPlim Plam\n  quux-fish  \nPe\u00f1a\n');

test('a hit prints the file and the new line number, exit 1, never the word or the line', () => {
  branch({ 'old.md': 'one\nZorbo was here before\nthree\nask ZORBO about it\nfour\n', 'docs/new.md': 'a\nb\nthe Plim   plam place\nPena, no; PE\u00d1A, yes\n' });
  const r = scrub();
  assert.deepStrictEqual(r, fail('docs/new.md:3', 'docs/new.md:4', 'old.md:4'));
  assert.ok(!/zorbo|plim|pe\u00f1a|ask|place|terms/i.test(r.out));
});

test('a word inside a longer word, an old line and a removed line do not hit', () => {
  branch({ 'old.md': 'one\nthree\nfour\nZorbos zorbo-like un-Zorbo Zorbo\'s \u00f1Zorbo Zorbo7 quux fish\n' });
  assert.deepStrictEqual(scrub(), PASS);
});

test('a word beside a full stop, a quote or an underscore still hits', () => {
  branch({ 'a.js': "x('zorbo');\n// Zorbo.\nconst zorbo_id = 1;\n(quux-fish)\n" });
  assert.deepStrictEqual(scrub(), fail('a.js:1', 'a.js:2', 'a.js:3', 'a.js:4'));
});

test('line numbers hold across hunks, an added line that looks like a header, and a name with spaces', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  git('checkout', '-q', 'base');
  write('long name.txt', `${lines.join('\n')}\n`);
  git('add', '-A');
  git('commit', '-q', '-m', 'long');
  lines[4] = '++ b/zorbo.txt';
  lines[5] = '@@ -1 +1 @@';
  lines.splice(9, 2);
  lines[30] = 'Zorbo';
  branch({ 'long name.txt': `${lines.join('\n')}\n` });
  assert.deepStrictEqual(scrub(), fail('long name.txt:5', 'long name.txt:31'));
});

test('only what this branch adds counts, not what main got since', () => {
  branch({ 'b.md': 'fine\n' });
  const mine = `b${branches}`;
  git('checkout', '-q', 'base');
  write('main.md', 'Zorbo\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'main moves on');
  git('checkout', '-q', mine);
  assert.deepStrictEqual(scrub(), PASS);
});

test('no list, an empty list and a git that fails: SKIPPED with the reason, exit 2', () => {
  branch({ 'c.md': 'Zorbo\n' });
  assert.deepStrictEqual(scrub(['base'], { PRIVATE_TERMS_FILE: path.join(tmp, 'nothing.txt') }), { code: 2, out: 'PRIVATE WORDS: SKIPPED (no word list)\n' });
  const empty = path.join(tmp, 'empty.txt');
  fs.writeFileSync(empty, '# nothing yet\r\n\r\n   \r\n');
  assert.deepStrictEqual(scrub(['base'], { PRIVATE_TERMS_FILE: empty }), { code: 2, out: 'PRIVATE WORDS: SKIPPED (the word list is empty)\n' });
  const r = scrub(['zorbo-branch']);
  assert.strictEqual(r.code, 2);
  assert.match(r.out, /^PRIVATE WORDS: SKIPPED \(git failed: exit \d+\)\n$/);
  assert.strictEqual(scrub([]).code, 2, 'the default base, origin/main, does not exist in this repo');
});

test('a list saved by Notepad, as UTF-8 with a mark or as UTF-16, still works', () => {
  for (const [name, bytes] of [
    ['utf8', Buffer.from('\uFEFFZorbo\r\n', 'utf8')],
    ['utf16', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Zorbo\r\n', 'utf16le')])],
  ]) {
    const file = path.join(tmp, `${name}.txt`);
    fs.writeFileSync(file, bytes);
    assert.deepStrictEqual(scrub(['base'], { PRIVATE_TERMS_FILE: file }), fail('c.md:1'), name);
  }
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

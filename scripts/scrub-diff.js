// Private words never reach this public repo (ADR-150, step dev-guards).
//
//   node scripts/scrub-diff.js [<base>]     (default origin/main)
//
// Checks the lines this branch adds since <base> against a word list kept off
// the repo: PRIVATE_TERMS_FILE, else private-terms.txt in AuditApp-Assets\people
// on the Desktop. One word or phrase a line; blank and # lines are skipped.
//
// Prints only, and nothing else:
//   PRIVATE WORDS: PASS                      exit 0
//   PRIVATE WORDS: FAIL <file>:<line>        exit 1, one a line that holds one
//   PRIVATE WORDS: SKIPPED (<reason>)        exit 2, nothing was checked
// Never a word, a line's text or the list: this output goes into a transcript.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIST = process.env.PRIVATE_TERMS_FILE
  || path.join(os.homedir(), 'Desktop', 'Naoki', 'AuditApp-Assets', 'people', 'private-terms.txt');

function finish(code, ...lines) {
  fs.writeSync(1, lines.map(l => `PRIVATE WORDS: ${l}\n`).join(''));
  process.exit(code);
}

// One spelling for what looks the same: composed letters, straight apostrophes.
const plain = s => s.normalize('NFC').replace(/[\u2018\u2019]/g, "'");

// The list's words, or null when there is no list. Notepad may save it as UTF-16.
function readTerms() {
  let raw;
  try {
    raw = fs.readFileSync(LIST);
  } catch {
    return null;
  }
  const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8');
  return plain(text.replace(/^\uFEFF/, '')).split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
}

// Whole words, any capitals; letters and digits belong to a word, and so do the
// - and ' that join them (a name's 's), not the quote marks around one ('name').
// A phrase's spaces match any run of spaces.
function matcher(terms) {
  const escaped = terms.map(t => t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+'));
  const letter = '[\\p{L}\\p{M}\\p{N}]';
  return new RegExp(`(?<!${letter}['-]?)(?:${escaped.join('|')})(?!['-]?${letter})`, 'iu');
}

// Every added line of a -U0 diff: { file, line, text }. The hunk's own counts
// say where it ends, so an added line that looks like a header is still a line.
function* addedLines(diff) {
  let file = null;
  let line = 0;
  let removed = 0;
  let added = 0;
  for (const text of diff.split('\n')) {
    if (removed > 0 && text.startsWith('-')) removed--;
    else if (added > 0 && text.startsWith('+')) {
      added--;
      yield { file, line: line++, text: text.slice(1) };
    } else if (text.startsWith('+++ ')) file = text.slice(4).replace(/\t$/, '').replace(/^"(.*)"$/, '$1').replace(/^b\//, '');
    else {
      const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
      if (hunk) [removed, line, added] = [Number(hunk[1] ?? 1), Number(hunk[2]), Number(hunk[3] ?? 1)];
    }
  }
}

const terms = readTerms();
if (terms === null) finish(2, 'SKIPPED (no word list)');
if (terms.length === 0) finish(2, 'SKIPPED (the word list is empty)');

const base = process.argv[2] || 'origin/main';
const git = spawnSync('git', ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-textconv',
  '--src-prefix=a/', '--dst-prefix=b/', '-U0', `${base}...HEAD`, '--'], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
if (git.error || git.status !== 0) {
  // git's own words may repeat what was typed: only its code goes out.
  finish(2, `SKIPPED (git failed: ${git.error ? git.error.code : `exit ${git.status}`})`);
}

const holds = matcher(terms);
const hits = [...addedLines(git.stdout)].filter(l => holds.test(plain(l.text)));
if (hits.length) finish(1, ...hits.map(h => `FAIL ${h.file}:${h.line}`));
finish(0, 'PASS');

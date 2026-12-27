// PreToolUse guard: Claude never opens or prints .env (ADR-150, step
// dev-guards). It holds the Loyverse tokens, the admin password and the cookie
// secret, and whatever a tool prints stays in the transcript.
//
// Same shape as guard-db.js: Claude Code passes the tool call as JSON on stdin;
// exit 2 blocks the call and returns stderr to the model, exit 0 allows it.
//
// A protected name is .env, or .env. followed by anything, in any capitals,
// except exactly .env.example.
//
// It stops accidents, not a determined bypass: a name built at run time, or a
// whole-folder read by a command not listed here, is not caught. The rule in
// scripts/CLAUDE.md (never print anything from .env) covers those.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MESSAGE = 'Blocked: .env holds the tokens and the passwords and never goes into a transcript. '
  + 'Use .env.example, or ask Naoki to check the value himself.\n';

function block() {
  fs.writeSync(2, MESSAGE);
  process.exit(2);
}

// ---------- The name ----------

// Windows opens .env for ".env.", ".env " and ".env::$DATA" too.
function isProtected(file) {
  const base = String(file).split(/[\\/]/).pop().replace(/:.*$/, '').replace(/[. ]+$/, '').toLowerCase();
  return base !== '.env.example' && /^\.env(\..*)?$/.test(base);
}

// A glob's last part as a test for a file name.
function globTest(base) {
  const pattern = base.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^');
  try {
    return new RegExp(`^${pattern}$`, 'i');
  } catch {
    return /^\b$/; // an open bracket: not a glob, matches nothing
  }
}

// Does this glob name .env (.env*, *env*, .[e]nv)? Braces and commas give several
// names. A glob for any file at all (*, *.*) names none.
const FAMILY = ['.env', '.env.local'];
const ANY_FILE = /^(\*\*[\\/])*[*?]+(\.[*?]+)?$/;
function globHits(glob) {
  return String(glob).split(/[{},\s]+/).some(part => {
    if (part === '' || part.startsWith('!')) return false; // "!.env*" leaves it out
    const base = part.split(/[\\/]/).pop();
    if (!/[*?[]/.test(base)) return isProtected(base);
    if (ANY_FILE.test(base)) return false;
    return /^[*?]*\.env($|[.*?[])/i.test(base) || FAMILY.some(name => globTest(base).test(name));
  });
}

// .env as a word anywhere in a command: 'x/.env', ".env", HEAD:.env, .env*. Not
// process.env (also as a search writes it, process\.env), foo.env, .envrc or
// envFile.js.
function namesIt(command) {
  const words = command.replace(/\b(process|meta)\\+\.env\b/gi, '$1').matchAll(/(?:^|[^\w.\-?)\]}])(\.env(?:\.[^\s"'`;|&<>(){}[\],:$\\/]*)?)(?![\w-])/gi);
  return [...words].some(m => isProtected(m[1]));
}

// ---------- Reading the whole repo ----------

// The simple commands of a shell line: [{ words, piped }]. Quotes group a word,
// a backslash stays (Windows paths), redirections are left out. Good enough for
// a guard, not a shell.
function simpleCommands(text) {
  const line = text.replace(/\\\r?\n/g, ' ').replace(/\$\(\s*pwd\s*\)|`\s*pwd\s*`/gi, '$$PWD')
    .replace(/\$\(\s*git rev-parse --show-toplevel\s*\)/g, '$$CLAUDE_PROJECT_DIR');
  const commands = [];
  let words = [];
  let word = null;
  let plain = true; // no quotes: ">out" is a redirection, "<x>" in quotes a word
  let piped = false;
  let intoFile = false; // the word after a lone > or <
  const endWord = () => {
    if (word === null) return;
    const redirects = plain && /^\d*(>>?|<)/.test(word);
    if (!redirects && !intoFile) words.push(word);
    intoFile = redirects && /[<>]$/.test(word);
    word = null;
    plain = true;
  };
  const endCommand = nextPiped => {
    endWord();
    intoFile = false;
    if (words.length) commands.push({ words, piped });
    words = [];
    piped = nextPiped;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"' || c === "'") {
      const from = i + 1;
      for (i++; i < line.length && line[i] !== c; i++) if (c === '"' && line[i] === '\\') i++;
      word = (word ?? '') + line.slice(from, i);
      plain = false;
    } else if (/[|&;()`\n]/.test(c)) {
      const twice = /[|&;]/.test(c) && line[i + 1] === c;
      endCommand(c === '|' && !twice);
      if (twice) i++;
    } else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endCommand(false);
  return commands;
}

const WINDOWS = process.platform === 'win32';
function resolveFrom(cwd, target) {
  let p = target.replace(/^\$\{?PWD\}?(?=$|[\\/])/i, '.').replace(/^\$\{?CLAUDE_PROJECT_DIR\}?(?=$|[\\/])/, ROOT)
    .replace(/^~(?=$|[\\/])/, os.homedir());
  if (WINDOWS) p = p.replace(/^\/([a-z])(?=\/|$)/i, '$1:/'); // Git Bash's /c/Users
  return path.resolve(cwd, p);
}

// Does this path, seen from cwd, hold the repo's root folder?
function holdsRoot(target, cwd) {
  const fold = p => `${WINDOWS ? p.toLowerCase() : p}${path.sep}`.replace(/[\\/]+$/, path.sep);
  return fold(ROOT).startsWith(fold(resolveFrom(cwd, target)));
}

// Does a file filter (*.js, *.*, .env*) let .env through?
const filterTakesEnv = filter => ANY_FILE.test(filter) || globHits(filter);

// A path that may end in a filter, as findstr and PowerShell take them: src\*.js.
function specTakesRoot(spec, cwd) {
  const cut = Math.max(spec.lastIndexOf('/'), spec.lastIndexOf('\\')) + 1;
  if (!/[*?[]/.test(spec.slice(cut))) return holdsRoot(spec, cwd);
  return filterTakesEnv(spec.slice(cut)) && holdsRoot(spec.slice(0, cut) || '.', cwd);
}

// The values of an option: --name=value, --name value, or PowerShell's -Name a,b.
function optionValues(args, names) {
  const values = [];
  args.forEach((arg, i) => {
    const name = arg.split(/[=:]/)[0];
    if (!names.includes(name.toLowerCase())) return;
    values.push(...(arg.length > name.length ? arg.slice(name.length + 1) : args[i + 1] ?? '').split(','));
  });
  return values.filter(Boolean);
}
// The whole family left out by name (.env*, not .env alone: .env.local stays), or
// only other kinds of file asked for.
function leavesEnvOut(args, exclude, include) {
  const only = optionValues(args, include);
  const out = optionValues(args, exclude);
  return FAMILY.every(name => out.some(glob => globTest(glob).test(name))) || (only.length > 0 && !only.some(filterTakesEnv));
}

const LONG_WITH_VALUE = /^--(regexp|file|include|exclude|exclude-dir|exclude-from|max-count|context|after-context|before-context|directories)$/;
function grepReadsRoot(args, cwd, { recursive = false, pathsPiped = false } = {}) {
  let patternGiven = false;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { rest.push(...args.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      if (/^--(dereference-)?recursive$/.test(a) || /^--directories[= ]recurse$/.test(a.includes('=') ? a : `${a} ${args[i + 1]}`)) recursive = true;
      if (/^--(regexp|file)(=|$)/.test(a)) patternGiven = true;
      if (LONG_WITH_VALUE.test(a)) i++;
    } else if (/^-./.test(a)) {
      const [, flags, taker, value] = /^-([^efmABCDd]*)([efmABCDd]?)(.*)$/.exec(a); // -rne PATTERN, -A3
      if (/r/i.test(flags) || (taker === 'd' && (value || args[i + 1]) === 'recurse')) recursive = true;
      if (/[ef]/.test(taker)) patternGiven = true;
      if (taker && !value) i++;
    } else rest.push(a);
  }
  if (!recursive || leavesEnvOut(args, ['--exclude'], ['--include'])) return false;
  const paths = patternGiven ? rest : rest.slice(1);
  if (!paths.length && !pathsPiped) paths.push('.');
  return paths.some(p => holdsRoot(p, cwd));
}

// findstr has no way to leave a file out: only a filter without .env passes.
function findstrReadsRoot(args, cwd) {
  const flags = args.filter(a => /^\/{1,2}[a-z]/i.test(a));
  if (!flags.some(f => /^[^:]*s/i.test(f))) return false;
  const rest = args.filter(a => !flags.includes(a));
  const patternGiven = flags.some(f => /^\/{1,2}[cg]:/i.test(f));
  return (patternGiven ? rest : rest.slice(1)).some(spec => specTakesRoot(spec, cwd));
}

// PowerShell: Select-String ... -Recurse, or a listing with -Recurse piped into
// something that prints what is in the files.
const PS_LIST = ['get-childitem', 'gci', 'ls', 'dir'];
const PS_SEARCH = ['select-string', 'sls'];
const PS_PRINT = ['get-content', 'gc', 'cat', 'type', ...PS_SEARCH];
const PS_RECURSE = /^-(r|re|rec\w*)$/i; // PowerShell takes the short forms
const PS_SWITCH = /^-(r|re|rec\w*|s|file|directory|force|hidden|name)$/i;
function powershellReadsRoot(name, args, pipedInto, cwd) {
  const deep = args.some(a => PS_RECURSE.test(a) || (PS_LIST.includes(name) && /^-s$/i.test(a))); // -s: a listing's own short form
  if (!deep) return false;
  const prints = pipedInto.some(c => c.words.some(w => PS_PRINT.includes(w.toLowerCase())));
  if (!PS_SEARCH.includes(name) && !(PS_LIST.includes(name) && prints)) return false;
  if (leavesEnvOut(args, ['-exclude'], ['-include', '-filter'])) return false;
  const paths = optionValues(args, ['-path', '-literalpath']);
  if (!paths.length && PS_LIST.includes(name)) {
    paths.push(...args.filter((a, i) => !a.startsWith('-') && (i === 0 || !args[i - 1].startsWith('-') || PS_SWITCH.test(args[i - 1]))));
  }
  return (paths.length ? paths : ['.']).some(p => specTakesRoot(p, cwd));
}

const SHELLS = ['powershell', 'pwsh', 'cmd', 'bash', 'sh', 'zsh'];
const GREPS = ['grep', 'egrep', 'fgrep', 'rgrep'];
const commandName = word => word.split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase();
function readsWholeRepo(line, from, inPowershell = false) {
  const known = [...SHELLS, ...GREPS, 'cd', 'findstr', ...PS_SEARCH, ...PS_LIST.filter(n => inPowershell || !['ls', 'dir'].includes(n))];
  const commands = simpleCommands(line);
  let cwd = from;
  return commands.some(({ words }, i) => {
    // The first one this guard knows, whatever stands before it: VAR=x, time,
    // sudo, xargs, then, {, !. git grep reads tracked files only.
    const at = words.findIndex(w => known.includes(commandName(w)));
    if (at === -1 || words.slice(0, at).some(w => commandName(w) === 'git')) return false;
    const name = commandName(words[at]);
    const args = words.slice(at + 1);
    if (name === 'cd') {
      if (args.length) cwd = resolveFrom(cwd, args[args.length - 1]);
      return false;
    }
    if (SHELLS.includes(name)) { // bash -c "...", powershell -Command "..."
      const option = args.findIndex(a => /^(-[a-z]*c|-command|\/{1,2}c)$/i.test(a));
      const inner = option === -1 ? args.filter(a => /\s/.test(a)).join('\n') : args.slice(option + 1).join(' ');
      return readsWholeRepo(inner, cwd, ['powershell', 'pwsh'].includes(name));
    }
    if (GREPS.includes(name)) return grepReadsRoot(args, cwd, { recursive: name === 'rgrep', pathsPiped: words.slice(0, at).includes('xargs') });
    if (name === 'findstr') return findstrReadsRoot(args, cwd);
    const next = commands.findIndex((c, j) => j > i && !c.piped);
    return powershellReadsRoot(name, args, commands.slice(i + 1, next === -1 ? undefined : next), cwd);
  });
}

// ---------- The call ----------

function main() {
  let call;
  try {
    call = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    process.exit(0); // Never block on a parse failure, as guard-db.js.
  }
  const tool = (call && call.tool_name) || '';
  const input = (call && call.tool_input) || {};
  if (['Read', 'Edit', 'Write', 'NotebookEdit'].includes(tool) && isProtected(input.file_path || input.notebook_path || '')) block();
  if (tool === 'Grep') {
    const glob = String(input.glob || '');
    if (isProtected(input.path || '') || globHits(glob)) block();
    // Grep skips .env because git ignores it, but a glob for any file brings it back.
    if (ANY_FILE.test(glob) && holdsRoot(String(input.path || '.'), call.cwd || ROOT)) block();
  }
  if (tool === 'Bash') {
    // Leaving .env out by name (--exclude=.env*, -Exclude .env*) is not reading it.
    // "--exclude .env*" without quotes is: the shell puts the files' names there.
    const command = String(input.command || '');
    const spoken = command.replace(/(--exclude=|--exclude\s+(?=["'])|(?<!-)-Exclude\s+)([^\s;|&<>()]+)/gi,
      (all, option, list) => option + list.replace(/\.env\*?(?=$|["',])/gi, ''));
    if (namesIt(spoken) || readsWholeRepo(command, call.cwd || ROOT)) block();
  }
  process.exit(0);
}

main();

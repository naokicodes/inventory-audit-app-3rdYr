// scripts/guard-env.js (step dev-guards, ADR-150): the hook that keeps Claude
// from opening or printing .env. Each case is one tool call as Claude Code sends
// it: JSON on stdin; exit 2 with the message blocks it, exit 0 allows it. No file
// is opened here: the hook only reads the call.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'guard-env.js');
const MESSAGE = 'Blocked: .env holds the tokens and the passwords and never goes into a transcript. '
  + 'Use .env.example, or ask Naoki to check the value himself.\n';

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

const run = input => spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', input });
const call = (tool_name, tool_input, cwd = ROOT) => run(JSON.stringify({ tool_name, tool_input, cwd }));
const blocked = (r, what) => {
  assert.strictEqual(r.status, 2, `should be blocked: ${what}`);
  assert.strictEqual(r.stderr, MESSAGE, what);
  assert.strictEqual(r.stdout, '', what);
};
const allowed = (r, what) => {
  assert.strictEqual(r.status, 0, `should be allowed: ${what} ${r.stderr}`);
  assert.strictEqual(r.stderr, '', what);
};
const bashBlocked = (commands, cwd) => { for (const c of commands) blocked(call('Bash', { command: c }, cwd), c); };
const bashAllowed = (commands, cwd) => { for (const c of commands) allowed(call('Bash', { command: c }, cwd), c); };

console.log('Guard .env Tests (step dev-guards)\n');

const SECRET = ['.env', 'C:\\x\\.env', '/home/x/repo/.env', '.ENV', '.env.local', '.ENV.LOCAL', '.env.example.bak', '.env.'];
const OPEN = ['.env.example', 'C:\\x\\.env.example', 'server/envFile.js', '.envrc', 'docs/env.md', 'server/prod.env.js'];

test('Read, Edit, Write and NotebookEdit of .env, in any folder, spelling or variant: blocked', () => {
  for (const file of SECRET) {
    for (const tool of ['Read', 'Edit', 'Write']) blocked(call(tool, { file_path: file }), `${tool} ${file}`);
    blocked(call('NotebookEdit', { notebook_path: file }), `NotebookEdit ${file}`);
  }
});

test('Read, Edit and Write of .env.example and files that only look like it: allowed', () => {
  for (const file of OPEN) for (const tool of ['Read', 'Edit', 'Write']) allowed(call(tool, { file_path: file }), `${tool} ${file}`);
});

test('Grep: a path or a glob that names .env is blocked, others are not', () => {
  for (const input of [{ path: '.env' }, { path: 'C:\\x\\.env' }, { glob: '.env*' }, { glob: '**/.env' }, { glob: '*.env' }, { glob: '{.env,*.js}' }, { glob: '.env.*' },
    { glob: '*env*' }, { glob: '.e*' }, { glob: '.[e]nv' }, { glob: '?env' }, { glob: '.*' },
    { glob: '*' }, { glob: '**/*' }, { glob: '*.*', path: ROOT }]) {
    blocked(call('Grep', { pattern: 'TOKEN', ...input }), JSON.stringify(input));
  }
  for (const input of [{}, { path: 'server' }, { path: '.env.example' }, { glob: '*.js' }, { glob: '.env.example' }, { glob: '!.env*' }, { glob: '.environment/*.js' },
    { glob: '*.{js,html}' }, { glob: 'server/**/*.test.js' }, { glob: '[a.js' }, { glob: '*', path: 'server' }, { glob: 'server/**/*' }]) {
    allowed(call('Grep', { pattern: 'process\\.env', ...input }), JSON.stringify(input));
  }
});

test('Bash: a command that names .env is blocked, whatever the verb', () => {
  bashBlocked([
    'cat .env', 'Get-Content .env', 'type .env', 'more .ENV', 'head -3 ./.env', 'cat "C:\\x\\.env"', 'cat .env*', 'cat .env.local',
    'cat .env.example.bak', 'grep TOKEN .env', 'cp .env.example .env', 'git show HEAD:.env', 'node --env-file=.env x.js',
    `node -e "require('fs').readFileSync('.env')"`, 'python -c "print(open(\'.env\').read())"', 'npm test && cat .env',
    'cat process\\sub\\.env', 'cat .env --exclude=.env*', 'powershell -NoProfile -Command "Get-Content .env"',
  ]);
});

test('Bash: .env.example, process.env and other names are allowed', () => {
  bashAllowed([
    'cat .env.example', 'git add .env.example', 'npm run verify', 'node -e "console.log(process.env.PORT)"',
    'node -e "console.log(process?.env.PORT)"', 'node -e "const c = { ...process.env, A: 1 }"', 'cat server/envFile.js .envrc', 'cat prod.env',
    'grep -rn "process\\.env" server', "grep -rnE 'process\\.env\\.[A-Z]+' server scripts",
  ]);
});

test('Bash: a whole-repo search that would read .env is blocked', () => {
  bashBlocked([
    'grep -r TOKEN .', 'grep -R TOKEN ./', 'grep -rn TOKEN', 'grep -rnE "a|b" . | head', 'grep -rn TOKEN 2>/dev/null', 'grep -rn "<TOKEN>" > /tmp/out.txt', 'grep -rn TOKEN . 2>&1', 'grep -rne TOKEN .',
    'grep --recursive TOKEN .', `grep -rn TOKEN "${ROOT}"`, 'grep -rn TOKEN ..', 'cd server && cd .. && grep -rn TOKEN .',
    'grep -rn TOKEN server .', 'grep -rn --include=* TOKEN .', 'grep -rn TOKEN . --exclude-dir=node_modules', 'grep -rn TOKEN . --exclude=.env', 'grep -rn TOKEN . --exclude=.git*', 'grep -rn \\\n  TOKEN .',
    'bash -c "grep -rn TOKEN ."', 'timeout 5 grep -r TOKEN .', 'time grep -r TOKEN .', 'sudo grep -r TOKEN .', 'env A=1 grep -r TOKEN .', 'A=1 grep -r TOKEN .',
    'echo x | xargs grep -r TOKEN .', 'if true; then grep -r TOKEN .; fi', 'for f in a; do grep -r TOKEN .; done', '{ grep -r TOKEN .; }', '! grep -r TOKEN .',
    '/usr/bin/grep -r TOKEN .', 'grep -r TOKEN "$(pwd)"', 'grep -rn TOKEN $(pwd)', 'grep -rn TOKEN $PWD/', 'grep -rn TOKEN "$(git rev-parse --show-toplevel)"',
    'grep -d recurse TOKEN .', 'grep --directories=recurse TOKEN .', 'grep --directories recurse TOKEN .', 'rgrep TOKEN .',
    'x=`grep -r TOKEN .`', 'x=$(grep -r TOKEN .)', 'echo `cd server; cd ..; grep -rn TOKEN .`', 'grep -rn TOKEN `pwd`', 'grep -rn --exclude .env* TOKEN .',
    'findstr /s TOKEN *', 'findstr /s /i "TOKEN" *.*', 'findstr /si /c:"A TOKEN" *', 'cmd /c findstr /s TOKEN *.*',
    'powershell -Command "Select-String -Path * -Pattern TOKEN -Recurse"',
    'powershell -Command "Get-ChildItem -Recurse | Get-Content"', 'powershell -Command "gci . -Recurse -File | Select-String TOKEN"',
    'powershell -Command "Get-ChildItem -Recurse | ForEach-Object { Get-Content $_ }"',
    'powershell -Command "Get-ChildItem -r | sls TOKEN"', 'powershell -Command "ls -r | cat"', 'time powershell -Command "gci -s | gc"',
  ]);
  bashBlocked(['grep -rn TOKEN ..'], path.join(ROOT, 'server'));
});

test('Bash: a search that leaves .env out, or never reaches it, is allowed', () => {
  bashAllowed([
    'grep -r TOKEN . --exclude=.env*', "grep -r TOKEN . --exclude='.env*'", 'grep -rn --exclude ".env*" TOKEN .', "grep -rn TOKEN . --exclude='.*'", 'grep -rn TOKEN server --exclude=.env', 'grep -rn --include=*.js TOKEN .',
    'grep -rn "settings/recipes" public/', 'grep -rn "<route path>" public/', 'grep -rn "> x" server > /tmp/out.txt', 'grep -rn TOKEN server docs', 'grep -n TOKEN README.md', 'grep -e -r README.md', 'cd server && grep -rn TOKEN .',
    'git log --oneline | grep -i env', 'findstr /s TOKEN *.js', 'findstr TOKEN README.md', 'findstr /s TOKEN server\\*.*', 'ls -R | cat', 'ls -r | cat',
    'git grep -rn TOKEN .', 'git ls-files | xargs grep -rn TOKEN', 'time grep -rn TOKEN server', 'if grep -rq TOKEN server; then echo yes; fi', 'x=`grep -r TOKEN server`',
    'powershell -Command "Select-String -Path * -Pattern TOKEN -s"', 'grep --directories skip TOKEN .', 'grep -rn TOKEN "$(pwd)/server"',
    'powershell -Command "Get-ChildItem -Recurse -Exclude .env* | Get-Content"', 'powershell -Command "gci -Recurse -Filter *.js | gc"',
    'powershell -Command "Get-ChildItem server -Recurse | Get-Content"', 'powershell -Command "Get-ChildItem -Recurse"',
  ]);
  bashAllowed(['grep -rn TOKEN .'], path.join(ROOT, 'server'));
});

test('input that is not JSON, an empty call and other tools: allowed', () => {
  for (const input of ['', 'not json', 'null', '{}', '{"tool_name":"Bash"}']) allowed(run(input), JSON.stringify(input));
  allowed(call('Glob', { pattern: '**/*' }), 'Glob');
});

test('the hook is wired: settings.json runs it beside guard-db.js', () => {
  const hooks = require('../.claude/settings.json').hooks.PreToolUse;
  const entry = script => hooks.find(h => h.hooks.some(x => x.type === 'command' && x.command === `node scripts/${script}`));
  assert.strictEqual(entry('guard-env.js').matcher, 'Bash|Read|Edit|Write|Grep|NotebookEdit');
  assert.strictEqual(entry('guard-db.js').matcher, 'Bash|Write|Edit');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

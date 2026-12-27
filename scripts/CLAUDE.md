# scripts - commands run by hand, by hooks or by the restaurant PC

| Command | File | What it does |
|---|---|---|
| `npm test` | `run-tests.js` | Every `*.test.js` under `server/`, one total |
| `npm run audit:write-paths` | `audit-write-paths.js` + `write-path-allowlist.json` | Finds columns that nothing writes |
| `npm run verify` | both of the above | Run before every push of code |
| `npm run status` | `status-report.js` | Where the repo stands: main, PRs, issues, queue |
| `npm run import:settings` | `import-settings.js` | Loads the people workbook into the database `DB_PATH` names. Unset = the live one |
| `npm run seed:test` | `seed-test-accounts.js` | Fake logins on a test database |
| `npm run seed:roster` | `seed-roster-demo.js` | A made-up roster for looks checks |
| `npm run shots:roster` | `roster-shots.js` | Roster screenshots, phone and desktop, saved outside the repo |
| `npm run loyverse:matches` | `loyverse-matches.js` | What each wildcard in the name map caught |

| Other files | What starts them |
|---|---|
| `guard-db.js` | A Claude Code hook: blocks deleting `inventory.db` and its `-wal` / `-shm`. Other databases are not covered |
| `guard-env.js` | A Claude Code hook: blocks opening or printing `.env` (and `.env.*`), and a recursive grep, findstr or PowerShell search of the whole repo that would read it. `.env.example` is free. Other ways in (`rg -uu`, `find -exec`) are not caught: never use them |
| `scrub-diff.js` | `/continue` before a push, `/naoki-qs` before a merge: private words in a branch's added lines. The list stays off the repo; it prints only file and line |
| `restaurant-pc.bat` | The restaurant PC's launcher: start, update, restore. A change here reaches the real PC |
| `backup-db.js`, `restore-db.js` | That launcher |
| `preview.ps1` | By hand, or `doorbell.ps1`: serves one PR on port 3100 with a throwaway database |
| `run-queue.ps1`, `doorbell.ps1` | Unattended runs. Task Scheduler starts the doorbell, which starts run-queue; both also run by hand. Read `docs/autopilot-guide.md` first |

## Rules here

- Check which database a script would open before running it (`DB_PATH`, then `.env`, then the live
  `inventory.db`).
- A script's test goes under `server/`: `run-tests.js` looks nowhere else.
- `.ps1` files run on Windows PowerShell 5.1: no `&&`.
- Never print a token, a password or anything from `.env`.

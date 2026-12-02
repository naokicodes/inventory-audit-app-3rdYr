> **ARCHIVED 2026-12-03 - history, not current.** Kept word for word for the
> reasoning and the record of what changed (no staff names to replace: it names roles only; the repo
> is public, ADR-009). Current state: `docs/session-status.md`. Current decisions: `docs/decisions/`
> (the item map in its README shows where each numbered decision went). Timeline:
> `docs/archive/handoffs/README.md`.
>
> **Changed after this file:**
> - 12-03: roster-staff (PR #114) and roster-views (PR #117, `7e6af3f`) merged; ADR-135 (the looks
>   check) applied by drop-in 2026-12-03-01. This file archived by a Cowork chore commit; replaced by
>   the 2026-12-03 handoff.

# Architecture Handoff - 2026-12-02 (A0: #111 and #113 merged; roster-staff, roster-week and cost-guard-ii checked against the code; ADR-133, ADR-134)

**Lead, not source.** Checked against `origin/main` at `26ba7ee` (989 tests, SUITE GREEN, AUDIT CLEAN)
plus drop-in 2026-12-02-02, applied on the laptop and md5-checked against LF and CRLF dry runs (the
dry run's suite: 989 green); Naoki commits and pushes it. Session-status wins. Replaces
`claude/ARCHITECTURE-HANDOFF-2026-11-30c.md` (archived by drop-in 2026-12-02-01, `26ba7ee`). The
next architect chat's first drop-in archives THIS file word for word (banner + timeline row; roles
only). Opening prompt: `claude/NEXT-CHAT-PROMPT-AFTER-2026-12-02.md`.

**Updated 12-03 04:05 (Cowork, testing topic):** ADR-135 and drop-in 2026-12-03-01 (below); queue
items 2a, 3-6 changed to match. The drop-in is in the dropins inbox, not applied.

## State

- 12-03 01:50: `origin/main` = `f25f3bc` (drop-in 02 `0505e36`, then roster-staff PR #114, merged
  `1be8bbb`). Before that, `26ba7ee`. Merged since the 11-30c handoff: PR #111
  allocations-filter (`f2fb15b`, closed `c8fc890`), PR #113 roster-stations (`2ba1928`, closed
  `5880da4`; it stayed inside its 11 Touches). Open: PR #115 (queue item 2). Issues are not visible from the sandbox
  (whether #112 is closed was not checked).
- Tags: beta-4.1 is the newest (`f2760de`). The restaurant PC: beta-3.2, with its own
  ADMIN_PASSWORD (Naoki).
- The laptop's `.env` holds DB_PATH, PORT and the three Loyverse tokens: no ADMIN_PASSWORD and no
  COOKIE_SECRET (Naoki adds his own, ADR-134).
- 12-03: the repo's `CLAUDE.md` already has the Code -> Cowork rule and the chat-archive line.

## Queue (Naoki, in order)

Model and effort per build: `claude/USAGE-BUDGET.md` (added 12-03; the weekly limit is the constraint).
**Testing (ADR-135):** every `public/` PR gets Claude's logic checks and looks pass; Naoki clicks
nothing until the rehearsal in item 6.

1. DONE: drop-in 02 pushed (`0505e36`); roster-staff merged (PR #114, closed `f25f3bc`).
2. PR #115 (cost-guard-ii, built; 1014 tests green on the architect's merge check): GitHub never
   started its CI run, even after a close and reopen. `gh pr checks 115`; if still none, close it and
   `gh pr create --base main --head marble/cost-guard-ii --fill`, then `/naoki-qs <new number>`
   (Sonnet, Medium).
   2a. `/naoki-dropins` for drop-in 2026-12-03-01 (ADR-135; docs and `.claude/` only, no verify
   needed) - Sonnet, Low. Not while a `/naoki-qs` run is on a branch. If it refuses on an anchor,
   main moved: the file is safe (nothing written); tell Cowork. If it prints a NOTE about ADR-039,
   add "; superseded in part by ADR-135 (the looks)" to that file's Status line by hand.
3. `/naoki-qs roster-week` (now the data, the routes and the Day view; checked tonight) - Opus, High.
   Looks check: Claude's (ADR-135).
4. `/naoki-qs roster-views` (3 days, Week, People, Print; specced tonight) - Sonnet, High. Looks
   check: Claude's.
5. roster-day-status -> roster-fill: each gets the architect's check against the code before it
   builds (both change the engine) - Opus, High. Looks check: Claude's.
6. **The supervisor's staff test (ADR-132, ADR-135):**
   a. ui-checks: spec (checked against the code) and build in Code - Opus, High. Playwright tests in
      the repo: the smoke list, layout lines on every menu page (Chromium and WebKit at phone
      width), screenshots; `npm run ui`, also in CI.
   b. The smoke list with `npm run ui` (or, without ui-checks, a Code session in Claude in Chrome -
      Sonnet, Medium; never Cowork).
   c. **Naoki's rehearsal** on his own phone (20-30 min): the supervisor's week on Staff, Stations,
      Roster, Print - thumb reach, the keypad, scrolling, speed on Wi-Fi, light, the words, the fit.
   d. Tag beta-5; at the PC `update beta-5`, the PC guide's beta-4 draft brought up to beta-5, a
      people import with the supervisor's login and the Stations, Shifts and Staff tabs from the
      private draft (the scullery's minimums first). Same visit: beta-3.2's tablet check if still
      relevant, the Windows checks.
7. Then A9: suppliers -> purchaser-run -> po-lines -> receive.
- Parked until roster-fill: staff-meal log/check/view, side-sheets, allocation-requests,
  sheet-close, supply-tags. After the staff test: tonight-picks -> login-tonight -> write-permission.
  Planned, not specced: stock-math, settings-safety, blind-reads, write-switches, roster-board,
  roster-words. forequarter waits on the switch date.

## Decided tonight (all in drop-in 02)

- **ADR-133:** the staff list and the roster need a login and show the restaurants a person can use
  (management and admins: all); everyone sees, only the editing switches edit. A person's own
  details are set at their home restaurant; a cover or standing access at a station, its cover order
  and "can do both", at the station's restaurant (the main supervisor lends people across
  restaurants; the restaurant's supervisor orders its own covers). "Link a login" offers the
  restaurant's unlinked logins, management left out. The Staff page has People (first) and Stations
  tabs. "Add someone" moves a person placed elsewhere ("moves from"), as Absent's cover does.
  roster-week is built in two: roster-week, then roster-views.
- **ADR-134:** the session that starts a server for a click-through sets a throwaway ADMIN_PASSWORD
  in that shell and gives the word to the click-checker; never in the repo, a PR or an issue.
  `docs/click-through.md` and continue.md's Verify line say so.
- **Pre-build fixes (no new decision):** roster-staff gains its routes, the switched-off-station
  warning roster-stations promised, and Claude checks as Test Supervisor RA (the account existed but
  was missing from click-through.md's table; added). roster-week gains DELETE of a job and the day
  note's route, the head chef's rights said exactly (her site; never over a non-kitchen job), "Needs
  you" before anyone is placed ("Nobody is placed yet"). cost-guard-ii: as written, a head chef's
  Save was refused by the admin-only item save before her conversion; now it sends only the
  conversion, and the "how many" box takes the keypad.

## Decided 12-03 (Cowork, testing; drop-in 2026-12-03-01)

- **ADR-135:** no person's phone look before a `public/` PR merges; the click-checker adds a looks
  pass (screenshot per touched page at 390px and desktop, ADR-115 plus layout lines). `/naoki-qs`
  section 6 = the looks check; click-through.md, click-checker.md, continue.md updated. ADR-039
  superseded in part (its looks half; README row, and its Status line by glob).
- A person's look comes once: Naoki's rehearsal before a staff-test tag; then the staff test.
- The smoke list moves to Code (Sonnet, Medium); ui-checks (Playwright in the repo, not MCP) planned
  for after roster-fill. Staff phones not known: Chromium and WebKit.
- Dry runs: built on raw `main` files fetched 12-03 ~04:00 (no clone); LF and CRLF identical; a second
  run refuses. md5 (CRLF folded): session-status 2d2dbd9f, decisions/README 3986c1cd,
  click-through 884d8cf5, naoki-qs c72650e4, continue 11c313a1, click-checker 5e89e725, ADR-135
  34ee30e4 (ADR-039's file was not visible from the sandbox; tested on a stand-in).

## Still open from Naoki

1. The scullery's minimums (ask the supervisor) - before the staff test's data import.
2. The laptop's ADMIN_PASSWORD and COOKIE_SECRET in `.env` (his own words; never in a chat).
3. A shared tablet's login (when the tablets come).
4. Older "not known yet": beta-3.2's tablet check; backup-restore's and restaurant-pc-ii's Windows
   checks; rice per tray and the sack; receipt photos; the tally's three lines; Forequarter's switch
   date and the commissary's October line; the people import at the PC; PR #96's practice reply (A17).
5. Which phones the supervisor and staff use (Android, iPhone): ui-checks covers both until known.

## Working notes

- Naoki pasted the opening prompt with every "..." blank: state came from git (origin/main, its
  tags, the PR heads against main).
- When he answers a question with a question ("how should the two supervisors do it?"), one
  AskUserQuestion card that explains their work under the rule, with three options, settled it.
- With no ADMIN_PASSWORD the server takes any word for an admin (and warns at start), but the login
  page still asks: needs_password comes from the role, not from the setting.
- GET /api/stations stays open (ADR-043, catalog); the staff and roster reads need a login
  (ADR-133) - different on purpose.
- Settings' side-item Save chains PUT item -> POST units -> PUT link and stops at the first refusal.
- Gate each apply on `git status -sb` and an idle repo inside the same device command (as 11-30).
- 12-03: raw.githubusercontent.com works from the sandbox for single files (the repo is public);
  git fetch, the GitHub API and jsDelivr do not. ADR files need their exact slug (the decisions
  README has no links).

## Project files after this

Keep: this handoff, `claude/NEXT-CHAT-PROMPT-AFTER-2026-12-02.md`, `claude/USAGE-BUDGET.md` (standing), `architect-notes-PRIVATE.md`,
the AREAS-PRIVATE-NOTES files, the Excel workbooks. Can be deleted (archived in the repo, or
replaced): `claude/ARCHITECTURE-HANDOFF-2026-11-30c.md`, `claude/NEXT-CHAT-PROMPT-AFTER-2026-11-30c.md`,
and the older handoffs and prompts still listed (11-16 to 11-30b).

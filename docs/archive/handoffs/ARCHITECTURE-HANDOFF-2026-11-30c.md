> **ARCHIVED 2026-12-02 - history, not current.** Kept word for word for the
> reasoning and the record of what changed (no staff names to replace: it names roles only; the repo
> is public, ADR-009). Current state: `docs/session-status.md`. Current decisions: `docs/decisions/`
> (the item map in its README shows where each numbered decision went). Timeline:
> `docs/archive/handoffs/README.md`.
>
> **Changed after this file:**
> - 11-30 night: drop-ins 10 and 11 pushed (`960214c`, `254dd52`: issue #112 answered as built,
>   ADR-132). PR #111 (allocations-filter) merged (`f2fb15b`, closed `c8fc890`).
> - 12-02: PR #113 (roster-stations) merged (`2ba1928`, closed `5880da4`; 989 tests). This file
>   archived by drop-in 2026-12-02-01; replaced by the 2026-12-02 handoff.

# Architecture Handoff - 2026-11-30c (night: the 11-30 handoffs archived; #111 / #112 answered; the roster chain checked before it builds)

**Lead, not source.** Checked against `origin/main` at `f2760de` (958 tests, SUITE GREEN, AUDIT CLEAN)
plus drop-ins 2026-11-30-10 and -11, applied on the laptop and md5-checked against LF and CRLF dry
runs; Naoki commits and pushes them. Session-status wins. Replaces
`claude/ARCHITECTURE-HANDOFF-2026-11-30b.md` (archived with the 11-30 one by drop-in 10). The next
architect chat's first drop-in archives THIS file word for word (banner + timeline row; roles only).
Opening prompt: `claude/NEXT-CHAT-PROMPT-AFTER-2026-11-30c.md`.

## State

- `origin/main` = `f2760de` until tonight's two doc commits: drop-in 10 (the 11-30 and 11-30b
  handoffs archived; the 11-30b copy names a role for its one staff name) and drop-in 11 (issue #112's
  answer, ADR-132, the roster steps' 2026-11-30 blocks, session-status' 11-30 night entry,
  dispatch-queue's order note, roster.md). beta-4.1 is tagged on `f2760de` (lightweight).
- **PR #111 (allocations-filter, head `22c992d`; 16 files, all in its Touches; 965 tests)** parked on
  issue #112, answered as built (Naoki asked for the commands after the recs; taken as "rec"): logged
  out lists every entry (ADR-040), the 100,000 cap and the named refusals stand. The click-checker
  ran the Test Admin lines as Test Head Chef RA (no ADMIN_PASSWORD on the laptop): accepted. Waits for
  Naoki's phone look, then `/naoki-qs 111`.
- **Marble has left; every lane is Naoki's** (session-status' 11-30 night entry).

## Queue (Naoki, in order)

1. Commit and push drop-ins 10 and 11; close issue #112.
2. The phone look at #111 (`.\scripts\preview.ps1 -Pr 111`), then `/naoki-qs 111`.
3. `/naoki-qs roster-stations` (checked against the code tonight; its ADR-132 block).
4. roster-staff: its Touches are fixed; the rest of the spec gets the architect's check before it
   builds (the users list behind "link a login"; can_manage on its list read).
5. cost-guard-ii (after roster-staff; no shared file, no schema).
6. roster-week: the architect checks the whole spec first; it may split (the views, then the print).
7. roster-day-status -> roster-fill, each checked before it builds.
8. **The supervisor's staff test (ADR-132):** the smoke list, tag beta-5; at the PC `update beta-5`,
   the PC guide's beta-4 draft brought up to beta-5, a people import with the supervisor's login (the
   supervisor role at Silingan) and the Stations, Shifts and Staff tabs from the private draft (the
   scullery's minimums first).
9. Then A9: suppliers -> purchaser-run -> po-lines -> receive.
- Parked until roster-fill: staff-meal log/check/view, side-sheets, allocation-requests,
  sheet-close, supply-tags. After the staff test: tonight-picks -> login-tonight -> write-permission.
  Planned, not specced: stock-math, settings-safety, blind-reads, write-switches, roster-board,
  roster-words. forequarter waits on the switch date.

## Decided tonight (all in drop-in 11)

- Issue #112: as built (above).
- ADR-132: the staff test is roster-stations to roster-fill, then beta-5 at the PC; a Roster group in
  the menu (Staff, then Roster); the Staff page gets the staff-friendly pass; cost-guard-ii after
  roster-staff.
- The pre-build check: since ui-shell a new page touches shell.js and uiShell.test.js (it counts the
  pages and the links), never index.html; the importer's tests are server/db/importSettings.test.js.
  roster-stations' block also sets the site helper, can_manage from the server and keypad minimum
  boxes (whole numbers, checked through validate.js' quantity()).

## Still open from Naoki

1. The scullery's minimums (ask the supervisor) - before the staff test's data import.
2. The laptop's `.env` has no ADMIN_PASSWORD, so the click-checker cannot log in as Test Admin: a
   throwaway value, and how the click-checker learns it.
3. A shared tablet's login (when the tablets come).
4. Older "not known yet": beta-3.2's tablet check; backup-restore's and restaurant-pc-ii's Windows
   checks; rice per tray and the sack; receipt photos; the tally's three lines; Forequarter's switch
   date and the commissary's October line; the people import at the PC; PR #96's practice reply (A17).

## Working notes

- Naoki speedruns: "RECS" accepts all; give ordered PowerShell paste blocks (one line at a time).
- A build can start mid-chat: gate each apply on `git status -sb` inside the same device command
  (drop-in 10 landed in the working tree during the allocations-filter build tonight; harmless).
- `/naoki-qs` merges with admin rights and closes the step on main, committing only dispatch-queue
  and session-status.

## Project files after this

Keep: this handoff, `claude/NEXT-CHAT-PROMPT-AFTER-2026-11-30c.md`, `architect-notes-PRIVATE.md`,
the AREAS-PRIVATE-NOTES files, the Excel workbooks. Can be deleted (archived in the repo, or
replaced): `claude/ARCHITECTURE-HANDOFF-2026-11-30.md`, `-30b.md`, their two NEXT-CHAT-PROMPT files,
and the older 11-16, 11-22, 11-22b, 11-23 and 11-23b handoffs and prompts still listed.

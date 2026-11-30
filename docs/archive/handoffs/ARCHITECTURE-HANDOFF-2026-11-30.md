> **ARCHIVED 2026-11-30 - history, not current.** Kept word for word for the
> reasoning and the record of what changed (no staff names to replace: the repo is public, ADR-009).
> Current state: `docs/session-status.md`. Current decisions: `docs/decisions/` (the item map in its
> README shows where each numbered decision went). Timeline: `docs/archive/handoffs/README.md`.
>
> **Changed after this file:**
> - 11-30 evening: issue #107 answered (`e23e24a`: the Roles page toggles and the head chef's
>   conversions moved to step cost-guard-ii); PR #106 (cost-guard) merged (`b5c0a90`, closed
>   `c80f8cf`); PR #108 (preview-pid) merged (`d638ad6`, closed `6a93e0d`); PR #109 (site-picker, with
>   the old admin rows) merged (`fdcd48d`, closed `84a32d9`). beta-4 tagged on `84a32d9` (all 14
>   smoke lines pass). Open question 1 (the month-opening box) went to step allocations-filter, not
>   site-picker.
> - 11-30 evening: step shipments-error (PR #110, `ebee156`, closed `f2760de`) for beta-4.1. Marble
>   left the project; every lane is Naoki's. Replaced by the 2026-11-30b handoff (archived beside
>   this one).

# Architecture Handoff - 2026-11-30 (A0 #100 to #105; save-safety split and merged; the roster for the supervisors; Fill's dry run)

**Lead, not source.** Checked against `origin/main` at `a983a79` (45 files, 929 tests, SUITE GREEN,
AUDIT CLEAN; no open PRs). Session-status wins. The last handoff was 2026-11-23b (archived by drop-in
2026-11-26-01); the 11-26 chat left none. The next architect chat's first drop-in archives THIS file
word for word (banner + timeline row; it names roles only). Its opening prompt: project doc
`claude/NEXT-CHAT-PROMPT-AFTER-2026-11-30.md`.

## State

- `origin/main` = `a983a79`. Merged today: PR #100 roles-guard (`640260d`, closed `43b27c0`), PR #102
  save-safety-i (`730123e`, closed `9855086`), PR #104 save-safety-ii (`c842f7f`, closed `a983a79`).
  PR #99 restaurant-pc-ii had merged 11-27 (`8d420a4`, closed `e5fc472`).
- Drop-ins today, each applied on the laptop and md5-checked against LF and CRLF dry runs, then on
  origin/main: 2026-11-30-01 (`8f11865`: issue #101, the save-safety split, ADR-128, ADR-129),
  -02 (`2e91fd1`: ADR-130, site-picker's old admin rows), -03 + -04 (`3e80476`: ADR-131, issue
  #103), -05 (`cc34967`: save-safety-ii's real calendar dates), -06 (`5e83971`: issue #105).
- Issues #101, #103 and #105 answered and closed by Naoki.
- The restaurant PC: beta-3.2, unchanged. The laptop: main, idle.
- **Overnight:** Naoki chose not to run the overnight runner (`scripts/run-queue.ps1`; it can run under
  his own login from `Desktop\Naoki\autopilot-run`, but its commands date from 10-21). He finishes
  beta-4 himself with `/naoki-qs`, then the roster when he wakes, alongside studying.

## Queue

- **beta-4 (laptop):** cost-guard -> preview-pid (Naoki's own PR, Windows) -> site-picker (with the
  old-admin-rows line, and the month-opening box if Naoki says "rec") -> smoke list -> tag beta-4.
  The PC takes beta-4 only for a staff test (ADR-114).
- **Then the roster chain** (first staff test, with the supervisor): roster-stations -> roster-staff
  -> roster-week -> roster-day-status -> roster-fill -> tonight-picks -> login-tonight ->
  write-permission; planned roster-board and roster-words. ADR-129, ADR-130 and ADR-131 blocks are
  in roster-staff, roster-week, roster-day-status and roster-fill.
- **Then A9:** suppliers -> purchaser-run -> po-lines -> receive.
- Parked until roster-fill: staff-meal log/check/view, side-sheets, allocation-requests, sheet-close,
  supply-tags. Planned, not specced: stock-math, settings-safety, blind-reads, write-switches.
  forequarter waits on the official switch date.

## Decided 11-30 (all recorded)

- #100 checked against its spec; #101: the built-in admin role stays locked for everyone, the
  super-admin included ("Super-admin stays as today" = the super-admin role's own rules).
- save-safety built as save-safety-i then -ii (21 files; the 11-26 laptop crash). #103: conversions
  stay positive; the count Saves check only the rows they write; the too-large message names the
  item. #105: count, receipt and shipment boxes are text boxes with the number keypad ("1,5" was
  saved as 15); Commissary and Stock Receipts pass errors to the shared handler. save-safety-ii's
  isIsoDate is a real calendar date.
- ADR-128: ADR-115's four colors are the Look section's (accent = the one next action, green done,
  amber needs attention, red short or error).
- ADR-129: the roster's Day | 3 days | Week views, a People tab by job, Print on A4 / Short / Long,
  each change kept as what it is, never blocked.
- ADR-130 (four mockups in the chat): the Day view opens on "Needs you"; the person sheet's big
  buttons, Absent asking who covers in the same Save, "Swap days with..."; the print's "Prepared by"
  footer, margins free; the People tab's cover order, month counts only for roster makers and
  management; next week's four steps from Saturday; roster words editable (roster-words).
- ADR-131 (the dry run): covers in the supervisor's order, a cover taking over "also works", one
  make-room move, "can do both" (the head chef pair only); rows try last week's same weekday first.
- A16's PC guide rewrite for beta-4 is drafted (`AuditApp-Assets\exports\running-the-app-beta-4-
  draft-2026-11-30.md`); applied the day the PC takes beta-4 (11-25's rule).
- IRL: Silingan's supervisor makes the roster on Saturday or Sunday, prints it on the main
  supervisor's shared laptop (cashier network; the restaurant PC sits on a kitchen shelf, used by
  nobody); FC's paper roster layout is in roster.md; shared tablets per area come much later.

## Still open from Naoki

1. **The month-opening box** (Claude Code on PR #104): still a number box, so "1,5" may become 15.
   Rec: a line in site-picker (it changes the Landing page anyway), so it ships in beta-4. (you)
2. **The scullery's minimums** (ask the supervisor): in the dry run one cover did both on Monday,
   rows stayed empty on Tuesday and Thursday.
3. **A shared tablet's login** (a login lasts to 8 AM): decide when the tablets come (much later).
4. Older, still "not known yet": beta-3.2's tablet check; backup-restore's and restaurant-pc-ii's
   Windows checks on the laptop; rice per tray and the sack; the receipt photos; the tally's three
   lines with the cashier; Forequarter's switch date and the commissary's October line; the people
   import at the PC; whether PR #96 had the click-checker's practice reply (A17).
5. The laptop's own `.env` has no ADMIN_PASSWORD (Claude Code's note on #100): a throwaway value.

## Architect queue

| ID | Item | Status |
|---|---|---|
| A0 | Decision triage (recurring) | #100 to #105 done. Next: cost-guard's PR, then preview-pid's and site-picker's |
| A6 | Roster | Fully specced + ADR-129, 130, 131. Next: build after beta-4; the scullery question; the staff test |
| A8 | Veggies, pantry, bar sheets | side-items built; the rest parked until roster-fill |
| A9 | Orders, arrivals, bills, prices | four steps specced; later supplier-orders, buyer-list, arrivals, bills, par |
| A10 | Staff meals | settings built; log, check, view parked until roster-fill |
| A11 / A12 | Pizza / Likod as a site | parked (Naoki's interviews) |
| A13 | Money | ADR-117, 122, 125, 126. Next: the charges list and payroll export after the roster; the tally's lines |
| A14b | Architect notes | refreshed 11-30 (a few gotchas) |
| A15 | Dashboards | after about five cards (roster-board first) |
| A16 | Official docs | the beta-4 PC guide drafted; the admin guide to write |
| A17 | Token diet | compare two click-checker builds' logs (needs the session logs copied) |
| A18 | Staff-friendly pass | ADR-128, ADR-130 done. Next: the A9 pages, site-picker's pages |
| Later | Full visual pass; HTTPS and a tab-free window; Floorplan | as before |

## Working notes (11-30)

- Naoki works in short replies ("rec", "RECS"); queue first, then numbered questions, owner view
  first. He asked "what do we do now?" once: an ordered list of next actions worked.
- A decision that changes a parked PR is a `**Decisions <date>` block (`/naoki-qs` builds it,
  ADR-072); an answer that keeps it as built is `**Answered <date>`, so nothing is rebuilt.
- Before each build, check its spec's Touches against what the step must change: save-safety-ii
  needed validate.js (the date check) and later two route files - both added by drop-ins.
- The Fill dry run: the supervisor's workbook is `AuditApp-Assets\workbooks\silingan-roster-master_
  2026-11-30.xlsx` (only Nov 16-22 has shift rows); the report and the as-specced script are in
  `exports` (the four fixes were tested inline; the report describes them). Rerun when more weeks
  exist.
- Mockups for design rounds: the inline visualizer, phone frames at 320px, made-up names, the app's
  teal for the one action.

## Project files after this

Keep: this handoff, `claude/NEXT-CHAT-PROMPT-AFTER-2026-11-30.md`, `architect-notes-PRIVATE.md`,
the AREAS-PRIVATE-NOTES files, the Excel workbooks. Can be deleted (archived in the repo, or
replaced): `claude/ARCHITECTURE-HANDOFF-2026-11-23b.md`, `claude/NEXT-CHAT-PROMPT-AFTER-2026-11-23b.md`,
and the older 11-22, 11-22b and 11-23 handoffs and prompts if still there.

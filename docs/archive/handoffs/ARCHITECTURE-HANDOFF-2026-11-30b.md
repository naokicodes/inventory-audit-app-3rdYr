> **ARCHIVED 2026-11-30 - history, not current.** Kept word for word for the
> reasoning and the record of what changed, except one staff name in the open questions, replaced by
> its role (the repo is public, ADR-009). Current state: `docs/session-status.md`. Current decisions:
> `docs/decisions/` (the item map in its README shows where each numbered decision went). Timeline:
> `docs/archive/handoffs/README.md`.
>
> **Changed after this file:**
> - 11-30 night: beta-4.1 tagged on `f2760de` (lightweight). Nothing built after it yet (no PR after
>   #110). This file and the 2026-11-30 handoff archived by drop-in 2026-11-30-10.

# Architecture Handoff - 2026-11-30b (beta-4: cost-guard, preview-pid, site-picker, shipments-error; Marble left)

**Lead, not source.** Checked against `origin/main` at `f2760de`. Session-status wins. Replaces
`claude/ARCHITECTURE-HANDOFF-2026-11-30.md`: the next architect chat's first drop-in archives BOTH
(11-30 and this one) word for word (banner + timeline row; roles only). Opening prompt:
`claude/NEXT-CHAT-PROMPT-AFTER-2026-11-30b.md`.

## State

- `origin/main` = `f2760de`. Merged tonight: #106 cost-guard (`b5c0a90`, closed `c80f8cf`), #108
  preview-pid (`d638ad6`, closed `6a93e0d`), #109 site-picker (`fdcd48d`, closed `84a32d9`), #110
  shipments-error (`ebee156`, closed `f2760de`). No open PRs. Issue #107 (cost-guard's
  needs-architect) answered by `e23e24a` and closed.
- Tag **beta-4** on `84a32d9` (lightweight, pushed): smoke list run in Claude Code with Claude in
  Chrome on a scratch DB - all 14 lines PASS. Line 11 used the real Loyverse tokens on a second
  server (read-only). **beta-4.1** is due on `f2760de` after smoke line 4 again (shipments-error).
- Drop-ins tonight: 2026-11-30-07 (`e23e24a`: #106 rulings, step cost-guard-ii), -08 (close
  cost-guard), -09 (steps shipments-error and allocations-filter; smoke line 7 reworded).
- **Marble left the project (2026-11-30). Every lane is Naoki's**, built through Claude Code
  `/naoki-qs <step id>` (a number only for an existing PR or issue). Branch names still say
  `marble/` (the runner's prefix); harmless.
- Laptop note: in the VM, `git status` shows docs and server files as modified - CRLF only
  (`git diff --ignore-cr-at-eol` is empty). Stage docs explicitly; `graphify-out/` is always dirty.

## Queue (Naoki, in order)

1. Smoke line 4 again on `f2760de` -> tag beta-4.1 (the PC takes it only for a staff test, ADR-114).
2. **allocations-filter** (specced 11-30; includes number-boxes-ii: the month-opening box,
   Allocations, Commissary, Typed sales; "1,5" refused by name).
3. **The roster chain:** roster-stations (3zl) -> roster-staff -> roster-week -> roster-day-status ->
   roster-fill -> tonight-picks -> login-tonight -> write-permission. ADR-129 to 131 blocks are in
   the specs. One schema step at a time.
4. **cost-guard-ii** (specced 11-30: Roles toggles for see_costs / edit_side_items; head chef's
   conversion boxes; conversions only through on links on on sheets). Runnable any time (no file
   shared with allocations-filter); fit it between roster steps.
5. Then A9: suppliers -> purchaser-run -> po-lines -> receive.
- Parked until roster-fill: staff-meal log/check/view, side-sheets, allocation-requests,
  sheet-close, supply-tags. Planned, not specced: stock-math, settings-safety, blind-reads,
  write-switches. forequarter waits on the switch date.

## Decided 11-30 evening (all recorded in the repo)

- #106: roles.test.js joins Touches; merged unchanged; the rest -> cost-guard-ii. Conversion DELETE
  stays admin-only.
- beta-4 smoke findings: shipments-error (beta-4.1; false "Error" after a saved shipment; partial
  settings PUT keeps absent keys, blank/bad -> 400); allocations-filter after beta-4.1, before the
  first staff test that uses Allocations; the month-opening box rides in allocations-filter.
- shipments-error left 3 cubic points (1 against the spec, 2 outside) - see PR #110's comment; Beta
  data was not reseeded for the phone look (the reseed refuses that DB).

## Still open from Naoki (unchanged; info he does not have yet)

1. The scullery's minimums (ask the supervisor) - before marking the kitchen-scullery cover "both".
2. A shared tablet's login (later, when tablets come).
3. Older "not known yet": beta-3.2 tablet check; backup-restore and restaurant-pc-ii Windows checks;
   rice per tray and the sack; receipt photos; the tally's three lines; Forequarter's switch date
   and the commissary's October line; the people import at the PC; PR #96's practice reply (A17).
4. The laptop's `.env` has no ADMIN_PASSWORD (throwaway value).

## Working notes

- Naoki speedruns: short replies ("recs"); give ordered paste blocks for the VS Code terminal
  (PowerShell) and Claude Code; drop-ins in `AuditApp-Assets\dropins` with a commit-message file,
  applied by the architect, committed and pushed by Naoki.
- `/naoki-qs` merges with admin rights (GitHub refuses self-approval); it closes the step on main.

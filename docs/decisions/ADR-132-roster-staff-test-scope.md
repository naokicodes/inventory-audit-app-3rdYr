# ADR-132 The supervisor's staff test: what it needs, and where Staff and Roster sit

- Status: Accepted 2026-11-30
- Decided by: Naoki
- Supersedes: none (adds to ADR-114, ADR-115 and ADR-130)

## Context

The roster is the first staff test at the restaurant PC (ADR-114): Silingan's supervisor tries it
with Naoki there. Its steps were specced before the shared menu (ui-shell, ADR-111), the site helper
(site-picker, ADR-124) and the keypad number boxes (#105), so roster-stations' file list and page
notes no longer fit the code: as written, its build would stop at files outside its Touches. The
supervisor corrects his stations, rows and minimums on the Staff page after the update (2026-11-22),
so that page is part of the test too.

## Decision

- **The test needs roster-stations through roster-fill** (stations, staff, the week, the day's
  changes, Fill). tonight-picks, login-tonight and write-permission come after it. Then the smoke
  list on the laptop, the tag **beta-5**, and at the PC: `update beta-5`, the PC guide's beta-4 draft
  brought up to beta-5, and a people import adding the supervisor's login (the supervisor role at
  Silingan) with the Stations, Shifts and Staff tabs from the private draft.
- **A Roster group in the menu** (and on Home, which builds from the same list): Staff from
  roster-stations, Roster from roster-week.
- **The Staff page gets the staff-friendly pass** (ADR-115, ADR-128's colors): few words, big
  buttons, each section's one main action in the accent. No separate mockup; Naoki checks it at
  phone width.
- **Order:** roster-stations -> roster-staff -> cost-guard-ii (no shared file, no schema) ->
  roster-week -> roster-day-status -> roster-fill.

## Why

The test is about making the week and handling its changes; tonight's picks and the login list are
not needed for it. A group of its own keeps the supervisor's two pages together where he looks.

## Consequences

roster-stations', roster-staff's and roster-week's 2026-11-30 (ADR-132) blocks: their Touches follow
the shared menu (shell.js and uiShell.test.js, never index.html) and the importer's tests;
roster-stations' page uses the site helper and keypad number boxes. Each roster step gets an
architect check of its Touches against the code before it builds.

## Reopen only if

The supervisor needs tonight's picks or the login list during the test, or the PC takes the roster
without Naoki there.

## Sources

Architect chat 2026-11-30, night (five questions on the roster chain; Naoki: "RECS").

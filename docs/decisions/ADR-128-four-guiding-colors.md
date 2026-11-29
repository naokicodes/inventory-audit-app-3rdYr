# ADR-128 The four guiding colors are the Look section's

- Status: Accepted 2026-11-30
- Decided by: Naoki
- Supersedes: none (names ADR-115's four colors)

## Context

ADR-115: before a staff test, a page gets a staff-friendly pass, and its colors guide - the next
thing to do, done, needs attention, error - the same on every page; the first pass picks the four
(the roster's pages). The app already has a color rule, the Look section of ui-conventions.md
(2026-10-25, issue #44): red = short or error; amber = over, running low, blocked, an estimate or
needs review; green = ok; the accent is never a status color, and there is one accent action per
view.

## Decision

The four are the Look section's meanings, unchanged:

- **The next thing to do:** the accent (teal, `--accent`), on the one main action of each part of
  the screen ("Save", "Start the week"). Never a status.
- **Done:** green (`--ok`): saved, complete, ok.
- **Needs attention:** amber (`--warn`): have a look - over, running low, blocked, an estimate, a
  check to make.
- **Short or error:** red (`--danger`): something is missing or went wrong - a short row, a refusal,
  "not saved".

No new colors.

## Why

Staff already see these meanings on the counting pages; one meaning everywhere is learned once.
Naoki confirmed the existing rule rather than a fresh pick.

## Consequences

ui-conventions' "Staff-friendly pages" names them. The roster's pages use them first (roster-fill's
rows that cannot be filled show red, ADR-096).

## Reopen only if

Staff in a test read one of the colors the wrong way (ADR-115's reopen).

## Sources

Architect chat 2026-11-30 (question 2; Naoki: "Sure", and that the existing rule is correct).

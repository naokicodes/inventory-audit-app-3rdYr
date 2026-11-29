# ADR-131 Fill's cover rules, from a dry run on a real week

- Status: Accepted 2026-11-30
- Decided by: Naoki
- Supersedes: ADR-096 in part (Fill's row choice and covers: covers by name, a cover only from a row
  above its minimum, one placement per cover)

## Context

Before the roster steps build, Fill's rules (ADR-096, ADR-107) ran on Silingan's supervisor's real
Nov 16-22 sheet, with his day offs and leave kept: the right station 94%, the right opener, mid or
closer row 49% (67% with a week before). The station misses came from four habits Fill did not
know: he picks a station's usual cover first; the cover of the commissary person also closes the
kitchen in his place; he moves one person to free the only cover; and the head chef and the
cold-station head chef each work "opener-closer" on the other's day off.

## Decision

- **Covers in order:** each station keeps its covers in the order the supervisor sets (the Staff
  page); Fill tries them in that order, then by name.
- **Taking over "also works":** a cover may leave a row at its minimum when the off person's "also
  works" they take over is that same row (the commissary cover also closes the kitchen).
- **One make-room move:** when the cover is needed on their own row, another Fill-placed person of
  their station, from a row above its minimum, may take that row first (the rest rule kept).
- **Can do both:** a cover marked "can do both" for a station takes a still-short row there as an
  extra placement and keeps their own (the head chef pair's opener-closer).
- **Rows:** first the row the person had on the same weekday last week, when it still exists and
  the rest rule allows; then yesterday's kind. Closer balance and rest-day turns wait for more data.

## Why

With the four rules the dry run's station match rose to 97%, and every remaining miss was a gap in
the sheet. The supervisor's weeks repeat, so last week's row is the best first guess for the rows.

## Consequences

roster-staff's 2026-11-30 block (cover_order and "both" on a cover); roster-fill's 2026-11-30 block
(ADR-131). The scullery's minimums are asked of the supervisor; "can do both" starts with the head
chef pair only.

## Reopen only if

A dry run on later weeks, or the supervisor's test, shows these rules placing people he would not.

## Sources

Architect chat 2026-11-30, late (the dry run's report is private: real names; Naoki: "rec" on the
four fixes; "depends, on last week, and yesterday").

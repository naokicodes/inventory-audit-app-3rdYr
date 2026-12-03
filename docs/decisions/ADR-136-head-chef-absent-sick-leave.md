# ADR-136 A head chef marks Absent, Sick and Leave on kitchen jobs at their own restaurant

- Status: Accepted 2026-12-03
- Decided by: Naoki
- Supersedes: ADR-107 in part (what roster_kitchen may set beyond kitchen jobs and day offs)

## Context
roster-day-status (PR #119) built Absent (with its cover), Sick and Leave. Under ADR-107, roster_kitchen
reached kitchen jobs and the day offs of kitchen people only, so a head chef could not mark a kitchen
person absent or on leave, though the head chef is the one who sees who did not come in.

## Decision
- With roster_kitchen, a head chef may mark Absent, Sick and Leave, and pick the cover, for kitchen
  people at their own restaurant: the same reach as for day offs. Every job the change removes or
  writes is a kitchen job at a restaurant where the head chef has roster_kitchen.
- Never a non-kitchen job (a change that would remove one is refused, naming it), and never another
  restaurant's people.
- Floater and Swap days stay with roster_all. Supervisors (roster_all) and management are unchanged.

## Why
The head chef runs the kitchen line and is first to know an absence; the reach matches the day offs
the head chef already sets, so one rule covers both.

## Consequences
roster.js' checkRights treats Absent, Sick and Leave like a day off; the person sheet shows those
buttons to a head chef for kitchen people. Tests: allowed on a kitchen job at the head chef's site;
refused on a non-kitchen job; refused at another site.

## Reopen only if
Supervisors find absences or leave set by the kitchen that they did not expect, or a head chef needs
to set them for non-kitchen people.

## Sources
Cowork 2026-12-03 (architect answers for PR #119, item 1).

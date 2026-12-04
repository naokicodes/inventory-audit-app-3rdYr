# ADR-137 The rehearsal's phone screenshots are compared with the mockups

- Status: Accepted 2026-12-04
- Decided by: Naoki
- Supersedes: none; amends ADR-135 (its decision 3, the rehearsal before a staff-test tag)

## Context
The roster pages were designed in Cowork chats as mockups (ADR-130) and built from the step specs.
The built pages do not match those mockups well. ADR-135's looks pass judges each page against
ADR-115 and the layout lines, not against its mockup, and Naoki's rehearsal judges what only a
person can feel on a phone. Nothing checks that a built page looks the way it was designed.

## Decision
1. **During the rehearsal before a staff-test tag** (ADR-135, decision 3), Naoki takes a phone
   screenshot of each page and each state the staff test uses (for the supervisor's test: Staff,
   Stations, the Roster views, the person sheet, next week's steps, Fill's result, Print).
2. **A Cowork chat compares them with the mockups,** page by page, and lists each difference in
   plain words: a missing or extra part, another order, other words, a colour used for another
   meaning (ADR-128), what the phone shows first.
3. **Each difference is sorted:** fix before the tag (it changes the flow, the words or what a
   colour means) or after the staff test (spacing and polish). The fix-before ones go to Claude Code
   as one small fix step; the tag waits for it and its looks pass.
4. A page with no mockup is judged against its step's words and ADR-115 only.
5. Per PR nothing changes: the click-checker's looks pass (ADR-135) stays the only per-PR look.

## Why
A difference found once, before the tag, is fixed in one step; found by the staff, it costs their
trust and a second visit. Comparing pictures with pictures is work a Cowork chat does well, and it
happens once per staff-test tag, not per PR, so its usage stays small.

## Consequences
- The screenshots stay outside the repo (the pages show real names; ADR-009).
- The mockups live in Cowork (artifacts and chat mockups); the comparing chat gathers the ones for
  the test's pages.
- `docs/click-through.md`'s rehearsal paragraph says so.

## Reopen only if
Two compares in a row find nothing to fix before the tag, or a staff test finds a page that differs
from its mockup in a way the compare passed.

## Sources
Cowork 2026-12-04 (Naoki: Cowork compares his rehearsal phone screenshots to the mockups before a
staff-test tag, amending ADR-135).

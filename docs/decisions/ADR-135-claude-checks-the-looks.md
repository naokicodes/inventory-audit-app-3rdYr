# ADR-135 Claude checks the looks; a person's phone only before a staff test

- Status: Accepted 2026-12-03; amended by ADR-137 (the rehearsal's screenshots against the mockups)
- Decided by: Naoki
- Supersedes: ADR-039 in part (its looks half, "a person checks the looks" before each merge); adds
  to ADR-002, ADR-115, ADR-118 and ADR-132

## Context
Every PR that touches `public/` waited for Naoki's phone look (`/naoki-qs` section 6), and the beta
smoke list ran in an architect chat on Opus. Naoki follows the numbered list on his phone but
relies on Claude's reports to judge what he sees; he tests for real only when a feature is ready
to use on site, against the way he means it to work. The weekly usage limit is what limits the
builds, and since roster-stations the steps stack: a problem found late means fixing several PRs.

## Decision
1. **Per PR (`public/`):** no person's phone look before merge. The click-checker adds a looks pass
   on each page the step touches, at 390px and at desktop width: one screenshot each, judged
   against ADR-115 (few words, work order, the four colours, room) and the layout lines - no
   sideways scroll; nothing cut off or overlapping; buttons big enough for a thumb (about 44px);
   number boxes take the keypad the spec names; no console errors. It returns `LOOKS PASS` and
   `LOOKS FAIL` lines; a FAIL is a fix round like any other.
2. **Logic is never postponed:** the "Claude checks" list and the blind-count network check run on
   every PR, as before.
3. **Before a beta tag that goes to a staff test:** Naoki's rehearsal on his own phone (about 20 to
   30 minutes): he walks the staff's real day on the pages the test uses, for what only a person can
   judge - thumb reach, the phone's own keypad, scrolling, speed on the restaurant Wi-Fi, reading
   in kitchen light, Add to Home screen, the words, and whether the flow fits how the restaurant
   works. Then the staff test itself (ADR-132 for beta-5). The restaurant PC's own checks ride on
   the same visit.
4. **The beta smoke list** runs in a Claude Code session (Sonnet, Medium), never in an architect
   chat. Once step ui-checks is built, `npm run ui` runs it.
5. **ui-checks (planned; specced and built after roster-fill, before beta-5):** Playwright tests in
   the repo (`@playwright/test`, a dev dependency), not a browser driven by Claude: the smoke list
   as tests, the layout lines on every page in the menu at phone width in Chromium and WebKit
   (staff phones may be Android or iPhone), and a screenshot per page (git-ignored) for the looks
   pass. They run with no Claude usage, on the laptop and in CI. The script makes up Test Admin's
   word for each run (ADR-134: never in the repo).

## Consequences
- `/naoki-qs` section 6 becomes the looks check and no longer waits for a person's "ok"; Naoki reads
  one plain-words report per PR.
- A looks problem only a real phone shows is caught at the rehearsal instead of at the PR - still
  before any staff member sees it.

## Reopen only if
A rehearsal or a staff test finds two looks problems on pages the looks pass had passed, or the
staff use phones the tests do not cover.

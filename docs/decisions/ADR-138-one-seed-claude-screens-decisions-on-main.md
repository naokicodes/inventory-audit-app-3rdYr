# ADR-138 One roster seed in the repo, Claude's screenshots, mockups in the looks pass, decisions never on a branch

- Status: Accepted 2026-12-05
- Decided by: Naoki
- Supersedes: none; amends ADR-135 (the looks pass) and ADR-137 (who takes the screenshots)

## Context
PR #121 (roster-fill) merged with gaps the flow should have caught. The looks pass first saw an empty
Roster page, because the test database had no stations or staff; the seed that fixed it lived in a
scratch folder outside the repo, and its covers were never seen working ("one set of leave days
was enough"). The decisions for #122 were written on the branch, so the reviewer failed scope and
Naoki had to ferry a drop-in. And the built roster pages are far from the ADR-130 mockups, because
the looks pass judges layout lines only, never the mockup. A Cowork chat on 2026-12-05 ran the
roster on a seeded sandbox and found the differences in minutes.

## Decision
1. **One roster seed, in the repo.** `npm run seed:roster` (scripts/seed-roster-demo.js) seeds
   a made-up roster through the app's own API: stations and rows with minimums, 30 people,
   covers with a "both", a past week, day offs, leave, sick, an absent with a cover, a short row
   and Fill's covers. Every roster looks pass and ui-checks use it. A state a step needs that the
   seed lacks is added to it in that PR. A state nobody saw is `Not checked`, and blocks the merge.
2. **Claude takes the screenshots** (Naoki, 2026-12-05; amends ADR-137 decision 1).
   `npm run shots:roster` saves each roster page and state at 390px and desktop outside the repo
   (`AuditApp-Assets\exports\screens\`); ui-checks takes this over. Naoki's phone rehearsal stays
   for what only a person feels: thumb reach, the keypad, Wi-Fi, light, the fit with the real work.
3. **Mockups in the looks pass** (amends ADR-135). Mockups are exported as PNGs to
   `AuditApp-Assets\mockups\` (outside the repo). When a page has one, the click-checker compares:
   a missing or extra part, another order, other words or another colour meaning is a LOOKS FAIL;
   spacing only is a `Polish:` line that never blocks.
4. **Decisions never ride in a code PR.** Decision blocks and ADRs reach main by Cowork's drop-in.
   `/naoki-qs` strips them from a branch and asks Cowork; the pr-reviewer fails them as scope.
5. **One ferry per blocked PR:** Code parks -> `/naoki-status` (For Cowork) -> one Cowork card ->
   drop-in -> `/naoki-dropins` -> `/naoki-qs`. Anything else Naoki has to carry is a bug in the flow.

## Why
The same seed every time means a looks pass can't pass on an empty page, and a gap shows up as
`Not checked`, not as a judgement call. Comparing against the mockup per PR catches drift while the
fix is one small change, not a rework before the staff test. Decisions on main keep the reviewer's
scope rule simple and cut a ferry trip for Naoki.

## Consequences
- `.claude/commands/naoki-qs.md` sections 5 and 6, `.claude/agents/click-checker.md`,
  `.claude/agents/pr-reviewer.md`, `CLAUDE.md` and `docs/click-through.md` say so.
- The ui-checks spec uses seed:roster and replaces roster-shots.js's ad hoc Playwright run.
- Naoki saves the roster mockups (ADR-130's four) as PNGs in `AuditApp-Assets\mockups\`.

## Reopen only if
The seed's made-up roster stops matching how a supervisor builds a week, or the mockup compare
keeps flagging differences Naoki calls polish.

## Sources
Cowork 2026-12-05 (Naoki: "fix the gaps on our workflow, and test the UI for the roster"; his
same-day amendment that Claude, not he, takes the screenshots; the 12-05 recs for decisions on main
and one ferry per blocked PR).

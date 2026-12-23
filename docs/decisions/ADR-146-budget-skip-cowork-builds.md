# ADR-146 The budget is skipped only to fix a major cross-divide problem; then Cowork builds and merges through Code's gates

- Status: Accepted 2026-12-14; the gate details confirmed by Naoki 2026-12-24; point 5 superseded in part by
  ADR-148 (sure and checked photo lines import through a Drive folder)
- Decided by: Naoki (when the budget is skipped; that Cowork merges); the gate details by Cowork,
  for Naoki to confirm or change in the next architecture chat
- Supersedes: none; amends ADR-142 (Code builds, Cowork decides) for budget-skip chats only, and
  ADR-006 (who may run the merge gates)

## Context
The binding limit is the weekly usage, which resets on Monday afternoon (Manila). Some problems
cost far more as round trips across the Cowork/Code divide than as one piece of work: Code parks
on a question, Naoki carries it to Cowork, Cowork answers, Code rebuilds, and each trip waits on
him. On 2026-12-14 at 02:05 Naoki opened a Cowork chat after `/naoki-qs` parked PR #148 on issue
#149 and wrote: skip the budget, go build things yourself for now (a reset comes at 2 PM), fix the
budget and the division of work. At 02:17 he set the rule: the budget is not skipped unless the
work fixes a major problem that would take too long going back and forth between the divide; the
budget itself is one, and problems inside the app such as its UX or a mismatch with the restaurant
(IRL) are others. He also allowed the chat to merge. A Cowork chat can attach the repo with push,
run the suite, open PRs and merge as `naokicodes` (ADR-142's attach), and can run Chrome with
Playwright in its sandbox.

## Decision
1. **The usage budget is skipped only to fix a major problem that would take too long going back
   and forth between Cowork and Code:** the budget and the Cowork/Code division themselves, or a
   problem inside the app such as its UX or a mismatch with how the restaurant works (IRL). Naoki
   names the skip and the problem in his opening message (USAGE-BUDGET). New queue steps, specs
   and routine fixes stay on the normal split, under the budget.
2. **In such a chat Cowork fixes the problem end to end:** its decisions first, as a `cowork/` docs
   PR (ADR-138, ADR-142), merged by the chat on `/naoki-qs` rule 00's conditions (docs only, CI
   green, from this repo); then the code on a `naoki/<step>` branch, one PR per step, never stacked
   on another open PR.
3. **The merge gates are `/naoki-qs` sections 5 to 7, unchanged:** `npm run verify` green; CI
   green; the independent review by a fresh agent that has not seen the build (the `pr-reviewer`
   instructions; the general-purpose fallback on Sonnet), every mechanical check PASS and no domain
   question left that the spec does not answer word for word; cubic's findings sorted; for a PR
   touching `public/`, a looks pass. In the sandbox the looks pass runs Chrome with Playwright at
   390px and desktop on a throwaway database with the test accounts; its PR comment names it
   (`Click-through: <hash> - Claude (Cowork sandbox, Playwright) ...`). The laptop's click-checker
   stays Code's.
4. **A needs-architect question in the problem's own step** is Cowork's to answer, as always. When
   Naoki is away, the chat answers it only with what is already built or a wording fix inside the
   step, and its decision block says "Cowork's call ... Naoki confirms"; anything else (schema,
   permissions, money, a new behavior, a change to what staff do) waits for him.
5. **Nothing goes to the restaurant PC.** No beta tag, no deploy, no restaurant data: the smoke
   list before the next tag stays Code's (USAGE-BUDGET), and readings from staff photos stay
   unchecked rows in the Sheets until a person checks them.
6. The chat ends with the usual handoff, which lists every PR it merged and every call it made for
   Naoki.

## Why
A skip spends the weekly usage faster, so it is kept for the problems where the divide itself is
the cost: many short trips through Naoki for one fix. For those, one chat that decides and builds
is cheaper and quicker. The gates are what replace a person reading the code (ADR-006); keeping
them unchanged keeps a Cowork-built merge as safe as a Code-built one.

## Consequences
- USAGE-BUDGET (the project's one page, off-repo): "Never a build in Cowork unless Naoki names the
  PR" gains this exception, and "Who does what" names when a skip applies.
- PR comments from such a chat name the sandbox looks pass, so `/naoki-qpr` and the status script
  read them like the click-checker's.

## Reopen only if
A Cowork-built merge breaks main or a staff flow that Code's gates would have caught, or budget
skips keep running the weekly limit out before the reset.

## Sources
Cowork 2026-12-14 02:05 (Naoki: "Skip the budget. If possible, go build things yourself for now,
a reset comes on 2pm monday later. Fix budgets, divisions.") and 02:17 ("allowed to merged ... we
are not skipping budget if the work is not about fixing major problems that would take too long
back and forth between the divide, which is the budget itself is one, and problems inside the app,
like UX or IRL"); ADR-006, ADR-142; `/naoki-qs` sections 5 to 7.

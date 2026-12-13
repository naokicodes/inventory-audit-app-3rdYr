# ADR-146 A budget-skip Cowork chat builds and merges, through Code's gates

- Status: Accepted 2026-12-14
- Decided by: Naoki (the instruction); the details below by Cowork, for Naoki to confirm or change
  in the next architecture chat
- Supersedes: none; amends ADR-142 (Code builds, Cowork decides) for budget-skip chats only, and
  ADR-006 (who may run the merge gates)

## Context
The binding limit is the weekly usage, which resets on Monday afternoon (Manila). Usage left
before a reset is lost. Code builds only while Naoki runs `/naoki-qs` on the laptop, one step per
run, so the queue stops whenever he is asleep or away, even with usage to spare. On 2026-12-14 at
02:05 Naoki opened a Cowork chat after `/naoki-qs` parked PR #148 on issue #149 and wrote: skip
the budget, go build things yourself for now (a reset comes at 2 PM), fix the budget and the
division of work. A Cowork chat can attach the repo with push, run the suite, open PRs and merge
as `naokicodes` (ADR-142's attach), and can run Chrome with Playwright in its sandbox.

## Decision
1. **When Naoki skips the usage budget for a Cowork chat and says to build, that chat builds queue
   steps itself.** The same queue and runnable rule as `start.md`, `naoki/<step>` branches, one PR
   per step, never a PR stacked on another open PR.
2. **Decisions still reach main first** as a `cowork/` docs PR (ADR-138, ADR-142). The chat merges
   its own `cowork/` PR on `/naoki-qs` rule 00's conditions (docs only, CI green, from this repo).
3. **The merge gates are `/naoki-qs` sections 5 to 7, unchanged:** `npm run verify` green; CI
   green; the independent review by a fresh agent that has not seen the build (the `pr-reviewer`
   instructions; the general-purpose fallback on Sonnet), every mechanical check PASS and no domain
   question left that the spec does not answer word for word; cubic's findings sorted; for a PR
   touching `public/`, a looks pass. In the sandbox the looks pass runs Chrome with Playwright at
   390px and desktop on a throwaway database with the same seed; its PR comment names it
   (`Click-through: <hash> - Claude (Cowork sandbox, Playwright) ...`). The laptop's click-checker
   stays Code's.
4. **A needs-architect question still parks the step.** In a budget-skip chat Cowork answers an
   issue itself only when every choice it takes is what is already built, or a wording fix inside
   the step; its decision block says "Cowork's call ... Naoki confirms". Anything else (schema,
   permissions, money, a new behavior, a change to what staff do) waits for Naoki.
5. **Nothing goes to the restaurant PC.** No beta tag, no deploy, no restaurant data: the smoke
   list before the next tag stays Code's (USAGE-BUDGET), and readings from staff photos stay
   unchecked rows in the Sheets until a person checks them.
6. The chat ends with the usual handoff, which lists every PR it merged and every call it made
   for Naoki.

## Why
Spare weekly usage before a reset is otherwise lost, and at night Naoki is the queue's only
runner (ADR-142's "he is the bottleneck"). The gates are what replace a person reading the code
(ADR-006); keeping them unchanged keeps a Cowork-built merge as safe as a Code-built one.

## Consequences
- USAGE-BUDGET (the project's one page, off-repo): "Never a build in Cowork unless Naoki names
  the PR" gains this exception, and its "Who does what" names the budget-skip mode.
- PR comments from such a chat name the sandbox looks pass, so `/naoki-qpr` and the status script
  read them like the click-checker's.

## Reopen only if
A Cowork-built merge breaks main or a staff flow that Code's gates would have caught, or
budget-skip chats keep running the weekly limit out before the reset.

## Sources
Cowork 2026-12-14 02:05 (Naoki: "Skip the budget. If possible, go build things yourself for now,
a reset comes on 2pm monday later. Fix budgets, divisions."); ADR-006, ADR-142; `/naoki-qs`
sections 5 to 7.

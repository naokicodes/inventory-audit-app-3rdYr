---
description: Resume and finish the step /start selected — implement, verify, open the PR.
---

Proceed with the step you selected and planned in the `/start` output above.
This command finishes it. **If `/start` has not been run in this conversation,
stop and say so — run `/start` first.**

**If `/start` chose a sent-back PR** (its step 2b), fix it instead of building a
step: follow `.claude/commands/run-step.md` section 2 — check out the PR's
branch, do what the review asks and nothing more, verify, push to the **same**
branch (never force), and comment on the PR what was addressed. A merge conflict
in `server/db/migrate.js` or `server/db/schema.sql` is never resolved by you —
abort the merge and open an issue. Then report and stop.

Otherwise, follow the `/step` command's procedure from **phase 4 (implement)
through phase 7 (open the PR)**, for the already-selected step. It is the same procedure, resumed
from the plan `/start` already stated — the full detail for each phase lives in
`/step`. These guardrails are non-negotiable and are restated here on purpose:

- **Implement.** Class A decisions are yours — name each in one line and move on.
  **Class B stops you**: anything operator-visible, anything that changes a
  balance/variance/yield number, any new column or constraint, anything in
  "Things NOT to re-litigate." Open a `needs-architect` issue
  (`gh issue create --template needs-architect.md`) with both readings and **no
  recommendation**, note what you did not change, then stop. Class C: park
  silently.
- **Verify** — `npm run verify`, both lines green. If you touched `public/`, start
  the server on a throwaway database (`npm run reseed`, `npm run seed:test`, and for
  the roster or staff pages `npm run seed:roster -- --url <address>`, ADR-138), with a
  throwaway ADMIN_PASSWORD you make up set in that shell (`docs/click-through.md`,
  ADR-134), then run the Agent tool
  with `subagent_type` `click-checker`, giving it the PR number, the address, the
  step's "Claude checks" list, its Edge states and the test accounts to log in as,
  with that word for Test Admin, and the pages the step touches for its looks pass
  (ADR-118, ADR-135); fix every FAIL and LOOKS FAIL before the PR is ready, then
  run it again. If `click-checker` is not
  offered: `general-purpose` with model `sonnet`, told to follow main's
  `.claude/agents/click-checker.md`, and say in the report that the fallback ran.
  If it fails to start or Claude in Chrome is not connected, say so in the report
  and leave the "Claude checks" for the person (never a silent skip); a
  `Not checked` line is never a PASS. Whatever you changed, grep for
  who calls it and exercise the route the way the real caller does (it may post
  every row on screen), not a minimal payload of your own design.
- **Branch, commit, push, open the PR** — never to `main`, never force-push, never
  merge your own PR. After the commit and before the push, run
  `node scripts/scrub-diff.js` (ADR-150: private words, checked against a list kept off
  this public repo). `FAIL <file>:<line>` stops the push: take the private word out of
  every commit that holds it (amend or redo them: none of them was pushed yet), and run
  it again. `SKIPPED` goes in the report and the push goes on; the merge gate catches it.
  Fill `.github/pull_request_template.md` completely; do not
  use `gh pr create --fill`. If `gh` is missing, push the branch and hand over the
  compare link plus the filled template, and say plainly that the architect must
  open the PR and cannot then approve it.
- **Report** — paste the PR URL and the verbatim `npm run verify` output, then
  stop. Do not merge.

Verify, don't assert — run it and paste the real output; never report something
as done or pushed because you believe it is.

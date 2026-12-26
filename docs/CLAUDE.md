# docs - what to build, and why

Some files here are huge. **Read one section, never the whole file**: grep for the heading, then
read that part.

| To find | Open |
|---|---|
| Where the repo stands now | Run `node scripts/status-report.js`, not a doc |
| What to build next, in order | `dispatch-queue.md`: the step's own section and its Touches |
| A step's full spec | `session-status.md`, that step's section only (command below) |
| **Why something was decided** | `decisions/README.md` (the index), then that one ADR |
| How an area works at the restaurant, and how staff will use it | `areas/README.md` (the map), then that one area |
| Tables, formulas, signs, units | `data-model.md` |
| Commissary, deliveries, the activity log | `commissary-and-stock-receipts.md` |
| Loyverse sales rules | `loyverse-sync.md` |
| What the app is and is not | `scope.md`, `tech-stack.md` |
| The auditor's day | `daily-workflow.md` |
| How a page should look, and how it is checked | `ui-conventions.md`, `click-through.md` |
| Standing rules | `rules-for-claude-code.md`: the Digest, then a rule's own section |
| What you may start or decide alone | `engineer-role.md`, `decision-authority.md` |
| Plain description for people outside the build | `official/` |
| How the project is run (older guides) | `workflow-guide.md`, `web-vs-claude-code.md`, `testing-plan.md` (a draft), `autopilot-guide.md` (not active) |
| Old reasoning only | `session-history.md`, `changelog.md`, `archive/handoffs/`, `reviews/` |

One step's spec, from Bash:

    git show origin/main:docs/session-status.md | awk '/^## Step <step-id> -/{f=1;print;next} /^## /{f=0} f'

## Rules here

- In a spec, a dated block (Decisions, Changed, Added) overrides the text it names. Read them all.
- A later ADR wins over an earlier one: check the Status line for "superseded".
- If an ADR and `session-status.md` disagree, stop and ask Naoki.
- Never build from `archive/`, `session-history.md` or `reviews/`.
- Decisions, specs and ADRs change only through a Cowork docs PR, never inside a code PR (ADR-138).
- This repo is public: no staff names, prices, costs or photos in any doc (ADR-009).

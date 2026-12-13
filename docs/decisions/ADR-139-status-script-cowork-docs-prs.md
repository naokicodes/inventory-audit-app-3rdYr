# ADR-139 One status script for Code and Cowork; Cowork's answers come back as docs PRs

- Status: Accepted 2026-12-05; amended by ADR-142 (cowork/ PRs by default; status copies to
  AuditApp-Assets\exports)
- Decided by: Naoki
- Supersedes: none; amends ADR-138 decisions 4 and 5 (how decisions reach main, the ferry)

## Context
On 2026-12-05 a roster fix waited a night on one missing link. `/naoki-qs` stopped with an
eight-line summary of issue #126; Cowork had to fetch the issue itself; its answer went back as a
`.patch` file to apply with `git am`, a third way beside drop-ins and branch pushes, and it was
never applied, so PR #125 stayed blocked. `/naoki-status` helped, but it is a prompt the model
follows step by step: many calls, room to leave a part out, and `gh pr list` uses GraphQL, which a
Cowork sandbox cannot call. Naoki, 2026-12-05: "we've been frequently going back and forth with
incomplete data and repeating calls".

## Decision
1. **One script says where the repo stands:** `node scripts/status-report.js` (`npm run status`).
   It reads git and `gh api` REST paths only, so it runs the same on the laptop and in a Cowork
   sandbox, and it writes one Markdown report: main and CI, tags, open PRs (CI, review, merge
   state, files), the week's merges, issues, the queue's open steps with their PRs, the drop-ins
   inbox and unanswered to-cowork notes where the laptop folders are reachable, and **For Cowork**:
   every needs-architect issue, every parked PR's body and comments, and every unanswered note, in
   full. A part it cannot read is named as unknown, never left out. Output goes outside the repo.
2. **Every stop that waits on Cowork hands over the report**, not a summary: `/naoki-qs` saves it
   to Downloads and copies it to the clipboard before its report. `/naoki-status` (user-level) is
   that one command.
3. **Cowork reads the repo itself when it has a sandbox:** it runs the script there first, so a
   chat starts from real state without a paste.
4. **Cowork's answers come back one way:** a docs-only PR on a `cowork/<date>-<topic>` branch when
   the chat can push (a sandbox with the repo attached), else a drop-in (unchanged). Never a patch
   file. Naoki's `/naoki-qs` merges open `cowork/` PRs first when every file is under `docs/` and CI
   is green; they are decisions already made with Naoki and are not reviewed again.
5. A Cowork chat with a sandbox may also build a step (as for #124, #125, #128): the PR is the
   hand-over and `/naoki-qs <n>` checks it like any other.

## Why
A script cannot forget a section or paraphrase a question, and costs no model calls on the laptop.
Reading the repo in the sandbox removes the paste. One return path removes the step Naoki missed.

## Consequences
- `scripts/status-report.js`, `npm run status`; `.claude/commands/naoki-qs.md` (section 3 step
  00, the section 5 decision line, section 8's stop); `CLAUDE.md` - all in PR #129. This ADR reaches
  main by itself, as a Cowork docs PR (its own rule), ahead of #129.
- The user-level `/naoki-status` (`Desktop\Naoki\dropins\_setup\naoki-status.md`) becomes "run the
  script, copy, print the path"; Naoki copies it to his commands folder.
- The project's usage notes: "where are we?" in a Cowork chat with a sandbox is the script, one call.

## Reopen only if
The script's report grows past what a chat should read in one go, or `cowork/` PRs start carrying
anything but decisions.

## Sources
Cowork 2026-12-05 (Naoki: "check repo state for roster and our workflow for naoki-status and other
summary info for Cowork ... fix and complete roster"); the 12-05 #126 patch that never reached main.

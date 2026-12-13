# ADR-142 Cowork reads the repo and the laptop itself; Cowork's decisions reach main as cowork/ PRs

- Status: Accepted 2026-12-13
- Decided by: Naoki
- Supersedes: none; amends ADR-139 decisions 2 and 4 (where the status copy goes; the drop-in
  becomes the fallback)

## Context
Until 12-12 a Cowork chat could not see GitHub (PRs, issues, CI) or Naoki's laptop folders, so
every hand-over went through him: he pasted `/naoki-status`, ran `/naoki-dropins` for each
decision, and carried each to-cowork note into a new chat. On 12-12 and 12-13 a Cowork chat
attached the repo with push (PRs, CI and issues readable through `gh api` REST) and read the
laptop through a read-only folder grant (inbox, notes, the working repo's branch). On 12-13 it
found the working repo itself (`Desktop\Naoki\Coding Files\VScode\3rd Year\inventory-audit-app-3rdYr`),
which no Cowork chat had been able to locate before. Naoki, 2026-12-05: he is the bottleneck in
the Code/Cowork flow.

## Decision
1. **Cowork's decisions reach main as a docs-only PR on a `cowork/<date>-<topic>` branch by
   default.** A drop-in in `Desktop\Naoki\dropins` is the fallback, only when the chat cannot
   attach the repo with push. Naoki's `/naoki-qs` merges open `cowork/` PRs first (ADR-139,
   unchanged).
2. **Cowork reads Code's questions itself.** A needs-architect issue is read with `gh` in the
   sandbox; a to-cowork note is read through a read-only grant on `Desktop\Naoki`. Naoki opens a
   Cowork chat and names it ("answer #137", "notes"); he pastes nothing. Cowork's answer goes in
   the `cowork/` PR, whose body carries `Closes #<n>` for an issue and `Answers:
   to-cowork-<...>.md` for a note. When `/naoki-qs` merges that PR, it writes the note's
   `.answered` marker (Cowork's grant is read-only).
3. **Status copies go to `Desktop\Naoki\AuditApp-Assets\exports`**, not Downloads: `/naoki-qs`'s
   stop, `/naoki-status`, `/naoki-qpr` and `/naoki-qi`. A Cowork chat still runs
   `scripts/status-report.js` in its sandbox first; the copy is for a chat without one.
4. **New step branches are `naoki/<step>`.** Marble left on 2026-11-30; old `marble/` branches
   are finished under their names.
5. **`/naoki-dropins` (user-level, the fallback)** files each drop-in's commit message with its
   script, and when the repo is on another branch it switches to main only when nothing is lost
   (no change outside `graphify-out`, nothing unpushed), applies, and switches back.
6. **One housekeeping pass** in the same step: local branches already merged into main, merged
   remote branches, the old overnight-runner clone and `_to_delete` go; unmerged branches are
   listed and kept.

## Why
Each paste, inbox run and carried note was a trip through Naoki with a chance to miss it (the
12-05 patch that was never applied). Now that Cowork can read GitHub and the laptop, the trips
can go. A PR also shows its diff and CI before it lands, which a drop-in does not.

## Consequences
- Step workflow-v2 (Sonnet): `CLAUDE.md`, `.claude/commands/naoki-qs.md`, `naoki-qpr.md`,
  `naoki-qi.md`, `docs/engineer-role.md`, the user-level `naoki-status` and `naoki-dropins`
  sources in `Desktop\Naoki\dropins\_setup\`, and the housekeeping pass.
- This ADR reaches main as a `cowork/` PR (its own rule), ahead of workflow-v2.
- The project's usage notes (claude.ai, not the repo) are cut to one page the same day.

## Reopen only if
Attaching the repo with push is refused for several Cowork chats in a row (then the drop-in is the
default again), or a `cowork/` PR carries anything but decisions.

## Sources
Cowork 2026-12-13 (process chat; Naoki: "fix divide of cowork/code"; "this will be our very first
cleanup ... let's do our bets, adapt, improve, and learn"); the 12-12 handoff's process agenda.

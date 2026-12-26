# ADR-152 Graphify leaves the repo: folder guides and search instead

- Status: Accepted 2026-12-27
- Decided by: Naoki (06:50: uninstall it, after the folder guides are pushed)
- Supersedes: the 2026-09-02 "graphify-out/ commit policy" entry in session-status.md; amends rule 22
  in docs/rules-for-claude-code.md ("graphify or grep" is now "the folder's guide, then grep")

## Context
graphify (a code graph Claude Code can query) was added on 2026-08-31 to stop sessions reading whole
files. It helped early on, mostly by finding the right doc. By December:
- The graph in the repo was from 2026-09-04 and knew 39 of 125 JavaScript files. `/step` discards
  graph changes, and the separate refresh commits stopped.
- Asked how Fill puts staff into the roster, that graph pointed to the settings page and old history.
- It was called twice in 17 sessions (docs/reviews/token-use-2026-11-22.md), while CLAUDE.md told
  every session to ask it first and two hooks ran on every search and file read.
- A fresh graph built without its AI pass did not see the code inside our `.html` pages, over a third
  of the app's JavaScript, and missed one of the four files that use a function. grep found all four.
- An outside test Naoki brought (one other repo, 27 runs) found no token saving over plain Claude Code.

Claude Code does not read the repo when a session starts. It searches, then opens the files it picks.

## Decision
1. **graphify goes:** the graph, its skill, its two hooks, its CLAUDE.md section, its git settings, and
   the setup steps that installed it.
2. **Finding a file:** the folder's guide (ADR-151). **Finding who uses something:** grep, `*.html` too.
3. **`graphify-out/` is ignored whole.** A graph made on a PC can hold text from the private notes kept
   there, so it must never reach this public repo.

## Why
A stale map that is asked first is worse than no map. The guides are short, live beside the code, and
change in the same PR as the code.

## Consequences
- The old graph stays in git history. It was checked on 2026-12-27: no private notes, names of private
  files, passwords or emails.
- On each PC that has it, by hand: before pulling this change, `graphify hook uninstall` and
  `git checkout -- graphify-out .gitattributes` (local graph changes block the pull); after it,
  `graphify uninstall --purge` and `uv tool uninstall graphifyy`.
- CodeGraph, a similar tool, was looked at and not taken: the same blind spot for the pages.
- `docs/web-vs-claude-code.md` keeps the 2026-08-31 reasoning, marked as history.

## Reopen only if
Sessions keep failing to find code by search and guides, or the app grows many times over. Then test
on this repo first: the same questions with and without the tool, counting tokens and wrong answers.

## Sources
Cowork 2026-12-27 06:31-07:10 (the test on this repo's code, three questions); ADR-118; ADR-151;
docs/reviews/token-use-2026-11-22.md; code.claude.com/docs/en/memory.

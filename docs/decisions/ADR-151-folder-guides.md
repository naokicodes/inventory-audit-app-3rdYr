# ADR-151 Folder guides: each main folder tells Claude Code what is in it

- Status: Accepted 2026-12-27
- Decided by: Naoki (the guides, 06:37); their layout and the upkeep rule by Cowork
- Supersedes: none

## Context
On 2026-12-27 Naoki asked why Claude Code lacks the context a chat has, and pointed to Jake Van
Clief's folder method (Interpretable Context Methodology), where every folder says what it holds and
when to use it. `docs/areas/README.md` already works that way. `server/`, `public/` and `scripts/`
had nothing: a session found its way by searching, or by the graphify graph saved in this repo,
which dates from 2026-09-04 and knows 39 of today's 125 JavaScript files.

Claude Code does not read a repo whole. It searches and opens the files it picks. It loads a
subfolder's CLAUDE.md, or a rule in `.claude/rules/` with `paths`, once it opens a file there.

## Decision
1. **Six guides:** `server/engines`, `server/routes`, `server/db`, `scripts` and `docs` each have a
   `CLAUDE.md`. The one for `public/` is `.claude/rules/public.md`, because the server serves
   everything in `public/` to every phone.
2. **Each guide has** a line for every file except tests and `.gitkeep` (files that belong together may
   share one; `docs/` lists its subfolders, not their files), the rules that apply there, and what
   never to do. It points to the full rule or doc instead of repeating it, and stays under 80 lines.
3. **Upkeep:** a PR that adds, renames or removes a file in a guided folder, or changes what it is
   for, updates its line in the same PR. The guide counts as part of the step's Touches. It is a map,
   not a decision, so it may ride in a code PR (ADR-138 is about decisions).
4. **If a guide and the code disagree, the code is right.**

## Why
A guide costs under a thousand tokens, only in sessions that open that folder, and saves the searches
that find the way. It also holds what a search or a graph cannot show: which file is the one place
for a thing, who opens the transaction, what never to do.

## Consequences
- The root CLAUDE.md lists the guides and the upkeep rule.
- Nothing about graphify changes here. Naoki decided at 06:50 the same day to remove it; that is its
  own PR and record.
- Codex reads AGENTS.md, not CLAUDE.md. When it joins in January 2027, it gets one that points here.
- A test that every file has a line would be code, so it is not in this docs PR. It becomes a step if
  Naoki wants it, or if the guides drift.

## Reopen only if
A guide sends a session to the wrong file twice, or keeping them current costs more than they save.

## Sources
Cowork 2026-12-27 06:31-06:50; Van Clief and McDermott, arXiv 2603.16021;
code.claude.com/docs/en/memory; docs/reviews/token-use-2026-11-22.md; ADR-118; ADR-138.

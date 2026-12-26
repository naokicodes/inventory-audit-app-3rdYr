## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).

## Folder guides (ADR-151)

Each main folder has a short guide: what each file is for, which one to open for a task, and what
never to do. It loads by itself when you open a file in that folder.

- Guides: `server/engines/CLAUDE.md`, `server/routes/CLAUDE.md`, `server/db/CLAUDE.md`,
  `scripts/CLAUDE.md`, `docs/CLAUDE.md`, and `.claude/rules/public.md` for `public/`.
- To find which file to open, read the folder's guide first, then search. Never read a whole folder
  to find your way.
- A PR that adds, renames or removes a file in one of these folders, or changes what it is for,
  updates that file's line in the guide in the same PR. The guide counts as part of every step's
  Touches. It is a map, not a decision, so ADR-138 does not apply to it.
- If a guide and the code disagree, the code is right: fix the line.

## Where to work: Code or Cowork

If the answer is in the repo, the work happens here in Code. If it needs the restaurant, the staff, the Excel workbooks or a design choice across areas, it belongs in Naoki's Cowork (claude.ai Project) chat.

- When a build or check hits such a question: stop, write `%USERPROFILE%\Desktop\Naoki\AuditApp-Assets\exports\to-cowork-<YYYY-MM-DD>-<topic or PR>.md` (e.g. `-pr132`; letters, numbers and hyphens only; if the path exists, add `-2`, `-3` until it is unused: never overwrite an earlier note; the question, what you checked, the files involved) and end the note's last line with: open a fresh Cowork chat and say "notes" (Cowork reads the note itself; nothing to paste). Never write private restaurant or staff details into this repo (it is public).
- When a build parks a question as a needs-architect issue, write each choice as:
  1. What the staff or supervisor would see (plain words, no code).
  2. Two or three numbered options, your recommendation first, with one line on why.
  3. What each option changes in the code: a row for each option (up to three), with files, and schema yes or no.
  4. The spec line or ADR it comes from.

  A recommendation is not permission: the step stays parked, and nothing is built on any option, until Cowork answers the issue.

  Put the points left out of the step (including cubic's findings) in the issue too, so one issue holds everything that waits on Cowork.
- One PR per step, on `main`: never stack a step's PR on another open PR. A step that needs another PR's code waits for that merge. A step with no section in `docs/dispatch-queue.md` is not built: stop and ask for the Cowork PR.
- Git: never amend a pushed commit; add a new commit (the hook blocks force pushes).
- Decisions never ride in a code PR (ADR-138): a `**Decisions <date>` or `**Added <date>` block in `docs/session-status.md`, or an ADR, reaches main by Cowork, never on a step's branch: a docs-only PR on a `cowork/` branch (the default; merged first by Naoki's `/naoki-qs`) or, only when Cowork cannot push, a drop-in (ADR-139, ADR-142). A build that needs one parks (needs-architect issue), and the PR is rebuilt on top of main once it lands.
- Where the repo stands: `node scripts/status-report.js` (ADR-139), never a summary from memory. A stop that waits on Cowork saves it in `AuditApp-Assets\exports` and copies it to the clipboard (`/naoki-qs` section 8).
- Laptop paths: the working repo `%USERPROFILE%\Desktop\Naoki\Coding Files\VScode\3rd Year\inventory-audit-app-3rdYr`, `%USERPROFILE%\Desktop\Naoki\AuditApp-Assets` and the inbox `%USERPROFILE%\Desktop\Naoki\dropins`.
- Old chats: `%USERPROFILE%\Desktop\Naoki\AuditApp-Assets\chat-archive\` holds Naoki's exported claude.ai chats, one Markdown file per chat (`index.md` lists them). Search them with grep for a named question only; never read the folder whole.

# ADR-150 Dev guards: .env is never read by Claude, every PR is checked for private words, schema steps follow one checklist

- Status: Accepted 2026-12-24
- Decided by: Naoki ("Please do what you can", 06:21, on Cowork's picks from the Claude Code Setup
  recommender, 06:19)
- Supersedes: ADR-118 in part (a third subagent, public-repo-scrubber, beside pr-reviewer and
  click-checker)

## Context
On 2026-12-24 Naoki ran Anthropic's Claude Code Setup recommender on the repo. Cowork took three of
its picks and left the rest (a test-after-edit hook, an LSP plugin, a security plugin) for later:
- nothing stops a Read or a `cat` of `.env` from putting the Loyverse tokens, the admin password and
  the cookie secret into a transcript;
- "Never write private restaurant or staff details into this repo" (CLAUDE.md) is the repo's most
  important rule, and nothing checks it: pr-reviewer checks correctness, cubic does not know the names;
- portion-out and purchaser-run add tables soon, and a schema change has to agree in several places
  (schema.sql, migrate.js where a table changes, the write-path allowlist, the seeds, data-model.md).

## Decision
1. **A PreToolUse hook, scripts/guard-env.js,** blocks Claude from reading, editing or printing
   `.env` (and `.env.*` other than `.env.example`), as guard-db.js blocks deleting the database.
2. **A subagent, public-repo-scrubber (Sonnet, read-only),** compares a PR's diff against a list of
   private words kept outside the repo (`AuditApp-Assets\people\private-terms.txt` on the laptop) and
   answers PASS or FAIL with file and line only, never the word. `/naoki-qs` runs it as a merge gate;
   `/continue` runs it before a push. No list on the machine: SKIPPED, with a line in the report.
3. **A skill, schema-change,** holds the checklist every step with `server/db/schema.sql` in its
   Touches follows.

## Why
The tokens and the names are the two things a public repo and a chat transcript must never hold;
both checks are cheap and run without Naoki. A checklist stops the half-done schema change that
caused the write-path bugs audit-write-paths.js records.

## Consequences
- Step dev-guards (Opus 5.6, Medium), after photo-import.
- Naoki or a Cowork chat keeps the word list current (staff, supplier and place names, nicknames).

## Reopen only if
The guard blocks work a step needs (then the step names the exact command), or the scrubber's word
list turns out to flag ordinary words more than once a week.

## Sources
Cowork 2026-12-24 06:13-06:21 (the recommender's two passes, pasted); CLAUDE.md; ADR-118;
scripts/guard-db.js; scripts/audit-write-paths.js.

# ADR-150 Dev guards: a hook keeps Claude from reading .env, a script checks every PR for private words, schema steps follow one checklist

- Status: Accepted 2026-12-24
- Decided by: Naoki ("Please do what you can", 06:21, on Cowork's picks from the Claude Code Setup
  recommender, 06:19); the details by Cowork after cubic's review of PR #156
- Supersedes: none

## Context
On 2026-12-24 Naoki ran Anthropic's Claude Code Setup recommender on the repo. Cowork took three of
its picks and left the rest (a test-after-edit hook, an LSP plugin, a security plugin) for later:
- nothing stops a Read or a `cat` of `.env` from putting the Loyverse tokens, the admin password and
  the cookie secret into a transcript;
- "Never write private restaurant or staff details into this repo" (CLAUDE.md) is the repo's most
  important rule, and nothing checks it: pr-reviewer checks correctness, cubic does not know the names;
- portion-out and purchaser-run add tables soon, and a schema change has to agree in several places
  (schema.sql, migrate.js and connection.js where a table changes, the write-path allowlist, the
  seeds, data-model.md).

## Decision
1. **A PreToolUse hook, scripts/guard-env.js,** blocks Claude from reading, editing or printing
   `.env` (and `.env.*` other than exactly `.env.example`), as guard-db.js blocks deleting the
   database. It stops accidents, not a determined bypass (a command that builds the name at run time,
   or a whole-folder read without the name): those are covered by the rule in CLAUDE.md, and the
   test file names the cases it does block.
2. **A script, scripts/scrub-diff.js, checks a PR's added lines** against a list of private words
   kept outside the repo (`AuditApp-Assets\people\private-terms.txt` on the laptop). It prints only
   `PRIVATE WORDS: PASS`, `FAIL <file>:<line>` or `SKIPPED (<reason>)`, never a word or a line's
   text, so the list never enters a model's context. `/naoki-qs` runs it as a merge gate; `/continue`
   before a push. On the laptop, SKIPPED blocks the merge until the list is back. A Cowork chat
   merging a docs PR runs it with the list read through the laptop link, or says in the PR that it
   could not.
3. **A skill, schema-change,** holds the checklist every step with `server/db/schema.sql` in its
   Touches follows.

## Why
The tokens and the names are the two things a public repo and a chat transcript must never hold;
both checks are cheap, run without Naoki, and the word check needs no model at all. A checklist
stops the half-done schema change that caused the write-path bugs audit-write-paths.js records.

## Consequences
- Step dev-guards (Opus 5.6, Medium), after photo-import.
- Naoki or a Cowork chat keeps the word list current (staff, supplier and place names, nicknames).
  The first list was written by Cowork on 2026-12-24.

## Reopen only if
The guard blocks work a step needs (then the step names the exact command), or the word list flags
ordinary words more than once a week.

## Sources
Cowork 2026-12-24 06:13-06:40 (the recommender's two passes, pasted; cubic on PR #156); CLAUDE.md;
ADR-118; scripts/guard-db.js; scripts/audit-write-paths.js; server/db/connection.js.

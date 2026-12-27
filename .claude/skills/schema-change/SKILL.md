---
name: schema-change
description: The checklist for a step that changes the database schema (its Touches has server/db/schema.sql). /naoki-qs section 4 says when to read it.
disable-model-invocation: true
---

# A step that changes the schema

A schema change has to agree in several places. Go through every line before the PR is ready, and
name in the PR any line that does not apply. `server/db/CLAUDE.md` says what each file is for.

1. **A new table:** `CREATE TABLE IF NOT EXISTS` in `server/db/schema.sql`. The restaurant PC's
   beta.db gains it at its next start.
2. **A changed table:** `schema.sql` **and** a guarded function in `server/db/migrate.js`. `CREATE
   TABLE IF NOT EXISTS` never changes a table that already exists. The function is **imported and
   called in `server/db/connection.js` with the others, before schema.sql runs**, and has its test
   in `server/db/migrate.test.js`. Follow `migrateStockReceiptsNullableDestination`.
   `SCHEMA_VERSION` (`connection.js`) goes up when something is changed or dropped, not when the
   step only adds.
3. **Every new write path:** `scripts/write-path-allowlist.json` loses the entries this step now
   writes, and `npm run audit:write-paths` stays clean. A new entry there is not yours to add: ask.
4. **Seeds and fixtures,** when the table holds starting data: `seed-data.json`, `seed-data-B.json`,
   `commissary-seed-data.json`, `seed.js` that loads them, and their tests
   (`server/db/seedData.test.js`).
5. **Backups:** `server/db/backup.js` needs no change for a new table (`VACUUM INTO` copies the whole
   database). A file kept beside the database does need one.
6. **Docs:** `docs/data-model.md` is Cowork's, at the step's close. Never on the step's branch; say
   in the PR what it has to gain.

Never settle a merge conflict in `schema.sql` or `migrate.js` yourself: stop and report it.

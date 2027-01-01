# server/db - the database, who may do what, and backups

SQLite through Node's built-in `node:sqlite`. What every table and column means:
`docs/data-model.md`.

| File | Open it for |
|---|---|
| `schema.sql` | Every table. Runs at each start, so it only adds what is missing |
| `migrate.js` | Changes to tables that already exist on someone's PC |
| `connection.js` | Opens the file, calls the migrations in order, then runs schema.sql. Holds `SCHEMA_VERSION` |
| `dbPath.js` | Which file is used (`DB_PATH`), and which files may never be reset |
| `activityLog.js` | `withTransaction` and `logActivity` |
| `permissions.js` | **The one place that answers "may this person do X here"**: `can`, `canAnySite`, the switches, roles, hidden costs |
| `siteAccess.js` | Which sites a person may use, and which site a row belongs to |
| `backup.js` | One-file backups, putting one back, and the copy of the receipt photos (`photos/`, kept beside the database) |
| `seed.js` + `seed-data.json`, `seed-data-B.json`, `commissary-seed-data.json` | First data: Restaurant A, FC, the commissary |
| `testAccounts.js` | The fake "Test ..." logins |
| `loyverse-name-map.json` | Loyverse item names to our dishes and groups |

## Changing a table

All of these agree in the same PR:

1. `schema.sql`, for a new install.
2. `migrate.js` and its call in `connection.js`, for a table that already exists. `CREATE TABLE IF
   NOT EXISTS` cannot change one.
3. `SCHEMA_VERSION`, only when something is changed or dropped, not when it only adds.
4. Something writes every new column, or it has a line with a reason in
   `scripts/write-path-allowlist.json`. `npm run verify` checks this.
5. `docs/data-model.md`, and the seeds if they fill the table.

## Never

- Delete, move or overwrite `inventory.db` or its `-wal` / `-shm` files (rule 24), or reseed
  `beta.db`. Use another file through `DB_PATH` for tests.
- Change a sign, a unit or a table name from `data-model.md` without asking.
- Put test accounts in `inventory.db` or `beta.db`.
- Write real prices, costs or staff names into a seed file. This repo is public.

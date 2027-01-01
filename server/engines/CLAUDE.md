# server/engines - the calculations and the rules of each feature

A route (`server/routes`) checks the request and who is asking; the engine here does the work.
Find the file below, open that one, and grep its `module.exports` before reading it whole.
Every engine has its test beside it (`<name>.test.js`).

| File | Open it for |
|---|---|
| `auditEngine.js` | Landing (restaurant): beginning, new, usage, expected, variance; portions; the day's audit. **The core.** |
| `commissaryAuditEngine.js` | The same for the commissary: stock in, backed up, usage, variance |
| `commissaryYieldEngine.js` | Yield log: loss %, status, excess loss, allowed leeway |
| `monthOpening.js` | The month's opening recount, restaurant and commissary. The only hard block in the app |
| `blindCount.js` | Saving a count (a person's, or one the photo import writes), who counts blind, recount orders, count history |
| `photoImport.js` | Photo import: reads the pasted lines, says what each would do, writes them. A person's number always stays |
| `loyversePreview.js` | Sales read from Loyverse for a date, matched by `server/db/loyverse-name-map.json`. Writes nothing |
| `loyverseReport.js` | Text report of what each wildcard in the name map caught |
| `roster.js` | The week: entries, day offs, absent, leave, swap, Start the week, Fill and undo, short rows, head count. Largest file here |
| `staff.js` | People on the roster: main station, covers, access, linked login |
| `stations.js` | Stations, their shift rows, and the sheets a station opens |
| `tonightPicks.js` | Who works a station's sheets tonight |
| `sheetDefinitions.js` | Which sheets each site has, and the engine each uses |
| `sideItems.js` | Side items (veggies, pantry, bar): catalog, units, which sheet lists them |
| `suppliers.js` | Suppliers, and each item's main and backup |
| `poLines.js` | A day's order lines per restaurant |
| `purchaseRuns.js` | A purchaser's run: cash, receipts and their photos, fares, tips, cash outs, the short |
| `staffMealSettings.js` | Staff meal slots, budgets, rice rates |

## Rules here

- Calculated values are worked out from the input tables every time, never stored (rule 4).
  Formulas, signs and units: `docs/data-model.md`. Positive variance = shortage.
- `auditEngine.js`, the two commissary engines and the two `loyverse*` files only read. Keep them so.
- **Who opens the transaction,** so a change and its `activity_log` row are saved together:
  - the engine does: `roster`, `staff`, `stations`, `tonightPicks`, `staffMealSettings`, `photoImport`
  - the route must wrap the call in `withTransaction`: `sideItems`, `suppliers`, `poLines`, `purchaseRuns`
  - `blindCount` and `monthOpening` open their own where they write more than one row, and write no
    `activity_log` row (counts keep their history in `count_entries`)
- Bad input writes nothing, and comes back in one of two ways. `blindCount` and `monthOpening` return
  `{ status, error }`, which the route must check; the others throw an Error with a `status`.
- A date means the business date (8am to 8am, Manila): use `server/businessDay.js`, never the clock.
- Audit and yield changes are tested with real spreadsheet numbers (rule 6).

## Never

- Match a commissary meat to a restaurant meat by its code (rule 15).
- Fill in a missing recipe quantity by guessing (rule 11).
- Let a Loyverse failure stop the audit (rule 14).

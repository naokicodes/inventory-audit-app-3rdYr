# server/routes - the API

One file per area, all mounted under `/api` in `server/index.js`. A route reads the request, checks
who is asking, calls an engine (`server/engines`) and answers. Each has its test beside it.

| File | Paths under /api | Page |
|---|---|---|
| `auth.js` | `/auth/*`; also `currentUser`, which sets `req.user` | login |
| `dailyAudit.js` | `/daily-audit*`, `/restaurants` | daily-audit (Landing) |
| `commissary.js` | `/commissary/*`: audit, yield log, shipments, adjustments, conversions. Largest file here | commissary, commissary-shipments, terminal |
| `stockReceipts.js` | `/stock-receipts*` | stock-receipts |
| `allocations.js` | `/allocations*` | allocations |
| `sales.js` | `/sales` | sales (Typed sales) |
| `loyverse.js` | `/loyverse/preview`, read-only | kitchen-sales |
| `dashboard.js` | `/dashboard/stock-rollup` | dashboard |
| `history.js` | `/history*`, read-only | history |
| `commands.js` | `/commands/*` | the command panel |
| `settings.js` | `/settings/*` | settings (its shipment presets and conversions are in `commissary.js`) |
| `roles.js` | `/roles*`, `/users/:id/*` | roles |
| `staff.js` | `/staff*`, `/stations*` | staff |
| `roster.js` | `/roster/*`, `/tonight*` | roster |
| `sideItems.js` | `/side-items*`, `/side-item-links` (the path for an item's suppliers is in `suppliers.js`) | no page of its own yet |
| `suppliers.js` | `/suppliers*`, `/side-items/:id/suppliers` | suppliers |
| `poLines.js` | `/po-lines*` | po (Order) |
| `purchases.js` | `/purchases*`, `/purchase-receipts/:id/photo` (the one route that takes a JPEG body). Every route needs a login | purchases |
| `photoImport.js` | `/photo-import`, `/photo-import/preview`. The switch is checked per line, in the engine | photo-import |

## Who may do what, in this order

1. `auth.js` `currentUser` sets `req.user` (null when logged out).
2. `server/middleware/requireSiteAccess.js` checks the site for the scoped paths listed inside it.
   A new path that belongs to a site is added there.
3. A protected route asks `can(db, user, '<switch>', <site>)` from `server/db/permissions.js`, or
   uses `requireAdmin`: logged out = 401, not allowed = 403. Many reads are open to a logged-out
   phone on purpose; the note at the top of each file says which. `roles.js` leaves its write checks
   to `permissions.js` itself.

## Rules here

- New number and date fields go through `server/validate.js`. Some older routes still convert by hand:
  do not copy that.
- A write to `stock_receipts` or `commissary_yield_log` logs to `activity_log` in the same
  `withTransaction`; their deletes are soft (rule 9). Newer features log too: follow the step's spec.
- Scoped paths only, never a bare `router.use`: every router shares `/api`, so it would catch the
  others' requests.
- Costs never go out to someone without `see_costs` (`withoutCosts`, `costFilter`).
- A new route file is mounted in `server/index.js` above `apiNotFound`.

## Never

- Add a login or role rule that no spec names: stop and ask.
- Put a formula here. It belongs in the engine.

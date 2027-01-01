-- Database schema for the Inventory Audit App.
-- Matches docs/data-model.md exactly - see that file for the reasoning
-- behind each table. Do not add/rename/remove columns here without
-- updating that doc first (it's the source of truth, not this file).
--
-- Only INPUT tables and lookup/reference tables are created here.
-- Calculated values (beginning stock, usage, expected ending, variance,
-- portion tracking) are NEVER stored as tables - they're computed by the
-- audit engine on read. See data-model.md section 6 for those formulas.

-- 1. restaurants
CREATE TABLE IF NOT EXISTS restaurants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1  -- boolean: 0 or 1
);

-- 2. meats
CREATE TABLE IF NOT EXISTS meats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  meat_code TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'unit')),
  cost_per_unit REAL,
  active INTEGER NOT NULL DEFAULT 1,
  recount_required INTEGER NOT NULL DEFAULT 0,  -- step 26a-ii: 0/1, "Recount at month start"
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  UNIQUE (restaurant_id, meat_code)
);

-- 3. dishes
CREATE TABLE IF NOT EXISTS dishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  dish_code TEXT NOT NULL,
  name TEXT NOT NULL,
  prep_type TEXT NOT NULL CHECK (prep_type IN ('DIRECT', 'BATCH_PREPPED')),
  cost_per_portion REAL,
  active INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  UNIQUE (restaurant_id, dish_code)
);

-- 4. recipe_bom (the engine - links dishes to the meats they use)
CREATE TABLE IF NOT EXISTS recipe_bom (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dish_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,
  quantity REAL NOT NULL,
  effective_from TEXT NOT NULL,   -- date, ISO format YYYY-MM-DD
  effective_until TEXT,           -- date, nullable = current version
  FOREIGN KEY (dish_id) REFERENCES dishes(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id)
);

-- 5. Daily input tables

-- stock_receipts: unified log of everything received at a restaurant,
-- whether shipped from the commissary or delivered direct. Replaces the
-- old new_stock table (see docs/commissary-and-stock-receipts.md) -
-- new_stock has been retired as of the Stock Receipts page (step 4).
-- No unique constraint on (restaurant_id, meat_id, business_date):
-- deliveries are irregular and can repeat within a day. new_stock(meat,
-- date) becomes SUM(quantity) over matching non-deleted rows for that
-- date - see data-model.md section 5/6.
--
-- restaurant_id/meat_id are nullable as of step 9 (2026-08-28): NULL on
-- both together represents an "Unallocated" commissary shipment - shipped
-- from the commissary but not yet assigned to a restaurant. Only valid
-- when source = COMMISSARY (a DIRECT receipt always has a restaurant).
-- See data-model.md section 5 and commissary-and-stock-receipts.md Part 2.
-- NOTE: this table may already exist with the OLD NOT NULL constraints in
-- someone's local inventory.db - CREATE TABLE IF NOT EXISTS below cannot
-- loosen that retroactively. server/db/migrate.js handles the one-time
-- rebuild for pre-existing databases; it runs before this file, in
-- connection.js.
CREATE TABLE IF NOT EXISTS stock_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER,
  meat_id INTEGER,
  business_date TEXT NOT NULL,    -- ISO format YYYY-MM-DD
  quantity REAL NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('DIRECT', 'COMMISSARY')),
  commissary_meat_id INTEGER,     -- set only when source = COMMISSARY
  notes TEXT,
  photo_path TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,                -- soft delete only, no hard DELETE
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id),
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  -- Both null together, and only for a COMMISSARY-source row (an
  -- Unallocated shipment). A DIRECT receipt must always have a
  -- restaurant+meat; a COMMISSARY receipt may have both, or neither.
  CHECK (
    (restaurant_id IS NOT NULL AND meat_id IS NOT NULL)
    OR (restaurant_id IS NULL AND meat_id IS NULL AND source = 'COMMISSARY')
  )
);

CREATE TABLE IF NOT EXISTS ending_actual (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  quantity REAL NOT NULL,
  notes TEXT,
  photo_path TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id),
  UNIQUE (restaurant_id, meat_id, business_date)
);

-- An authoritative declared balance for a meat on a specific date (step
-- 26a, session-status.md) - covers month start, new-restaurant onboarding,
-- and a post-recount reset with one concept. getBeginningStock
-- (auditEngine.js) prefers a declared opening for a given date over the
-- prior day's ending_actual; absent both, it carries the prior day's
-- ending_calculated forward. UNIQUE includes business_date - a meat can
-- have a declared opening on more than one date now, not just once ever.
CREATE TABLE IF NOT EXISTS opening_stock (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  quantity REAL NOT NULL,
  -- step 26a-ii: how the opening was entered at month start. NULL only for
  -- openings written before that step.
  opening_source TEXT CHECK (opening_source IN ('RECOUNT','COPY')),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id),
  UNIQUE (restaurant_id, meat_id, business_date)
);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  dish_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  quantity REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('LOYVERSE', 'MANUAL')),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (dish_id) REFERENCES dishes(id)
);

-- Step 16: one MANUAL row per (restaurant, dish, date), so the Sales
-- grid's "PATCH a single day's cell" can upsert safely. Scoped to
-- MANUAL only (partial index) so a future LOYVERSE sync can post
-- several raw transaction rows for the same dish/day without conflict -
-- see data-model.md's sales section. Safe to add via plain
-- CREATE-IF-NOT-EXISTS: this is a new index on a feature with no prior
-- MANUAL rows possible before this step, not a constraint loosened on
-- existing data (see the schema.sql gotcha in rules-for-claude-code.md).
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_manual_unique
  ON sales (restaurant_id, dish_id, business_date)
  WHERE source = 'MANUAL';

CREATE TABLE IF NOT EXISTS prepped (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  dish_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  portions_produced REAL NOT NULL,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (dish_id) REFERENCES dishes(id),
  UNIQUE (restaurant_id, dish_id, business_date)
);

CREATE TABLE IF NOT EXISTS portion_ending_actual (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  dish_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  portions_counted REAL NOT NULL,
  photo_path TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (dish_id) REFERENCES dishes(id),
  UNIQUE (restaurant_id, dish_id, business_date)
);

-- 7. locations (for transfers/allocations - restaurants AND stations)
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER,           -- nullable: null = shared/central (e.g. commissary)
  name TEXT NOT NULL,
  is_restaurant_level INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id)
);

-- 8. adjustment_types (admin-managed, flexible - not hardcoded)
CREATE TABLE IF NOT EXISTS adjustment_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  requires_transfer_locations INTEGER NOT NULL DEFAULT 0,
  requires_conversion_target INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- 9. adjustments
CREATE TABLE IF NOT EXISTS adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  quantity REAL NOT NULL,
  adjustment_type_id INTEGER NOT NULL,
  from_location_id INTEGER,
  to_location_id INTEGER,
  linked_adjustment_id INTEGER,
  notes TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id),
  FOREIGN KEY (adjustment_type_id) REFERENCES adjustment_types(id),
  FOREIGN KEY (from_location_id) REFERENCES locations(id),
  FOREIGN KEY (to_location_id) REFERENCES locations(id),
  FOREIGN KEY (linked_adjustment_id) REFERENCES adjustments(id)
);

-- 10. Commissary tables (see docs/commissary-and-stock-receipts.md)

-- commissaries: item 3's multi-Commissary generalization (resolved
-- 2026-08-31, see data-model.md section 10b / session-status.md's "Item 3
-- design"). A Commissary branch is its own kind of thing, not a
-- restaurants row with a type flag (Option B, deliberately kept separate).
CREATE TABLE IF NOT EXISTS commissaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,   -- e.g. "COM-A"
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- meat_types: admin-managed reference table, optional at the catalog
-- level. Lets two different commissaries' independent catalogs (e.g. both
-- have their own "Jowl" row) tag themselves as "the same root thing," so
-- a Conversion Standard entered once can apply everywhere that type is
-- supplied from, and the Dashboard can roll up "total Jowl across
-- everything." See data-model.md section 10b.
CREATE TABLE IF NOT EXISTS meat_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- commissary_meats: each commissary's own independent catalog - no
-- structural sharing assumed between commissaries. commissary_id is step
-- 23a (2026-08-31); meat_type_id is optional per-row tagging, only
-- required once a Conversion Standard needs to reference this meat's
-- underlying type (see commissary_conversion_standards' own rekey,
-- deferred to step 23b - deliberately NOT changed in this table's
-- neighbor below yet).
-- NOTE: this table may already exist with the OLD single-commissary shape
-- (no commissary_id, UNIQUE(code) global) in someone's local inventory.db
-- - CREATE TABLE IF NOT EXISTS below cannot loosen or add a NOT NULL
-- column on an existing table. server/db/migrate.js handles the one-time
-- rebuild; it runs before this file, in connection.js.
CREATE TABLE IF NOT EXISTS commissary_meats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'unit')),
  allowed_leeway_pct REAL NOT NULL,
  cost_per_unit REAL,
  meat_type_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  recount_required INTEGER NOT NULL DEFAULT 0,  -- step 26a-ii: 0/1, "Recount at month start"
  FOREIGN KEY (commissary_id) REFERENCES commissaries(id),
  FOREIGN KEY (meat_type_id) REFERENCES meat_types(id),
  UNIQUE (commissary_id, code)
);

-- commissary_meat_map: explicit mapping between commissary meats and a
-- restaurant's own meats. Never inferred from matching code strings -
-- commissary and restaurant codes are confirmed NOT aligned.
CREATE TABLE IF NOT EXISTS commissary_meat_map (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,
  restaurant_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id),
  UNIQUE (commissary_meat_id, restaurant_id)
);

-- commissary_yield_log: one row per raw delivery/processing event at the
-- commissary, not tied to any restaurant. actual_loss_pct, status, and
-- excess loss are calculated on read, not stored - see data-model.md
-- section 10.
CREATE TABLE IF NOT EXISTS commissary_yield_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,
  output_commissary_meat_id INTEGER,  -- step 24a: output meat. NULL = output is the same meat as the input.
  business_date TEXT NOT NULL,    -- ISO format YYYY-MM-DD
  input_quantity REAL,             -- step 24b-i: input meat's own unit (e.g. count). NULL = same as raw_weight_in.
  raw_weight_in REAL NOT NULL,
  backed_weight_out REAL NOT NULL,
  miscut_weight REAL NOT NULL DEFAULT 0,  -- step 24d-i: recoverable trim, kg. Analytics only - NOT subtracted from loss%.
  notes TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,                -- soft delete only, no hard DELETE
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  FOREIGN KEY (output_commissary_meat_id) REFERENCES commissary_meats(id)
);

-- Step 20a (2026-08-29, schema only - see docs/session-status.md step 20):
-- Commissary's own Landing-style audit tables. No engine/routes/UI yet -
-- these tables aren't referenced anywhere else in the app as of this
-- commit. commissary_meat_map above is deliberately left untouched (see
-- step 20's "commissary_meat_map's fate" note in session-status.md) - it
-- becomes vestigial once commissary_shipment_lines exists, but isn't
-- deleted, repurposed, or schema-changed here.

-- commissary_ending_actual: mirrors ending_actual - the real physical
-- count at the commissary, one per commissary meat per day.
CREATE TABLE IF NOT EXISTS commissary_ending_actual (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,    -- ISO format YYYY-MM-DD
  quantity REAL NOT NULL,
  notes TEXT,
  photo_path TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  UNIQUE (commissary_meat_id, business_date)
);

-- commissary_opening_stock: mirrors opening_stock's date-scoped shape
-- (step 26a, session-status.md) - an authoritative declared balance per
-- commissary meat per date, not a one-time lifetime seed.
CREATE TABLE IF NOT EXISTS commissary_opening_stock (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  quantity REAL NOT NULL,
  opening_source TEXT CHECK (opening_source IN ('RECOUNT','COPY')),  -- step 26a-ii, see opening_stock
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  UNIQUE (commissary_meat_id, business_date)
);

-- commissary_stock_receipts: raw meat arriving at Commissary from an
-- outside supplier ("Stock In"). Distinct from stock_receipts, which is
-- restaurant-facing - this is Commissary receiving, not a restaurant
-- receiving. NOT soft-deleted / not activity_log-scoped here: rule 9 in
-- rules-for-claude-code.md names only stock_receipts and
-- commissary_yield_log for that pattern and explicitly warns against
-- silently extending it to other tables - flagged for the architect
-- conversation rather than assumed.
CREATE TABLE IF NOT EXISTS commissary_stock_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  quantity REAL NOT NULL,
  notes TEXT,
  photo_path TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id)
);

-- commissary_shipments: one row per outbound batch from Commissary to a
-- destination restaurant. total_quantity feeds the top table's matching
-- "[Kitchen]-Out" column (Remake V3) and thus Commissary's own usage.
CREATE TABLE IF NOT EXISTS commissary_shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,
  restaurant_id INTEGER NOT NULL,   -- destination
  business_date TEXT NOT NULL,
  total_quantity REAL NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id)
);

-- commissary_shipment_lines: the named-portion breakdown of a shipment
-- (e.g. Jowl -> Bagnet/Sisig/Sinigang/Dinuguan for FC). meat_id is the
-- DESTINATION restaurant's own meat row, not a commissary meat. No
-- enforced reconciliation against the parent shipment's total_quantity -
-- informational only (different units on each side; see step 20's
-- reasoning in session-status.md). Each line writing a normal
-- stock_receipts row for the destination is step 20c's job (write
-- route), not this schema step.
CREATE TABLE IF NOT EXISTS commissary_shipment_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,         -- destination restaurant's own meat
  quantity REAL NOT NULL,
  FOREIGN KEY (shipment_id) REFERENCES commissary_shipments(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id)
);

-- commissary_shipment_presets: settings-managed "quick formulas" for the
-- shipment entry form - pure autofill, never authoritative (the auditor
-- can always change every number before saving). Scoped to one
-- (commissary_meat_id, restaurant_id) pair, inferred from Remake V3's
-- "one sub-table per destination kitchen" layout - the draft in
-- session-status.md didn't state this explicitly, flagged for review.
CREATE TABLE IF NOT EXISTS commissary_shipment_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,
  restaurant_id INTEGER NOT NULL,   -- destination this preset targets
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id)
);

-- commissary_shipment_preset_lines: the preset's own named-portion
-- breakdown, mirroring commissary_shipment_lines' shape.
CREATE TABLE IF NOT EXISTS commissary_shipment_preset_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  preset_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,
  default_quantity REAL NOT NULL,
  FOREIGN KEY (preset_id) REFERENCES commissary_shipment_presets(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id)
);

-- commissary_adjustments: step 24b-ii (data-model.md section 10b).
-- LOSS is an explanation (feeds expectedEnding/unexplainedVariance, like
-- the restaurant adjustments table) - destination_commissary_meat_id is
-- NULL. ALLOCATION is a real movement (debits commissary_meat_id, credits
-- destination_commissary_meat_id) - destination_commissary_meat_id is
-- required. Soft delete only, no hard DELETE.
CREATE TABLE IF NOT EXISTS commissary_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commissary_meat_id INTEGER NOT NULL,   -- source
  business_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('LOSS', 'ALLOCATION')),
  quantity REAL NOT NULL,
  destination_commissary_meat_id INTEGER,   -- NULL for LOSS, required for ALLOCATION
  notes TEXT,
  created_by TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,                -- soft delete only, no hard DELETE
  FOREIGN KEY (commissary_meat_id) REFERENCES commissary_meats(id),
  FOREIGN KEY (destination_commissary_meat_id) REFERENCES commissary_meats(id)
);

-- commissary_conversion_standards: item 5 of the 2026-08-29 "Future
-- considerations" list, design settled through discussion - see
-- session-status.md's item 5 entry for the full reasoning.
--
-- Deliberately NOT the same table as commissary_shipment_presets. A
-- preset is a demand decision (how a shipment gets split across named
-- outputs - legitimately different week to week, several can coexist
-- for the same pairing). A conversion standard is a rate fact (for
-- however much input actually goes toward THIS specific output, how
-- much of it should that produce) - closer to what recipe_bom already
-- stores for dish-to-meat consumption than to a preset, and there
-- should be exactly one per pairing, not several.
--
-- ratio_per_unit is confirmed as ratio-per-unit-of-input (e.g. "0.3
-- Bagnet-units per kg of Jowl"), NOT a percentage-of-shipment or a
-- typical-batch-size - matches the project owner's own real auditing
-- standard from their contractors, and is the simplest shape to
-- compute against. No classifier column anywhere in this schema
-- distinguishes "raw" vs "portioned" commissary meats - a
-- (commissary_meat, restaurant, meat) pairing HAVING a row here is
-- itself the classifier. A pairing with no row is raw/dynamic,
-- unchanged from step 20's original decision.
-- Step 23b (2026-08-31): rekeyed from commissary_meat_id to meat_type_id -
-- see docs/data-model.md section 10b. A commissary meat can only get a
-- Standard once it's tagged with a meat_type (commissary_meats.meat_type_id,
-- added in step 23a) - untagged/raw-dynamic meats are unaffected. This is
-- what lets two different commissaries' independently-cataloged "Jowl" rows
-- share one Standard instead of needing a duplicate entered per commissary.
-- NOTE: this table may already exist with the OLD commissary_meat_id shape
-- in someone's local inventory.db - CREATE TABLE IF NOT EXISTS below cannot
-- rekey a column on an existing table. server/db/migrate.js handles the
-- one-time rebuild; it runs before this file, in connection.js.
CREATE TABLE IF NOT EXISTS commissary_conversion_standards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meat_type_id INTEGER NOT NULL,
  restaurant_id INTEGER NOT NULL,
  meat_id INTEGER NOT NULL,          -- the destination restaurant's own meat (the output)
  ratio_per_unit REAL NOT NULL,      -- output units produced per 1 unit of meat_type input
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (meat_type_id) REFERENCES meat_types(id),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (meat_id) REFERENCES meats(id),
  UNIQUE (meat_type_id, restaurant_id, meat_id)
);

-- Loyverse name resolution (see docs/loyverse-sync.md) - created now since
-- it's simple and referenced by the sync doc, even though sync itself is
-- a later phase. Empty until that phase, no harm in having it exist.
CREATE TABLE IF NOT EXISTS loyverse_name_map (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  raw_item_name TEXT NOT NULL,    -- supports wildcard patterns, e.g. "Sisig%"
  dish_id INTEGER NOT NULL,
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (dish_id) REFERENCES dishes(id)
);

-- 11. activity_log (audit trail)
-- Every write to stock_receipts or commissary_yield_log writes a matching
-- row here in the same transaction (see data-model.md section 11). Scoped
-- to those two tables for now - extending to other input tables is
-- follow-up work, not bundled into this change.
CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT,                     -- plain text, no auth system yet
  entity_type TEXT NOT NULL,      -- e.g. "stock_receipts"
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'DELETE')),
  before TEXT,                    -- JSON snapshot, nullable
  after TEXT,                     -- JSON snapshot, nullable
  source TEXT NOT NULL CHECK (source IN ('SYSTEM', 'MANUAL'))
);

-- 12. roles + users (step users-roles - identity foundation)
-- Roles carry capability flags; the five role names and their default flags
-- are seeded by seed.js (import-settings.js may later UPDATE them). No
-- membership, login, or created_by rewiring here - those are later slices.
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  can_enter_counts INTEGER NOT NULL DEFAULT 0,  -- boolean: 0 or 1
  can_finalize INTEGER NOT NULL DEFAULT 0,
  can_admin INTEGER NOT NULL DEFAULT 0,
  read_only INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  default_role_id INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (default_role_id) REFERENCES roles(id)
);

-- 13. user_sites (step user-sites - membership model B)
-- site_code is a restaurants.code OR a commissaries.code. No FK on site_code
-- (model B's tradeoff): server/db/siteAccess.js resolves and validates it.
-- Data layer only - nothing enforces memberships yet.
CREATE TABLE IF NOT EXISTS user_sites (
  user_id INTEGER NOT NULL,
  site_code TEXT NOT NULL,
  PRIMARY KEY (user_id, site_code),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 14. count_entries (step blind-count) - every saved restaurant ending
-- (meat or portion), appended in the same transaction as the ending_actual /
-- portion_ending_actual upsert, which keeps holding the current value.
-- kind and entry_type are validated in server/engines/blindCount.js.
CREATE TABLE IF NOT EXISTS count_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  kind TEXT NOT NULL,             -- 'MEAT' (item_id = meat_id) or 'PORTION' (item_id = dish_id)
  item_id INTEGER NOT NULL,
  quantity REAL NOT NULL,
  remark TEXT,
  entry_type TEXT NOT NULL,       -- 'COUNT', 'RECOUNT' or 'EDIT'
  user_id INTEGER,                -- null = not logged in
  user_name TEXT,                 -- snapshot at save time
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id)
);

-- 15. recount_orders (step blind-count) - a head chef / admin asks one
-- person to recount one item on one date. Belongs to its date only.
CREATE TABLE IF NOT EXISTS recount_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  kind TEXT NOT NULL,             -- 'MEAT' or 'PORTION', as count_entries
  item_id INTEGER NOT NULL,
  ordered_by_user_id INTEGER NOT NULL,
  assigned_user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',  -- 'OPEN', 'DONE' or 'CANCELLED'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  done_at TEXT,                   -- set when DONE or CANCELLED
  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (ordered_by_user_id) REFERENCES users(id),
  FOREIGN KEY (assigned_user_id) REFERENCES users(id)
);

-- 16. sheet_definitions (step sheets-tier1) - which sheets each site has
-- and which engine each uses. Config only (tier 1): no dated instances.
-- site_code is a restaurants.code OR commissaries.code with no FK (model B);
-- engine_type ('MEAT' or 'SIDE') has no CHECK - sheetDefinitions.js
-- validates both, so the engine set can grow without a table rebuild.
CREATE TABLE IF NOT EXISTS sheet_definitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  category TEXT NOT NULL,         -- free text, admin-fed per site
  engine_type TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (site_code, category)
);

-- 17. Side items (step side-items, ADR-062): one catalog, its unit
-- conversions, and which SIDE sheets list each item. Filled by
-- import-settings and fixed in Settings; never seeded. how_bought (NULL,
-- SUPPLIER, BUYER, COMMI) and units are validated by engines/sideItems.js.
-- Links are switched off (active = 0), never deleted.
CREATE TABLE IF NOT EXISTS side_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  main_unit TEXT NOT NULL,        -- lowercased, trimmed
  how_bought TEXT,
  cost_per_unit REAL,             -- per main unit; NULL = not priced
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS side_item_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  side_item_id INTEGER NOT NULL,
  unit TEXT NOT NULL,             -- lowercased, trimmed
  per_main REAL NOT NULL CHECK (per_main > 0),  -- main units in one of this unit
  UNIQUE (side_item_id, unit),
  FOREIGN KEY (side_item_id) REFERENCES side_items(id)
);

CREATE TABLE IF NOT EXISTS side_item_sheets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sheet_id INTEGER NOT NULL,      -- a sheet_definitions row with engine_type SIDE
  side_item_id INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (sheet_id, side_item_id),
  FOREIGN KEY (sheet_id) REFERENCES sheet_definitions(id),
  FOREIGN KEY (side_item_id) REFERENCES side_items(id)
);

-- Step suppliers (ADR-119, ADR-143): the supplier list, and each side item's
-- main and backup supplier. server/engines/suppliers.js is the only writer and
-- checks the kind (DELIVERS or PICKUP) and the backup rule. A supplier is
-- switched off (active = 0), never deleted.
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,             -- DELIVERS or PICKUP
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS side_item_suppliers (
  side_item_id INTEGER PRIMARY KEY REFERENCES side_items(id),
  main_supplier_id INTEGER REFERENCES suppliers(id),
  backup_supplier_id INTEGER REFERENCES suppliers(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Step po-lines (ADR-120, ADR-143): a day's order per restaurant, one row per
-- line. server/engines/poLines.js is the only writer and checks exactly one of
-- side_item_id and item_name, the unit, the block and the status (ORDERED,
-- RECEIVED, WAITING, CANCELLED). block is a typed line's block; NULL for a
-- catalog line, whose block is its item's first sheet category. A line is
-- cancelled (status), never deleted. The receive columns are step receive's.
CREATE TABLE IF NOT EXISTS po_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  for_date TEXT NOT NULL,
  side_item_id INTEGER REFERENCES side_items(id),
  item_name TEXT,
  block TEXT,
  qty_ordered REAL NOT NULL,
  unit TEXT NOT NULL,
  on_hand REAL,
  supplier_id INTEGER REFERENCES suppliers(id),
  status TEXT NOT NULL DEFAULT 'ORDERED',
  qty_received REAL,
  received_by_user_id INTEGER REFERENCES users(id),
  received_at TEXT,
  extra INTEGER NOT NULL DEFAULT 0,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_po_lines_site_date ON po_lines(site_code, for_date);

-- Step purchaser-run (ADR-117, ADR-122, ADR-126, ADR-153): a purchaser's run,
-- one per person and business day, its receipts, and its other lines.
-- server/engines/purchaseRuns.js is the only writer and checks the store, the
-- restaurant (restaurants.code) and the kinds. Money is whole centavos. Spent,
-- cash left and the short are worked out, never stored. A receipt or a line is
-- switched off (active = 0), never deleted.
CREATE TABLE IF NOT EXISTS purchase_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  business_date TEXT NOT NULL,
  cash_given_cents INTEGER,
  cash_counted_cents INTEGER,
  checked_by_user_id INTEGER REFERENCES users(id),
  checked_at TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, business_date)
);

-- run_id and total_cents are NULL only for a receiver's photo (step receive).
-- store_name is a store typed by hand, when supplier_id is NULL. photo_path is
-- relative to the database's folder. paid_from_till: a run's receipt is paid
-- from the purchaser's cash, so 0; step other-expenses ticks a delivery's.
CREATE TABLE IF NOT EXISTS purchase_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER REFERENCES purchase_runs(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  store_name TEXT,
  for_site TEXT NOT NULL,
  business_date TEXT NOT NULL,
  total_cents INTEGER,
  photo_path TEXT,
  paid_from_till INTEGER NOT NULL DEFAULT 0 CHECK (paid_from_till IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- kind: FARE, TIP, OTHER or CASH_OUT. A cash out has a person and no for_site
-- (ADR-126); the others have a for_site and no person.
CREATE TABLE IF NOT EXISTS purchase_run_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES purchase_runs(id),
  kind TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  for_site TEXT,
  person TEXT,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_purchase_runs_date ON purchase_runs(business_date);
CREATE INDEX IF NOT EXISTS idx_purchase_receipts_run ON purchase_receipts(run_id);
CREATE INDEX IF NOT EXISTS idx_purchase_run_lines_run ON purchase_run_lines(run_id);

-- 18. Role switches and role assignments (step role-assignments, ADR-034 /
-- ADR-038). server/db/permissions.js is the only writer and answers every
-- capability question; canUseSite in server/db/siteAccess.js also reads
-- user_roles (a live assignment at a site opens that site).
-- role_capabilities: one row per switch a role has on. Capability names are
-- validated by permissions.js, not a CHECK, so a new switch needs no rebuild.
CREATE TABLE IF NOT EXISTS role_capabilities (
  role_id INTEGER NOT NULL,
  capability TEXT NOT NULL,
  PRIMARY KEY (role_id, capability),
  FOREIGN KEY (role_id) REFERENCES roles(id)
);

-- user_roles: a role a person holds on top of their base role
-- (users.default_role_id). No FK on site_code (model B): permissions.js
-- validates it with resolveSiteCode. A duplicate (user, role, site) is refused
-- by the module - a UNIQUE would let two NULL sites through.
CREATE TABLE IF NOT EXISTS user_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  role_id INTEGER NOT NULL,
  site_code TEXT,                 -- NULL = at every site the person can use
  until_date TEXT,                -- business date, inclusive; NULL = no end
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (role_id) REFERENCES roles(id),
  FOREIGN KEY (created_by_user_id) REFERENCES users(id)
);

-- defaults_applied: a named set of default rows (e.g. 'role-switches') is
-- applied once per database, then recorded here, so an admin's later removal
-- is never undone by a restart or a reseed.
CREATE TABLE IF NOT EXISTS defaults_applied (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Step staff-meal-settings (ADR-027, ADR-044): each restaurant's staff meal
-- slots. No FK on site_code (model B): the engine checks it with
-- resolveSiteCode and refuses a commissary. NULL amount = none.
CREATE TABLE IF NOT EXISTS staff_meal_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  fixed_budget REAL,
  per_head_rate REAL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (site_code, name)
);

-- staff_rice_rates: one group-wide set of dated rice rates. A day uses the
-- row with the latest effective_from not after it (the newest row on a tie).
CREATE TABLE IF NOT EXISTS staff_rice_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  effective_from TEXT NOT NULL,   -- business date
  cups_per_head REAL NOT NULL,
  grams_per_cup REAL NOT NULL,
  price_per_kg REAL NOT NULL,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Step roster-stations (ADR-012, ADR-037, ADR-096, ADR-107): the paper
-- roster's rows per site. Data only, never seeded: the people workbook's
-- Stations and Shifts tabs add them, the Staff page changes them. No FK on
-- site_code (model B) and no UNIQUE on names: engines/stations.js validates
-- the site with resolveSiteCode and refuses a duplicate name ignoring
-- capitals. kitchen = 1 marks the head chef's rows. min_people is used when
-- a station has no shift rows. Rows are switched off (active = 0), never
-- deleted.
CREATE TABLE IF NOT EXISTS stations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_code TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  kitchen INTEGER NOT NULL DEFAULT 0,
  min_people INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The sheets a station opens. A sheet may be at another site (Silingan's
-- Commissary station opens COM-A's Commi sheet); its stock stays its own
-- site's. Unlinking deletes the row (logged in activity_log).
CREATE TABLE IF NOT EXISTS station_sheets (
  station_id INTEGER NOT NULL,
  sheet_definition_id INTEGER NOT NULL,
  PRIMARY KEY (station_id, sheet_definition_id),
  FOREIGN KEY (station_id) REFERENCES stations(id),
  FOREIGN KEY (sheet_definition_id) REFERENCES sheet_definitions(id)
);

-- A station's shift rows, named as on paper with the times in the name
-- ("Opener 9AM-8PM"); nothing reads a time out of a name (ADR-013). kind is
-- OPENER, MID, CLOSER or NONE (module-validated, no CHECK). A name is unique
-- per station ignoring capitals (module).
CREATE TABLE IF NOT EXISTS station_shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'NONE',
  min_people INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (station_id) REFERENCES stations(id)
);

-- Step roster-staff (ADR-013, ADR-037, ADR-096, ADR-107, ADR-131, ADR-133):
-- the people on the roster, separate from users (logins). Data only, never
-- seeded: the people workbook's Staff tab adds them, the Staff page changes
-- them. Home site = the main station's site. user_id links a login (NULL for
-- people who never sign in). name is unique ignoring capitals (module). A
-- person is switched off (active = 0), never deleted. also_station_id /
-- also_shift_id: a regular second job at another station (the row is
-- required only when that station has active rows).
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  main_station_id INTEGER NOT NULL,
  user_id INTEGER UNIQUE,
  usual_break TEXT,
  also_station_id INTEGER,
  also_shift_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (main_station_id) REFERENCES stations(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (also_station_id) REFERENCES stations(id),
  FOREIGN KEY (also_shift_id) REFERENCES station_shifts(id)
);

-- A person's other stations. kind is SUB or ACCESS (module-validated, no
-- CHECK). SUB = usually covers this station, a hint that grants nothing;
-- cover_order is the station's covers in the supervisor's order (1 first) and
-- both = 1 when this cover can also work the station on top of their own.
-- ACCESS = standing access to the sheets the station opens (never a kitchen
-- station); cover_order is NULL and both 0. Removing a row deletes it
-- (logged in activity_log).
CREATE TABLE IF NOT EXISTS staff_stations (
  staff_id INTEGER NOT NULL,
  station_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  cover_order INTEGER,
  both INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (staff_id, station_id, kind),
  FOREIGN KEY (staff_id) REFERENCES staff(id),
  FOREIGN KEY (station_id) REFERENCES stations(id)
);

-- Step roster-week (ADR-013, ADR-037, ADR-096, ADR-107, ADR-133): a person's
-- day on the roster. slot 1 is the day (any status); slot 2, 3 and so on are
-- more jobs that day, each ON_DUTY at another row or station, only while slot
-- 1 is ON_DUTY. status is ON_DUTY, REST_DAY, LEAVE, SICK_LEAVE, ABSENT or
-- FLOATER (module-validated, no CHECK; roster-week sets the first two).
-- site_code is where the person is that day: an ON_DUTY job's station's site
-- (another restaurant's station = working there that day), else the home
-- site. station_shift_id must be a row of station_id, and is required when
-- that station has active rows (module). filled = 1 means made by Fill and
-- not changed since; a hand change sets 0. Rows are deleted when a job is
-- removed (logged in activity_log, before / after).
CREATE TABLE IF NOT EXISTS roster_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_date TEXT NOT NULL,
  staff_id INTEGER NOT NULL,
  slot INTEGER NOT NULL DEFAULT 1,
  site_code TEXT NOT NULL,
  station_id INTEGER,
  station_shift_id INTEGER,
  status TEXT NOT NULL,
  reason TEXT,
  covering_staff_id INTEGER,
  break_text TEXT,
  note TEXT,
  filled INTEGER NOT NULL DEFAULT 0,
  updated_by_user_id INTEGER,
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_date, staff_id, slot),
  FOREIGN KEY (staff_id) REFERENCES staff(id),
  FOREIGN KEY (station_id) REFERENCES stations(id),
  FOREIGN KEY (station_shift_id) REFERENCES station_shifts(id),
  FOREIGN KEY (covering_staff_id) REFERENCES staff(id),
  FOREIGN KEY (updated_by_user_id) REFERENCES users(id)
);

-- Step roster-week (ADR-107): a note for a site's day ("Uniform: BLACK").
-- roster_all edits it; a blank note removes the row (logged).
CREATE TABLE IF NOT EXISTS roster_day_notes (
  site_code TEXT NOT NULL,
  business_date TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_by_user_id INTEGER,
  updated_at TEXT,
  PRIMARY KEY (site_code, business_date),
  FOREIGN KEY (updated_by_user_id) REFERENCES users(id)
);

-- Step tonight-picks (ADR-014, ADR-017, ADR-037, ADR-107): who works a
-- station's sheets on a night. A live pick (ended_at NULL) says "this person
-- works <station>'s sheets on <business_date>". A kitchen station has at
-- most one live pick per date (picking someone else ends the old one, in one
-- transaction: module-checked, no UNIQUE); other stations may have several.
-- Only stations that open at least one sheet are picked for (module). A pick
-- is ended, never deleted, so the night's history stays. No FK on picked_by /
-- ended_by beyond users(id): a login is switched off, never deleted.
CREATE TABLE IF NOT EXISTS night_picks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_date TEXT NOT NULL,
  station_id INTEGER NOT NULL,
  staff_id INTEGER NOT NULL,
  picked_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  ended_by_user_id INTEGER,
  FOREIGN KEY (station_id) REFERENCES stations(id),
  FOREIGN KEY (staff_id) REFERENCES staff(id),
  FOREIGN KEY (picked_by_user_id) REFERENCES users(id),
  FOREIGN KEY (ended_by_user_id) REFERENCES users(id)
);

-- Seed a reasonable starting set of adjustment types (admin can add more
-- via the UI later - this is just a sensible default, not a fixed list).
INSERT OR IGNORE INTO adjustment_types (name, requires_transfer_locations, requires_conversion_target) VALUES
  ('Wastage', 0, 0),
  ('Staff Meal / In-House', 0, 0),
  ('Allocation / Transfer', 1, 0),
  ('Spoilage', 0, 0),
  ('Damaged', 0, 0),
  ('Other / Uncategorized', 0, 0),
  ('Portion Conversion', 0, 1);

-- Step db-start (ADR-105, Fable F1): lookup indexes for the queries the
-- landing and commissary engines run for every meat and dish on every load
-- (one site, one item, one day). Checked with EXPLAIN QUERY PLAN in
-- server/db/connection.test.js. Plain indexes, no constraint: IF NOT EXISTS,
-- so every start adds only what is missing and beta.db gets them at the next
-- update. idx_sales_manual_unique above is partial (MANUAL rows only), so a
-- lookup with no source filter cannot use it.
CREATE INDEX IF NOT EXISTS idx_sales_lookup ON sales (restaurant_id, dish_id, business_date);
CREATE INDEX IF NOT EXISTS idx_stock_receipts_lookup ON stock_receipts (restaurant_id, meat_id, business_date);
CREATE INDEX IF NOT EXISTS idx_adjustments_lookup ON adjustments (restaurant_id, meat_id, business_date);
CREATE INDEX IF NOT EXISTS idx_count_entries_lookup ON count_entries (restaurant_id, business_date, kind, item_id);
CREATE INDEX IF NOT EXISTS idx_recount_orders_lookup ON recount_orders (restaurant_id, business_date);
CREATE INDEX IF NOT EXISTS idx_commissary_shipments_lookup ON commissary_shipments (commissary_meat_id, business_date);
CREATE INDEX IF NOT EXISTS idx_commissary_yield_log_lookup ON commissary_yield_log (commissary_meat_id, business_date);
CREATE INDEX IF NOT EXISTS idx_commissary_adjustments_lookup ON commissary_adjustments (commissary_meat_id, business_date);
-- Step roster-week: a site's week of the roster.
CREATE INDEX IF NOT EXISTS idx_roster_entries_site_date ON roster_entries (site_code, business_date);
-- Step tonight-picks: a station's live picks for a night.
CREATE INDEX IF NOT EXISTS idx_night_picks_station_date ON night_picks (station_id, business_date);

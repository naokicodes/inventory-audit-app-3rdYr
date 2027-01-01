# Dispatch queue — what to work on next

The ordered list of what's next. This replaces the local-only handoff
file, which lived on one machine and could not travel to a collaborator's
clone.

**Only an architect adds to this queue.** If it is empty, stop and wait.
See `docs/engineer-role.md`.

**`Touches:` lines.** A runnable step lists the files it will change, so
`/start` and the queue runner can skip it while an open PR touches the same
files. The architect adds the line when a step becomes runnable.
A step that adds a page or menu link, or a default switch, also changes the counts in
`server/uiShell.test.js` and the switch lists in `server/routes/roles.test.js`: those two are on its
Touches line even when the line does not name them (2026-12-14, after #145).

**Edge states line (2026-10-22).** Every step spec in `session-status.md` ends with an "Edge
states:" line covering failure, partial, empty, stale, blocked, inactive and two devices
(whichever apply; "none" is an answer). A spec without one is not runnable.

`docs/session-status.md` remains the authoritative description of each
step. This file says *what order* and *which lane* — not what the work
is. Read the step's own section in `session-status.md` before starting.

> **2026-09-15 — read alongside the pivot.** The app is moving to multi-user
> with roles. The decisions are recorded in `session-status.md` -> "Things NOT
> to re-litigate" (2026-09-15 block); fuller reasoning is in the architect-held
> `ARCHITECTURE-HANDOFF-2026-09-15.md` (local / gitignored — ask the architect).
> The steps below are the still-valid CORRECTNESS backbone and mostly stand, but
> **two now carry a reconciliation flag** (25a and 25d-i/iii), and the new
> multi-user surface is listed under "Planned" at the bottom as **NOT yet
> specified.** The launch model is now a phased beta (P0 open -> P1
> identity+roles -> P2 passwords) and the definition-of-done is still owed, so
> the "before soft-launch" tags below are under revision.

---

## Queue

> **Beta week (2026-10-19 -> 2026-10-26).** Beta starts Monday 2026-10-26 on the restaurant's
> Wi-Fi; the completed UI is shown Sunday 2026-10-25. Order this week: **3x ui-pass and 3v
> count-drafts (parallel), then 3y ui-pass-ii, then 3k stub-login (optional)**. Everything else
> at normal pace. See session-status "Beta date + UI pass".

> **2026-10-28 - order for the 11-01 inventory demo.** **3za blind-count first** (it and 3m / 3l
> all touch dailyAudit.js; 3m and 3l wait for it). Any time, in parallel: 3z warn-ink, 3q
> autopilot-preview, 3zb self-host-font, and 3u sheets-tier1 then 3j import-identity (they share
> seed.js). After 3za: 3m site-filter, then 3l user-id-authorship, then 3zc allocation-requests.
> 3zd sheet-close after 3u. 3ze is Naoki's own PR.
> **2026-10-30:** 3zh name-map-refresh first (Likod sales are undercounted until it lands). 3zf loyverse-preview-iv any time, ahead of the rest (it shares no file with
> another runnable step). 3zg lan-address any time too (server only, no shared file).
> **2026-11-01 (A6, roster family):** 3zi business-day any time (no shared file). The rest waits for
> the identity chain: 3za -> 3m -> 3l, then 3zj role-assignments (shares schema.sql with 3zc: one at
> a time) -> 3zk roles-page; 3u and 3j before 3zl. Then in order (shared files): 3zl roster-stations
> -> 3zm roster-staff -> 3zn roster-week -> 3zo roster-day-status -> 3zp tonight-picks -> 3zq
> login-tonight -> 3zr write-permission.
> **2026-11-02 (A0):** issues #53, #54 and #57 answered (see their steps). PR #52 (3u) and PR #56
> (3q) stand as built. 3m site-filter is next in the identity chain. Any time: 3zb self-host-font;
> 3zu settings-guard (one at a time with 3zd, and with 3l if 3l touches settings.js). After 3q:
> 3zt test-accounts. After 3l: 3zs site-filter-ii (one at a time with 3zc: allocations.js).
> **2026-11-12 (A10 + triage):** issues #60 and #62 answered (see their steps): PR #59 (3m)
> changes to match; PR #61 (3zu) stands as built. Runnable now: 3zt, 3j, and table-scroll (markup
> only, any time; one at a time with other PRs on its pages). 3zs also waits for 3zu now
> (requireAdmin). 3zv sign-the-cookie after 3zr. Staff meals: 3zw staff-meal-settings after 3zu
> (schema.sql: one schema step at a time), 3zx staff-meal-log after 3zw and 3zj, then 3zy
> staff-meal-check, then 3zz staff-meal-view.
> **2026-11-14 (A0, A8, A9 part 1):** new steps are named, not numbered (ADR-061). Runnable now:
> busy-timeout and loyverse-fc (no file shared with an open PR). PR #65 (3j) first; side-items
> needs it and PR #61 (3zu); side-sheets needs side-items and PR #59 (3m). cost-guard after 3zj
> role-assignments. 3ze (#47): Naoki commits the architect-provided file (Tailscale range, FC
> token) before merging. The rest of A8 and A9 is under "Planned - sides and supply".
> **2026-11-14 (later):** PR #47 (3ze) merged. Order now: #61 (3zu), #65 (3j), #59 (3m), then
> busy-timeout, loyverse-fc, #63 (3zb), table-scroll, 3zw staff-meal-settings, side-items, 3l
> user-id-authorship, side-sheets. Tag beta-2 after #61, #65 and #59 merge (smoke list first,
> ADR-039).
> **2026-11-14 (after #59):** PRs #61, #65, #59 merged; beta-2 is due (smoke list first). Order:
> busy-timeout; 3l user-id-authorship; 3zj role-assignments; loyverse-fc, #63 (3zb) and
> table-scroll together when Naoki can phone-check; 3zw staff-meal-settings; side-items; then
> cost-guard, 3zx staff-meal-log, side-sheets, 3zs, 3zk, 3zd. Schema steps one at a time.
> **2026-11-15 (A0):** PRs #76 (3l) and #78 (3zj) merged. Tag beta-2 now (smoke list first).
> Runnable: Marble 3zw staff-meal-settings and 3zs site-filter-ii; Naoki import-settings-env and
> preview-pid (no file shared with those). 3zk roles-page after import-settings-env (both change
> scripts/import-settings.js, ADR-082). 3zr write-permission gains the read-only refusal
> (ADR-084).
> **2026-11-15 (A8 part 2):** ADR-085 to ADR-090. side-waste, bar-links, bar-check, bar-shorts and
> roster-board are planned (see "Planned - sides and supply"), specced as side-sheets and
> roster-day-status land.
> **2026-11-15 (commissary and POs):** ADR-092, ADR-093. supply-tags specced (Queue -> Supply; after
> 3zw and cost-guard). meat-request and no-popups planned.
> **2026-11-15 (A0 #84, FC map, beta-3):** ADR-094, ADR-095. Naoki: PR #83 (3zk) changes to match
> ADR-095, then its phone check; landing-sales (runnable: no file shared with an open PR);
> restaurant-pc-ii; preview-pid. Tag beta-3 once #83, landing-sales and restaurant-pc-ii are merged
> and the smoke list passes; the restaurant PC installs fresh then (nothing is installed there
> yet). Marble: 3zw staff-meal-settings as planned. **On hold:** 3zl to 3zo (shift rows, two
> placements a day, breaks, Fill: the next drop-in).
> **2026-11-16 (roster, ADR-096, ADR-097; A5):** the roster holds are lifted. Builders, roster first:
> 3zi business-day (runnable, no shared file) any time; then 3zl roster-stations -> 3zm roster-staff
> -> 3zn roster-week (also needs 3zi) -> 3zo roster-day-status -> roster-fill -> 3zp tonight-picks.
> One schema step at a time (3zl, 3zm and 3zn each change schema.sql). cost-guard, side-sheets
> and supply-tags wait until roster-fill. Naoki: landing-sales, restaurant-pc-ii (now with
> auto-start at boot), preview-pid; beta-3 after them.
> **2026-11-17 (Fable fixes; ADR-098 to ADR-105) - Order now. This note replaces the order in the
> notes above.** Nothing was built overnight; business-day had closed on 11-02 (PR #55). The Fable
> P0/P1 fixes go ahead of the roster; session-status' 2026-11-17 block places every finding.
> **Before beta-3.** Marble: stale-saves (runnable) -> sign-the-cookie (widened, ADR-098) ->
> roles-guard -> save-safety -> cost-guard (widened, ADR-100). Naoki: preview-pid -> landing-sales
> -> npm-audit -> db-start -> backup-restore -> restaurant-pc-ii (respecced). Each spec lands one
> step ahead of its build (see "Planned - Fable fixes"). Tag beta-3 when all of these are merged and
> the smoke list passes.
> **After beta-3.** Marble: roster-stations -> roster-staff -> roster-week -> roster-day-status ->
> roster-fill -> tonight-picks (each spec's 2026-11-17 block first). Naoki: stock-math ->
> settings-safety. blind-reads and write-switches in whichever lane is free (no file shared with
> the roster steps). The P2 Fable steps go between roster steps. Parked until after roster-fill:
> allocation-requests, sheet-close, staff-meal-log to staff-meal-view, side-sheets, supply-tags.
> One schema step at a time (db-start adds indexes to schema.sql).
> **2026-11-18:** npm-audit and db-start are runnable now: the overnight runner (scripts/run-queue.ps1,
> started on Naoki's laptop) may build them, after stale-saves and before preview-pid and
> landing-sales (no shared files). Naoki reviews and merges.
> **2026-11-22 (Marble is offline today) - Order now for the beta-3 lane.** Naoki builds it all
> himself, in this order: stale-saves -> sign-the-cookie -> landing-sales -> fc-landing-lines
> (added later on 11-22) -> backup-restore ->
> restaurant-pc-ii (respecced) -> roles-guard -> save-safety -> cost-guard (widened) ->
> preview-pid. What the restaurant PC's first install needs comes first. PR #87 (db-start) merges
> as built; PR #85 (npm-audit) gets one more audit pass (ADR-106), then merges; issue #86 is
> answered. The specs for backup-restore, restaurant-pc-ii, roles-guard, save-safety and
> cost-guard's block land in today's drop-ins, each before its build. Marble picks up wherever the
> lane stands when he is back.
> **2026-11-22 (later) - FC first; beta-3 is smaller.** Naoki: FC's counter tests FC's sales at FC
> soon. **beta-3** = stale-saves (PR #88), landing-sales, fc-landing-lines; tag it once those are
> merged and the smoke list's lines 1-8, 10 and 11 pass, and install with the launcher as it is
> (its setup asks the three Loyverse tokens). **beta-4**, by `update beta-4` and then
> `scripts\restaurant-pc.bat` run once with no word (beta-3 has no stub launcher yet), in this
> order: sign-the-cookie -> backup-restore -> restaurant-pc-ii -> roles-guard -> save-safety ->
> cost-guard -> preview-pid. Accepted for those few days: admin logins without a password (as in
> all of Beta so far) and the old two-file backups (made at every start; nobody restores by
> hand). FC's device reaches the PC through Tailscale (ADR-070) as an invited restaurant device
> (ADR-103).
> **2026-11-22 (evening) - beta-3 is ready to tag.** fc-landing-lines merged (PR #91). Tag beta-3
> on main once the smoke list's lines 1-8, 10 and 11 pass. The restaurant PC (a beta-1 install
> from 11-13) gets it by `update beta-3` with a fresh beta.db, the old one kept aside
> (`docs/official/running-the-app.md`). FC's device gets the PC as a Tailscale share, not an
> invite (ADR-110). beta-4's order is unchanged.
> **2026-11-22 (late) - beta-3 is on the PC; beta-3.1 first.** Naoki's lane: sales-cache, then
> ui-shell (both change kitchen-sales.html). Tag beta-3.1 once both are merged and the smoke
> list's lines 1-8, 10 and 11 pass with ui-shell's click-through; at the PC, `update beta-3.1` and
> the setup once. Then beta-4's order, unchanged; sign-the-cookie gains ADR-113 (a login lasts
> one business day) and builds on ui-shell's login page.
> **2026-11-23 - beta-3.1 is on the PC; the PC moves only for staff tests (ADR-114).** Naoki's lane:
> sign-the-cookie (building), then the smoke list's lines 1-8, 10 and 11, tag **beta-3.2** (beta-3.1
> + sign-the-cookie) and update the PC (ADR-103's order; the PC's `.env` gets COOKIE_SECRET and
> ADMIN_PASSWORD by hand). Then the rest of beta-4 in its order (backup-restore -> restaurant-pc-ii
> -> roles-guard -> save-safety -> cost-guard -> preview-pid), tested and tagged on the laptop only.
> Then the roster chain: Silingan's roster is the first staff test. forequarter (data only) after
> the official switch. **sign-the-cookie (PR #94):** issue #95 allowed (ten test files; the spec's
> 2026-11-23 block): `/naoki-qs 94` reviews and merges.
> **2026-11-23 (later, A17):** token-diet (ADR-118, .claude/ files only) is runnable any time in
> Naoki's lane; after it, builds run their click-through in the click-checker subagent.
> **2026-11-23 (evening, A9 round 2):** token-diet closed (PR #96). Specced for the podium and
> purchaser tests, in this order after the roster chain: suppliers -> purchaser-run -> po-lines ->
> receive (ADR-119 to ADR-123; one PR each, all PUBLIC). The purchasers get no new work (ADR-122).
> **2026-11-25:** issue #98 answered (backup-restore's keep window and same-minute names: as built);
> `/naoki-qs 97` merges. beta-3.2 is on the restaurant PC (2026-11-23).
> **2026-11-26:** PR #97 (backup-restore) merged (`bf69c71`). restaurant-pc-ii is next in Naoki's lane
> (its spec gained the Edge states line it lacked), then roles-guard -> save-safety -> cost-guard ->
> preview-pid; tag beta-4 on the laptop.
> **2026-11-26 (later):** site-picker specced (ADR-124; Fable U-02, the smoke list's line 6): last in
> beta-4, after preview-pid. purchaser-run gains cash-out lines and two receipts for a shared one
> (ADR-126); a short becomes a payroll charge with the charges list (ADR-125).
> **2026-11-30:** save-safety is built in two PRs: save-safety-i (server only) -> save-safety-ii (the
> guards, the error handler, the pages); then cost-guard -> preview-pid -> site-picker, and tag beta-4
> on the laptop. The "save-safety" heading itself is on HOLD: never build it.
> **2026-11-30 (later):** issue #101 answered as built: `/naoki-qs 100` merges roles-guard first.
> roster-week and roster-day-status gain ADR-129's blocks (views, the People tab, print, changes).
> **2026-11-30 (A18):** roles-guard closed (PR #100). roster-week, roster-day-status and roster-fill
> gain ADR-130's blocks (the staff-friendly pass); roster-words is planned. site-picker also fixes
> site access for old admin extra roles (its Touches add siteAccess.js). A dry run of Fill on the
> supervisor's real weeks comes before the roster steps build.
> **2026-11-30 (late):** the dry run is done (ADR-131): roster-staff keeps each station's covers in
> order with "can do both"; roster-fill's covers and row choice gain a block. No new step.
> **2026-11-30 (night):** Marble has left: every lane is Naoki's (branch names keep `marble/`).
> beta-4.1 is tagged. PR #111 (allocations-filter): issue #112 answered as built; `/naoki-qs 111`
> merges after the phone look. Then the supervisor's staff test (ADR-132), one at a time:
> roster-stations -> roster-staff -> cost-guard-ii -> roster-week -> roster-day-status ->
> roster-fill; then the smoke list, tag beta-5 and the PC. The architect checks each roster step's
> Touches against the code before it builds (roster-stations checked 11-30; roster-staff's and
> roster-week's Touches fixed).
> **2026-12-02:** allocations-filter (PR #111) and roster-stations (PR #113) closed. roster-week
> is built in two (ADR-133): roster-week, then the new roster-views. Order: roster-staff ->
> cost-guard-ii -> roster-week -> roster-views -> roster-day-status -> roster-fill. roster-staff,
> cost-guard-ii and roster-week were checked against the code on 12-02 (their 2026-12-02 blocks);
> roster-day-status and roster-fill get the same check before they build.
> **2026-12-13 (ADR-143 to ADR-145):** roster-fill closed 12-05; the "after roster-fill" tags are
> gone. tonight-picks was built and merged the same evening (PR #141). Then: **suppliers -> po-lines -> purchaser-run -> receive -> other-expenses** (the PO and
> arrivals chain, simplified: one list, one screen per job; each adds a table, so one at a time;
> Code checks each step's Touches against the code before it builds, as the specs date from 11-23).
> Then staff-meal-log -> staff-meal-check -> staff-meal-view; then pins (planned, ADR-145) ->
> login-tonight -> write-permission; then side-sheets, supplier-orders,
> allocation-requests, sheet-close, supply-tags and Likod's grill lines (ADR-144). Before the first
> PO test an admin adds Likod in Settings -> Restaurants (code RC). naoki/db-start and
> naoki/npm-audit were merged on 11-22 (#87, #85).

> **2026-12-14 (ADR-147) - Order this week: photo-import, then purchaser-run**, then the chain in
> the 12-13 note (Naoki, 11:19). photo-import changes no schema, so the one-table-at-a-time order
> is unaffected. portion-out (a dish's in-house) waits for its spec (ADR-147 point 4, decided 12:04).
> Main was red on 12-14 with no code change: a roster test's fixed dates met the real today. PR #152
> (test only, `3ad322c`) fixed it; verify is green again.

> **2026-12-24 (ADR-148, ADR-149, ADR-150) - Order now: photo-import -> dev-guards -> photo-import-folder -> portion-out ->
> purchaser-run -> receive -> other-expenses.** Naoki confirmed #149, ADR-146 and ADR-147's rules.
> The photo lines come from our workbook and import by themselves from a Drive folder
> (photo-import-folder, new); a dish's portions out are specced (portion-out). Before Code builds
> purchaser-run, receive or other-expenses, Cowork checks each once against our workbook's receipts
> and tally tabs (a docs PR names it checked). forequarter is runnable (the switch is official;
> Kare-Kare becomes a portion row): data only, any time, shares no file with the chain.
> recipe-change-day (new, 2 files): before the restaurant PC switches its recipes to Forequarter.
> dev-guards (ADR-150): right after photo-import. From 12-24 every Code run is Opus 5.6; a step line
> that says "Sonnet, High" reads as Opus 5.6, Medium (Naoki).

> **2026-12-27 - one exception to ADR-146 (Naoki):** photo-import, recipe-change-day, forequarter and
> dev-guards are to be built and merged in one Cowork chat, in that order, through /naoki-qs sections
> 5 to 7; photo-import-folder and portion-out in a second one. Each step's CLOSED line says when it is. The normal split stays the rule after that.

> **2027-01-01 (ADR-153) - Order now: purchaser-run -> receive -> other-expenses -> photo-import-folder
> -> portion-out.** This replaces the 2026-12-24 order after dev-guards. Cowork's workbook check of the
> three receipt steps is done (this note and ADR-153 name it checked). The receipt steps are built in
> Code (ADR-142's split). The 2026-12-27 exception still covers photo-import-folder and portion-out
> when their turn comes; photo-import-folder also waits for the Hub's Import tab (Cowork, off the repo).

#### Fable fixes (2026-11-17)

### Step stale-saves - a row nobody touched never saves  [runnable]
**CLOSED 2026-11-22, PR #88 (`d2cfe97`).**
Touches: server/engines/blindCount.js, server/engines/blindCount.test.js, server/routes/dailyAudit.js, server/routes/dailyAudit.test.js, server/routes/commissary.js, server/routes/commissary.test.js, server/routes/commands.test.js, server/routes/authorship.test.js, public/daily-audit.html, public/commissary.html
**2026-11-22 (issue #89):** server/routes/authorship.test.js joins Touches - two of its tests now
send `touched: true`, as the spec says for existing tests that expect a write. PR #88.
ADR-104 (Fable I-01 = F2 = U-01, U-04, I-02 = U-03): a phone's Save no longer puts back numbers its
person never typed - landing counts, portions and prepped, and the commissary count, which also
keeps and shows its notes. No schema change. PUBLIC -> click-through. Full spec:
session-status.md -> "Step stale-saves".

### Step npm-audit - npm audit fix, lockfile only  [runnable]
**CLOSED 2026-11-22, PR #85 (`cd7054c`).**
Touches: package-lock.json
Fable N-1: three advisories under express (proxy-addr, body-parser, qs); `npm audit fix` changes the
lockfile only. Server-only. Full spec: session-status.md -> "Step npm-audit".
**2026-11-18:** runnable for the overnight runner; Naoki reviews and merges.
**2026-11-22 (ADR-106, issue #86):** PR #85 gets one more `npm audit fix` pass (express 4.22.2 ->
4.22.3, lockfile only), then it is ready to merge. See the spec's 2026-11-22 block.

### Step db-start - the database at start: indexes, the right file, safer guards  [runnable]
**CLOSED 2026-11-22, PR #87 (`8a74e8a`).**
Touches: server/db/schema.sql, server/db/dbPath.js, server/db/testAccounts.js, server/db/connection.js, server/db/seed.js, scripts/seed-test-accounts.js, server/index.js, server/db/reseed.test.js, server/db/testAccounts.test.js, server/db/connection.test.js
ADR-105, Fable F1, F10, PERM-18, I-15: five indexes (the first thing to slow down), DB_PATH read from
the repo root and a missing file refused, both seed guards check the real file and reseed refuses
beta.db, sheet definitions at start, a schema version. Schema step (indexes). Server-only. Full
spec: session-status.md -> "Step db-start".
**2026-11-18:** runnable for the overnight runner; Naoki reviews and merges.

### Step backup-restore - one-file backups, a restore word, a copy off the PC  [Naoki's own PR]
**CLOSED 2026-11-25, PR #97 (`bf69c71`).**
Touches: scripts/restaurant-pc.bat, scripts/backup-db.js, scripts/restore-db.js, server/db/backup.js, server/db/backup.test.js, .env.example
ADR-105 (Fable F4, P0; B1 note 2): each backup is one file (VACUUM INTO), made at every start and
at 3 PM and 3 AM (Task Scheduler), kept by age (14 days plus one a month); `restore` puts one
back; an optional copy folder in `.env`. After landing-sales, before restaurant-pc-ii. The Node
half in CI; the launcher needs Windows (You check). Full spec: session-status.md -> "Step
backup-restore".

### Step fc-landing-lines - beta-3's starting data: FC's 27 lines and two meals, Kare-Kare's placeholder  [Naoki's own PR]
**CLOSED 2026-11-22, PR #91 (`a31d8d9`).**
Touches: server/db/seed-data-B.json, server/db/seed-data.json, server/db/seed.js, server/db/seedData.test.js
FC's 27 paper lines in the paper's order become its seeded meats (Pork Jowl in kg, the rest in
pieces; the six lines that keep no stock included, counted as 0); FC's old dishes and recipes
leave the seed until fc-dish-map; FC gets two meal slots like Silingan; Silingan gets a placeholder
meat for Kare-Kare and the dish D044. Data only; reaches the PC through beta-3's fresh install.
After landing-sales. Full spec: session-status.md -> "Step fc-landing-lines".

### Step sales-cache - Kitchen Sales keeps what it fetched for a short time  [runnable]
**CLOSED 2026-11-22, PR #92 (`b268fbf`).**
Touches: server/routes/loyverse.js, server/routes/loyverse.test.js, public/kitchen-sales.html
ADR-112: the server keeps each Kitchen Sales result in memory (today 2 minutes, the 7 days before
30 minutes, older until a restart); Sync sends `fresh=1`; a failed account is never kept;
`fetchedAt` shows on the page. Nothing stored. Naoki's lane, first in beta-3.1. PUBLIC ->
click-through. Full spec: session-status.md -> "Step sales-cache".

### Step ui-shell - one top bar, a grouped menu, a Home of big buttons, the app icon  [blocked: sales-cache (order)]
**CLOSED 2026-11-22, PR #93 (`e29cc0f`).**
Touches: public/shell.js, public/manifest.webmanifest, public/icons/, public/style.css, public/command-panel.js, public/allocations.html, public/commissary-shipments.html, public/commissary.html, public/daily-audit.html, public/dashboard.html, public/history.html, public/index.html, public/kitchen-sales.html, public/login.html, public/roles.html, public/sales.html, public/settings.html, public/stock-receipts.html, public/terminal.html, server/uiShell.test.js
ADR-111: one shared script builds the top bar (who you are, or a big Log in) and a four-group
menu on every page; Home becomes big buttons; the login page shows this phone's recent names and
a find box; two widths; Typed sales under Admin; the Silingan icon and a manifest (the five icon
files from AuditApp-Assets). Everyone sees every link for now. Front end only. Naoki's lane,
after sales-cache, before sign-the-cookie. PUBLIC -> click-through (390px and 1366px). Full
spec: session-status.md -> "Step ui-shell".

### Step forequarter - the seed's Forequarter replaces Shortplate  [runnable]
**CLOSED 2026-12-27, PR #164 (`f8938ce`).**
Touches: server/db/seed-data.json, server/db/commissary-seed-data.json, server/db/seedData.test.js (and each test that reads M05 from the seed files)
ADR-116: Silingan's "Kare-Kare meat" (M12) becomes Forequarter for the braised beef, the nilaga and
Kare-Kare (0.3 kg each since 2026-12-07); Shortplate leaves the seed; the commissary's Shortplate becomes Forequarter.
Data only; an existing database changes in Settings. Naoki's lane, after the official switch. Full spec: session-status.md -> "Step
forequarter".
**2026-12-24:** runnable: the switch is official (Naoki); D044 Kare-Kare becomes BATCH_PREPPED (a
portion row, 0.3 kg forequarter per portion made). Sonnet, High. See the spec's 2026-12-24 block.

### Step dev-guards - .env never read; private words checked before a merge; a schema checklist  [blocked: photo-import (order)]
**CLOSED 2026-12-27, PR #165 (`27aac0d`).**
Touches: scripts/guard-env.js, scripts/scrub-diff.js, server/guardEnv.test.js, server/scrubDiff.test.js, .claude/settings.json, .claude/skills/schema-change/SKILL.md, .claude/commands/naoki-qs.md, .claude/commands/continue.md
**2026-12-24:** ADR-150 (Naoki). A PreToolUse hook blocks reading or printing .env; a script checks
each PR's added lines against a word list off the repo (PASS / FAIL file:line / SKIPPED, never the
word) as a /naoki-qs merge gate; a schema-change skill the commands follow for schema steps. No app
code. Opus 5.6, Medium. Full spec: session-status.md -> "Step dev-guards".

### Step recipe-change-day - a recipe change counts from the whole day it is made, never twice  [runnable]
**CLOSED 2026-12-27, PR #163 (`252fb23`).**
Touches: server/routes/settings.js, server/routes/settings.test.js, public/settings.html
**2026-12-24:** found by cubic on #155: a recipe edit counts both the old and the new line on the
edit day. The old line ends the business day before; the new starts today. Before the restaurant
PC moves to Forequarter. Sonnet, High. Full spec: session-status.md -> "Step recipe-change-day".
**2026-12-27 (Naoki):** settings.html joins Touches: Add and Remove show the server's refusal.
PUBLIC -> click-through. Spec: "Added 2026-12-27".

### Step token-diet - the click-through in its own subagent; the rules digest  [runnable]
**CLOSED 2026-11-23, PR #96 (`12b5e65`).**
Touches: .claude/agents/click-checker.md, .claude/commands/continue.md, .claude/commands/naoki-qs.md, .claude/commands/start.md, .claude/commands/step.md
ADR-118: the "Claude checks" click-through runs in a click-checker subagent on Sonnet and returns
PASS/FAIL lines; builders read the rules digest. No app code. Naoki's lane, any time. Full spec:
session-status.md -> "Step token-diet".

### Step roles-guard - no admin lockout; admin and read-only as base roles only  [blocked: sign-the-cookie (order)]
**CLOSED 2026-11-30, PR #100 (`640260d`).**
Touches: server/db/permissions.js, server/db/permissions.test.js, server/routes/roles.js, server/routes/roles.test.js, server/index.js, scripts/import-settings.js, server/db/importSettings.test.js, public/roles.html
ADR-099 (Fable U-17 = PERM-10, PERM-09 = C-14, PERM-14): the built-in admin role and your own base
role cannot be switched off or lose admin, nor your own base role changed; admin and read-only only
as base roles (old extra rows grant nothing); look-alike role names refused, the import too.
PUBLIC -> click-through. Full spec: session-status.md -> "Step roles-guard".
**2026-11-30:** issue #101 answered as built (the spec's "Answered 2026-11-30" line): PR #100 needs
no change; `/naoki-qs 100` merges it.

### Step save-safety - one Save is one transaction; bad numbers, dates and ids refused  [HOLD: split into save-safety-i and save-safety-ii (2026-11-30)]
Touches: server/validate.js, server/validate.test.js, server/db/activityLog.js, server/db/activityLog.test.js, server/engines/monthOpening.js, server/routes/dailyAudit.js, server/routes/dailyAudit.test.js, server/routes/commissary.js, server/routes/commissary.test.js, server/routes/stockReceipts.js, server/routes/stockReceipts.test.js, server/routes/allocations.js, server/routes/allocations.test.js, server/middleware/requireSiteAccess.js, server/middleware/requireSiteAccess.test.js, server/index.js, public/daily-audit.html, public/commissary.html, public/stock-receipts.html, public/commissary-shipments.html, public/allocations.html
Fable I-08 = F5, F3, PERM-12, I-07 = U-08, I-09, run 1's `{}` lead: a Save is all or nothing and
names a bad row; BEGIN IMMEDIATE; a JSON error handler (no stack traces); bad numbers (allocations
keep negatives), dates, repeated query fields and non-number ids refused. PUBLIC -> click-through.
Full spec: session-status.md -> "Step save-safety".

### Step save-safety-i - one Save is one transaction; bad numbers refused  [blocked: roles-guard (order)]
**CLOSED 2026-11-30, PR #102 (`730123e`).**
Touches: server/validate.js, server/validate.test.js, server/db/activityLog.js, server/db/activityLog.test.js, server/engines/monthOpening.js, server/routes/dailyAudit.js, server/routes/dailyAudit.test.js, server/routes/commissary.js, server/routes/commissary.test.js, server/routes/stockReceipts.js, server/routes/stockReceipts.test.js, server/routes/allocations.js, server/routes/allocations.test.js
save-safety's rules 1 to 5 (split 2026-11-30): one validator; a Save is all or nothing and names a
bad row; BEGIN IMMEDIATE and nested transactions; allocations keep negatives. Server only, no
click-through. Full spec: session-status.md -> "Step save-safety-i" (and "Step save-safety").
**2026-11-30:** issue #103 answered (the spec's 2026-11-30 block): PR #102 builds (b) - only the rows a
Save writes are checked - then `/naoki-qs 102` merges it.

### Step save-safety-ii - bad dates, doubled fields and ids refused; plain errors  [blocked: save-safety-i (order)]
**CLOSED 2026-11-30, PR #104 (`c842f7f`).**
Touches: server/middleware/requireSiteAccess.js, server/middleware/requireSiteAccess.test.js, server/middleware/errors.js, server/middleware/errors.test.js, server/index.js, server/validate.js, server/validate.test.js, server/routes/commissary.js, server/routes/commissary.test.js, server/routes/stockReceipts.js, server/routes/stockReceipts.test.js, public/daily-audit.html, public/commissary.html, public/stock-receipts.html, public/commissary-shipments.html, public/allocations.html
save-safety's rules 6 to 9 and its pages (split 2026-11-30): dates, repeated query fields and
non-number ids refused in the site guard; a JSON error handler (no stack traces, 503 when busy, 404
for an unknown /api path); the pages show the server's message. PUBLIC -> click-through. Full spec:
session-status.md -> "Step save-safety-ii" (and "Step save-safety").
**2026-11-30:** issue #105 answered (the spec's 2026-11-30 Decisions block): PR #104 builds both, then
`/naoki-qs 104` runs the phone check and merges.

### Step site-picker - the pages list only your restaurants; a refusal shows its message  [blocked: preview-pid (order)]
**CLOSED 2026-11-30, PR #109 (`fdcd48d`).**
Touches: public/shell.js, public/daily-audit.html, public/sales.html, public/stock-receipts.html, public/allocations.html, public/dashboard.html, server/engines/loyversePreview.js, server/engines/loyversePreview.test.js, server/sitePicker.test.js, server/db/siteAccess.js, server/db/siteAccess.test.js
ADR-091, ADR-124 (Fable U-02; the smoke list's line 6): the Landing, Typed sales, Stock Receipts,
Allocations and Dashboard list only your restaurants; one opens directly, several remember the last,
none shows one line; a 403 shows its message, never "Loading..." for good; FC's landing lines null
when FC's account fails. Naoki's lane, last in beta-4. PUBLIC -> click-through. Full spec:
session-status.md -> "Step site-picker".

### 0. Step archive-pass — CLOSED 2026-09-03, PR #2.

### 1. Step 25d-ii — CLOSED 2026-09-22, PR #5 (`6c21238`).

### 2. Step 26a — CLOSED 2026-09-23, PR #7 (`c8fb7e0`).

### 2b. Step 26a-ii — CLOSED 2026-09-24, PR #8 (`769a110`).

### 2c. Step 26a-iii — CLOSED 2026-09-25, PR #9 (`de82714`).

### 2d. Step ui-viewport — CLOSED 2026-09-25, PR #10 (`4d92634`).

### 3a. Step daily-audit-mobile — CLOSED 2026-09-28, PR #14 (`c3c9575`).

### 3b. Step reseed-beta-db — CLOSED 2026-09-28, PR #15 (`9786dad`).

### 3c. Step 24d-i — CLOSED 2026-09-28, PR #20 (`17cad2c`).

### 3d. Step nav-mobile — CLOSED 2026-09-28, PR #17 (`39dfcc6`).

### 3e. Step 24d-ii — CLOSED 2026-09-28, PR #21 (`546386d`).

### 3f. Step 24d-iii — CLOSED 2026-10-13, PR #23 (`f20aefd`).

### 3g. Step archive-pass-2 — CLOSED 2026-09-28, PR #18 (`971bf9c`).

### 3h. Step users-roles — CLOSED 2026-10-13, PR #24 (`74ea2ba`).

### 3i. Step user-sites - membership table + site resolver  [runnable]
**CLOSED 2026-10-26, PR #35 (`9a88add`).**
Touches: server/db/schema.sql, server/db/siteAccess.js
Membership model B (site_code text) + a resolver (getUserSiteCodes / userHasSite /
resolveSiteCode). Data layer only, NO enforcement yet. Depends on users-roles (users table);
overlaps schema.sql with 24d-i + users-roles -> sequence. Server-only, no click-through. Full
spec: session-status.md -> "Step user-sites".

### 3j. Step import-identity - import-settings.js identity slice (Roles/Users/memberships)  [runnable: after 3u, shares seed.js]
**CLOSED 2026-11-14, PR #65 (`19e285e`).**
Touches: scripts/import-settings.js, server/db/seed.js, package.json
**2026-10-13:** + the seed.js bootstrap guard (one super-admin). Shares seed.js with 3u -> sequence.
Standalone importer (decision A), identity tabs only, UPSERT/idempotent, uses siteAccess.js to
validate memberships. Depends on users-roles + user-sites. DECIDED 2026-09-28: reader = B (CSV, zero-dep) behind a loadTab() adapter; PLUS an export mode (dump the DB to the template shape) so it round-trips export->edit->import. Server/scripts only, no
click-through. Full spec: session-status.md -> "Step import-identity".
**2026-11-14 (issue #67, ADR-073):** a role name matching two existing roles by the key is
skipped and reported; PR #65 is complete as built on that point. `/naoki-qs 65` merges it.
**2026-11-12 (issue #66, ADR-047):** a duplicated name imports no row; names compare ignoring
capitals and extra spaces; site_memberships is the person's full list (removals too). See the
spec's 2026-11-12 decision block. PR #65 resumes (`/naoki-qs 65`).

### 3k. Step stub-login - pick-your-name login + currentUser middleware  [runnable]
**CLOSED 2026-10-25, PR #33 (`ee0801f`).**
Touches: public/login.html, server/routes/auth.js, server/index.js
Phase-1 identity, no passwords: pick-your-name -> cookie -> req.user with capability flags. No
enforcement yet. LEAN: plain cookie, no new dep (flag). Needs users present (import-identity or a
dev seed). PUBLIC -> click-through. Full spec: session-status.md -> "Step stub-login".

### 3l. Step user-id-authorship - new writes carry user_id  [blocked: blind-count, then site-filter]
**CLOSED 2026-11-14, PR #76 (`2e52542`).**
Touches: server/db/schema.sql, server/db/migrate.js, server/db/connection.js, write routes
**2026-11-14:** issue #77 answered (ADR-080): last saver credited, name in the old field, corrector credited; PR #76 complete as built (+ history.html, click-through).
Add created_by_user_id (FK users) to the ~10 created_by tables; stamp it from req.user on new
writes; legacy created_by retired at wipe, no backfill. Invasive (many routes), one pass. Big
migration -> sequences with other schema/migration steps. Full spec: session-status.md ->
"Step user-id-authorship".

### 3m. Step site-filter - query-layer site scoping enforcement  [blocked: blind-count]
**CLOSED 2026-11-14, PR #59 (`8f0fd61`).**
Touches: server/middleware/requireSiteAccess.js, site-scoped routes, server/index.js, server/db/siteAccess.js
**2026-11-01:** goes through one canUseSite() helper (A6) - see the spec's added note.
**2026-11-11:** issue #60 answered: meat ids and body rows are checked; /stock-receipts/meats leaves the guard (ADR-043). See the spec.
**2026-11-14:** issue #68 answered (ADR-074): malformed ids get 400; a receipt with no restaurant is its commissary's. See the spec.
requireSiteAccess middleware: checker scoped to memberships (siteAccess.js), management/admin/
super-admin bypass; one middleware, never a per-query WHERE. Enumerate scoped routes; park
ambiguous ones. Full spec: session-status.md -> "Step site-filter".

### 3n. Step autopilot-runner — CLOSED 2026-10-13, PR #25 (`1cf1c2a`).

### 3o. Step architect-docs-pickup — CLOSED 2026-10-13, PR #26 (`eac8789`).

### 3p. Step autopilot-doorbell - start a run from the phone  [blocked: autopilot-hardening]
**CLOSED 2026-10-26, PR #45 (`2c241b1`).**
Touches: scripts/doorbell.ps1 (new)
A 15-minute poll: a `run-now` label or a new `architect-docs` issue (naokicodes only) starts a
1-step run. Calls no Claude itself. Needs 3n's lock, -Trigger and pause switch. Full spec:
session-status.md -> "Step autopilot-doorbell".

### 3q. Step autopilot-preview - serve a PR on port 3100 for phone click-throughs  [runnable]
**CLOSED 2026-11-11, PR #56 (`fd061a1`).**
Touches: scripts/preview.ps1 (new), scripts/doorbell.ps1
A `preview` label on a PR serves that PR's code from a separate worktree on port 3100 with a
reseeded throwaway DB, reachable over Tailscale. Never port 3000, never the live DB. Full
spec: session-status.md -> "Step autopilot-preview".

### 3r. Step loyverse-preview-i - Loyverse sales preview: engine + route, writes nothing  [runnable]
**CLOSED 2026-10-21, PR #28 (`4592207`).**
Touches: server/engines/loyversePreview.js, server/engines/loyversePreview.test.js, server/routes/loyverse.js, server/routes/loyverse.test.js, server/index.js, .env.example
Read-only dry run of the Loyverse port (decided 2026-10-03, 1b + 2a): both accounts, one business
date, per-dish Silingan / Likod / total + unmatched. Writes nothing, no migration. Tokens via .env
(gitignored, loaded by server/index.js). Server-only, no click-through. Parallel-safe with
users-roles, 24d-iii and autopilot 3n-3q. Full spec: session-status.md -> "Step loyverse-preview-i".
**2026-10-13:** #27 decided (Reading B - see the spec); PR #28 sent back (request changes) to implement it.

### 3s. Step loyverse-preview-ii - Kitchen Sales page (temporary)  [blocked: loyverse-preview-i]
**CLOSED 2026-10-25, PR #37 (`54a28ec`).**
Touches: public/kitchen-sales.html, public/index.html, public/style.css
Dish | Likod | Silingan | Total, an unmatched list, Copy as text with a LAN-safe fallback; a
failed account shows "-", never 0. Linked from Home only. Overlaps 24d-iii on style.css ->
sequence. PUBLIC -> click-through before merge. Full spec: session-status.md -> "Step
loyverse-preview-ii".

### 3t. Step loyverse-preview-iii - wildcard-match report (terminal, you-only)  [blocked: loyverse-preview-i]
**CLOSED 2026-10-24, PR #39 (`2820773`).**
Touches: server/engines/loyverseReport.js, server/engines/loyverseReport.test.js, scripts/loyverse-matches.js, package.json
`npm run loyverse:matches -- --date YYYY-MM-DD`: lists every wildcard pattern's catches (raw
Loyverse names + quantities), unmatched items and account status, by calling the SAME engine as
the route. Writes nothing. Not in the UI. Parallel-safe with loyverse-preview-ii. Full spec:
session-status.md -> "Step loyverse-preview-iii".

### 3u. Step sheets-tier1 - sheet definitions: which sheets each site has (tier 1)  [runnable]
**CLOSED 2026-11-11, PR #52 (`52e9290`).**
Touches: server/db/schema.sql, server/db/seed.js, server/engines/sheetDefinitions.js, server/engines/sheetDefinitions.test.js
First Sheets slice: the sheet_definitions table (site_code, category, engine_type MEAT|SIDE,
active) + a validating module + a seed of one Landing per restaurant and one Commi per
commissary. Config only - no dated instances, owner, finalization, routes or UI. Server-only, no
click-through, no migration. Shares schema.sql + seed.js with 3h/3i -> sequenced after them.
Full spec: session-status.md -> "Step sheets-tier1".

### 3v. Step count-drafts - keep unsaved count entries on the phone  [runnable]
**CLOSED 2026-10-24, PR #31 (`7617088`).**
Touches: public/draft-store.js, public/daily-audit.html, public/month-opening.js
Unsaved count entries on the daily audit (and the month-opening panel) are kept in localStorage
per page + site + date, restored with an "unsaved" tag and a Discard button after a refresh,
and cleared only after Save succeeds. Never auto-submits; server untouched. PUBLIC ->
click-through before merge. Full spec: session-status.md -> "Step count-drafts".

### 3w. Step autopilot-hardening - lock, public log lines, review gates, docs-pickup cleanup  [runnable]
**CLOSED 2026-10-24, PR #40 (`86ba732`).**
Touches: scripts/run-queue.ps1, .claude/commands/review-draft.md, .claude/commands/review.md, .claude/commands/run-step.md
Decided 2026-10-13 (review of #25/#26): a lock two runners can never both win, public run-log
lines without model free text, no merge recommendation on red verify, a click-through must
postdate the last public/ commit, docs-pickup --limit 100 + verify-fail cleanup. Inert until
install. Blocks 3p. No app code, no click-through. Full spec: session-status.md -> "Step
autopilot-hardening".

### 3x. Step ui-pass - restyle the existing pages to the mockup look (style.css only)  [runnable]
**CLOSED 2026-10-21, PR #29 (`e5dc987`).**
Touches: public/style.css
Presentation only: the 2026-09-28 mockup tokens (ui-conventions "Look"), Archivo with a
system-font fallback, quiet buttons with one accent action, tables/inputs/cards/status restyled.
No HTML/JS change, no dependency, light only. PUBLIC -> click-through at 390px and desktop.
Sequence with 3s (style.css). Full spec: session-status.md -> "Step ui-pass".

### 3y. Step ui-pass-ii - page colors onto the Look tokens  [blocked: ui-pass, count-drafts]
**CLOSED 2026-10-26, PR #43 (`1d1b39e`).**
Touches: public/allocations.html, public/commissary-shipments.html, public/commissary.html, public/daily-audit.html, public/dashboard.html, public/history.html, public/sales.html, public/settings.html, public/stock-receipts.html, public/terminal.html
Colors only: each page's own <style> block and style= attributes move from hard-coded colors to
the Look tokens, by meaning. No layout, markup or JS change. PUBLIC -> click-through. Full spec:
session-status.md -> "Step ui-pass-ii".

### 3z. Step warn-ink - darker warn text on the warn tint  [runnable]
**CLOSED 2026-11-02, PR #58 (`d9fc0fc`).**
Touches: public/style.css
Adds --warn-ink (#94570A) for text on --warn-tint so small warn badges reach 4.5:1. Colors only,
style.css only. PUBLIC -> click-through. Full spec: session-status.md -> "Step warn-ink".

### 3za. Step blind-count - meat counters count blind; quiet recount  [runnable]
**CLOSED 2026-11-01, PR #51 (`d4d4245`).**
Touches: server/db/schema.sql, server/engines/blindCount.js, server/engines/blindCount.test.js, server/routes/dailyAudit.js, public/daily-audit.html
The 11-01 demo item. Counters see endings + remarks only (server strips the numbers); head chef
orders recounts; every save kept in count_entries. PUBLIC -> click-through. Full spec:
session-status.md -> "Step blind-count".
**2026-11-01:** isBlind(user, siteCode) and canOrderRecount(user, siteCode) - see the spec's added note.

### 3zb. Step self-host-font - serve Archivo from the app  [runnable]
**CLOSED 2026-11-14, PR #63 (`8ed243e`).**
Touches: public/style.css, public/fonts/
Pages stop waiting on Google Fonts over the restaurant Wi-Fi. PUBLIC -> click-through. Full spec:
session-status.md -> "Step self-host-font".

### 3zc. Step allocation-requests - counters ask, the head chef confirms  [parked: after the logins track (2026-12-13)]
Touches: server/db/schema.sql, server/engines/allocationRequests.js, server/engines/allocationRequests.test.js, server/routes/allocations.js, public/daily-audit.html
PUBLIC -> click-through. Full spec: session-status.md -> "Step allocation-requests".

### 3zd. Step sheet-close - admins close a sheet  [parked: after the logins track (2026-12-13)]
Touches: server/engines/sheetDefinitions.js, server/engines/sheetDefinitions.test.js, server/routes/settings.js, public/settings.html, server/index.js
PUBLIC -> click-through. Full spec: session-status.md -> "Step sheet-close".

### 3ze. Step restaurant-pc - the restaurant PC script, with an update mode  [Naoki's own PR]
**CLOSED 2026-11-14, PR #47 (`310e033`).**
Touches: scripts/restaurant-pc.bat, .gitattributes
Not for /naoki-qs: Naoki opens it with the architect-provided file. Full spec: session-status.md
-> "Step restaurant-pc".
**2026-11-11:** PR #47's review fixes (DB_PATH check, port before backup, errorlevel, PREV, firewall, no hard-coded tag, 14 backups) - see the spec.
**2026-11-14 (ADR-070, ADR-066):** before merge, the firewall rule also admits Tailscale
(100.64.0.0/10, private and public profiles) and setup asks for the FC Loyverse token (once, on a
rerun, if `.env` has no FC line). Naoki commits the architect-provided file on PR #47's branch.

### 3zf. Step loyverse-preview-iv - Kitchen Sales: 8am day, last kitchen receipt, date bar  [runnable]
**CLOSED 2026-10-30, PR #48 (`5852d65`).**
Touches: server/engines/loyversePreview.js, server/engines/loyversePreview.test.js, server/routes/loyverse.js, server/routes/loyverse.test.js, scripts/loyverse-matches.js, public/kitchen-sales.html
The kitchen reads its own sales: the sales day turns at 8am (ADR-033), a "Last kitchen receipt"
time per account, a Loyverse-style date bar (< date >, tap for a picker) and a Sync button.
Read-only, no money. PUBLIC -> click-through. Full spec: session-status.md -> "Step
loyverse-preview-iv".

### 3zg. Step lan-address - the server prints the address phones use  [runnable]
**CLOSED 2026-10-30, PR #49 (`b5a8f5d`).**
Touches: server/index.js, server/lanAddress.js, server/lanAddress.test.js
npm run dev prints the phone address (http://<PC IP>:3000) next to localhost. Server only, no
click-through. Full spec: session-status.md -> "Step lan-address".

### 3zh. Step name-map-refresh - the Loyverse name map catches up with the Sheet  [runnable]
**CLOSED 2026-10-30, PR #50 (`60bdc8b`).**
Touches: server/db/loyverse-name-map.json, docs/loyverse-name-map-2026-10-30.json, server/engines/loyversePreview.js, server/engines/loyversePreview.test.js, public/kitchen-sales.html
Copies the Sheet's 43-dish map into the app, lets one cell hold "old | new" names, and collapses
the Unmatched list. PUBLIC -> click-through. Full spec: session-status.md -> "Step
name-map-refresh".

### 3zi. Step business-day - one 8am business date for the whole app  [runnable]
**CLOSED 2026-11-02, PR #55 (`cd50d51`).**
Touches: server/businessDay.js, server/businessDay.test.js, server/engines/loyversePreview.js
Moves the 8am businessDate (ADR-036) out of the Loyverse engine into a shared module, plus
mondayOf(). No behaviour change. Server-only, no click-through. Full spec: session-status.md ->
"Step business-day".

### 3zj. Step role-assignments - roles per site, role switches, the supervisor role  [blocked: blind-count, site-filter, user-id-authorship]
**CLOSED 2026-11-15, PR #78 (`a9117fa`).**
Touches: server/db/schema.sql, server/db/permissions.js, server/db/permissions.test.js, server/db/siteAccess.js, server/engines/blindCount.js, server/routes/auth.js, server/db/seed.js, server/db/testAccounts.js, server/index.js
ADR-034 / ADR-038: a base role plus role assignments at a site (or all), switches as rows, one
can(); blind = no "sees expected" switch at that site; the supervisor role. Login unchanged.
Server-only, no click-through. Full spec: session-status.md -> "Step role-assignments".
**2026-11-12:** + ensureRoleDefaults() at server start, because beta.db is never reseeded - see the spec.

### 3zk. Step roles-page - switches per role, roles per person  [blocked: role-assignments, import-settings-env]
**CLOSED 2026-11-16, PR #83 (`26b0522`).**
Touches: public/roles.html, public/index.html, server/routes/roles.js, server/routes/roles.test.js, server/index.js, server/db/permissions.js, scripts/import-settings.js, server/db/importSettings.test.js
The first cut of the Discord-style screen. PUBLIC -> click-through. Full spec: session-status.md ->
"Step roles-page".
**2026-11-14 (ADR-073):** create and rename refuse a name another role holds by the name key.
**2026-11-15 (ADR-082, ADR-083):** built-in roles keep their names; the import stops changing an existing role's switches or person's base role and lists what it left alone. After import-settings-env (same file). See the spec.
**2026-11-15 (#84, ADR-095):** the four switch lines stay; Remove works on an inactive role's assignment; Add role copies checker by default. PR #83 changes to match. See the spec.

### 3zl. Step roster-stations - stations as roster rows and the sheets they open  [Naoki; runnable after PR #111 merges (shared file)]
**CLOSED 2026-12-02, PR #113 (`2ba1928`).**
**2026-11-16 (ADR-096):** hold lifted. Shift rows (name, kind, minimum) per station, a Shifts import tab. See the spec's decision block.
**2026-11-30 (ADR-132):** Touches follow the shared menu and the importer's tests; a Roster menu group; the site helper, can_manage and keypad boxes on the Staff page; the staff-friendly pass. See the spec's 2026-11-30 block.
Touches: server/db/schema.sql, server/engines/stations.js, server/engines/stations.test.js, server/routes/staff.js, server/routes/staff.test.js, server/index.js, scripts/import-settings.js, server/db/importSettings.test.js, public/staff.html, public/shell.js, server/uiShell.test.js
Stations per site (data, never seeded), a kitchen flag, links to sheets (also at another site), a
Stations import tab and the Staff page's Stations section. PUBLIC -> click-through. Full spec:
session-status.md -> "Step roster-stations".

### 3zm. Step roster-staff - main station, sub-stations, standing access, login link  [Naoki; runnable]
**CLOSED 2026-12-03, PR #114 (`1be8bbb`).**
**2026-11-16 (ADR-096):** hold lifted. Usual break and "also works". See the spec's decision block.
**2026-11-30 (ADR-132):** + the importer's tests; the Staff section follows roster-stations' page rules. See the spec's 2026-11-30 block.
**2026-12-02 (ADR-133):** routes and the read rule named; a cover or access at a station is set at that station's site; "link a login" offers the site's unlinked logins; People and Stations tabs; Claude checks as Test Supervisor RA. See the spec's 2026-12-02 block.
Touches: server/db/schema.sql, server/engines/staff.js, server/engines/staff.test.js, server/routes/staff.js, server/routes/staff.test.js, scripts/import-settings.js, server/db/importSettings.test.js, public/staff.html
PUBLIC -> click-through. Full spec: session-status.md -> "Step roster-staff".

### 3zn. Step roster-week - placements, rest days, copy last week  [blocked: roster-staff, cost-guard-ii (order)]
**CLOSED 2026-12-03, PR #116 (`c22d340`).**
**2026-11-16 (ADR-096):** hold lifted. Two placements a day, shift rows, breaks, Start the week (day offs only), "Add person", the paper-like week view. See the spec's decision block.
**2026-11-30 (ADR-132):** shell.js and uiShell.test.js replace index.html; an architect check of the whole spec before it builds (it may split).
**2026-12-02 (ADR-133):** checked and split: this step builds the data, the routes and the Day view; 3 days, Week, People and Print move to roster-views. Routes named (remove a job, the day note); the head chef's rights said exactly; "Add someone" moves a person placed elsewhere. See the spec's 2026-12-02 block.
Touches: server/db/schema.sql, server/engines/roster.js, server/engines/roster.test.js, server/routes/roster.js, server/routes/roster.test.js, server/index.js, public/roster.html, public/shell.js, server/uiShell.test.js
PUBLIC -> click-through. Full spec: session-status.md -> "Step roster-week".

### Step roster-views - the 3 days and Week views, the People tab and Print  [blocked: roster-week]
**CLOSED 2026-12-03, PR #117 (`7e6af3f`).**
Touches: public/roster.html, server/uiShell.test.js
ADR-133 (roster-week built in two), ADR-129, ADR-130: Day | 3 days | Week | People on the Roster
page; the paper grid; Print on A4, Short or Long with the "Prepared by" footer. No schema, no new
route. PUBLIC -> click-through. Full spec: session-status.md -> "Step roster-views".

### 3zo. Step roster-day-status - leave, sick, absent, floater, covering; totals and head count  [blocked: roster-views]
**CLOSED 2026-12-04, PR #119 (`e2a2711`).**
**2026-11-16 (ADR-096):** hold lifted. Leave as from-to dates; a person counts once. See the spec's decision block.
**2026-12-02 (ADR-133):** after roster-views (shared roster.html): its totals and month counts go in the views roster-views builds. The architect checks it against the code before it builds.
Touches: server/engines/roster.js, server/engines/roster.test.js, server/routes/roster.js, server/routes/roster.test.js, public/roster.html
Provides the staff-meal head-count prefill (A10 uses it). PUBLIC -> click-through. Full spec:
session-status.md -> "Step roster-day-status".

### Step shipments-error - a saved shipment says so; a partial settings save is kept or refused  [Naoki; runnable - beta-4.1]
**CLOSED 2026-11-30, PR #110 (`ebee156`).**
Touches: public/commissary-shipments.html, server/routes/settings.js, server/routes/settings.test.js, server/uiShell.test.js
beta-4 smoke line 4: a refused standards read showed "Error" after a saved shipment (double-logging
risk). A partial settings PUT gave 500. PUBLIC -> click-through. Then smoke line 4 and tag beta-4.1.
Full spec: session-status.md -> "Step shipments-error".

### Step allocations-filter - the allocations list keeps to your restaurants; number boxes take "1,5" honestly  [Naoki; PR #111 - issue #112 answered as built]
**CLOSED 2026-11-30, PR #111 (`f2fb15b`).**
**2026-11-30 (issue #112):** answered as built (logged out lists every entry, ADR-040; the 100,000 cap and the named refusal stand). `/naoki-qs 111` merges after the phone look.
Touches: server/routes/allocations.js, server/routes/allocations.test.js, public/allocations.html, public/commissary.html, public/daily-audit.html, public/sales.html, the routes behind those boxes and their tests, server/uiShell.test.js
site-picker's cubic finding (Allocations "All") and number-boxes-ii (#105's text boxes on the
remaining pages, month-opening box included). PUBLIC -> click-through. Full spec: session-status.md
-> "Step allocations-filter".

### Step roster-fill - Fill places the week  [blocked: roster-day-status]
**CLOSED 2026-12-05, PR #121 (`2197fda`).**
Touches: server/engines/roster.js, server/engines/roster.test.js, server/routes/roster.js, server/routes/roster.test.js, public/roster.html
ADR-096: places everyone not off by main station and shift (closers never open the next day),
minimums first, covers from sub-stations, shorts in red, Undo Fill. Before tonight-picks (same
files). PUBLIC -> click-through. Full spec: session-status.md -> "Step roster-fill".

### Step roster-looks - the roster pages closer to the ADR-130 mockups  [PR #125, built by Cowork]
**CLOSED 2026-12-05, PR #125 (`e867927`).**
Touches: public/roster.html
ADR-137 compare on 2026-12-05: Day names as chips, "+ N short", red short-day tab, total tiles,
"Leave to <date>", even grids with "1 short" and the absent shown. PUBLIC -> click-through. Full
spec: session-status.md -> "Step roster-looks".

### Step roster-fill-ii - Fill names who it could not place; absents in the head count  [PR #128]
**CLOSED 2026-12-05, PR #128 (`95fb8d4`).**
Touches: server/engines/roster.js, server/engines/roster.test.js, server/routes/roster.test.js, public/roster.html
2026-12-05 decisions: fillWeek returns unplaced people with a reason, shown in red; head count
counts absent people, Absent a fifth tile; a "both" cover is the absent person's held cover in
any slot (issue #126). Sonnet, High. PUBLIC -> click-through. Full spec:
session-status.md -> "Step roster-fill-ii".

### Step roster-dayoffs - the Day offs view: the week's day offs and leave on one screen, one Save  [runnable]
**CLOSED 2026-12-12, PR #136 (`fdd467a`).**
Touches: server/engines/roster.js, server/engines/roster.test.js, server/routes/roster.js, server/routes/roster.test.js, public/roster.html
2026-12-07, from the supervisor's beta-5 test: day offs first, one Save; phone rows / computer
board; doubles; Schedule off; Leave needs a reason. Ships as beta-5.1. Opus, High. PUBLIC ->
click-through. Full spec: session-status.md -> "Step roster-dayoffs".

### Step workflow-notes - a note to Cowork never hides; no stacked PRs  [runnable]
**CLOSED 2026-12-07, PR #135 (`e4963e9`).**
Touches: scripts/status-report.js (and its test), CLAUDE.md, .claude/commands/naoki-qs.md
2026-12-07: notes named by date and topic; the status script flags a note newer than its marker;
one PR per step on main. Sonnet, Medium. Full spec: session-status.md -> "Step workflow-notes".

### Step kitchen-sales-groups - Kitchen Sales: pizza, trays, drinks and Likod's menu as dropdowns; Likod's names  [runnable]
**CLOSED 2026-12-12, PR #138 (`9b407fb`).**
Touches: server/db/loyverse-name-map.json, server/engines/loyversePreview.js, server/engines/loyversePreview.test.js, server/routes/loyverse.test.js, public/kitchen-sales.html
2026-12-12 (ADR-141): pizza no longer also in Unmatched; closed dropdowns for Pizza, Trays (never
counted), Silingan drinks & cakes and Likod menu; FC's Pizza, Trays and Drinks; Likod counts Beef
Kare-Kare, French pork chops, Fil-Amatriciana, Breakfast Pork Steak and Lomi Daw. Build after
roster-dayoffs. Opus, Medium. PUBLIC -> click-through. Full spec: session-status.md -> "Step
kitchen-sales-groups".

### Step workflow-v2 - Cowork reads for itself; cowork/ PRs by default; one housekeeping pass  [runnable]
**CLOSED 2026-12-13, PR #140 (`c02f4d8`).**
Touches: CLAUDE.md, .claude/commands/naoki-qs.md, .claude/commands/naoki-qpr.md, .claude/commands/naoki-qi.md, docs/engineer-role.md
2026-12-13 (ADR-142): notes and issues are read by Cowork, answers come back as cowork/ PRs and
/naoki-qs writes the .answered marker; status copies to AuditApp-Assets\exports; naoki/ branches;
/naoki-dropins files its commit message and switches branch only when safe; one housekeeping pass
(merged branches, autopilot-run, _to_delete). Run before the next build. Sonnet, Medium. Full
spec: session-status.md -> "Step workflow-v2".

### 3zp. Step tonight-picks - tonight's kitchen counter and other picks  [PR #141]
**CLOSED 2026-12-13, PR #141 (`4e3b4dd`).**
Touches: server/db/schema.sql, server/engines/tonightPicks.js, server/engines/tonightPicks.test.js, server/routes/roster.js, server/routes/roster.test.js, public/roster.html
PUBLIC -> click-through. Full spec: session-status.md -> "Step tonight-picks".

### 3zq. Step login-tonight - the login list from tonight's roster; "your work tonight"  [blocked: pins (planned, ADR-145), staff-meal-view (order)]
Touches: server/engines/tonightWork.js, server/engines/tonightWork.test.js, server/routes/auth.js, server/routes/auth.test.js, server/routes/roster.js, public/login.html, public/index.html
PUBLIC -> click-through. Full spec: session-status.md -> "Step login-tonight".

### 3zr. Step write-permission - only tonight's people write  [blocked: login-tonight]
Touches: server/db/siteAccess.js, server/engines/tonightWork.js, server/engines/tonightWork.test.js, server/middleware/requireSiteAccess.js, server/routes/dailyAudit.js, server/routes/dailyAudit.test.js, server/routes/commissary.js, server/routes/commissary.test.js, the site-scoped route tests, server/index.js, server/middleware/refuseReadOnly.js, server/middleware/refuseReadOnly.test.js
ADR-011 enforced on the meat landing counts and the commissary writes; canUseSite widened. Click-
through of the refusal message. Full spec: session-status.md -> "Step write-permission".
**2026-11-15 (ADR-084):** + a read-only login is refused every write (cubic on PR #59). See the spec.
**2026-11-17 (ADR-102):** the read-only refusal and the per-write switches move forward to step
write-switches (Planned - Fable fixes); this step keeps "only tonight's people write", and also
guards the side-sheet save (C-11).

### 3zs. Step site-filter-ii - two-site requests and lists across sites  [blocked: site-filter, user-id-authorship]
**CLOSED 2026-11-15, PR #80 (`8a2d8fd`).**
Touches: server/middleware/requireSiteAccess.js, server/db/siteAccess.js, server/routes/commissary.js, server/routes/allocations.js, server/routes/dailyAudit.js, server/routes/dashboard.js, server/routes/commands.js, server/routes/commissary.test.js, server/routes/allocations.test.js, server/routes/dailyAudit.test.js, server/routes/dashboard.test.js, server/routes/commands.test.js, server/routes/stockReceipts.js, server/routes/stockReceipts.test.js
ADR-041: each two-site request checks its owner site only; the picker and the rollup trim to the
user's sites; admin commands need a bypass role. Server-only, no click-through. Full spec:
session-status.md -> "Step site-filter-ii".
**2026-11-15 (issue #81, ADR-091):** the restaurant list stays whole with `can_use` per row; "your sites" follow the site guard (role assignments too); History unchanged. See the spec.
**2026-11-11:** + lists with no site id narrow to the user's sites; saving presets and conversion standards needs an admin (issues #60, #62). Also after 3zu (requireAdmin). See the spec.

### 3zt. Step test-accounts - fake tester accounts for previews and dev databases  [blocked: autopilot-preview]
**CLOSED 2026-11-12, PR #64 (`5e50ddd`).**
Touches: server/db/testAccounts.js, server/db/testAccounts.test.js, scripts/seed-test-accounts.js, package.json, scripts/preview.ps1
ADR-039: `npm run seed:test` makes the "Test ..." accounts; refuses inventory.db and beta.db;
previews run it after the reseed. Server and scripts only, no click-through. Full spec:
session-status.md -> "Step test-accounts".

### 3zu. Step settings-guard - Settings changes need an admin  [runnable]
**CLOSED 2026-11-14, PR #61 (`a7a420f`).**
Touches: server/middleware/requireAdmin.js, server/routes/settings.js, server/routes/settings.test.js
ADR-042: every Settings change needs a logged-in admin; reads stay open. Server-only. Full spec:
session-status.md -> "Step settings-guard".
**2026-11-11:** issue #62 answered (Reading B): PR #61 is complete as built.

### Step table-scroll - wide tables scroll inside their own box on a phone  [runnable]
**CLOSED 2026-11-14, PR #69 (`6e98a93`).**
Touches: public/allocations.html, public/commissary-shipments.html, public/commissary.html, public/dashboard.html, public/history.html, public/sales.html, public/settings.html, public/stock-receipts.html
Issue #30. Markup only: every table not yet inside `.table-scroll` gets the wrapper (daily-audit's
sheet excluded: cards). No style change. PUBLIC -> click-through. Full spec: session-status.md ->
"Step table-scroll".
**2026-11-14:** issue #70 answered (ADR-077): PR #69 merges as built; Settings' tab row is settings-tabs.

### Step settings-tabs - the Settings tab row scrolls in its own strip  [blocked: table-scroll]
**CLOSED 2026-11-14, PR #75 (`2440655`).**
Touches: public/settings.html
Issue #70 (ADR-077): `.tabs` becomes one row that swipes sideways; the page stays still. Style
only, page-local. PUBLIC -> click-through. Full spec: session-status.md -> "Step settings-tabs".

### 3zv. Step sign-the-cookie - the login cookie carries a signature  [blocked: stale-saves]
**CLOSED 2026-11-23, PR #94 (`ffb6b74`).**
Touches: server/routes/auth.js, server/routes/auth.test.js, .env.example, public/login.html
cubic's P1 on PR #61: an HMAC on the user_id cookie (node:crypto, COOKIE_SECRET in .env, no
dependency). Server-only, no click-through. Full spec: session-status.md -> "Step sign-the-cookie".
**2026-11-17 (ADR-098):** runs now, after stale-saves; + one shared admin password (ADMIN_PASSWORD in
.env) for accounts whose base role has admin, and whole-number ids only. PUBLIC -> click-through
(the login page). See the spec's 2026-11-17 block.
**2026-11-22 (ADR-113):** a login lasts until the next 8 AM (the cookie carries its business
date); after ui-shell (beta-3.1), on its login page. See the spec's 2026-11-22 block.
**2026-11-23 (issue #95):** PR #94 is built; Touches add ten test files that only swap a typed
cookie for `cookieFor(id)`. See the spec's 2026-11-23 block.

### 3zw. Step staff-meal-settings - meal slots, budgets and rice rates in Settings  [blocked: settings-guard]
**CLOSED 2026-11-16, PR #82 (`f49e5f4`).**
Touches: server/db/schema.sql, server/db/seed.js, server/engines/staffMealSettings.js, server/engines/staffMealSettings.test.js, server/routes/settings.js, server/routes/settings.test.js, public/settings.html
ADR-027, ADR-044: slots per restaurant with a fixed budget and/or a per-head rate; dated rice
rates. Admin-only writes. PUBLIC -> click-through. Full spec: session-status.md -> "Step
staff-meal-settings".

### 3zx. Step staff-meal-log - the Staff meals page: log today's meals  [blocked: other-expenses (order, 2026-12-13)]
Touches: server/db/schema.sql, server/db/permissions.js, server/db/permissions.test.js, server/engines/staffMeals.js, server/engines/staffMeals.test.js, server/routes/staffMeals.js, server/routes/staffMeals.test.js, server/index.js, public/staff-meals.html, public/index.html
ADR-045, ADR-046: one meal per site, day and slot; any cook logs; meat posts through allocations;
typed non-meat lines. PUBLIC -> click-through. Full spec: session-status.md -> "Step
staff-meal-log".

### 3zy. Step staff-meal-check - check, extra meals, late logs, copy a past meal  [blocked: staff-meal-log]
Touches: server/engines/staffMeals.js, server/engines/staffMeals.test.js, server/routes/staffMeals.js, server/routes/staffMeals.test.js, public/staff-meals.html
ADR-045: the head chef checks, never approves; extra meals; 3 days back; copy scaled by head
count. PUBLIC -> click-through. Full spec: session-status.md -> "Step staff-meal-check".

### 3zz. Step staff-meal-view - management's view: budget, spent, rice, unchecked  [blocked: staff-meal-check]
Touches: server/engines/staffMealReport.js, server/engines/staffMealReport.test.js, server/routes/staffMeals.js, server/routes/staffMeals.test.js, public/staff-meal-report.html, public/index.html
ADR-027, ADR-044, ADR-029: per day and 7 days; the rice estimate beside, never inside, the budget.
Read-only. PUBLIC -> click-through. Full spec: session-status.md -> "Step staff-meal-view".

### Step busy-timeout - SQLite waits for a lock instead of failing at once  [runnable]
**CLOSED 2026-11-14, PR #72 (`35c75ef`).**
Touches: server/db/connection.js, server/db/connection.test.js, plus any script that opens its own DatabaseSync
The 2026-09-15 plan's `PRAGMA busy_timeout = 5000`, still missing. Server-only. Full spec:
session-status.md -> "Step busy-timeout".

### Step loyverse-fc - FC's Loyverse account and a Silingan + Likod | FC switch  [runnable]
**CLOSED 2026-11-14, PR #71 (`569a168`).**
Touches: server/db/loyverse-name-map.json, server/engines/loyversePreview.js, server/engines/loyversePreview.test.js, server/routes/loyverse.js, server/routes/loyverse.test.js, public/kitchen-sales.html, .env.example
ADR-066: FC is the third Loyverse account; Kitchen Sales switches between Silingan + Likod and FC,
FC's side grouped by FC's own categories (the pizzaman reads Pizza there). PUBLIC ->
click-through. Full spec: session-status.md -> "Step loyverse-fc".
**2026-11-14:** issue #73 answered (ADR-076): refunds subtract on FC's side, deleted items keep their category; PR #71 complete as built.

### Step landing-sales - Kitchen Sales: FC by landing line, a Pizza table on both sides  [Naoki's own PR]
**CLOSED 2026-11-22, PR #90 (`8355d5d`).**
Touches: server/db/loyverse-name-map.json, server/engines/loyversePreview.js, server/engines/loyversePreview.test.js, server/routes/loyverse.js, server/routes/loyverse.test.js, public/kitchen-sales.html
ADR-094: FC's side is one table of its landing lines in portions (platters folded in), each line
opening to its items and to what other dishes took; a Pizza table on both sides; the rest in "Not
on the landing". Part of beta-3. PUBLIC -> click-through. Full spec: session-status.md -> "Step
landing-sales".
**2026-11-17:** + FC's `PORK 150grms (Add ons)` takes Bagnet 1 (an item on no line). See the spec's
2026-11-17 block.
**2026-11-22:** + Silingan's new Kare-Kare as D044 (map only). See the spec's 2026-11-22 block.

### Step cost-guard - unit costs need the see_costs switch  [blocked: save-safety-ii (order)]
**CLOSED 2026-11-30, PR #106 (`b5c0a90`).**
Touches: server/db/permissions.js, server/db/permissions.test.js, server/routes/commissary.js, server/routes/commissary.test.js, server/routes/settings.js, server/routes/settings.test.js, public/settings.html, server/routes/history.js, server/routes/history.test.js, server/routes/sideItems.js, server/routes/sideItems.test.js, server/routes/roles.test.js
ADR-060: cost fields leave every read for anyone without see_costs, logged out included; adds
edit_side_items (ADR-062). PUBLIC -> click-through. Full spec: session-status.md -> "Step
cost-guard".
**2026-11-22:** its 2026-11-17 block is written (ADR-100): the rice price and staff-meal budgets
join the cost fields, History and the two staff-meal reads are covered, a missing key keeps the
stored value, and Settings shows "Saved" or the error per row. Touches add history.js and
sideItems.js with their tests.

**2026-11-30:** A0 on PR #106: roles.test.js joins Touches; #106 merges unchanged. The Roles
toggles, cubic P1 (head chef's conversion boxes) and P2 (on links, on sheets only) go to
cost-guard-ii. See the spec's 2026-11-30 block.

### Step cost-guard-ii - the two cost switches on the Roles page; head chefs add conversions from Settings  [Naoki; runnable after roster-staff (order, ADR-132)]
**CLOSED 2026-12-03, PR #115 (`38e9273`).**
**2026-12-02:** checked against the code: a head chef's Save sends only the conversion (as written, Settings' admin-only item save refused it first); the "how many" box takes the keypad. See the spec's 2026-12-02 block.
Touches: public/roles.html, public/settings.html, server/routes/sideItems.js, server/routes/sideItems.test.js, server/routes/roles.test.js
ADR-060, ADR-062: Roles page toggles for see_costs and edit_side_items; conversions only through
on links on on sheets; GET /api/side-items says can_edit_units and Settings opens just those boxes.
No shared file with preview-pid or site-picker. PUBLIC -> click-through. Full spec:
session-status.md -> "Step cost-guard-ii".

### Step import-settings-env - the settings import uses the app's database and says which file  [runnable]
**CLOSED 2026-11-15, PR #79 (`300c87a`).**
Touches: scripts/import-settings.js, server/db/importSettings.test.js
ADR-081: DB_PATH from the environment, else `.env`; prints the file; refuses one that does not
exist. Server-only, no click-through. Full spec: session-status.md -> "Step import-settings-env".

### Step preview-pid - the preview script stops only its own server  [Naoki's own PR]
**CLOSED 2026-11-30, PR #108 (`d638ad6`).**
Touches: scripts/preview.ps1
cubic on PR #56: stop the old PID only if it is node and started before the pid file was written.
Needs Windows; You check only. Full spec: session-status.md -> "Step preview-pid".
**2026-11-15 (later):** + the port check asks Windows who listens; "up" needs the preview's own process; a timeout cleans up. See the spec.

### Step restaurant-pc-ii - update refreshes the launcher; the admin part reports failures  [Naoki's own PR]
**CLOSED 2026-11-27, PR #99 (`8d420a4`).**
Touches: scripts/restaurant-pc.bat
cubic on PR #47: `update` copies the new bat over the desktop launcher's copy; a failed firewall or
power command shows `[!]`. Checked at the PC at beta-3. Full spec: session-status.md -> "Step
restaurant-pc-ii".
**2026-11-17:** respecced before it runs (U-20 to U-23, auto-start after db-start; see Planned -
Fable fixes): do not start.
**2026-11-22:** respecced - the stub launcher, update from a temp copy, the unfinished-update
marker, no `npm ci` for an unchanged lockfile, first-step messages, only Git and Node on the PC,
the `.env` questions (admin password, copy folder, cookie secret), auto-start, an Update shortcut.
After backup-restore. See the spec's 2026-11-22 block.
**2026-11-26:** runnable - backup-restore merged (PR #97); the spec gained its Edge states line and the
laptop test install's firewall-and-sleep question (the spec's 2026-11-26 block).

#### Sides (A8)

### Step side-items - the side-item catalog and its import  [blocked: import-identity, settings-guard]
**CLOSED 2026-11-14, PR #74 (`c3b1777`).**
Touches: server/db/schema.sql, server/engines/sideItems.js, server/engines/sideItems.test.js, scripts/import-settings.js, server/db/importSettings.test.js, server/routes/sideItems.js, server/routes/sideItems.test.js, server/index.js, public/settings.html
ADR-062: Sheets and Side items tabs through import-settings; one catalog, units and conversions;
Settings fixes single items. PUBLIC -> click-through. Full spec: session-status.md -> "Step
side-items".
**2026-11-14:** PR #74's review questions answered (ADR-078): skipped rows change nothing, conflicts are held, item on / off, main unit fixed once it has conversions. PR #74 changes to match.

### Step side-sheets - count a side sheet; usage shows as you type  [parked: after the logins track (2026-12-13)]
Touches: server/db/schema.sql, server/engines/sideCounts.js, server/engines/sideCounts.test.js, server/routes/sideSheets.js, server/routes/sideSheets.test.js, server/index.js, public/side-sheets.html, public/index.html
ADR-063: ending in any unit, out of stock, remark, PO; Used = yesterday + received - ending as you
type. PUBLIC -> click-through. Full spec: session-status.md -> "Step side-sheets".

#### Supply (A9)

### Step supply-tags - how each restaurant meat is bought  [parked: after the logins track (2026-12-13)]
Touches: server/db/schema.sql, server/db/migrate.js, server/db/connection.js, server/db/migrate.test.js, server/routes/settings.js, server/routes/settings.test.js, public/settings.html
ADR-067: meats gain how_bought (Supplier / Buyer / Commi, default Commi; side items already have
it); Settings -> Meats gets the select. Schema step. Full spec: session-status.md -> "Step
supply-tags".

### Step suppliers - the supplier list and each item's main supplier, by dropdowns  [runnable]
**CLOSED 2026-12-13, PR #144 (`fcc6279`).**
Touches: server/db/schema.sql, server/engines/suppliers.js, server/engines/suppliers.test.js, server/routes/suppliers.js, server/routes/suppliers.test.js, server/index.js, server/db/permissions.js, server/db/permissions.test.js, public/suppliers.html, public/shell.js, public/roles.html, server/uiShell.test.js, server/routes/roles.test.js
ADR-119, ADR-123: one supplier list; each side item a main and an optional backup supplier, picked
from dropdowns in a table (ADR-143: no sort screen for now); the main sets how_bought; switch
edit_suppliers (supervisor, head-chef). New tables. Read the spec's 2026-12-13 block first. PUBLIC -> click-through. Full spec: session-status.md -> "Step suppliers".
**2026-12-13b (#145):** PR #144 gets a fix round: a supplier's kind change carries over to its main
items' how_bought; picking the Backup as the Main swaps them; the two test files join Touches;
read-only stays 403. See the spec's 2026-12-13b block.

### Step photo-import - Photo import: paste the landing photos' numbers, check, import  [runnable]
**CLOSED 2026-12-27, PR #157 (`1670cca`).**
Touches: server/engines/photoImport.js, server/engines/photoImport.test.js, server/routes/photoImport.js, server/routes/photoImport.test.js, server/index.js, server/engines/blindCount.js, server/db/permissions.js, server/db/permissions.test.js, server/routes/allocations.js, scripts/write-path-allowlist.json, public/photo-import.html, public/shell.js, public/roles.html, public/daily-audit.html, server/uiShell.test.js, server/routes/roles.test.js
**2026-12-14:** ADR-147. An admin pastes lines from our Landing Sheet, checks the preview by
restaurant and day, presses Import. A person's number always stays (the differences are listed);
END, NEW, and a meat's OUT and MOVE go in; a dish's OUT waits on portion-out. No schema change;
switch import_photos (admins). allocations.js only if the conversion's two-row write is shared.
Permissions and data integrity: Opus, High. PUBLIC -> click-through. Full spec: session-status.md ->
"Step photo-import".
**2026-12-27:** #158 answered (Naoki): repeats of NEW, OUT and MOVE are added together, two different
ENDs refused; a delivery a person deleted or moved stays theirs; a conversion either way between the
same two meats is the person's; a made-to-order dish is refused; the rest as built. PR #157 gets the
fixes (photoImport.js and its test), then merges. Opus 5.6, Medium. Spec: "Decisions 2026-12-27".
**2026-12-27, later (the review of #157; Naoki):** a person's take-back on Allocations and a delivery
moved onto a day with its own import both stay beside the import's row; one wrong line refuses the
others for the same number. Spec: "Added 2026-12-27".
**2026-12-24:** Naoki confirmed the format and rules; the lines now come from our workbook (ADR-148).
Build as written.

### Step photo-import-folder - the photo lines import by themselves from a Drive folder  [blocked: other-expenses (order, ADR-153); the Hub's Import tab (Cowork)]
Touches: server/engines/photoImport.js, server/engines/photoImportFolder.js, server/engines/photoImportFolder.test.js, server/routes/photoImport.js, server/routes/photoImport.test.js, server/index.js, public/photo-import.html, .env.example, scripts/restaurant-pc.bat
**2026-12-24:** ADR-148. .env's PHOTO_IMPORT_DIR and PHOTO_IMPORT_AUTO; the app reads the folder's
app-import.tsv at start and every 30 minutes and imports a complete file (its "# end" line) with
ADR-147's rules, marked as Duet's (no login, user id null); the file is signed (PHOTO_IMPORT_KEY). The first file is pressed by a person;
then auto. No schema change. Permissions and data integrity: Opus, High. PUBLIC -> click-through.
Full spec: session-status.md -> "Step photo-import-folder".
**2027-01-01 (ADR-153):** after other-expenses (order), and once the Hub's Import tab and its signed
hourly script exist (Cowork, off the repo).

### Step portion-out - a dish's portions out (Silingan's in-house) in the portion audit  [blocked: photo-import-folder (order)]
**2027-01-01 (ADR-153):** after photo-import-folder, which now follows the three receipt steps.
Touches: server/db/schema.sql, server/engines/auditEngine.js, server/engines/auditEngine.test.js, server/engines/photoImport.js, server/engines/photoImport.test.js, server/routes/dailyAudit.js, server/routes/dailyAudit.test.js, public/daily-audit.html, scripts/write-path-allowlist.json, server/uiShell.test.js
**2026-12-24:** specced (ADR-149; Naoki: P1, P2, P3, M1 "rec"). New table portion_outs; the portion
audit takes the outs off Ending (calc); a portion moved into a dish the app has is taken off that
dish's meat use, so its meat counts once; the import writes a dish's OUT and MOVE; staff see Out on
the Landing but do not type it; a blind counter sees none. Schema and data integrity: Opus, High.
PUBLIC -> click-through. Full spec: session-status.md -> "Step portion-out".
**2026-12-14 (ADR-147 point 4, Naoki 12:04):** option 1. A new table of portions out per dish and
day; computeDishAudit takes them off the expected END; the import writes them (schema yes:
schema.sql, auditEngine.js, photoImport.js, daily-audit.html). Cowork specs it in the next
architecture chat; it builds after photo-import (photoImport.js is shared).

### Step purchaser-run - the purchaser's run: receipts, fares, cash, the short  [runnable]
Touches: server/db/schema.sql, server/engines/purchaseRuns.js, server/engines/purchaseRuns.test.js, server/routes/purchases.js, server/routes/purchases.test.js, server/index.js, server/db/permissions.js, server/db/permissions.test.js, server/db/backup.js, server/db/backup.test.js, scripts/backup-db.js, public/purchases.html, public/shell.js, public/roles.html, .gitignore, server/uiShell.test.js, server/routes/roles.test.js, scripts/write-path-allowlist.json
**2027-01-01 (ADR-153):** runnable: first in the queue; the workbook check is done. `purchase_receipts`
gains `paid_from_till` (the spec's 2027-01-01 block); Touches gain scripts/write-path-allowlist.json.
Opus 5.6, High, in Code.
**2026-12-24:** after portion-out (order), and once Cowork has checked it against our workbook's
receipts and tally tabs (a docs PR says so; Naoki, Q1 "recs").
**2026-12-14b:** after photo-import (order; ADR-147, Naoki 11:19): runnable once it is merged.
**2026-12-14:** runnable (po-lines merged, PR #148). Touches gains uiShell.test.js (the Purchases page
and its Buying link move its counts) and roles.test.js ('run-switches' gives the supervisor
check_runs), as po-lines did. Checked against main: backup.js' runBackup, dbPath.js' resolveDbPath,
permissions.js' canAnySite and the Buying menu exist as the spec expects. Money, schema and
permissions: Opus, High.
ADR-117, ADR-122, ADR-123: cash given, each receipt's store, restaurant, grand total and optional
photo, fares and tips, cash counted; the short shown; the supervisor marks it checked; photos beside
the database, mirrored once by the backup. The run replaces the logbook page, never adds to it.
2026-12-13: the restaurants come from the restaurants list (Likod once added, ADR-144). New tables. PUBLIC -> click-through. Full spec: session-status.md -> "Step purchaser-run".
**2026-11-26:** + "Cash out" lines (who, amount, what for; no restaurant) and a shared receipt as two
receipts (ADR-126); the short's payroll charge comes with the charges list (ADR-125). See the spec's
2026-11-26 block.

### Step po-lines - a day's PO per restaurant, typed  [runnable]
**CLOSED 2026-12-14, PR #148 (`18534b4`).**
Touches: server/db/schema.sql, server/engines/poLines.js, server/engines/poLines.test.js, server/routes/poLines.js, server/routes/poLines.test.js, server/index.js, server/db/permissions.js, server/db/permissions.test.js, scripts/write-path-allowlist.json, public/po.html, public/shell.js, public/roles.html, server/uiShell.test.js, server/routes/roles.test.js
**2026-12-14:** runnable (suppliers merged, PR #144). Touches gains uiShell.test.js (the Order page and
link move its counts) and roles.test.js ('po-switches' gives the supervisor write_po), as #145 did.
ADR-120: the amount to buy, typed; on hand optional; a catalog item or a typed name; in blocks by
category; the supplier from the item's main. 2026-12-13 (ADR-143): the landing writes it (switch
write_po), typed lines pick a block (Meat included), Picture and Copy text for the suppliers' group
chats. New table.
PUBLIC -> click-through. Full spec: session-status.md -> "Step po-lines".
**2026-12-14b (#149):** PR #148 gets a fix round: cubic's six fixes and the empty day's words "No
order for <day> yet."; the three choices stay as built. See the spec's 2026-12-14 block.

### Step receive - the receive screen: groups, ticks, counts, All here  [blocked: purchaser-run (order)]
Touches: server/db/schema.sql, server/engines/receive.js, server/engines/receive.test.js, server/routes/receive.js, server/routes/receive.test.js, server/routes/settings.js, server/routes/settings.test.js, server/routes/purchases.js, server/index.js, server/db/permissions.js, server/db/permissions.test.js, scripts/write-path-allowlist.json, public/receive.html, public/settings.html, public/shell.js, public/roles.html
ADR-121, ADR-123: group buttons by supplier (Kitchen | Podium), weights ticked with a leeway, pieces
filled in with - / +, "All here" per group, Waiting and + Extra, the run's receipt on its group;
Settings -> Receiving; switch receive (supervisor, head-chef). 2026-12-13: Meat lines are not received
here; the cashier types a delivery receipt's total (other-expenses). New table. PUBLIC ->
click-through. Full spec: session-status.md -> "Step receive".

### Step other-expenses - the cashier's Other expenses: the day's receipts and their sum  [blocked: receive (order)]
Touches: server/engines/otherExpenses.js, server/engines/otherExpenses.test.js, server/routes/otherExpenses.js, server/routes/otherExpenses.test.js, server/routes/purchases.js, server/index.js, server/db/permissions.js, server/db/permissions.test.js, public/other-expenses.html, public/shell.js, public/roles.html, scripts/write-path-allowlist.json
**2027-01-01 (ADR-153):** the "Paid from the till" tick on delivery receipts and the till sum; payroll not
typed here; "P.O" a typed store (the spec's 2027-01-01 block). Money: Opus 5.6, High.
ADR-143: the day's run receipts and delivery receipts for a restaurant, their sum to copy onto the
tally; the cashier types only a delivery receipt's total (+ Receipt for one with no photo); switch
other_expenses (supervisor; a Cashier role on the Roles page). No new table. PUBLIC -> click-through.
Full spec: session-status.md -> "Step other-expenses".

### 3. Step 25a — commissary stock receipts (supplier intake)
**REVISED — quantity-only; the intake weigh-in is CANCELLED. Needs the rewritten quantity-only prompt before dispatch.**
**2026-10-19:** the rewrite folds into the supply family (see Planned below): an arrival links to a supplier-order line.

**Note 2026-09-24:** the architecture draft cancels the intake weigh-in
(`weight_kg`) — 25a shrinks to quantity-only receipts. Do not build from the
spec below until it is rewritten.

**Lane: DISPATCH only. Needs an architect-written prompt.**

Not startable on engineer initiative. It adds a weight column alongside
`quantity` via a schema migration, which is red by default. The design is
already settled in `session-status.md` — what's missing is the prompt,
not the decision.

Spec: `session-status.md`, section "Steps 25a / 25b — the commissary
ledger has no way in".

**RECONCILE before the prompt is written (2026-09-15).** Endorsement-as-receipt
makes "confirm an arrival = write a receipt." Before 25a's prompt is authored,
the architect must settle whether commissary supplier-intake and the
endorsement / PO-arrival receipt share ONE receipt shape or stay distinct. This
is a domain reconciliation, still open — not the engineer's call.

### 4. Step 24b-v — the effective yield output must be kg-tracked
**RESOLVED 2026-09-28 (#16 -> Path 1): STANDS and is BUILT by Step 24d-i** (24d-i codes the kg-output guard this step specified). Not superseded - kept and enforced. Close when 24d-i lands.

**Lane: DISPATCH only. Needs an architect-written prompt.**

A live data-corruption guard. It changes what the code rejects, which is
red by default. Must land before soft-launch.

Spec: `session-status.md`, section "Step 24b-v".

### 5. Step 25d-i and 25d-iii — record who did the count
**RETIRED 2026-09-28 — do not dispatch; superseded by the forward-clean users table.**
**Lane: DISPATCH only. Needs no schema change; the columns exist.**

Adds a per-sheet auditor name to both audit pages and writes it to
`ending_actual.created_by` and `portion_ending_actual.created_by`. It is
operator-visible and it makes a blank submission a 400, so it is not
engineer-lane.

Sequenced before soft-launch deliberately: attribution is the one deferred
item that cannot be backfilled later.

Spec: `session-status.md`, section "Step 25d".

**HOLD / RECONCILE (2026-09-15).** This stamps a free-text human name with
`Unknown` as the convention. That free-text identity is SUPERSEDED by the thin
`users` table (identity-now-passwords-later). Do NOT dispatch it as free-text;
it waits for, or folds into, the users-table step, which is not yet written.
(25d-ii — provenance, SYSTEM/NULL — is unaffected and proceeds.)

### 6. Step 25e — restaurant-to-restaurant transfers must credit the receiver
**Lane: DISPATCH only. Queued AFTER soft launch, deliberately. Not startable before then.**

A transfer writes one row today: it subtracts from the sender and credits the
receiver nothing. The fix writes a `stock_receipts` row at the destination,
which needs a third `source` value — and since SQLite cannot widen a CHECK
constraint, that means a full table rebuild in an idempotent migration.

Not before soft launch: `locations` is empty, so the transfer type cannot be
used and nothing wrong can be recorded today. Spending the project's most
invasive migration on a feature with no usage evidence is the wrong order.

One cheap guard IS needed before any site-level locations are created: reject a
transfer whose from- and to-location resolve to the same restaurant. Fold it
into whichever step next touches `allocations.js`.

Spec: `session-status.md`, section "Step 25e".

### 7. No invented steps.
**Updated 2026-10-03.** The "nothing after 24b-v" stop is retired: 24b-v landed (built by
24d-i), and the architect now slices the designed families (identity chain, Loyverse preview and
port, sheets, sides, PO, staging) into this queue. The rule underneath stands: only an architect
adds a step, and an idle assistant costs far less than an invented one.

---

## Planned - Fable fixes (2026-11-17; each specced one step ahead of its build)

From the five Fable reports (docs/reviews/). Order: the 2026-11-17 note at the top of the Queue.
Every finding's place: session-status, 2026-11-17 block.

Specced and in the Queue: stale-saves, sign-the-cookie (3zv), npm-audit, db-start; backup-restore,
restaurant-pc-ii's respec, fc-landing-lines, roles-guard, save-safety and cost-guard's block
(2026-11-22).

Before beta-3: all specced (above).

After beta-3:
- **blind-reads**: ADR-101 on every page; takes over blind-history. PERM-03 = C-13 = U-10,
  PERM-01, PERM-02.
- **write-switches**: ADR-102's switches; the read-only refusal; opening changes logged. PERM-05,
  PERM-04, U-14 (management writes).
- **stock-math** (Naoki): a yield's input count on a kg meat; shipped receipts locked on Stock
  Receipts; a transfer inside one restaurant refused; the opening day in the covered window; "Sync
  batch stock" follows sales changes; an item must belong to the restaurant; conversion ids
  compared as numbers. I-03, I-05, I-06, I-10, I-12, PERM-17, I-14.
- **settings-safety** (Naoki, after cost-guard): a recipe edit no longer counts twice on its day; a
  meat's unit locked once used; a duplicate recipe line refused; Settings changes logged; seeded
  adjustment types pinned; seeded recipes dated early. I-04, I-11, PERM-16 = C-09, I-14.

Also from run 2 (docs/reviews/fable-2026-11-17-2-integrity.md): its five side-waste notes (which day a
line belongs to, units, COOKED never negative, fix and charge, pinned type names) go into side-waste's
spec when it is written.

P2, between roster steps: **page-errors** (U-05, U-09, U-06, U-07, U-13, U-14's name and Log out on
two pages), **page-dates** (F7 = U-15), **list-limits** (F6; and three commissary indexes, db-start's 2026-11-22 review), **actor-from-login** (PERM-08 = I-13),
**import-report** (U-18, U-19, PERM-11), **loyverse-guard** (Naoki, after landing-sales: PERM-15,
F8, I-14's unused name-map keys).

Planned steps widened: name-map-settings also holds the POS accounts (F9); no-popups (U-16);
grouped navigation (U-14); site-picker (U-02); the shipment void goes with ADR-092's Received
(I-05); write-permission also guards the side-sheet save (C-11).

## Planned — multi-user surface (architect-defined, NOT yet specified)

Decided in scoping (2026-09-15), listed so they are visible — but **none is
dispatchable yet.** Each is gated on still-open items (the recycled auth repo,
the custom POS repo, the written definition-of-done) and must be written into
`session-status.md` one at a time before dispatch. Do NOT start any on engineer
initiative — that is still "inventing a step."

- Thin `users` table + configurable roles/permissions (anchors identity,
  logging, station scoping; supersedes 25d-i/iii free-text identity)
- Endorsement-as-receipt (reconcile with 25a first)
- Side inventory (simple counting, separate from the meat engine)
- Sahog / no-standard-consumption residual (day-close valuation)
- Running-low par-level config
- Finalization flag (mark-and-warn, per site/date sheet)
- Optimistic-concurrency column + `busy_timeout` + hot-query indexes
- Snapshot-then-sync backups
- Source-agnostic sales ingestion (Loyverse-first) + CSV export

Decisions: `session-status.md` -> "Things NOT to re-litigate" (2026-09-15).

---

## Planned — commissary staging + restaurant conversion (architect-defined 2026-09-28, corrected, NOT yet sliced)

Three stages (the kg<->units RATIO conversion is the RESTAURANT's, not the commi's - #16-class
correction). See session-status "Things NOT to re-litigate -> Commissary staging + restaurant
conversion model". Family:
- **Commi staging/packing** (Stage 2): commi meat -> ready-to-ship restaurant meat via
  commissary_meat_map (a MAP, no ratio); staged at the commi; released by a shipment (staged ->
  released). Restaurant-meat balance spans commi-staged vs on-hand. Delivered in kg or a reported
  piece count. No transit shrinkage; transit loss = allocation.
- **Restaurant conversion** (Stage 3, OPTIONAL): received meat -> portions/quarters/skewers/sahog
  vs a ratio standard; variance -> shrinkage. Extends existing allocations/conversion +
  commissary_conversion_standards (multiple standards per conversion + costing-default + per-log
  override). Optional - most goods received proper; conversion is the on-the-spot exception.
Commi yield (Stage 1) is built (24d-i). Leans on commissary_meat_map + allocation machinery already in schema.

## Planned — queued by the architect 2026-10-28 (NOT yet specified)

- **table-scroll** (issue #30): specced 2026-11-12, now in the queue.
- **grouped navigation**: the prototype's Tonight / Supply / Staff / Management groups. Touches
  every page, so after table-scroll. Needs a spec.
- **spos-import**: SPOS moves into `spos/` by `git subtree add` with full history, after Beta, in
  one attended PR (spos/CLAUDE.md, mail secrets to .env, a guard-db rule for SPOS's schema.sql
  DROPs, graphify kept out of spos/, backend/uploads/ untracked, a test forbidding requires
  across spos/). The mail password is already rotated. Autopilot never touches spos/.

## Planned — supply, cost and SPOS sales (architect-defined 2026-10-19, NOT yet sliced)

**2026-11-14:** the supply steps are re-planned under "Planned - sides and supply" below
(ADR-067, ADR-068); the valuation, dashboard and SPOS adapter lines here stand.

Decided in session-status "Supply, cost and SPOS integration" and "Management dashboard".
Family, roughly in order:
- **Suppliers catalog** (one list for meat and sides).
- **Supplier orders** + the PNG / Copy text send (browser canvas, no dependency).
- **Arrivals against an order line** (25a's quantity-only rewrite folds in; sides pre-fill the
  sheet's received field).
- **Bills** (cost in, per arrival) + the bills-only role.
- **Valuation engine** (unit cost: last bill, settings fallback; the peso formulas).
- **Management dashboard** + the sales sneak peek (needs loyverse-preview-i).
- **SPOS sales adapter** (column-limited read-only MySQL user, source SPOS) - after the real
  Loyverse port.

## Planned - sides and supply (A8, A9; architect-defined 2026-11-14, NOT yet specified)

Decided in ADR-062 to ADR-068. Each gets its full spec in session-status as the step before it
lands, so it is written against the code it builds on. Roughly in order:
- **Sides:** side-waste (ADR-064, ADR-086: "Log waste" any time plus the "Waste today?" catch-all;
  check_kitchen / check_bar ticks; charges, ADR-088); bar-links (ADR-087: the settings workbook's
  sales links - Loyverse item, side item, amount per sale - and deals with their free drinks);
  bar-check (ADR-025, ADR-065, ADR-087: expected and the difference for items sold as they are,
  deal drinks entered at closing, each bar against its own Loyverse account); bar-shorts (ADR-087,
  ADR-088: the supervisor's list of differences, explanation or charge); fc-dish-map (FC's dishes
  and recipes in the database for the landing's expected values, from ADR-094's map and takes in
  meat-landing.md; Kitchen Sales' FC side is landing-sales). Full specs once side-sheets lands.
- **Sites (ADR-091):** site-picker (specced 2026-11-26, ADR-124: in the Queue under Fable fixes);
  blind-history (a blind viewer's History hides the numbers
  the count screen hides; Q15).
- **Roster (ADR-090, not A8):** roster-board (read-only Mon-Sun across the viewer's sites, for
  supervisors and management; the first card, ADR-089), after roster-day-status. roster-words
  (ADR-130: each restaurant's roster makers rename Day off, Absent, Sick, Leave and Covering; a small
  table of words per site, the defaults until then), after roster-fill.
- **Supply:** supply-tags, and suppliers, purchaser-run, po-lines and receive (specced 2026-11-23: in
  the Queue under Supply; the podium and purchaser tests, ADR-119 to ADR-123);
  supplier-orders (ADR-143: the counters' own lines from the company tablet or their phone; the
  landing's review on a tablet - amounts, a removed line with a reason the counter sees - with
  history; estimated cost behind see_costs; the picture is in po-lines; needs login-tonight); buyer-list (ticks, "not found" to tomorrow, receipt photos, ADR-068; a line a
  supplier reports out of stock moves to the buyer's list in one tap); arrivals
  (the receiver's check, including the podium's name-and-quantity log and Misc; moving a line to
  the other restaurant; FC's direct meats onto FC's landing; fills the side sheets' Received);
  bills (per-line unit prices and the last billed cost, ADR-020, ADR-059; waits, ADR-143: the
  cashier's totals are step other-expenses); meat-request (ADR-092: the request record;
  from-the-commi PO lines on any count sheet and a "Request meat" button; filled by a shipment,
  Received by the receiver; the commi stays on paper in Beta); sides-valuation (pesos used, wasted
  and on hand, ADR-057).
- **Logins (ADR-145):** pins (a 4-digit PIN per person, set at first login, reset by a supervisor
  or admin, five wrong tries lock the name for 15 minutes; admins keep the admin password), between
  tonight-picks and login-tonight; Cowork specs it before the logins track.
- **Likod (ADR-144):** Likod's grill count lines (as fc-landing-lines), after the PO and arrivals
  chain. No Likod roster for now.
- **Pages (ADR-093):** no-popups (in-page messages and an in-page "Are you sure?" instead of
  alert / confirm; settings.html 27, commissary.html 5, stock-receipts.html 5, sales.html 1), after
  cost-guard and supply-tags.
- **Admin (ADR-097):** name-map-settings (the Loyverse name map - Silingan's dish names, FC's landing
  map, the pizza categories - edited in Settings instead of a repo file).
- Later: an in-app alert for supervisors when a buyer marks a line "not found"; phone
  notifications once the PC has an HTTPS name (ADR-070).

## Available engineer-lane work

These need no dispatched prompt and can be picked up on initiative. They
are genuinely useful and genuinely safe.

- **Browser click-through of Stock Receipts' Unallocated/Assign flow.**
  Owed and never done. Commissary's own Edit/Delete was click-tested
  during 24c-ii; this flow wasn't. No code change expected — open it,
  click through it, and report what you see. If you find a bug, open an
  issue rather than fixing it, since anything touching those filters is
  red.
- **Test coverage for behaviour that already exists and is correct.**
  Green by definition. Do not change the code to make a test pass — if
  the code seems wrong, that's an issue, not a fix.
- **Doc typos, dead links, stale file paths.** Green.

---

## Not in the queue, and not a task

- **The meat-type tagging pass on the LIVE database.** Live commissary
  meats have `meat_type_id` NULL, which is why every Allocate dropdown is
  empty. Step 25c fixes this for a freshly seeded DB, but it does not
  retro-tag existing rows and deliberately must not. Tagging an existing
  live DB is on-site data entry through the existing Settings UI, not a
  build task, and not a bug. Do not "fix" it in code.
- **Restaurant C (Likod) onboarding.** No workbook exists yet. Blocked on
  real-world data, not on code.
- **MySQL migration.** Not planned: hybrid A (2026-10-03) keeps inventory on
  SQLite and SPOS on MySQL, connected by API. **SPOS integration** comes after
  the Loyverse + inventory web app is finished.

# Decision records

One file per decision. **The why lives here.** `docs/session-status.md` holds the
current state plus an index of these records; a handoff carries only what is in
flight. (ADR-001 explains the split.)

## Rules

1. **One decision per file**, named `ADR-###-short-slug.md`, numbered in the order
   it was recorded (not decided). The `ADR-` prefix avoids collisions with queue
   ids (`3u`) and the round-2 letters (`D3`, `D2-c`).
2. **Never rewrite an accepted record.** Only its Status and Superseded-by lines
   change. A reversal is a NEW record with `Supersedes: ADR-###`; the old one is
   marked `Superseded by ADR-###`. Wrong decisions keep their reasoning.
3. **Every record has "Reopen only if"**, so nobody reopens it by accident.
4. **Sources** point to where the full reasoning lives (session-status entry name
   and date, session-history, the chat date).
5. **If a record and session-status disagree, that is a bug.** Stop, ask Naoki,
   and fix both the same day.
6. **Public-safe.** The repo is public: no real prices, costs, budgets, credentials
   or staff details. Figures live in settings, off-repo.
7. **Prefer executable.** If a decision can also be a guard plus a test, add one
   and link it here. A test can't drift; a paragraph can.

## Template

```
# ADR-### Title

- Status: Proposed | Accepted YYYY-MM-DD | Superseded by ADR-###
- Decided by:
- Supersedes:

## Context
## Decision
## Why
## Consequences
## Reopen only if
## Sources
```

## Index

| ID | Title | Status |
|---|---|---|
| ADR-001 | Record decisions as decision records | Accepted 2026-10-20 |
| ADR-002 | Definition of done: Beta and Final | Accepted 2026-10-20 |
| ADR-003 | Staff meals recorded as quantities, not prices | Accepted 2026-10-20; the sides line, for staff meals, superseded by ADR-046 until the item lists exist |
| ADR-004 | SPOS ownership while Prince is busy | Accepted 2026-10-20 |
| ADR-005 | SPOS moves into this repo after Beta | Accepted 2026-10-21 |
| ADR-006 | /naoki-qs merge policy: gates replace human code review | Accepted 2026-10-21; a budget-skip Cowork chat runs the same gates (ADR-146) |
| ADR-007 | Beta runs on the restaurant PC, pinned to tags | Accepted 2026-10-28; backups line superseded by ADR-105 |
| ADR-008 | How architect work runs: area docs, a queue, Edge states, ask first | Accepted 2026-10-24 |
| ADR-009 | Public repo, private details | Accepted 2026-10-24 |
| ADR-010 | Roles and site scope | Accepted 2026-10-28; refined by ADR-034 and ADR-091 (a role at a site gives the site); blindness from role flags superseded by ADR-038 |
| ADR-011 | Write permission is enforced; process is not | Accepted 2026-10-22; PINs settled by ADR-145 |
| ADR-012 | Stations and sheets | Accepted 2026-10-22 |
| ADR-013 | The roster | Accepted 2026-10-28; superseded in part by ADR-096 (week start, two placements a day) |
| ADR-014 | Kitchen dispatch and tonight's kitchen counter | Accepted 2026-10-28; landing line superseded by ADR-035 |
| ADR-015 | Blind counting and the quiet recount | Accepted 2026-10-28; derivation and Likod lines superseded by ADR-038; what a counter sees superseded by ADR-101 |
| ADR-016 | One unit per meat on the landing | Accepted 2026-10-28 |
| ADR-017 | Commi access, not a sub-commi | Accepted 2026-10-28; superseded in part by ADR-067 (FC's direct meats) |
| ADR-018 | Counted-meat costing and miscut as stock | Accepted 2026-10-28 |
| ADR-019 | Allocation requests | Accepted 2026-10-28 |
| ADR-020 | Prices: the last billed unit price | Accepted 2026-10-22; the per-line bill waits (ADR-143) |
| ADR-021 | Supplier orders (POs) | Accepted 2026-10-28 |
| ADR-022 | Buying: shop runs, tags and the buyer's list | Accepted 2026-10-25; who sets a sorted item's tag superseded by ADR-119 (its main supplier) |
| ADR-023 | Receiving and arrivals | Accepted 2026-10-24 |
| ADR-024 | Side sheets: separate sheets, flexible units | Accepted 2026-10-24; "staff fill only beginning and ending" superseded by ADR-063 |
| ADR-025 | Bar: exact sales check, not blind | Accepted 2026-10-25 |
| ADR-026 | Waste is its own entry | Accepted 2026-10-25; superseded in part by ADR-064 (side waste after endings) |
| ADR-027 | Staff meals: slots, budgets and head count | Accepted 2026-10-28; who logs superseded by ADR-045; rice answered by ADR-044 |
| ADR-028 | In-house: staff meals and staff orders | Accepted 2026-10-25 |
| ADR-029 | Management view: Spent and Used | Accepted 2026-10-24 |
| ADR-030 | Likod is its own site | Accepted 2026-10-25; the Likod family narrowed by ADR-144 |
| ADR-031 | Pizza: dough first (partly decided) | Accepted 2026-10-25 |
| ADR-032 | Grouped navigation, after table-scroll | Accepted 2026-10-21 |
| ADR-033 | The sales day turns at 8am | Accepted 2026-10-30; scope widened by ADR-036 |
| ADR-034 | Roles per site and role switches | Accepted 2026-11-01; superseded in part by ADR-099 (admin and read-only only as base roles) |
| ADR-035 | The landing belongs to the head-chef role at that site | Accepted 2026-11-01 |
| ADR-036 | The business day turns at 8am everywhere | Accepted 2026-11-01 |
| ADR-037 | Roster placements, copying, picks and access | Accepted 2026-11-01; superseded in part by ADR-096 (copy last week, one placement a day) and ADR-107 (kitchen edits) |
| ADR-038 | Blind counting follows the site's roles; Likod counts blind | Accepted 2026-11-01 |
| ADR-039 | Testing: Claude checks the logic, people check the looks; fake test accounts | Accepted 2026-11-02; superseded in part by ADR-135 (the looks) |
| ADR-040 | Logged-out visitors keep working until write-permission | Accepted 2026-11-02 |
| ADR-041 | Site scoping: one owner site per request | Accepted 2026-11-02; superseded in part by ADR-091 (the site picker list) |
| ADR-042 | Settings changes need an admin | Accepted 2026-11-02; superseded in part by ADR-099 (the admin check stays on the base role) |
| ADR-043 | Catalog reads stay open | Accepted 2026-11-11; its cost question answered by ADR-060 |
| ADR-044 | Staff rice is an estimate line, never in the meal budget | Accepted 2026-11-11 |
| ADR-045 | Staff meals: any cook logs, the head chef checks | Accepted 2026-11-11 |
| ADR-046 | Typed non-meat lines until the item lists exist | Accepted 2026-11-12; superseded in part by ADR-109 (side items on staff meals) |
| ADR-047 | People import: held duplicates, loose names, full site lists | Accepted 2026-11-12 |
| ADR-048 | Every intake records a count and a weight | Superseded by ADR-049 |
| ADR-049 | Intake is quantity-only; kg is weighed at production | Accepted 2026-09-28 |
| ADR-050 | Counted yield outputs and a closing weight flow | Superseded by ADR-051 |
| ADR-051 | Yield output is always kg (Path 1) | Accepted 2026-09-28 |
| ADR-052 | Two-stage staging: the commi converts and ships | Superseded by ADR-053 |
| ADR-053 | Three-stage staging: the ratio is the restaurant's | Accepted 2026-09-28 |
| ADR-054 | MySQL as the database target on a merge with SPOS | Superseded by ADR-055 |
| ADR-055 | Hybrid A: two apps, two databases; this web app is the core | Accepted 2026-10-03 |
| ADR-056 | Money stays in the POS | Superseded in part by ADR-057 |
| ADR-057 | Separate apps: stock and losses in pesos are computed here (D3) | Accepted 2026-10-19 |
| ADR-058 | The 10-03 leans: SPOS owns supplier POs and cost prices | Superseded by ADR-059 |
| ADR-059 | Supplier orders, arrivals and bills are ours | Accepted 2026-10-19; frozen-SPOS assumption superseded by ADR-005, unit-cost line by ADR-020, who writes the orders by ADR-021; the buying money kept out, for the purchaser's run, by ADR-117; the bills-only page by ADR-143 |
| ADR-060 | Unit costs need a "see costs" switch | Accepted 2026-11-14 |
| ADR-061 | Queue steps are named, not numbered | Accepted 2026-11-14 |
| ADR-062 | Side items: one imported catalog with units | Accepted 2026-11-14 |
| ADR-063 | Side sheets show usage while counting | Accepted 2026-11-14 |
| ADR-064 | Side waste: a prompt after endings | Accepted 2026-11-14; superseded in part by ADR-086 (waste any time; who checks) |
| ADR-065 | FC: kitchen sheets in the app, the rest on paper | Accepted 2026-11-14 |
| ADR-066 | FC on Loyverse; Kitchen Sales switches between POS groups | Accepted 2026-11-14; superseded in part by ADR-094 (FC's side follows its landing) |
| ADR-067 | How it's bought: from the commi; FC's direct meats | Accepted 2026-11-14; superseded in part by ADR-092 (where requests come from; not built) |
| ADR-068 | Buyer runs: ticks and receipt photos | Accepted 2026-11-14; the money kept out superseded in part by ADR-117; photos optional and mirrored once by ADR-122 |
| ADR-069 | Scope: every inventory sheet, not meat only | Accepted 2026-11-14 |
| ADR-070 | Remote access through Tailscale | Accepted 2026-11-14 |
| ADR-071 | cubic's findings are sorted by the builder | Accepted 2026-11-14; its wait superseded by ADR-075 |
| ADR-072 | A PR is reviewed against main's spec, by the pr-reviewer agent | Accepted 2026-11-14; superseded in part by ADR-118 (the click-checker) |
| ADR-073 | Role names are unique by the name key | Accepted 2026-11-14 |
| ADR-074 | The site guard refuses malformed ids; a receipt with no restaurant is its commissary's | Accepted 2026-11-14 |
| ADR-075 | cubic is optional; late findings are swept up after merge | Accepted 2026-11-14 |
| ADR-076 | FC's sales side: refunds subtract, deleted items keep their category | Accepted 2026-11-14 |
| ADR-077 | No page scrolls sideways: rows of tabs stay in their own strip | Accepted 2026-11-14 |
| ADR-078 | Side items: a skipped row changes nothing; conflicts are held; the main unit is fixed | Accepted 2026-11-14 |
| ADR-079 | A side-item conversion is removed only in Settings | Accepted 2026-11-14 |
| ADR-080 | Authorship: the last saver is stamped; the old field gets the name | Accepted 2026-11-14 |
| ADR-081 | The settings import uses the app's database and says which file | Accepted 2026-11-15 |
| ADR-082 | Roles are changed on the Roles page; the people workbook adds people and sets sites | Accepted 2026-11-15 |
| ADR-083 | Built-in roles keep their names | Accepted 2026-11-15 |
| ADR-084 | A read-only login is refused every write, from write-permission | Accepted 2026-11-15; superseded in part by ADR-102 (the refusal lands with write-switches) |
| ADR-085 | New restaurants follow Silingan's setup by default | Accepted 2026-11-15 |
| ADR-086 | Side waste is logged any time; the sheet's checker ticks it | Accepted 2026-11-15 |
| ADR-087 | How a bar is checked | Accepted 2026-11-15 |
| ADR-088 | Charges are recorded in the app; payroll stays in Excel | Accepted 2026-11-15 |
| ADR-089 | Views are built as cards; a dashboard builder comes later | Accepted 2026-11-15 |
| ADR-090 | A roster board across sites | Accepted 2026-11-15 |
| ADR-091 | Site lists stay open; each row says whether you can use it | Accepted 2026-11-15; its pages widened by ADR-124 |
| ADR-092 | Meat requests: where they come from, and a quick request | Accepted 2026-11-15 |
| ADR-093 | No browser pop-ups | Accepted 2026-11-15 |
| ADR-094 | FC's sales follow its landing sheet | Accepted 2026-11-15; amended by ADR-141 (the Pizza tables become dropdowns) |
| ADR-095 | Roles page: switch wording, removing extra roles, the copy default | Accepted 2026-11-15 |
| ADR-096 | Roster: shift rows, day offs first, and Fill | Accepted 2026-11-16; superseded in part by ADR-107 (any number of placements a day), ADR-129 (the views at every width; the print paper) and ADR-131 (Fill's covers and row choice) |
| ADR-097 | The app runs without a coder | Accepted 2026-11-16 |
| ADR-098 | Sign the cookie now; one shared password for admin accounts | Accepted 2026-11-17 |
| ADR-099 | Admin and management are base roles only | Accepted 2026-11-17 |
| ADR-100 | Staff-meal budgets and rates: on the cook's page, behind see_costs in Settings, never logged out | Accepted 2026-11-17 |
| ADR-101 | Blind counting follows the paper: Beginning and New stock are shown | Accepted 2026-11-17 |
| ADR-102 | Which switch allows which write | Accepted 2026-11-17 |
| ADR-103 | Tailscale counts as inside the restaurant for ADR-040 | Accepted 2026-11-17; superseded in part by ADR-110 (a share, not an invite) |
| ADR-104 | A row nobody touched never saves | Accepted 2026-11-17 |
| ADR-105 | Beta's database: one-file backups, a restore, a copy off the PC, its name | Accepted 2026-11-17; the copy folder private to Naoki (ADR-148) |
| ADR-106 | An audit fix may move a patch version inside package.json's range | Accepted 2026-11-22 |
| ADR-107 | A person can hold any number of jobs a day; Purchaser is a station | Accepted 2026-11-17 (recorded 2026-11-22); superseded in part by ADR-136 (head chef: Absent, Sick and Leave) |
| ADR-108 | Sheet finalization is not planned | Accepted 2026-11-17 (recorded 2026-11-22) |
| ADR-109 | Staff-meal lines may name a side item, with an approximate quantity | Accepted 2026-11-17 (recorded 2026-11-22) |
| ADR-110 | A device away from the restaurant gets the restaurant PC as a Tailscale share | Accepted 2026-11-22 |
| ADR-111 | One shell for every page: a top bar, one grouped menu, a Home of big buttons, the icon | Accepted 2026-11-22 |
| ADR-112 | Kitchen Sales keeps what it fetched from Loyverse for a short time | Accepted 2026-11-22 |
| ADR-113 | A login lasts one business day | Accepted 2026-11-22 |
| ADR-114 | The restaurant PC takes a new tag only for a staff test | Accepted 2026-11-23 |
| ADR-115 | A page goes to staff only after a staff-friendly pass | Accepted 2026-11-23; its four colors named by ADR-128 |
| ADR-116 | A replaced meat is hidden, never deleted: Forequarter replaces Shortplate | Accepted 2026-11-23 |
| ADR-117 | The purchaser's run records expenses: receipt totals, cash given, the short | Accepted 2026-11-23; detailed by ADR-122 (the photo optional) |
| ADR-118 | The click-through runs in its own subagent; builders read the rules digest | Accepted 2026-11-23 |
| ADR-119 | Suppliers: one list, a main and a backup supplier per item, a sort screen | Accepted 2026-11-23; amended by ADR-143 (dropdowns; the build order) |
| ADR-120 | A PO line is the amount to buy, typed; a catalog item or a typed name | Accepted 2026-11-23; amended by ADR-143 (the landing writes; the picture; a Meat block) |
| ADR-121 | The receive screen: groups by supplier, ticks for weights, counts for pieces, "All here" | Accepted 2026-11-23; amended by ADR-143 (no meat here; the cashier types delivery totals) |
| ADR-122 | The purchaser's run: fares and tips as lines, the short, optional photos, no extra work | Accepted 2026-11-23; the short's charge by ADR-125; cash outs and shared receipts by ADR-126 |
| ADR-123 | Four supply switches: edit_suppliers, purchase, check_runs, receive | Accepted 2026-11-23 |
| ADR-124 | The pages list only your restaurants; a refusal shows its message | Accepted 2026-11-26 |
| ADR-125 | A purchaser's short is a payroll deduction, charged when the run is checked | Accepted 2026-11-26 |
| ADR-126 | The run's cash-out lines; a receipt shared by two restaurants is two receipts | Accepted 2026-11-26 |
| ADR-127 | Windows Update stays off on the restaurant PC; a monthly update by hand | Accepted 2026-11-26 |
| ADR-128 | The four guiding colors are the Look section's | Accepted 2026-11-30 |
| ADR-129 | The roster for the supervisors: three views, a People tab, printing, changes as they are | Accepted 2026-11-30; its pages detailed by ADR-130 |
| ADR-130 | The roster pages, made staff-friendly | Accepted 2026-11-30 |
| ADR-131 | Fill's cover rules, from a dry run on a real week | Accepted 2026-11-30 |
| ADR-132 | The supervisor's staff test: what it needs, and where Staff and Roster sit | Accepted 2026-11-30 |
| ADR-133 | The Staff page and the roster: who sees, who sets what, and roster-week in two | Accepted 2026-12-02 |
| ADR-134 | A throwaway admin word for click-checks | Accepted 2026-12-02 |
| ADR-135 | Claude checks the looks; a person's phone only before a staff test | Accepted 2026-12-03; amended by ADR-137 (the rehearsal's screenshots against the mockups) and ADR-138 (one seed; mockups in the looks pass) |
| ADR-136 | A head chef marks Absent, Sick and Leave on kitchen jobs at their own restaurant | Accepted 2026-12-03 |
| ADR-137 | The rehearsal's phone screenshots are compared with the mockups | Accepted 2026-12-04; amended by ADR-138 (Claude takes the screenshots) |
| ADR-138 | One roster seed in the repo, Claude's screenshots, mockups in the looks pass, decisions never on a branch | Accepted 2026-12-05 |
| ADR-139 | One status script for Code and Cowork; Cowork's answers come back as docs PRs | Accepted 2026-12-05; amended by ADR-142 (cowork/ PRs by default, status copies to exports) |
| ADR-140 | Roster colors and dark mode; Copy for GC; the staff test's logins | Accepted 2026-12-05 |
| ADR-141 | Kitchen Sales: pizza, trays, drinks and Likod's menu as dropdowns; Likod's names | Accepted 2026-12-12 |
| ADR-142 | Cowork reads the repo and the laptop itself; its decisions reach main as cowork/ PRs | Accepted 2026-12-13; amended by ADR-146 (a budget skip, for a major cross-divide problem: Cowork builds) |
| ADR-143 | PO and arrivals, simplified: one list, one screen per job, built in the order of the day | Accepted 2026-12-13 |
| ADR-144 | Likod in the app: inventory, PO and arrivals only | Accepted 2026-12-13 |
| ADR-145 | Per-person PINs before Live | Accepted 2026-12-13 |
| ADR-146 | The budget is skipped only to fix a major cross-divide problem; then Cowork builds and merges through Code's gates | Accepted 2026-12-14; confirmed 2026-12-24; point 5 in part by ADR-148 |
| ADR-147 | The numbers read from the landing photos go into the app by an admin paste import; a person's number always stays | Accepted 2026-12-14; point 4: a dish's in-house gets its own portions-out list (step portion-out); confirmed 2026-12-24; the source and the press by ADR-148; point 4 detailed by ADR-149 |
| ADR-148 | The photo lines reach the app through a Drive folder and import by themselves; backups go to a second private folder beside it | Accepted 2026-12-24 |
| ADR-149 | A dish's portions out: written by the import, shown to staff, never added to the dish they went into; their meat is counted once | Accepted 2026-12-24 |
| ADR-150 | Dev guards: a hook keeps Claude from reading .env, a script checks every PR for private words, schema steps follow one checklist | Accepted 2026-12-24 |
| ADR-151 | Folder guides: each main folder tells Claude Code what is in it | Accepted 2026-12-27 |
| ADR-152 | Graphify leaves the repo: folder guides and search instead | Accepted 2026-12-27 |
| ADR-153 | The purpose; the Hub is the auditor's side, the app the staff's; the receipt steps first | Accepted 2027-01-01 |

**Reversal pairs (A14a, recorded 2026-11-12).** ADR-048 to ADR-059 record swings decided before
these records existed, in pairs: each older record is marked superseded by the one after it, and
keeps its reasoning. They are numbered in the order recorded, so their dates are earlier than
ADR-047's.

## Handoff item map

Architect handoffs numbered their decisions. Where each one is recorded (items 1-15 from the
10-22 handoff, 16-59 from 10-25, 60-94 from 10-28; the 10-21 list by name):

| Items | Record |
|---|---|
| 10-21: SPOS into the repo; merge policy; Beta; grouped nav; roster storage | ADR-005; ADR-006; ADR-007; ADR-032; ADR-013 |
| 1, 31 | ADR-020 prices |
| 2, 3, 39, 42, 67-71, 75, 77, 78 | ADR-015 blind counting |
| 4, 12, 44 | ADR-011 write permission |
| 5, 79, 88, 91 | ADR-010 roles |
| 6, 26, 45, 86 | ADR-012 stations and sheets |
| 7, 16, 17, 43 | ADR-024 side sheets |
| 8, 46, 48, 66 | ADR-030 Likod |
| 9, 29 | ADR-023 receiving |
| 10, 76, 84 | ADR-021 POs |
| 11, 23, 24, 55, 86-89, 92, 94 | ADR-013 roster |
| 13, 32, 40, 52, 60-65, 93 | ADR-027 staff meals |
| 14, 21 | ADR-009 public repo |
| 15, 19, 20, 22 | ADR-008 how architect work runs |
| 18, 33, 53 | ADR-028 in-house |
| 25, 54, 84, 85 | ADR-014 kitchen dispatch |
| 27, 28, 56, 57 | ADR-022 buying |
| 30, 47, 73, 90 | ADR-017 commi access |
| 34, 35 | ADR-029 Spent and Used |
| 36 | ADR-025 bar |
| 37, 51 | ADR-031 pizza |
| 38, 50 | ADR-026 waste |
| 41, 72 | ADR-016 one unit per meat |
| 58, 80-82 | ADR-007 Beta |
| 74 | ADR-019 allocation requests |
| 83 | ADR-018 costing and miscut |

Not records: demos and dates (10-21 "Sunday shows", 59), recipe data (49, settings), and the
roadmap order (still open).

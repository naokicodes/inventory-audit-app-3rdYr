# Archived architecture handoffs

Each architect conversation used to end with a dated handoff that carried state,
decisions and their reasons into the next conversation. They were kept outside
the repo, so they drifted. Since 2026-10-20, decisions live in `docs/decisions/`
(ADR-001), state lives in `docs/session-status.md`, and a handoff is one page.

These files are kept **word for word** because the reasoning, and especially the
reversals, is where most of the learning is. Each one starts with a banner
listing what changed after it.

**Rules**
- Read these as history. Never build from them without checking
  session-status and `docs/decisions/`.
- Never edit a file here, except its banner.
- When the current handoff is replaced, it moves here with a banner.

## The files

| File | Main at | Tests | What it handed over |
|---|---|---|---|
| `architecture-decisions-DRAFT-2026-09-24` | `c8fb7e0` | - | First full architect capture: roles, sheets, receipts, PO, UI. Nothing dispatched. |
| `ARCHITECTURE-HANDOFF-2026-09-24` | `769a110` | 396 | 26a / 26a-ii / 26a-iii decisions; the `/start` + `/review` routine. |
| `ARCHITECTURE-HANDOFF-2026-09-26` | `85ac0e8` | 402 | Closed the draft's open questions; the Beta lane; the richer yield model (reversed two days later). |
| `ARCHITECTURE-HANDOFF-2026-09-28` | `7d7e14e` | 443 | Path 1 yield, three-stage staging, the identity chain, the slicing order. |
| `ARCHITECTURE-HANDOFF-2026-10-05` | `1f62de5` | 443 | Core-app line, hybrid A, the autopilot plan, the Loyverse preview. |
| `ARCHITECTURE-HANDOFF-2026-10-20` | `213b9a1` | - | Transitional: introduced `docs/decisions/` (ADR-001 to ADR-004) and this archive; planned the harvest. |
| `ARCHITECTURE-HANDOFF-2026-10-21` | `144c33d` | 483 | SPOS into the repo, the `/naoki-qs` merge policy, Beta on the restaurant PC, roster storage. |
| `ARCHITECTURE-HANDOFF-2026-10-22` | `1517380` | 483 | Decisions 1-15: prices, blind counting, roles, stations, Likod, POs, roster. |
| `ARCHITECTURE-HANDOFF-2026-10-25` | `40e982d` | 499 | Decisions 16-59: area docs, side units, buying, staff meals, bar, waste, pizza; the architect queue. |
| `ARCHITECTURE-HANDOFF-2026-10-28` | `2308d0a` | 505 | Consolidated after A1: blind count and recount (A7), Beta on the restaurant PC, the roster round (ADR-013, ADR-014), the architect queue A0-A14. |
| `ARCHITECTURE-HANDOFF-2026-11-01` | `6de85ac` | 521 | After A6: the roster family specced (3zi to 3zr), ADR-034 to ADR-038, the harvest split into A14a / A14b. |
| `ARCHITECTURE-HANDOFF-2026-11-02` | `6786c95` | 544 | After A0: issues #53, #54, #57; ADR-039 to ADR-042 (test accounts, logged out, owner site, Settings admin); steps 3zs to 3zu. |
| `ARCHITECTURE-HANDOFF-2026-11-11` | `2812ffc` | 550 | A10 and triage decided (#60, #62, #30, #47; rice, logging and checking); its drop-in landed 11-12. |
| `ARCHITECTURE-HANDOFF-2026-11-12` | `2812ffc` | 550 | The A10 + triage drop-in, built and dry-run (landed as `abd87b0`, 561 tests with 3zt): ADR-043 to ADR-046, steps 3zv to 3zz and table-scroll, ensureRoleDefaults; the runnable list. |
| `ARCHITECTURE-HANDOFF-2026-11-12b` | `abd87b0` | 561 | A0 #66 (ADR-047) and A14a (ADR-048 to ADR-059), drop-in built and dry-run (landed as `1bd3b4b`). |
| `ARCHITECTURE-HANDOFF-2026-11-14` | `af78da3` | 618 | End of 11-14: A0 (ADR-060, ADR-061, ADR-071 to ADR-080), A8 and A9 part 1 (ADR-062 to ADR-070); PRs #47 #59 #61 #63 #65 #69 #71 #72 #74 #75 #76 merged; the late cubic list left for the next chat. |
| `ARCHITECTURE-HANDOFF-2026-11-15` | `6247ae6` | 701 | End of 11-15 (afternoon): A0 (ADR-081 to ADR-084, all late cubic findings sorted), A8 part 2 (ADR-085 to ADR-090), #81 (ADR-091), commissary and POs (ADR-092, ADR-093); beta-2 tagged; PRs #76 #78 #79 merged. |
| `ARCHITECTURE-HANDOFF-2026-11-16` | `2cb16ee` | 748 | 11-15 evening and 11-16: A0 #84 (ADR-095), FC's sales follow its landing (ADR-094), the beta-3 plan, roster Fill (ADR-096), runs without a coder (ADR-097), A5 scope rewrite; PRs #82 #83 merged; the Fable prompts for 11-17. |
| `ARCHITECTURE-HANDOFF-2026-11-22` | `934f170` | 780 | 11-17 and 11-22: the Fable reports sorted (ADR-098 to ADR-105), A0 #85 #86 #87 (ADR-106), the beta-3 specs and the 11-17 answers (ADR-107 to ADR-109); PRs #85 #87 merged; FC first (beta-3 = stale-saves, landing-sales, fc-landing-lines). |
| `ARCHITECTURE-HANDOFF-2026-11-22b` | `11ae4da` | 814 | 11-22 evening and late: beta-3 on the restaurant PC by update with a fresh beta.db; ui-shell and sales-cache specced as beta-3.1 (ADR-111 to ADR-113, drop-in 08). |
| `ARCHITECTURE-HANDOFF-2026-11-23` | `cde088b` | 834 | 11-23: beta-3.1 on the PC; the PC moves only for staff tests; staff-friendly pages; Forequarter; the purchaser's run (ADR-114 to ADR-117); A9 round 1; A17's token diet (ADR-118, drop-in 02). |
| `ARCHITECTURE-HANDOFF-2026-11-23b` | `9d0d9b6` | 846 | 11-23 evening: A0 #96; A9 round 2 - suppliers, purchaser-run, po-lines and receive specced (ADR-119 to ADR-123); beta-3.2 on the PC; PR #97's review fixes recovered after a power cut. |
| `ARCHITECTURE-HANDOFF-2026-11-30` | `a983a79` | 929 | 11-30: A0 #100 to #105; save-safety built in two PRs and merged; the four colors (ADR-128); the roster for the supervisors, its staff-friendly pages and Fill's dry run (ADR-129 to ADR-131). The 11-26 chat (ADR-124 to ADR-127) left no handoff. |
| `ARCHITECTURE-HANDOFF-2026-11-30b` | `f2760de` | 958 | 11-30 evening: cost-guard, preview-pid and site-picker merged; beta-4 tagged (14 smoke lines); shipments-error for beta-4.1; allocations-filter and cost-guard-ii specced; Marble left - every lane is Naoki's. |
| `ARCHITECTURE-HANDOFF-2026-11-30c` | `f2760de` | 958 | 11-30 night: issue #112 answered as built (PR #111); ADR-132 - the supervisor's staff test runs roster-stations to roster-fill, then beta-5; a Roster menu group; the roster steps checked against the code before they build. |
| `ARCHITECTURE-HANDOFF-2026-12-02` | `26ba7ee` | 989 | 12-02 (updated 12-03): A0 #111 and #113 merged; roster-staff, roster-week and cost-guard-ii checked against the code; ADR-133 (the staff list and roster need a login), ADR-134 (throwaway admin word for a click-through), ADR-135 (the looks check before a `public/` PR merges). |
| `ARCHITECTURE-HANDOFF-2026-12-03` | `50b0a13` | 1,063 (PR #119) | 12-03: #115 to #117 merged; print shrink, switched-off rows and cross-site covers decided; ADR-136 (a head chef marks Absent, Sick and Leave on kitchen jobs); swaps in amber; roster-day-status built as PR #119. |

Not here: the 2026-09-15 handoff and the dispatcher handoff (never committed),
and `architect-notes-PRIVATE.md` (stays private). Decisions 1-94 from the 10-22 to
10-28 handoffs are recorded as ADR-005 to ADR-032.

## How the decisions changed

**Yield** - the biggest swing. Problem: miscut was hidden in the
raw - backed gap, mixing true loss with reusable trim.
- 09-24 draft: the intake weigh-in was cancelled (reversing 09-03); kg is
  measured at production (`raw_weight_in`).
- 09-26: a richer model with counted outputs (`output_quantity`), miscut
  first-class, 24b-v redefined as "the weight flow must close".
- 09-28: **reversed** to Path 1: output always kg, no `output_quantity`,
  `miscut_weight` as analytics, coherence guard (backed + miscut <= raw). The
  09-26 model broke a settled rule (#16). Built as 24d-i / ii / iii.

**Staging** - where commi meat becomes restaurant meat, and whose ratio applies.
- 09-24 to 09-26: the commi is the source of truth; the restaurant only
  acknowledges.
- 09-28: **corrected** to three stages: commi processing (kg out), commi
  staging through `commissary_meat_map` (a map, no ratio), restaurant
  conversion (optional, ratio standard). The ratio is the restaurant's.

**Receipts and POs** - no record of what arrived; orders on paper.
- 09-24 draft: the commi weighs and photographs; the restaurant acknowledges;
  PO Option B (internal request vs supplier order); 25a becomes quantity-only.
- 09-26: par levels with PERCENT and ABSOLUTE modes feed the shorts.
- 09-28: internal requests get their own record, `request_id` on the shipment,
  and a status flow.
- 10-19 (session-status): supplier orders are ours (PNG + text), arrival
  against the order with a receipt photo, and a Bills page. **Replaced** the
  10-03 lean that SPOS owns supplier POs.

**Roles and identity** - authorship was free text ("Unknown").
- 09-24 draft: four axes (role, position, rota, official vs witness), five
  roles pending, stub login, forward-clean `user_id`.
- 09-26: five roles confirmed; commi-weigh needs no separate capability.
- 09-28: a six-step identity chain; roles table seeded from the settings
  workbook.
- 10-13: users-roles merged (PR #24). 10-19: a bills-only role, the first
  exception to "cashier is not an app user".

**Finalization and sheets** - who closes a day; who owns a sheet.
- 09-24 draft: open questions.
- 09-26: two-step Done -> Close (soft), lazy tier-2 instances, overlay over
  the engine tables.
- 09-28: Done is mark-and-warn; the head-chef acknowledges flags at Close.
  Never reversed, only sharpened.

**Sides**
- 09-24 draft: not built.
- 09-26: minimal usage engine, never through `auditEngine`.
- 09-28: one catalog plus per-site availability, one SIDE sheet per category.
- 10-20: staff-meal estimate on sides (ADR-003).

**The app's direction** - where sales and money come from.
- 09-28: eventual merge into SPOS; the DB target becomes MySQL.
- 10-05: **reversed** to hybrid A (SQLite here, MySQL in SPOS, an API between,
  only quantities cross). This app is the core app.
- 10-19: separate apps (D3); a column-limited read-only MySQL user; SPOS frozen
  at `5950238`.
- 10-20: Naoki owns SPOS (ADR-004).

**Definition of done**
- 09-24: the biggest carried risk, Naoki to draft.
- 09-28: directional through alpha, firmed at Beta (decision B).
- 10-20: firmed (ADR-002).

**Process**
- 09-24: the silent queue runner was dropped for `/start` and `/review`;
  `Touches:` lines; no stacked PRs; one migration in flight at a time.
- 09-26: reconcile drift between parallel chats before dispatching.
- 10-05: the autopilot runner replaces the dispatcher role (not active until
  the server install).
- 10-20: decision records (ADR-001).

**Beta server**
- 10-21: the old restaurant PC, wired; its own clone on `beta-1`.
- 10-24: Naoki's laptop (the PC was in maintenance).
- 10-28: back to the restaurant PC, pinned to tags by `restaurant-pc.bat` (ADR-007).

**Who counts the kitchen**
- 10-22 / 10-25: "counters" picked by the landing person, a head-chef-level chef.
- 10-28: one Kitchen Window dispatcher counts all three kitchen sheets; the FOH counter (head
  chef + cold station) is the landing (ADR-014). The architect first read the roster's "Head
  Chef/Dispatch" row as the counter; Naoki corrected it, and "ask before assuming" became part
  of ADR-008.

**Roster approvals and lent staff**
- 10-24 / 10-25: supervisors make it and the CEO approves; lent staff appear on both rosters.
- 10-28: no approvals in the app; the head chef enters the kitchen rows; a day at another
  restaurant is a placement there (ADR-013).

**Commi access**
- 10-25: proposed - station cooks get commi access instead of a sub-commi.
- 10-28: a standing membership, narrowed the same day: rostered on Commissary or a head-chef
  pick at Silingan; all grillers at Likod (ADR-017).

## Three kinds of change

- **Narrowing** (finalization, sheets, roles): old versions are less detailed
  but not wrong. Harmless to read.
- **Reversal** (yield, staging, intake weigh-in, MySQL target, supplier POs):
  old versions are wrong. Dangerous if read as current. Each gets a
  superseded + new ADR pair.
- **Drift**: a reversal landed in one document but not another (the 09-02
  "count and weight" intake rule; session-status's MySQL line). Fixed when
  found.

## Lessons the handoffs recorded

- Split big steps (26a ran at about 3x the usual tokens).
- Context lives in the repo, not the chat.
- Read a spec against the code, not just the question asked.
- Verify every new spec against the settled decisions (#16, twice).
- Regenerate drop-ins on the current HEAD before pushing (the 3n-3q queue-id
  collision).
- PowerShell 5.1: one command per line.

# ADR-153 The purpose: show leaks between buying and selling; the Hub is the auditor's side, the app the staff's; the receipt steps build first

- Status: Accepted 2027-01-01
- Decided by: Naoki (2026-12-31: the Hub is the pilot and his auditor's side, the app the staff's
  side; 2027-01-01 19:01 "Recs" on Cowork's recommendations; 19:14 "Continue" on point 4 as narrowed
  in the chat)
- Supersedes: the queue order in session-status.md's "2026-12-24 Cowork" block (photo-import-folder
  and portion-out before the receipt steps). Amends ADR-143's Other expenses sum (point 2) and the
  purchaser-run spec's `purchase_receipts` (one column).

## Context
- The 2026-12-24 order waited on a purpose talk and on one check of the receipt steps against our
  workbook (the Hub, off the repo, filled from the restaurants' photos by Claude Duet; ADR-148), so
  that the app and the workbook do not each build a receipts system.
- The check, by reading the Hub's tally tabs and the specs of purchaser-run, receive and
  other-expenses:
  - The tally's Other expenses lists the stores the purchaser paid, and also payroll and buys with
    no store ("P.O"), which are not receipts. The app's sum cannot match those nights by itself.
  - A delivery the cashier pays from the till sits under the tally's Cashier expenses, not Other
    expenses; on one December night a supplier's bill was split across both. other-expenses' spec
    sums every receipt of the day and cannot tell them apart.
  - Silingan's tally drops centavos; the app keeps them.
  - The Hub now keeps receipt lines (item, quantity, unit price, amount) and receipt findings. It
    stores no receipt totals: its pages sum the lines.
- How bills are paid (Naoki, 2027-01-01): the purchaser pays from the money management gives in the
  morning and settles after service that night; the cashier pays from the till that night. Every
  payment reaches the cashier's tally the same night.
- Receipt checks at the restaurants: the cashier only collects the receipts; the kitchen checks that
  vegetables are there, not how much; staff rarely report a problem unless there is one. Most
  receipt mistakes can be seen by eye against the PO, the one figure that is always written down
  (Naoki, 2027-01-01).

## Decision
1. **Purpose:** "Show where food or money leaked between buying and selling, while someone can still
   explain it." A step that does not serve it waits.
2. **Two sides.** The Hub is the pilot and the auditor's side: photo readings, receipt lines, item
   prices, receipt findings, the weekly report. The app is the staff's side: what staff type and
   count. They do not keep the same thing twice: the app keeps each receipt's grand total
   (`purchase_receipts.total_cents`); the Hub never stores a receipt total (it sums its lines) and
   drops its planned Deliveries and Purchases tabs. The weekly check compares the Hub's line sum
   with the app's total per receipt; a difference is a receipt finding.
3. **The first ten items** of the weekly report, until their numbers are steady: Silingan's whole
   chicken, forequarter, jowl, belly, pata and salmon; FC's chicken, bagnet, pork chop and garlic
   pepper beef.
4. **Who answers** (off the repo; nothing in the app). Meats: that restaurant's head chef, 3 to 5
   questions a week; no reply in two days shows as "no answer" in the weekly report. Receipts: no
   weekly questions. The auditor settles each flag from the receipt, the PO (what was ordered) and
   what staff recorded as arrived (the podium logbook now, the receive screen later). Only when
   those disagree on what came does he ask whoever received it, never the cashier, who only
   collects; the same two-day rule applies.
5. **Queue order:** purchaser-run, receive, other-expenses, then photo-import-folder, then
   portion-out. photo-import-folder also waits for the Hub's Import tab and its signed hourly
   script (ADR-148, off the repo).
6. **A receipt is on the tally of the business day it arrived.** No tally-night column.
7. **Paid from the till:** `purchase_receipts` gains `paid_from_till`, made in purchaser-run. Only a
   delivery receipt (no run) can be ticked; a run receipt is paid from the purchaser's cash. Other
   expenses leaves a ticked receipt out of its sum and shows "Paid from the till: <sum>" under it,
   which matches the tally's Cashier expenses. A bill paid partly from the till is typed as two
   receipts, the till part ticked, as a shared receipt is two receipts (ADR-126).
8. **Not receipts:** payroll is not typed into the app's Other expenses; the Hub's tally lines carry
   it (their Payroll category) and the weekly check takes it off before comparing. A buy with no
   store ("P.O") is a "+ Receipt" with the typed store name "P.O".
9. **Centavos:** the weekly check lets a receipt differ from Silingan's tally by one peso or less.

## Why
The leaks the purpose names happen between the PO, the receipt, what arrived and what the tally
says, so the steps that put receipts and their totals into the app come before the import of landing
lines the Hub already holds. One owner per figure (the total in the app, the lines in the Hub) keeps
the two from drifting into two receipt systems. The till tick is the smallest change that lets the
app's sum match the tally's two expense lists. Asking staff about receipts they never check would
bring back "no answer" every week; the PO and the arrival count answer most flags without them.

## Consequences
- The workbook check the receipt steps waited on (2026-12-24) is done. purchaser-run is runnable, in
  Code (Opus 5.6, High: money, schema, permissions); receive and other-expenses follow in order.
- Spec changes in session-status.md: purchaser-run's `purchase_receipts` gains the column;
  other-expenses gains the tick, the till sum and the P.O note. receive is unchanged.
- docs/areas/money.md: the tally's "AMD" is the frozen-meat supplier, not a one-off item (the Hub's
  reading).
- Hosting, left to the purpose talk on 2026-12-24, is still open.
- The Hub's and Duet's rules are not changed by this record.

## Reopen only if
- A supplier is paid on a later night than it delivered (credit or terms): then a tally-night column.
- The Hub starts storing receipt totals, or the app starts keeping receipt lines (ADR-020).
- Receipt flags that the PO and the arrival count cannot settle become common.

## Sources
- Cowork chats 2026-12-31 and 2027-01-01 (architecture: purpose and receipts); the Project's
  handoff of 2027-01-01 (off the repo).
- session-status.md: "2026-12-24 Cowork", "Step purchaser-run", "Step other-expenses".

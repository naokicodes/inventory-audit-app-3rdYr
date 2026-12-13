# ADR-143 PO and arrivals, simplified: one list, one screen per job, built in the order of the day

- Status: Accepted 2026-12-13
- Decided by: Naoki
- Supersedes: none; amends ADR-119 (the sort screen waits; the build order), ADR-120 (who writes
  the lines; the picture), ADR-121 (meat lines are not received there; a delivery receipt's total),
  ADR-059 and ADR-020 (the cashier's bill shrinks to a delivery receipt's total; per-line prices and
  valuation at the last billed cost wait)

## Context
A9 (buying and arrivals) was decided on 2026-11-23 in ten records (ADR-021, ADR-023, ADR-059,
ADR-068, ADR-117, ADR-119 to ADR-122, ADR-125) and four specced steps (suppliers, purchaser-run,
po-lines, receive). None is built. On 2026-12-13 Naoki: most of the base is built, "but their flow
of the UX is so weird that it's hard to do stuff"; PO and arrivals are "the backbone of the New
Stocks Systems", a small part of the bigger inventory; simplify the flow for the suppliers, the
purchaser, the cashier, the podium and the commi. The pages so far were built one table at a time;
staff think in jobs ("write tomorrow's order", "check today's delivery").

How it runs today (private notes 11-15 to 11-26): each counter writes a PO on paper; the
cold-station head chef rewrites them all, meat included, onto the landing; the landing's PO is
photographed, cropped and sent to every supplier's group chat. Meat suppliers deliver to the commi
in the morning; the purchaser of the day buys the veggies and the store items and writes the
logbook; the podium receives the rest; the cashier's tally lists "Cashier expenses" (paid from the
till, no purchaser) and "Other expenses" (the purchaser's stores and the supplier receipts that
reach her later, matching the logbook).

## Decision
1. **One list, five views.** The day's order lines (`po_lines`) are the only thing typed about what
   to buy. Every role's screen reads the same lines as they move: ordered -> bought -> arrived ->
   paid. Nobody retypes a line.
2. **One screen per role, one job each:**
   - **The landing** (whoever holds the new `write_po` switch at that restaurant; head chefs and
     supervisors by default): Buying -> Order, tomorrow's order in category blocks as on the paper.
     **"Picture"** shows the whole order as one clean screen (no prices, no on hand, no suppliers) to
     screenshot and send to the suppliers' group chats, as the cropped landing photo is today;
     "Copy text" copies the same. One picture of the whole order, not one per supplier.
   - **First version: the landing person types the whole order** from the counters' papers, in
     place of rewriting them onto the landing. On test nights Naoki types it from the paper.
   - **Later (step supplier-orders, planned):** each counter adds their own lines from the company
     tablet or their own phone; the landing person sees them in the same order on a tablet, changes
     amounts, removes a line with a reason the counter sees, and sending the picture is her sign-off.
     There is no approval state: a line stays on the order until she removes it, and every change
     keeps who and what (ADR-013, ADR-021, ADR-045). It needs the counters' logins (login-tonight).
   - **Meat** (the commi's raw meat and the landing's direct meats) goes on the same order in a Meat
     block, as typed lines, so the picture is the whole order. Meat is received where the commi
     records raw meat today (the commissary page), never a second time on Arrivals; linking a
     commissary receipt to its order line comes later.
   - **The purchaser:** the run (ADR-117, ADR-122), unchanged: it replaces the logbook page.
   - **The receivers:** Arrivals (ADR-121): the kitchen gets the veggies, the podium the rest; a
     supplier's delivery receipt is photographed there (ADR-068).
   - **The cashier types nothing the app already holds.** Buying -> Other expenses shows the day's
     receipts for her restaurant (the purchaser's run receipts and the supplier delivery receipts)
     and their sum, to copy onto her tally. A delivery receipt's grand total is typed once, by her,
     when the receipt reaches her (no lines, no unit prices). **Cashier expenses** (paid from the
     till) stay out of the app until A13's money work (ADR-117: the till stays out).
   - **The main supervisor** checks the run (ADR-122), unchanged.
3. **Suppliers without the sort screen.** The supplier list, and for each side item a main and a
   backup supplier picked from dropdowns in a plain table with category chips. ADR-119's
   tap-a-card-then-a-box screen waits until staff change suppliers often. Naoki collects where each
   item is bought and types it (or an admin does).
4. **Built in the order of the day:** suppliers -> po-lines -> purchaser-run -> receive ->
   other-expenses, one PR each (each adds a table, so one at a time). purchaser-run comes before
   receive because receive shows the run's receipts and keeps the delivery photos in the run's
   receipt table, and because the purchaser buys before the deliveries are checked. Naoki tests
   each the morning after it merges: alone, or with a second login on another browser (a friend,
   or Claude in Chrome) to stand in for a second person.
5. **Per-line unit prices (ADR-020's bill) and valuation at the last billed cost (ADR-059) wait.**
   The settings cost stays the only cost until then.

## Why
Fewer screens, each one a job a person already does, and no number typed twice: the order is typed
once and every later screen reads it. The picture keeps the suppliers' group chats exactly as they
are. The cashier already copies these totals onto her tally by hand; the app should hand them to
her, not ask for them again. A sort screen is a lot of page for a list that rarely changes.

## Consequences
- The specs of suppliers, po-lines, purchaser-run and receive gain 2026-12-13 blocks in
  session-status; a new step **other-expenses** is specced; the queue order changes.
- New switches: `write_po` (po-lines) and `other_expenses` (other-expenses).
- The planned **bills** step (ADR-020, ADR-059) is replaced by other-expenses for now; the planned
  **supplier-orders** step keeps the counters' own lines and the landing's edits, and loses the
  picture (now in po-lines).

## Reopen only if
The landing person or the cashier still retypes something the app already holds, suppliers change
so often that the dropdowns are slower than a sort screen, or the suppliers ask for one picture
each.

## Sources
Cowork 2026-12-13 (architecture chat: "Let's Simplify the flow usage for PO/Arrivals, the
suppliers, the purchaser, the cashier, the podium, and the commi"; S1 to S5 accepted; the two
receipt types; the landing first, the counters later with the landing's review on a tablet).

# Supplier orders and buying

Status: IRL Written - FLOW Written (the sort, the typed PO) - APP Specced (suppliers, po-lines)

## IRL - how it works today
- Every counter writes a PO for their items on their own sheet. The landing
  person copies them into the landing sheet's PO section and may cut
  quantities (slow weekdays; veggies spoil in 1-2 days). Head chef and
  supervisors may also change them.
- The Silingan landing PO has blocks: MEATS (with REM = on hand), PIZZA, BAR,
  GROCERIES (with REM), VEGGIES (with REM), DINING (office supplies), plus
  "extra" lines added at the end (source: photo 2026-10-24).
- Meat comes from the commi: at Silingan the kitchen meat sheet's QTY column is the request the
  commi reads (sudden requests in the day go by word); at FC the landing's meat lines. The
  landing's PO, its MEATS block included, is for suppliers (2026-11-15, ADR-092).
- About 30% of buying is supplier delivery: the PO table is sent to the
  supplier by Messenger after closing; they read it in the morning. Meat has
  one supplier, veggies one or two.
- About 70% is shop runs: a buyer (with a floor supervisor) goes around town by
  tricycle from morning to evening. Shops are too many to group by category.
- When something runs short or is urgent, it is added to the buyer's list, or
  another staff member runs out to buy it and hands the receipt to the cashier.
- Sources: chat 2026-10-22/24; landing photo 2026-10-24.
- 2026-11-15 (Naoki): the cold-station head chef rewrites everyone's PO onto the landing; the
  landing's PO part is photographed, cropped and sent to all suppliers. Meat suppliers deliver in
  the morning. Veggies are bought at 7-8am and fetched by the purchaser of the day, because the
  supplier delivers too late. Each supplier has its own group chat and says there when an item is
  out of stock; the purchasers put those items on their list. Misc buys go on the cashier's "other
  expenses". The money is the COO's, lent until the takings come in and returned after service; the
  head chef decides what goes on the PO.
- 2026-11-16 (Naoki): the purchaser of the day collects the items and their receipts. All he needs
  is the quantities and each receipt's total, so his change comes out right. In the evening, right
  after service, the main supervisor checks all the receipts' totals against the change. The
  receipts then go to their restaurant (Silingan, Likod, FC), where the podium usually rechecks a
  receipt's quantities against what arrived: a short or over counts in pesos. A difference between
  the PO and what arrived matters little. One day's receipts (11-16) came from about ten places:
  the main supplier, the meat supplier, dry goods, greens, the water station, a supermarket (whole
  chickens), a wholesaler, a mall grocery and a hardware shop. Supplier names and prices: private
  notes.
- 2026-11-26 (Naoki): the main supervisor's supplier list is collected (names in the private notes;
  more may come). Each mall and supermarket is its own store. One veggie source is a group at the
  public market that gathers the day's order; the purchaser picks it up (ADR-119's "we pick up").
  The cashier's tally may show a buy as "P.O" when no store was named (money.md).
- 2026-12-24 (Naoki): the same in every restaurant. Each counter writes its PO on a small separate
  slip for the cold-station head chef, who checks it against the budget and how busy tomorrow is and
  writes it all onto the landing. Only the bar writes its PO first in its own sheet's PO section,
  then copies it onto a slip; veggies probably go straight onto a slip (not sure). The most senior
  person there photographs the landing, crops it to the PO and sends it to every supplier (meats to
  the meat supplier, veggies to the veggie supplier, and so on). This replaces "on their own sheet"
  in the first line above. Meat requests to the commi: commissary.md, 2026-12-24.

## FLOW - how they will use the app (drafted)
1. Counters add PO lines for their items while counting.
2. The landing person reviews the combined PO with estimated cost, cuts or adds
   lines; head chef and supervisors may edit; every change keeps who and what.
3. Supplier lines go out as one picture + text per supplier (no prices).
4. Buyer lines become one shopping list on the buyer's phone: items and
   quantities only.
5. A supplier reports an item out of stock in its group chat: the landing person or the
   purchaser moves that line to the buyer's list in one tap (2026-11-15).

**2026-11-23, Naoki (idea for A9's spec, not decided):** each item may have a main supplier and a
backup supplier (optional). A quick sort screen first: item cards (names and icons, no numbers)
dragged into supplier boxes, like a game; the cold-station head chef can place about half of them.
Then a proper screen with the categories, items, quantities and required numbers.

**2026-11-23 evening, decided (ADR-119, ADR-120):** one supplier list for all three restaurants (it
delivers, or we pick up or buy there); each item a main and an optional backup on the sort screen (tap
a card, tap a box; drag on the PC and tablet). The cold-station head chef sorts the half they know; the
supervisors or the podium sort the rest, from data Naoki collects. **Never the purchasers: they get no
new work** (Naoki). "Required numbers" = the amount to buy, typed as on the paper PO; on hand (REM)
optional; a par later. For the tests an admin types the PO.

## APP
- Decided: PO change history and cost visibility (10); each item tagged by how
  it is bought: supplier delivery or buyer run (27); unplanned buys recorded
  against items (28); internal commi requests are not supplier orders (30).
- A9: suppliers and po-lines specced 2026-11-23 (below).

- Decided (handoff 56): an admin sets each item's "how it is bought" tag in
  Settings; the landing person can suggest a change.
- Decided 2026-11-14: how it's bought has three values (supplier delivery, buyer run, from the
  commi); from-the-commi lines become meat requests (ADR-092: decided, not built); FC buys sirloin, pork
  chops, tuna cubes and tuna steaks direct (ADR-067). The buyer can tick lines bought or "not
  found" (rolls to tomorrow) and attaches receipt photos (ADR-068). Later: an in-app alert for
  supervisors on "not found". Planned (A9).
- Specced 2026-11-15: supply-tags (how each restaurant meat is bought).
- Specced 2026-11-23: suppliers (the list and the sort screen; the main supplier sets how_bought,
  ADR-119) and po-lines (a day's PO per restaurant, typed by an admin for now, ADR-120); after the
  roster chain. The counters' lines, the landing's cut and the supplier picture stay with
  supplier-orders.

## Open questions
- The A9 questions are in arrivals-and-bills.md.
- 2026-12-24: the PO at the bottom of the commissary sheet: is it the commi person's own order to the
  meat supplier (our workbook's decisions, 2026-12-21), the branches' requests in their columns
  (Naoki, 2026-12-24), or both? And does it repeat the meats on Silingan's landing PO? Ask the
  Silingan head chef or the commi person. Nothing built waits on it.

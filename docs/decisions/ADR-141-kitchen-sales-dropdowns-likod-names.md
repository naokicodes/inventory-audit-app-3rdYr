# ADR-141 Kitchen Sales: pizza, trays, drinks and Likod's menu as dropdowns; Likod's names

- Status: Accepted 2026-12-12
- Decided by: Naoki
- Supersedes: none (amends ADR-094: the Pizza tables become closed dropdowns)

## Context
Kitchen Sales (ADR-094) counts dishes from Loyverse receipts. Pizza and bread showed twice: in the
Pizza table and again in Unmatched, because a pizza line was also checked against the dish list and
fell through. Unmatched also held the trays, drinks, cakes and the Likod bar, so a new or renamed
dish was hard to spot. On 2026-12-12 Naoki exported the three accounts' items. They showed that
Likod's account now sells dishes the map said it did not (Kare-Kare as "Beef Kare-Kare", French
pork chops by weight, Fil-Amatriciana, Breakfast Pork Steak, one "Lomi Daw"), and that Silingan's
account holds Likod's bar and grill under A.LIKOD categories. Silingan and Likod stay two Loyverse
accounts.

## Decision
1. A receipt line lands in one place only, the first that applies: tray, dish, pizza, a group,
   else Unmatched (FC: Not on the landing).
2. Trays (the word "tray" or "trays" in the name, or the FOOD TRAYS category - FC's old-price trays
   have no "tray" in the name) are listed, never counted. The head chef's rule of 2026-11-22 stands.
3. Silingan + Likod side: Pizza, Trays, Silingan drinks & cakes, Likod menu and Unmatched are
   closed dropdowns with Silingan, Likod and Total columns. The account that rang the sale sets the
   column; the item's category in that account sets the dropdown. FC: Pizza, Trays and Drinks
   dropdowns before Not on the landing.
4. Bread goes under Pizza (no other place for it yet): Silingan's French Loaf Large, Bread N Butter
   Free and Complementary Bread; Likod's Bread for Sale and Complementary Bread, plus its pizza
   add-ons Add Cheese and Pepperoni.
5. Likod counts the dishes its catalog now sells. Likod's single Lomi Daw was pork: renamed Lomi Daw
   Pork in Loyverse and a Lomi Daw Chicken added (Naoki, 2026-12-12); the map keeps the old name
   for older receipts.
6. No rename finder now. A "looks renamed?" box would need the map in the database; SPOS links
   items by id, which makes renames mostly harmless, so it waits for SPOS. Until then renames are
   added by hand (old | new) through a Cowork drop-in, and a short Unmatched makes one easy to see.

## Why
- One place per line ends the pizza double and keeps Unmatched for real unknowns.
- The category lists live in the same map file as today: no schema change, no new screen.
- Columns by account keep a cross-ordered item visible (a Likod beer rung at Silingan).

## Consequences
- Every account now reads its item catalog on each preview (before, only for pizza).
- If a catalog read fails, that account's listed categories fall back to Unmatched (FC: Not on the
  landing) for that view; trays by name still sort.
- A new Loyverse category is in no dropdown until the map lists it: it shows in Unmatched.

## Reopen only if
- SPOS replaces Loyverse as the sales source (items by id; the rename finder is designed there).
- The kitchen wants trays counted (portions per tray).

## Sources
- Cowork chat 2026-12-12 (Naoki); the Loyverse item exports of Silingan, Likod and FC, 2026-12-12.

# ADR-144 Likod in the app: inventory, PO and arrivals only

- Status: Accepted 2026-12-13
- Decided by: Naoki
- Supersedes: none; narrows ADR-030's "Likod family" (A12) to what Likod will use now

## Context
ADR-030 made Likod its own site, with its own arrivals, POs, cashier and landing (the grill), and
left the rest as the Likod family (A12). The roster, PO and sales specs all wait on it. On
2026-12-13 Naoki: "A lot is broken on Likod. If possible, the only guiding system we will use there
is the Inventory, PO, and Arrivals, and maybe roster." Likod's roster is small: the main supervisor
fills an empty template, prints it and posts it day by day.

## Decision
1. **Likod becomes a restaurant in the app** (an admin adds it in Settings -> Restaurants, code
   `RC`, before the first PO test) and has its own order and arrivals from the first PO and
   arrivals step (ADR-143). The purchaser's run lists the active restaurants, so Likod's receipts go
   to Likod.
2. **Its count sheet is the grill's** (ADR-030; grillers count blind, ADR-038). Its lines are a
   later step, as FC's were (fc-landing-lines), after the PO and arrivals chain; not specced yet.
3. **No Likod roster in the app for now**, and no Fill across Silingan and Likod (lent covers).
4. The app helps Likod's staff; it does not try to fix Likod's process (ADR-011).

## Why
The roster saves Likod's main supervisor almost nothing; the order and the arrivals are what the
other restaurants will run on, and Likod shares the commi and the purchaser with Silingan.

## Consequences
po-lines, purchaser-run and receive treat Likod like any restaurant. ADR-096's and ADR-133's
"Likod's roster waits for A12" keep waiting. The main supervisor's Likod access waits for the
logins track.

## Reopen only if
Likod's process settles and its supervisor asks for its roster in the app, or Likod merges with
Silingan (ADR-030's own reopen).

## Sources
Cowork 2026-12-13 (architecture chat).

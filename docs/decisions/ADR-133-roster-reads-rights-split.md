# ADR-133 The Staff page and the roster: who sees, who sets what, and roster-week in two

- Status: Accepted 2026-12-02
- Decided by: Naoki
- Supersedes: none (adds to ADR-037, ADR-096, ADR-107, ADR-129, ADR-130 and ADR-132)

## Context
Before roster-staff and roster-week build, their specs were checked against the code after
roster-stations (PR #113). roster-staff's spec named no routes and no read rule, and did not say who
may give someone a cover or standing access at another restaurant's station, or which logins "link a
login" offers. roster-week, with its three 2026-11-30 blocks, was the largest roster step, and its
"Add someone" did not say what happens to a person already placed elsewhere.

## Decision
- **Seeing:** the staff list and the roster need a login (logged out: "Log in to see this"). A
  logged-in person sees them for the restaurants they can use (ADR-091's rule); management and
  admins see every restaurant. Once the app is in use every staff member can see the roster; only
  the editing switches edit it (ADR-037, ADR-107), and the month counts stay with the roster makers
  and management (ADR-130). The stations list stays open (ADR-043).
- **Who sets what on the Staff page:** a person's own details (name, main station, usual break,
  also works, login link, on or off) are set by whoever has manage_staff at the person's home
  restaurant (at both restaurants when the main station moves to another one). A cover
  (sub-station) or standing access at a station, and that station's cover order and "can do both",
  are set by whoever has manage_staff at the station's restaurant. So the main supervisor, with the
  switch at every restaurant she runs, lends a Silingan person to Likod or FC by making them a cover
  there; Silingan's supervisor orders Silingan's covers and cannot put his people on Likod's list;
  a Likod griller's access to the Commissary station (which sits at Silingan) is set from
  Silingan's side.
- **"Link a login"** offers the active logins with no staff link that can use the person's home
  restaurant; management (read-only) is left out. The server refuses any other.
- **The Staff page** has two tabs at the top: People (opens first) and Stations.
- **"Add someone" on a short row** lists that station's covers first, in the supervisor's order,
  then everyone else of the restaurant, each with today's status. Someone free is placed there;
  someone placed elsewhere moves, and the sheet names it before Save ("<name> moves from
  <station>"), as Absent's cover does (ADR-130); someone on a day off is asked "Works on their day
  off?" and is placed. A second job stays the person sheet's "Add another job".
- **roster-week is built in two steps:** roster-week (the data, the routes and the Day view, the
  phone's view), then roster-views (3 days, the Week grid, the People tab and Print). Order:
  roster-staff -> cost-guard-ii -> roster-week -> roster-views -> roster-day-status -> roster-fill.

## Why
The roster is personal (day offs, leave), but everyone at a restaurant needs it, as the paper and
the daily message show today: a login is the line. A station's covers decide whom that restaurant's
roster and Fill use, so its restaurant sets them, and the main supervisor, who lends people, has the
switch everywhere. One move rule for "Add someone" and Absent's cover keeps the person sheet
predictable. Two steps of about roster-stations' size each suit the laptop (save-safety's crash).

## Consequences
roster-staff's and roster-week's 2026-12-02 blocks; the new step roster-views; roster-day-status
waits for roster-views. The main supervisor's login needs the supervisor role (manage_staff,
roster_all) at each restaurant she runs (the people import or the Roles page). The staff test is
Silingan only, so the cross-restaurant rules matter once Likod (A12) and FC have rosters in the app.

## Reopen only if
The staff test shows staff need other restaurants' rosters, or a supervisor must lend people without
the main supervisor.

## Sources
Architect chat 2026-12-02 (questions 1 to 6; Naoki: "its a rec ... all staff can see it, only
those who can edit shall edit"; on question 2, "how should" the two supervisors "do it?", then
"Station's restaurant (Recommended)"; "REC"; "hmm, sure").

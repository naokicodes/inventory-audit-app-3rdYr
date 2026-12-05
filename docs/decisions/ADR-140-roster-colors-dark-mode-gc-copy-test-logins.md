# ADR-140 Roster colors and dark mode; Copy for GC; the staff test's logins

- Status: Accepted 2026-12-05
- Decided by: Naoki
- Supersedes: none (adds to ADR-128, ADR-132 and ADR-133; keeps ADR-098 and ADR-113)

## Context
The roster's staff test with Silingan's supervisor is on 2026-12-06 (ADR-132). Before it, the Cowork
chat of 2026-12-05 finished the roster's looks: the states had to read at a glance on a phone in
kitchen light, the phones in use are often in dark mode, and the supervisor posts the roster by hand
in the staff Messenger group chat (GC) every day. Naoki also asked how the supervisors' and head
chefs' logins, staff logins and passwords should work for the test.

## Decision
1. **Roster colors (ADR-128, unchanged meanings):** each state has a shape as well as its color, so
   it never rests on a pale tint alone: short rows a red bar and a dashed red chip; covers, swaps
   and absent an amber edge; day off and leave dashed, muted chips; a floater a solid-edged chip.
   No new hues. Text that must be read keeps 4.5:1 (ink2, not ink3, on the roster); chip edges use
   ink3 (3:1).
2. **Dark mode:** the app follows the phone's or PC's own setting (no switch in the app). One dark
   set of the same tokens in style.css, screen only, so printing stays dark ink on white. Every
   text pair keeps 4.5:1; the dark tokens in ui-conventions are replaced by the checked set (the
   earlier draft's ink3 was 3.1:1).
3. **Copy for GC:** a button on the Roster page puts the day on the clipboard as text, in the
   format Silingan's supervisor already posts. Each restaurant has its own GC and its own roster,
   so the text is always one restaurant's (the one picked). 3 days and Week copy the days shown.
   Stations in the Staff page's order: a station with two or more shift rows is a block (each row,
   one name per line); a station with one row or none is one line; an empty station shows a dash.
   Then the day's note, Floater, Day off, Absent (with who covers) and Leave, then the totals.
   Reasons for absences and leave stay off the GC. On the Wi-Fi address (plain http) the phone
   may refuse the clipboard: the text is then shown, selected, to copy by hand.
4. **Names in the app stay nicknames** (as before, 2026-10-22). Full names stay in Naoki's private
   files (`AuditApp-Assets\people\`), never in the app or this repo.
5. **The test's logins:** the supervisors and head chefs get nickname logins with their job's role,
   not admin: the main supervisor (supervisor, at every restaurant she runs), Silingan's
   supervisor (supervisor, Silingan), Silingan's two head chefs (head-chef, Silingan). The
   all-round cashier gets a normal login at Silingan; Likod is added to her sites once Likod is a
   site in the app (it is parked, A12). Only Naoki keeps admin. Regular staff get no logins until
   login-tonight (one per person, from tonight's roster, ADR-011).
6. **Passwords stay as they are for now:** only accounts whose base role has admin ask for the
   one shared admin password in the PC's `.env` (ADR-098); everyone else picks their name; every
   login, admins included, ends at the 8 AM business-day turn (ADR-113). Per-person PINs come as a
   step before Live.

## Why
The supervisor reads the roster on his phone in the kitchen, so the states must stand out by
shape as well as color, in both modes. Copying the roster he already made saves retyping it every
day. Admin changes costs, recipes, roles and sites, and everyone with it shares one password, so
it stays with Naoki; the roster switches already sit on the supervisor and head-chef roles.

## Consequences
PRs roster-colors, dark-mode and roster-gc-copy (stacked, in that order). roster-shots.js takes
`--scheme dark`. The PC's people import for the test gains the logins in decision 5 (private
files). The pick-your-name trade-off (ADR-040, ADR-098) still means anyone on the Wi-Fi could pick
a supervisor's name during the test; accepted until per-person PINs.

## Reopen only if
Staff in the test read a state the wrong way (ADR-115), the supervisor wants a different GC layout,
or a pick-your-name login is misused before PINs land.

## Sources
Cowork chat 2026-12-05 (afternoon): Naoki's answers on the GC format ("silingan and likod are
different gc's ... the format we can use surely be silingans"), the logins and the passwords.

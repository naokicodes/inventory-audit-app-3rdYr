# ADR-129 The roster for the supervisors: three views, a People tab, printing, changes as they are

- Status: Accepted 2026-11-30; its pages detailed by ADR-130
- Decided by: Naoki
- Supersedes: ADR-096 in part (phones keep day tabs and the week grid shows only on a computer; the
  print is A4 only)

## Context

Silingan's supervisor faces constant roster changes: staff ask to move a day off because of their
plans. Naoki (2026-11-30): he should see everything on his phone, print the week, see each person's
status (day offs, main and sub stations) and filter by job. He prints the paper, writes the changes
on it as they come, and types them in later to keep them. The printer is on the main supervisor's
laptop, which everyone uses, on the cashier network; nobody uses the restaurant PC itself. Some staff
prefer paper too, because it is much larger. The main supervisor also wanted a typed copy of FC's
roster to print (2026-11-29).

## Decision

- **Views:** Day | 3 days | Week, like a calendar's, at every width. A phone opens on Day. Week is the
  paper grid; on a phone it scrolls sideways. The last view is remembered on the device.
- **People:** a People tab with a button per job (station). Tapping one lists the people with it as
  their main station, then those who cover it, each with this week's day offs and today's status.
- **Print:** a Print button on Week, with a paper choice - A4, Short (8.5 x 11 in), Long (8.5 x 13
  in) - landscape, the week on one page; the choice is remembered on that computer. Printing from a
  computer's browser first (the shared office laptop); a phone's print later.
- **Changes:** each change is kept as what it is - absent, leave, sick, a day off moved - with its
  reason and history, so the supervisors can see who changes most. The app never blocks a change.
- The roster's pages use ADR-128's colors.

## Why

The supervisors keep working with paper and phones together: the app has to show the same week in
both, and make typing in the paper's changes quick. Changes that stay what they are show who changes
the roster most, without the app refusing anyone.

## Consequences

roster-week's and roster-day-status' 2026-11-30 blocks. A shared tablet's login is decided when the
tablets come.

## Reopen only if

The supervisors stop printing, or the shared laptop's printer moves to a device that cannot print
from a browser.

## Sources

Architect chat 2026-11-30 (roster questions 1 to 5 and their follow-up; Naoki: "maybe something like
google calendar? 1 day, 3 day, 1 week?", "Rec").

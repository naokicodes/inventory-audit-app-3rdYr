# ADR-130 The roster pages, made staff-friendly

- Status: Accepted 2026-11-30
- Decided by: Naoki
- Supersedes: none (ADR-115's pass for the roster; adds to ADR-096 and ADR-129)

## Context

The roster is the first staff test (ADR-114), so its pages get ADR-115's pass first, with ADR-128's
colors. Silingan's supervisor makes the roster on Saturday or Sunday, prints it, writes changes on
the paper as they come and types them in later (ADR-129). Most absences come with a cover: usually
a swap.

## Decision

- **Day view** (a phone opens on it): at the top, "Needs you" - each row short that day in red, with
  "Add someone" as the view's one main button, and each change that day in amber (absent, sick,
  leave, a cover, a swap). Then the stations in the paper's order, their rows with times, each name
  with its break; an absent person in amber with their cover named. Then Day off, Leave and the four
  totals. From Saturday until next week is filled, a "Set up next week" line at the top.
- **Person sheet** (tap a name): big buttons - On duty, Day off, Absent, Sick, Leave, Covering
  someone, Swap days with... - an optional reason (Leave's stays required), Save, and "Changed by
  <name>, <time>". Absent asks "Who covers them?" and one Save records both. "Swap days with..." takes
  the other person and the other day; one Save trades the two people's entries on both days.
- **Week view and print:** short break times on the grid ("1-2"); small type is fine; landscape on
  the chosen paper, colors printed, the margins left free for his notes and sticky notes; a footer
  "Prepared by <name> - <date and time>"; no signature lines or blank boxes.
- **People tab:** covers listed free first, a day off last; "All" groups everyone by main job in the
  paper's order. The month's Absent, Leave and Sick counts show only to whoever edits that
  restaurant's roster, and management; everyone who can see the roster sees names, jobs and day offs.
- **Next week:** four steps in his order - Start the week, Day offs (amber "check them" until he opens
  them), Leave, Fill (the main button). After Fill: the places filled, each row still short in red
  (opening that day with "Add someone"), the covers Fill placed in amber, "See the week", and a quiet
  "Undo Fill".
- **Words:** Day off, Absent, Sick, Leave and Covering are each restaurant's: whoever edits its roster
  can rename them (planned step roster-words, after roster-fill); until then the defaults show.

## Why

Supervisors check the roster between other work: the page opens on what to fix, shows the paper's
order under it, and turns the usual change (an absence with a swap) into one Save. The month counts
are personal, so they stay with the people who make the roster.

## Consequences

roster-week's, roster-day-status' and roster-fill's 2026-11-30 (ADR-130) blocks; roster-words is
planned. A dry run of Fill on the supervisor's real weeks comes before the roster steps build.

## Reopen only if

The supervisor's test shows a different order of work, or the printouts stop being used.

## Sources

Architect chat 2026-11-30, later (four mockups: Day view and person sheet, Week view, People tab,
next week and Fill; Naoki: "rec", "This is actually great, since its usually a swap", "recs for
all").

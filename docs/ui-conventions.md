# UI conventions

**Seed, not the full doc.** Written 2026-09-27 to settle the daily-audit-mobile
questions from issue #11 so that step is no longer Class B on them (see
`docs/decision-authority.md` -> "UI work is Class B by default - with one escape";
anything this file settles is out of Class B). The broader token set and the
card/list patterns get written once the new pages (login, roles admin, PO-request,
acknowledgment, sides) are known. Add to it; don't wait for it to be complete.

## Breakpoints

- **Phone vs desktop cutover: 768px.** This is the first `@media` in
  `public/style.css`. Below it, a page may show phone-specific views; at/above it,
  the page keeps its desktop layout. Working value - revisit if a real device
  proves it wrong, but keep one number across pages.

## Navigation

- **Below 768px the shared top nav must not widen the page.** It stays a single
  non-wrapping row contained to the viewport (`overflow-x: auto`), so the page body
  never scrolls sideways - only the nav strip scrolls. (Issue #13: 11 flex links
  with no wrap made every page ~866px wide at a 390px viewport.)
- **Any row of tabs follows the same rule** (ADR-077): one non-wrapping row that scrolls
  sideways itself; the page body never does.
- **`#command-panel-toggle` stays `position: fixed` bottom-right.** It only appeared
  to overflow because the nav widened the page; a contained nav fixes it with no JS
  change.
- **A fuller mobile nav** (grouping or a collapse/menu) is deferred until the new
  pages (login, roles admin, PO-request, acknowledgment, sides) land and the
  top-level set is known. (Decided 2026-11-22: the shell below.)

## The shell (2026-11-22, ADR-111, step ui-shell)

- **One list, one script.** public/shell.js holds the menu's groups and builds the top bar and the
  menu into every page's empty `<nav>`; a new page adds one line there, never its own links.
- **Top bar:** the logo and the app's name (Home) on the left; the person's name (Log out) or a big
  Log in on the right; below 768px a Menu button.
- **Menu:** four groups - Kitchen, Commissary, Management, Admin. Below 768px it opens as a
  full-width list over the page; at 768px and wider the groups wrap inside their own bar. The
  no-sideways-scroll rules above still hold.
- **Everyone sees every link** until login-tonight; hiding by role then follows the switches.
- **Home:** big buttons from the same list; the top slot is login-tonight's.

## Widths (2026-11-22, ADR-111)

- Narrow (700px): the login page and Home. Wide (1200px, `.page-wide`): every other page.
- No page sets its own body width.

## Staff-friendly pages (2026-11-23, ADR-115)

Before a staff test, every page it uses gets this pass; Naoki checks it on the laptop at phone width,
used as that staff member would.

- **Few words.** A label, not a sentence. Help text only where a mistake costs something.
- **The order of the work.** Top to bottom in the order the person does it (Naoki's flow), one main
  action per part of the screen.
- **Colors that guide,** the same on every page (ADR-128, the Look section's meanings): the next
  thing to do = the accent, on the one main action of each part of the screen; done = green; needs
  attention = amber; short or error = red. Later pages reuse them; no new colors.
- **Room.** Space between parts; tap targets at least 48px high.
- Assume someone who has never seen the app and reads little.

## Daily audit (and any Review/Enter sheet)

- **Two views over one fetch.** Review (read the state) and Enter (type counts)
  render from the same data with no second fetch and no new save contract.
- **View on open:** remember the last-used view per device (`localStorage`).
  First-ever load defaults to **Review**, because it shows the blocked "needs month
  opening" state and the carry tags an auditor needs to see before entering.
- **One accented input.** In Review, ending-actual is the only accented input and
  variance the only colored chip; everything else is muted/display.
- **Remarks lives in Review only,** un-accented, and is absent from Enter (Enter is
  one count input per row). The remarks value is always posted on save from either
  view, so switching views never blanks it.
- **Desktop keeps its table.** Above the breakpoint there is no Review/Enter toggle;
  the phone views and the toggle exist below the breakpoint only.

## Look (2026-10-19, from the 2026-09-28 Dashboard + Landing mockup)

- **Character:** a precise digital ledger - ruled lines, tabular numerals, calm surfaces. Color
  only points at what needs action.
- **Light tokens:** --paper #FBFAF7 (page), --card #FFFFFF, --ink #232019, --ink2 #6B655B,
  --ink3 #9A9488, --line #E9E5DC, --line2 #D8D3C7, --accent #1B5A72, --accent-ink #0E3D4E,
  --accent-tint #E2EDF1, --danger #A8321E / --danger-tint #F6E4DF, --ok #2C6E49 /
  --ok-tint #E2EFE7, --warn #B26B12 / --warn-tint #F6EAD6.
- **Dark tokens (ADR-140, 2026-12-05):** the pages follow the device's own dark setting, screen
  only (printing stays light). --paper #161411, --card #211E1A, --ink #EEE9DF, --ink2 #B8B1A4,
  --ink3 #948C7F, --line #36312A, --line2 #57503F, --accent #6DB3CE, --accent-ink #A9D6E6,
  --accent-tint #1A3540, --danger #FF9A82 / #45201A, --ok #86D1A3 / #173423, --warn #E8A851 /
  --warn-ink #F2BD6E / #3D2B10. Every text pair keeps 4.5:1 (the 10-19 draft's ink3 was 3.1:1).
  A page draws no fixed colors outside print: tokens only, so both modes follow.
- **Type:** Archivo 400-700 (Google Fonts) with a system-ui fallback; tabular figures for every
  number; no all-caps labels; no monospace as decoration.
- **Shape:** cards 12px radius with a 1px --line border; inputs and buttons 7-8px; pills 20px.
- **Color meaning:** red = short / error; amber = surplus (over) / running low / blocked /
  estimate / needs review; green = ok. Actions that already happened (history pills) are neutral
  ink, not a status. Computed cells look different from input cells. The accent is never a
  status color, and there is one accent action per view. (Decided 2026-10-25, issue #44.)
- **Money:** peso sign with thousands separators, no decimals on dashboards.

## Tables

- **Wide tables scroll, they don't reflow.** A table too wide for the phone (the yield log,
  and any dense grid that isn't the daily-audit sheet) sits in a horizontal-scroll container
  (overflow-x:auto) below 768px so the page body never scrolls sideways. Do not card-ify it -
  the Review/Enter card treatment is the daily-audit sheet's only.
- **No browser pop-ups (ADR-093).** Never alert, confirm or prompt. Saves and errors show as a
  message line in the page; a delete asks "Are you sure?" with Yes / No in the page. (A pop-up
  also stops Claude in Chrome until someone clicks it.)

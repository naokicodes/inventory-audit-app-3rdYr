---
paths:
  - "public/**"
---

# public - the pages

Plain HTML, CSS and JavaScript, no framework. The server serves this whole folder to every phone, so
this guide lives in `.claude/rules/` and not in `public/`.

**Most of a page's code is inside its `.html` file.** Search `*.html` as well as `*.js`.

| Page | Open it for |
|---|---|
| `index.html` | Home: big buttons from the menu's list |
| `login.html` | Log in |
| `daily-audit.html` | **Landing**: the nightly counts, Review and Enter, portions, recounts |
| `kitchen-sales.html` | Loyverse sales by dish, read-only |
| `allocations.html` | In-house, wastage, other, conversions |
| `stock-receipts.html` | Deliveries |
| `commissary.html` | Commissary audit, yield log, adjustments |
| `commissary-shipments.html` | Shipments from the commissary |
| `terminal.html` | Shipments, the counter screen |
| `roster.html` | The week, Fill, tonight's picks. Largest page |
| `staff.html` | People, stations, shift rows |
| `suppliers.html`, `po.html` | Suppliers; the day's Order |
| `purchases.html` | The purchaser's run, and checking the day's runs |
| `dashboard.html` | Stock across sites |
| `settings.html`, `roles.html`, `history.html`, `sales.html` | Admin: setup, roles, the log, Typed sales |
| `photo-import.html` | Admin: paste the landing photos' numbers, check them, import |

| Shared file | What it does |
|---|---|
| `style.css`, `fonts/` | The look: colours as tokens, light and dark; the app's own font |
| `manifest.webmanifest`, `icons/` | Add to Home screen |
| `shell.js` | The top bar on every page, and the one menu list (the login page shows no menu) |
| `month-opening.js` | The month opening panel on Landing and Commissary |
| `draft-store.js` | Keeps unsaved counts through a refresh |
| `roster-gc.js` | The roster as text for the group chat |
| `command-panel.js`, `commands/*` | The floating command panel and its commands |

## Rules here

- Read `docs/ui-conventions.md` before changing how a page looks.
- Colours come from the tokens in `style.css`, never a fixed colour outside print. The phone cutover
  is 768px, and a page never scrolls sideways.
- A new page copies another page's head lines and its empty `<nav></nav>` with `shell.js` right after
  it, adds one line to the list in `shell.js`, and updates the counts in `server/uiShell.test.js`.
- The daily entry pages stay simple: no maths, no recipe or admin words (rule 10).
- Fonts and scripts are served from here, never from the internet.
- A PR that touches `public/` needs the checks in `docs/click-through.md`.

## Never

- Use `alert`, `confirm` or `prompt` (ADR-093). Messages and "Are you sure?" go in the page.
- Trust a check made only in the page. The route decides who may do what.

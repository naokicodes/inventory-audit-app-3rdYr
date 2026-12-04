# Click-through checks for `public/` steps

Any step that touches `public/` needs a click-through before merge (ADR-002, `/naoki-qs` merge
policy).

Since 2026-11-02 (ADR-039) it has two halves: Claude checks the logic, a person checks the looks.
Since 2026-11-23 (ADR-118) the click-checker subagent (`.claude/agents/click-checker.md`, Sonnet)
walks the "Claude checks" half and returns one PASS or FAIL line per check; the build acts on them.
Since 2026-12-03 (ADR-135) Claude checks the looks too, and a person's phone look comes once,
before a beta tag that goes to a staff test.

1. **Claude checks (logic).** Claude in Chrome opens the PR's preview (the link in the "Preview of
   PR #n is up" comment; label the PR `preview` to get one) at 390px wide (a same-origin iframe
   works well) and at desktop width. It logs in as the test accounts the step names and walks the
   step's "Claude checks" list (or its whole "Click-through" line when the spec has one list),
   plus its Edge states.
2. **Looks pass (ADR-135).** The click-checker takes one screenshot per page the step touches, at
   390px and at desktop width, and judges it against ADR-115 (few words, work order, the four
   colours, room) and these lines: no sideways scroll; nothing cut off or overlapping; buttons big
   enough for a thumb (about 44px); number boxes take the keypad the spec names; no console errors.
   One `LOOKS PASS` or `LOOKS FAIL` line per page.
   **The rehearsal (a person).** Before a beta tag that goes to a staff test, Naoki or a tester walks
   the staff's real day on a real phone, on the restaurant or home Wi-Fi, on the pages the test
   uses: thumb reach, the phone's own keypad, scrolling, speed, reading in kitchen light, Add to
   Home screen, the words, and whether the flow fits the real work.
   The screenshots for the mockup compare are Claude's, not the person's (ADR-138):
   `npm run shots:roster` saves each page and state at 390px and desktop to
   `AuditApp-Assets\exports\screens\` (outside the repo), next to the mockups exported as PNGs in
   `AuditApp-Assets\mockups\`; a Cowork chat compares them and sorts each difference into fix
   before the tag or after the staff test (ADR-137).
3. **Record it.** Put the commit hash that was checked, the date, and what was checked in the PR
   (a comment or the description). A later commit on the branch needs a new check.

Blind-count steps add one check: as a counter, the numbers must not appear in View Source or the
network response, not only on screen.

## Writing the list in a spec

A public step's spec splits its click-through into **Claude checks:** (what saves, what shows,
what is hidden, what is refused, what survives a refresh, and which test account to log in as)
and **You check:** (looks; since ADR-135 the click-checker's looks pass covers them, and the list
feeds the rehearsal before the staff test). A step that adds a role, a switch or an access rule
also adds the test account that shows it.

## The prompt for Claude in Chrome

```
Click-through for PR #<n> (Step <step name>). Open <preview link> in a same-origin iframe at
390px wide, then at desktop width. The data is reseeded sample data; the test accounts are on
the login page (their names start with "Test"). Follow the "Claude checks" list in
docs/session-status.md -> "Step <step name>" (or its whole "Click-through" line), plus its Edge
states. For each check give: what you did, as which account, what you expected, what happened.
Check the network responses as well as the screen. Report only; change nothing. End with one
line to paste as a PR comment:
Click-through: <head commit shown on the PR> - <passed | N problems> - <one-line summary>
```

## Test accounts

Made by `npm run seed:test` (step test-accounts), never on `beta.db` or `inventory.db` (the
script refuses both). Previews get them after every reseed. On a laptop, use a throwaway database
such as `server/db/dev.db`: point DB_PATH at it, run `npm run reseed`, then `npm run seed:test`,
then start the app on it. Real people reach the restaurant PC only through the people workbook
(import-identity).

**The roster seed (ADR-138):** with that server running, `npm run seed:roster -- --url
http://localhost:<port>` adds a made-up restaurant roster to RA through the app itself, as Test
Supervisor RA: five stations with their rows and minimums, 30 people, covers (one "both"), a past
week, and next week with day offs, leave, sick leave, a day note, Fill, a short row in red, Fill's
covers in amber, and an absent with a cover. Every roster looks pass and ui-checks use it; a state a
step needs that it lacks is added to `scripts/seed-roster-demo.js`, not to a script outside the
repo. It refuses port 3000 and a site that already has stations.

**Test Admin's password (ADR-134):** in the same shell that starts the server, set ADMIN_PASSWORD
to a throwaway word you make up (`$env:ADMIN_PASSWORD = "<word>"` in PowerShell), and give the word
to the click-checker with the accounts; Test Admin logs in with it. The shell's value wins over
`.env`. Never write the word in the repo, a PR, an issue or a comment.

| Account | Role | Sites | Shows |
|---|---|---|---|
| Test Admin | admin | (bypass) | Settings, every site |
| Test Management | management | (bypass) | the read-only view |
| Test Head Chef RA / FC | head-chef | RA / FC | expected and variance, recount orders |
| Test Counter RA / FC | checker | RA / FC | the blind count |
| Test Commi | checker | COM-A | the commissary (never blind) |
| Test Floater | checker | RA, FC | two sites |
| Test No Sites | checker | none | the site refusal |
| Test Supervisor RA | supervisor | RA | the Staff and Roster pages' buttons (manage_staff, roster_all at RA only) |

## Beta smoke list

Before tagging a new `beta-N`, a Claude Code session (Sonnet, Medium) runs this in Claude in
Chrome - never an architect chat (ADR-135); once step ui-checks is built, `npm run ui` runs it -
on the commit to be tagged, on a throwaway database with the test accounts. Skip a line whose step
is not merged yet.

On a freshly reseeded database, open the month first (as Test Admin) before line 1. For line 5,
start the server with the three Loyverse tokens set empty (`LOYVERSE_SILINGAN_TOKEN=`,
`LOYVERSE_LIKOD_TOKEN=`, `LOYVERSE_FC_TOKEN=`).

1. Test Counter RA, Daily Audit, RA, today: enter an ending and a remark, Save Day, refresh. The
   values stay. Beginning, new stock, sales, expected and variance never show, on screen or in
   the network response.
2. Type a count without saving and refresh: "Restored N unsaved entries" shows; Discard brings
   back the saved values.
3. Test Head Chef RA, same day: expected and variance show. Order a recount of one item for Test
   Counter RA; as Test Counter RA, the recount shows and saves.
4. Test Commi: enter a yield, then a shipment to RA. RA's Stock Receipts shows the shipment for
   that date.
5. Kitchen Sales: the date bar moves between days. With no Loyverse tokens an account shows "-",
   never 0.
6. Site access (after site-filter and site-filter-ii): Test Floater sees RA and FC in the picker,
   Test Counter RA only RA; Test No Sites is refused on a site page.
7. Settings (after settings-guard and cost-guard): Test Counter RA sees every Settings box greyed
   out; a direct save is refused with "Only an admin can change settings"; Test Admin saves.
8. Logged out (until write-permission): a counting page still works and stays blind.
9. Login (after sign-the-cookie): Test Admin is asked for the admin password and a wrong one is
   refused; Test Counter RA logs in on one tap; a typed `user_id=1` cookie reads as logged out.
10. Two tabs (after stale-saves): Test Counter RA saves an item; Test Head Chef RA's tab, loaded
    before that, saves a different item; after a reload the first item keeps the counter's number.
11. Kitchen Sales, FC side (after landing-sales): FC's landing lines in portions; Bagnet opens to its
    items and "Also taken"; both Pizza tables show.
12. Roles (after roles-guard): the admin role shows no Deactivate; a new role named "super admin" is
    refused with its message.
13. A bad number (after save-safety): a count of "1,5" is refused naming the item, and nothing else
    in that Save is saved.
14. Costs (after cost-guard): as Test Counter RA, Settings shows no cost, budget or rice price, and
    History shows no cost field.

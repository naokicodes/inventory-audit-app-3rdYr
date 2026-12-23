# ADR-147 The numbers read from the landing photos go into the app by an admin paste import; a person's number always stays

- Status: Accepted 2026-12-14; the format and rules confirmed by Naoki 2026-12-24; superseded in part by
  ADR-148 (the lines come from our workbook's Import tab and import through a Drive folder) and
  detailed by ADR-149 (point 4, portions out)
- Decided by: Naoki (a paste import, a person's number stays, END + NEW + in-house and allocations,
  before purchaser-run; point 4's choice at 12:04); the format and the rules by Cowork, for Naoki
  to confirm or change in the next architecture chat.
- Supersedes: none

## Context
The landings write their counts on paper and post photos of the sheets in the group chats. Cowork
reads those photos into our own Google Sheets to check the shortages: one for the bars, one for the
landings (BEG, New, POS, In-house, END per item and day). The Sheets are ours and stay off the repo.
The same numbers belong in the app, on the restaurant PC, but typing a week of them by hand is
slow, the staff pages are not always used, and Claude never types into the live app (ADR-146
point 5). On 2026-12-14 Naoki asked how our findings get into the app: efficiency when it is us
working, simplicity when staff use it. At 11:19 he took the recommendations and added that in-house
and allocations are included.

## Decision
1. **An admin page, Photo import, takes lines pasted from our Landing Sheet,** shows what each line
   would do, by restaurant and day, and writes them on one Import press. Claude prepares the lines
   in the Sheet; a person checks the preview and presses Import. The app stores the photo's link as
   a reference and never reads the photo (rule 13). Staff pages do not change.
2. **A person's number always stays.** The import writes a value only where nothing is stored,
   where its own earlier import is stored, or (a dish's NEW) where Sync batch stock guessed it.
   Every other difference is listed with both numbers, to be checked against the photo, never
   written.
3. **What it imports:** END (a meat's or a dish's ending count), NEW (a dish's prepped; a meat's
   receipt), and in-house and allocations for meats (OUT with an adjustment type; MOVE from one item
   into another as the conversion's two linked rows). POS is never imported (Loyverse and Kitchen
   Sales are the sales); the bar counts stay in the bar Sheet.
4. **A dish's in-house (Silingan's portions out) gets its own list (Naoki, 12:04, option 1):** the
   portion audit is BEG + prepped - sold against the count, with no adjustments, so a new
   portions-out list per dish and day is taken off the expected END, and the import writes it
   (step portion-out, a new table, specced in the next architecture chat). Turning a dish's out
   into meat adjustments through the recipe (it leaves the portion audit short) and not importing
   them (only a note in the remark) were the other options. Until portion-out is built, the preview
   lists a dish's OUT and MOVE as waiting.
5. **No table for the import itself.** Every data row it writes (ending_actual,
   portion_ending_actual, prepped, stock_receipts, adjustments) carries created_by `IMPORT:photo` and
   the importer's user id, as Sync batch stock marks its rows `SYSTEM:sync-batch-stock`; an imported
   END's history row in count_entries has entry_type `IMPORT`, with the importer as its user. That
   mark is how a later paste knows its own rows from a person's.
6. **A new switch, import_photos,** with no default set: admins have it through admin, and an admin
   can give it to others on the Roles page.
7. **Built before purchaser-run** (Naoki). It changes no schema, so the one-table-at-a-time order is
   unaffected.

## Why
One paste a week replaces typing hundreds of numbers on the restaurant PC, and the preview is the
person's check (ADR-146 point 5). Never overwriting a person keeps the counts the restaurant trusts,
and the Differences list is the useful finding: where the paper and the app disagree. Marking rows
instead of adding a table keeps the step small and reuses the stamp the app already has.

## Consequences
- Our Landing Sheet gains an Import tab that writes the lines with the app's item names (Cowork's
  side, off the repo). A name the app does not know is listed, never guessed.
- The Landing's count history says when a count came from a photo and who imported it.
- An imported END is changed on the Landing like any count; an imported OUT or NEW by pasting the
  right number (0 clears the import's own row). When a person enters the same receipt, adjustment
  type or conversion after an import, the import's own row steps aside on the next Import (shown
  as "Steps aside" in the preview), so a day is never counted twice.
- Three write-path allowlist entries (photo_path on ending_actual, portion_ending_actual and
  stock_receipts) leave, as a write path now exists.

## Reopen only if
The staff enter every day in the app (then the import is only for missed days), an import
overwrites a person's number, or portion-out's spec changes what a dish's OUT line means.

## Sources
Cowork 2026-12-14 11:07 (Naoki: "So how are we gonna import data from our findings? Prioritize
efficiency when its us working, and simplicity when staff uses it. we won't always use the staff
pages.") and 11:19 ("RECS. but on the in-house... allocations should be included..."), 12:04 (point 4:
"I'll follow your rec."); ADR-146;
rules-for-claude-code.md rule 13; step stale-saves (ADR-104); Sync batch stock
(server/routes/commands.js).

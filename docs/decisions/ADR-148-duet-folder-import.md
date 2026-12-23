# ADR-148 The photo lines reach the app through a Drive folder and import by themselves; backups go to a second private folder beside it

- Status: Accepted 2026-12-24
- Decided by: Naoki (Duet does the import, 05:15; the folder way and its options, "yes, recs",
  05:22; the backup folder private to him, "Recs", 05:19)
- Supersedes: ADR-147 in part (point 1: who prepares the lines and who presses Import; "our Landing
  Sheet" as the source); ADR-146 point 5 in part (photo readings reach the app without a person
  checking each one, as below); ADR-105 in part (the copy folder is private to Naoki, not shared
  with the management)

## Context
ADR-147 had Claude prepare the lines in our Landing Sheet and a person check the preview and press
Import. Since 2026-12-19 the photos are read every day by Claude Duet into our own workbook (the
Hub), not by an architecture chat into the Landing Sheet, and each line there is marked sure or
unsure; an unsure line becomes checked when Naoki answers it (the workbook's own rules). On
2026-12-24 Naoki asked for Duet to do the import, checking only Duet's unsure lines himself. Duet's
runs cannot reach the restaurant PC, and the app answers only inside the restaurant's network and
Tailscale (ADR-070, ADR-103). The restaurant PC already has Google Drive for desktop, signed in to
the account that owns the workbook (2026-12-12).

## Decision
1. **The lines come from the Hub's Import tab** (Cowork's and Duet's side, off the repo). Only
   lines marked sure or checked go in; an unsure line waits until Naoki has answered it.
2. **A script in the Hub writes those lines every hour as one file** in a private Drive folder
   (the app's import folder). Drive for desktop copies it onto the restaurant PC; the folder is set
   to be kept offline, so the app never waits on the internet.
3. **The app checks that folder at start and every 30 minutes,** and imports a file that is new or
   changed with ADR-147's rules unchanged: a person's number always stays, the import's own rows
   are Same or Changed, the differences are listed. Nothing reaches into the PC: the PC fetches.
4. **The first file is imported by a person** (Photo import -> "Import the folder's file"), as a
   rehearsal; after that the folder import runs by itself (a setting turns it on). The paste stays
   as the fallback and the page shows each folder run's result.
5. **Who it was:** a folder import writes the same marks as a paste (created_by `IMPORT:photo`)
   with no user id, and its count history names a system actor, "Duet (photo import)", as Sync
   batch stock does. No login and no new permission; the automatic import is turned on by one
   `.env` setting, `PHOTO_IMPORT_AUTO`.
6. **The file proves where it came from, and when:** its last line carries the line count, the time
   the workbook script made it, and an HMAC-SHA256 of everything above plus that time, made with a key
   kept only in the workbook script's properties and the restaurant PC's `.env` (`PHOTO_IMPORT_KEY`).
   A file whose signature does not match the PC's key is refused, and so is a file older than the
   newest one already imported (an old file put back cannot undo newer numbers); nothing is written. So someone who can only edit the Drive folder (a wrong share, a synced copy
   elsewhere) cannot put numbers into the app. Someone with the restaurant PC's own login could
   already open its database, so the boundary is that login and Naoki's Google account. A bad file
   that passes still never overwrites a person's number, and every row it writes is marked.
7. **Backups:** ADR-105's "copy backups to" folder is a second folder beside the import folder,
   private to Naoki (the backups hold staff logins and the roster), set on the restaurant PC at the
   next deploy. The live database never sits in a synced folder.

## Why
Naoki does not want to copy and paste a week of lines; Duet already checks the readings and asks
him about the unsure ones. A file the PC fetches needs no door into the restaurant's network and
no AI typing into the live app. A misread digit marked sure can still come in, but a staff number
always wins, every imported row is marked and can be withdrawn, and paper stays the record of
truth during Beta (ADR-007).

## Consequences
- Step photo-import builds the paste as specced; step photo-import-folder adds the folder after it.
- The Hub script is Cowork's (pasted by Naoki, like the sales script); the folder names live in our
  own decisions list, off the repo.
- The restaurant PC's `.env` gains the import folder's path, the signing key and the automatic
  switch (and the backup copy folder, ADR-105); the workbook script holds the same key.

## Reopen only if
A sure line imports a wrong number that a person then has to fix more than once a week, Drive for
desktop stops syncing on the restaurant PC, or the app moves to online hosting.

## Sources
Cowork 2026-12-24 05:06-05:22 (Naoki: "Nah, duet for this one, I can check unsure reports from
him"; "cache things on the physical drive, but keep permanent files on the gdrive?"; "Hmm, yes,
recs."); ADR-007, ADR-070, ADR-105, ADR-146, ADR-147.

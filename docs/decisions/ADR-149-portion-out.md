# ADR-149 A dish's portions out: written by the import, shown to staff, never added to the dish they went into; their meat is counted once

- Status: Accepted 2026-12-24
- Decided by: Naoki (P1, P2, P3 and M1 "rec", 05:28 and 05:37; the carpenter's and "c/o" lines as
  In-House, 05:28)
- Supersedes: none; details ADR-147 point 4 (option 1, a new list per dish and day)

## Context
ADR-147 point 4 gave a batch-prepped dish's portions out their own list, taken off the portion
audit's expected END. The landing photos (2026-12-13 to 12-22, draft readings) show them rarely,
about six lines in ten nights at Silingan for the app's batch-prepped dishes, written in two places:
meals in the IN-HOUSE column ("lunch staff", a carpenter's lunch, "c/o" a name), and a dish going
into another dish in REMARKS ("4 allocated to kare2x"). Naoki: the dish it goes into already counts
those portions in its own NEW; grams matter only at prepping and the commissary. The app works out
meat use from dishes (prepped for batch-prepped, sold for direct), so a portion that went into
another dish had its meat counted twice.

## Decision
1. **The import writes portions out; staff only see them for now.** The Landing's dish row shows an
   Out number and its lines (number, reason, note, who); no one types them on the Landing yet. Staff
   entry is its own later step, when the Landing is used every day in the app (ADR-147's reopen line).
2. **The portion audit:** expected END = BEG + prepped - sold - out.
3. **Reasons** are the existing adjustment types that need no locations and no conversion target
   (Staff Meal / In-House, Wastage, Spoilage, Damaged, Other / Uncategorized; admin-managed), plus **into another
   item**: an active dish or meat of the same restaurant, or a typed name for something the app
   does not have. A carpenter's lunch and "c/o" lines are Staff Meal / In-House with the words in
   the note, until Naoki learns what "c/o" means.
4. **Into never adds:** the dish or meat it went into is not given the portions (its own NEW already
   has them, so nothing is counted twice).
5. **Their meat is counted once:** when an out goes into a dish the app has, that dish's meat use
   for the day leaves out those portions (the moved number times its own recipe amount), so the
   meat is used once, at the dish it was made as. A typed name changes nothing.
6. **One new table, portion_outs,** marked like every imported row (created_by, created_by_user_id).

## Why
A short list per dish keeps the portion audit honest without staff work; recording only where a
portion went avoids double counts in portions, and taking it off the receiving dish's meat use
avoids the double count in meat that would make forequarter's yield look better than it is.

## Consequences
- Step portion-out: schema.sql, auditEngine.js (computeDishAudit and getUsage), photoImport.js
  (a dish's OUT and MOVE stop waiting), dailyAudit.js and daily-audit.html (the Out column and its
  lines, the page's own recalculation), tests.
- data-model.md gains portion_outs when the step closes (Cowork).

## Reopen only if
Staff start entering counts on the Landing every day, a dish's NEW turns out not to include the
portions moved into it, or a reason is needed that the adjustment types cannot hold.

## Sources
Cowork 2026-12-24 05:23-05:37; the workbook's Lines tab, Silingan landing, 2026-12-13 to 12-22
(draft readings, off the repo); ADR-147; auditEngine.js getUsage and computeDishAudit.

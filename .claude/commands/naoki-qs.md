---
description: Team quick start — take ONE piece of queue work as far as the runner may (build or finish a PR, independent check, gates; Naoki's runs also merge and close). Optional target - /naoki-qs 35 (a PR or issue number) or /naoki-qs warn-ink (a step id). Run it again after /clear for the next one.
---

Take one piece of queue work as far as you are allowed, then stop. One piece per
run: the next run starts in a fresh conversation, because a long conversation is
how spec details get lost mid-build. Naoki and Marble may both run this, even at
the same time; the claim in section 3 keeps them off the same step.

## 0. Fresh context

Apply `.claude/commands/start.md` section 0 exactly. If this conversation already
holds a previous step's work, stop and say: "Run `/clear`, then `/naoki-qs`
again."

## 1. What Naoki authorized (2026-10-21)

For this command only, two rules are replaced by the gates in sections 5 to 7:
`docs/engineer-role.md`'s "never merge your own pull request" and `/review`'s
"wait for the architect's answer before merging". **Only Naoki's runs merge**:
check `gh api user --jq .login`. If it is not `naokicodes`, you are a builder
run: you go up to "ready to merge" and stop (section 7). Every other rule in
`docs/rules-for-claude-code.md`, `docs/engineer-role.md`, `/start` and
`/continue` still applies in full (for the rules file: read that file's Digest;
grep a rule's own section when the step touches it), including Class B stops, never `git add .`,
never force-push, and never resolving a conflict in `server/db/migrate.js` or
`server/db/schema.sql` yourself.

## 2. Ground yourself

Follow `start.md` sections 1 and 2 (current `main`, baseline). If `npm run
verify` is not green on `main`, stop: nothing gets built on a broken `main`.

## 3. Pick the work

Draft PRs are claims. Never pick up, review or merge someone else's draft
(the one exception is a takeover Naoki asks for, in 3T).

### 3T. A target the person named (`$ARGUMENTS` is not empty)

The person chose the work, so skip the automatic order below (and any "Order
this week" note). Read the first word of `$ARGUMENTS`:

- **A number:** try `gh pr view <n>`; if there is no such PR, try
  `gh issue view <n>`.
  - **A PR.** Merged or closed: stop and say so. Its step has an open
    `needs-architect` issue: stop and name the issue ("waiting on a decision").
    Someone else's **draft**: stop and say whose claim it is, unless the second
    word is `takeover` (below). Otherwise treat it exactly as the automatic
    order would: your own draft -> 3.0; sent back -> 3b; waiting or "Ready to
    merge" -> 3a.
  - **An issue.** An open `needs-architect` issue: stop ("this is a decision for
    an architect chat"). A closed `needs-architect` issue: work on the PR it
    links, as above. An issue naming a step ("Step <id>"): treat it as that step
    id. Anything else: stop ("not queue work").
- **A step id** (`warn-ink`, or its queue number like `3z`): if an open PR's
  title has `(<step-id>)`, work on that PR as above. Otherwise check it with
  `start.md` section 3: runnable -> claim and build it as in 3c; blocked or not
  specced -> stop and say what it waits for. Never build a step that is not
  runnable just because it was named.

**Takeover** (`/naoki-qs <PR> takeover`, Naoki's runs only): for a teammate's
draft or parked PR when they are away. Stop instead if the login is not
`naokicodes`, or if the branch's newest commit is less than 2 hours old (they
may still be working). Otherwise comment on the PR
`Taken over by naokicodes on <yyyy-mm-dd> (owner away).`, check out its branch,
and continue from section 4 or 5 on that same branch. Never force-push; if a
push is rejected, someone else pushed: stop.

### The automatic order (no target)

Before choosing, list every candidate you looked at with a one-line reason for
skipping it ("#35 - someone else's draft", "#43 - waiting on issue #44"). The
report repeats this list, so a skipped claim is always visible.

00. **Cowork's answers first (ADR-139), Naoki's runs only.** Every open PR whose branch starts
   with `cowork/`: if it was opened by `naokicodes` from this repo itself (`gh pr view <n> --json
   author,isCrossRepository`; never a fork or another author) and its files are all under `docs/` (`gh pr view <n> --json files`) and CI is
   green, `gh pr merge <n> --merge --admin`, then `git pull --ff-only`. Anything else in such a PR
   (a file outside `docs/`, red CI): leave it and name it in the report. These are decisions Cowork
   already made with Naoki; they are not reviewed again. After merging one: for each
   `Answers: to-cowork-<...>.md` line in its body whose note exists in
   `%USERPROFILE%\Desktop\Naoki\AuditApp-Assets\exports`, write `<note>.answered` beside it holding the PR
   link and the date (never over a newer marker), and name each marker written in the report.
   `Closes #<n>` is GitHub's job on merge. Then go on choosing as below.
0. **Your own unfinished claim**: `gh pr list --author @me --draft`. A run of
   yours stopped part-way. Resume it on its branch from section 4 (or section 5
   if the build is complete).
a. **An open, non-draft PR for a queue step that is waiting** (for review, or
   marked "Ready to merge" by a builder run). Oldest first. Go to section 5.
b. **A sent-back PR** (`start.md` section 2b). Fix it the way `/continue`
   describes for a sent-back PR, then go to section 5.
c. **The next runnable step**, chosen exactly by `start.md` section 3. (A step already on a `marble/` branch is finished on it; new branches are `naoki/`.) One
   addition: if `docs/dispatch-queue.md` has an "Order this week" note, take the
   runnable steps it names first, in its order. Then **claim it before building**:
   ```
   git checkout -b naoki/<short-description> origin/main
   git commit --allow-empty -m "chore(<step-id>): claim - building now"
   git push -u origin naoki/<short-description>
   gh pr create --draft --title "<type>(<step-id>): <short summary>" --body "Claimed, building now. Not ready for review."
   ```
   The title must contain `(<step-id>)` exactly, so `/start` and other runs see
   the step as in flight.
d. **Nothing left.** Stop and report in plain words (section 8): what is still
   in the queue, and what each one is waiting for.

Announce what you picked in one line (and, for the automatic order, the
skipped list), then keep going without a checkpoint.

## 4. Build (for 3c, or a resumed 3.0)

**Two subagents only (ADR-118).** The only subagents this command runs are section 5's
`pr-reviewer` and the `click-checker` that `/continue` runs for a step touching `public/`. Build
it yourself: do not hand searching or planning to Explore, Plan or general-purpose subagents, each
of which starts from scratch and re-reads the docs. Read the step's own section, never the whole
file, and always from `origin/main` (ADR-072; the branch's copy can be older than the newest decision
block): `git show origin/main:docs/session-status.md | awk '/^## Step <step-id> -/{f=1;print;next} /^## /{f=0} f'`. For "who
calls this", grep (`*.html` too). A step whose Touches has `server/db/schema.sql` also follows
`.claude/skills/schema-change/SKILL.md`: read it before you change the schema.

On the claimed branch, follow `start.md` sections 4 and 5, then `/continue` (the
`/step` procedure, phases 4 to 7), without pausing for `/continue`. At phase 7 do
not open a new PR: write the filled `.github/pull_request_template.md` to a file,
then `gh pr edit <n> --body-file <file>` and `gh pr ready <n>`. A Class B
question at any point ends the run: open the `needs-architect` issue as those
commands say, comment on the draft that it is parked, merge nothing, and report.

## 5. Independent check (this replaces a person reading the code)

**First, bring the PR up to date (ADR-072).** `git fetch origin`. If the branch is behind
`origin/main`, run `gh pr update-branch <n>` (a merge, never a rebase) and check the branch out
again; a conflict stops the run: report it, never resolve one unattended. Then read the step's spec
from `origin/main` (section 4's command). A decision block in it (`**Decisions <date>` or
`**Added <date>`) dated on or after the PR's newest commit that is not a merge means the PR lacks
those changes: build them on this branch as section 4 does, push, then review.

**Decisions stay on main (ADR-138).** If the PR's diff adds or changes a `**Decisions <date>` or
`**Added <date>` block in `docs/session-status.md`, or a file in `docs/decisions/`, do not review
it: those come to main by Cowork (a `cowork/` docs PR or a drop-in, ADR-139). Remove them from the branch
with a new commit (never an amend), write `%USERPROFILE%\Desktop\Naoki\AuditApp-Assets\exports\to-cowork-<date>-pr<n>.md` (if that path exists, add `-2`, `-3` until it is unused; never overwrite an earlier note)
with the block's text and the PR number, and stop with "Waiting on Cowork".

Run the review with the Agent tool, **subagent_type `pr-reviewer`**, giving it only the PR number.
Never another type: general-purpose and the rest run on this session's model and re-read the docs
(ADR-072). It must not see your build reasoning. Its reply is the review. If `pr-reviewer` is not
in your agent list, use subagent_type `general-purpose` with model `sonnet` and only this prompt:
"Follow `git show origin/main:.claude/agents/pr-reviewer.md` exactly (sections 1 to 5, or 1 and 6
for a re-check). PR <n>." and say in the report that the fallback ran.

All of these must hold:
- every mechanical check in the review is PASS;
- CI is green: `gh pr checks <n> --watch`;
- the review's domain-judgment list (its section 4) is empty, or every item on it
  is answered word for word by the step's spec. Anything that needs a human
  decision means **do not merge**: open a `needs-architect` issue and stop.

If a check fails, fix it on the same branch, push, and check again with a
**re-check**: give `pr-reviewer` the PR number, the commit it reviewed and its FAIL lines, so it
looks only at what changed since. A fresh first review only if the fix rewrote most of the PR. At
most two fix rounds. Still failing after two: leave the PR open, comment what is wrong in
plain words, and stop.

**Private words (ADR-150).** After the review, with the PR's branch checked out (`gh pr checkout <n>`):
`node scripts/scrub-diff.js`. It checks the lines this branch adds against a word list kept off this
public repo, and prints only where.
- `PRIVATE WORDS: PASS`: go on.
- `PRIVATE WORDS: FAIL <file>:<line>`: a fix round, like a reviewer FAIL. Open the named lines, remove
  or reword the private word (never repeat it in a commit message, a comment or the report), push,
  and run it again.
- `PRIVATE WORDS: SKIPPED (<reason>)`: nothing was checked. **Do not merge:** stop with "Put the word
  list back first." and the reason.

Run it again after every later push to the branch.

**cubic's findings (ADR-071, ADR-075).** cubic, the automatic GitHub reviewer, is optional: it does
not review every push and often reviews hours later, so never wait for it. Once CI is green, read
whatever it has posted on this PR so far (open findings, not outdated, any commit):
`gh api --paginate "repos/{owner}/{repo}/pulls/<n>/comments" --jq '.[] | select(.user.login | test("cubic")) | select(.position != null) | {path, line, body}'`,
plus its summary in `gh pr view <n> --comments`. If it has posted nothing, write "cubic: not
reviewed yet" in the comment below and go on; findings that arrive after the merge are listed by
`/naoki-qpr` (ADR-075). Sort each finding into exactly one:
- **Fix**: a real bug inside the step's spec and its Touches files, fixed without changing anything
  the spec describes. Fix it as a fix round (the two-round limit above counts it), then re-check.
- **Contradicts**: following it would break the spec, a decision block or an ADR (for example,
  "never remove memberships" against ADR-047). Do not act.
- **Not in this step**: anything else (new behavior, other files, a design call). Do not act and do
  not open an issue for it.
Then comment on the PR, before section 7:
`cubic on <short head hash>: fixed <n>. Contradicts: <finding> (<ADR or spec line>). Not in this step: <finding>.`
One short clause per finding, "none" where a group is empty. cubic is never a gate: an unsorted or
unfixed finding never blocks a merge by itself.

## 6. Looks check (only if the PR touches `public/`)

A green suite has let real screen bugs through before, so the looks are checked
before anything in `public/` merges - by Claude, not by a person (ADR-135; a
person's phone look comes once, at the rehearsal before a staff-test tag).
**Skip this section** if the PR already has a `Click-through:` comment naming its
current head commit (`gh pr view <n> --comments`); that check still counts.
1. On the PR's branch, start the server on a throwaway database with a throwaway
   ADMIN_PASSWORD set in that shell (`docs/click-through.md`, ADR-134), in the
   background, after `npm run reseed` and `npm run seed:test` on that database.
   **The same seed every time (ADR-138):** if the PR touches `roster.html` or
   `staff.html`, run `npm run seed:roster -- --url <address>` (30 made-up people,
   a past week, day offs, leave, an absent with a cover, a short row, Fill's
   covers with a "both" cover). Never a seed script outside the repo. If the step
   names a state the seed cannot show, add that state to
   `scripts/seed-roster-demo.js` in this PR (test data; the reviewer accepts it) -
   a state nobody saw is `Not checked`, never "enough was seen".
2. If Playwright is installed, run `npm run shots:roster -- --url <address> --out
   "%USERPROFILE%\Desktop\Naoki\AuditApp-Assets\exports\screens\pr-<n>"` (roster
   PRs). Any `CHECK` line is a `LOOKS FAIL`. Then run the Agent tool with
   `subagent_type` `click-checker` for its looks pass: the PR number, the address,
   the pages the step touches, the test accounts (with that word for Test Admin),
   "looks pass only", and the page's mockup pictures if
   `%USERPROFILE%\Desktop\Naoki\AuditApp-Assets\mockups\` has any for it.
   Browser: always Naoki's laptop Chrome, deviceId `5956b007-c6f4-48d0-8af5-bbe627dac1b3`; never
   `d49d05e0-477d-4d2c-bf7b-1b4e60310de0` (the restaurant PC, which runs scheduled tasks). The
   click-checker selects it itself; if the laptop is not connected it returns `Not checked`.
3. All `LOOKS PASS`: comment on the PR
   `Click-through: <short head commit hash> — Claude (click-checker), 390px and desktop — looks pass, <n> pages`,
   then stop the server. A `LOOKS FAIL` is a fix round (section 5 limits apply):
   fix, push, re-run section 5, then this check again. `Not checked` lines (Claude
   in Chrome not connected): do not merge; stop and tell Naoki in plain words.
   The click-checker's `Polish:` lines (a mockup difference in spacing only) go in
   the PR comment and never block.
4. Naoki clicks nothing here: section 8 tells him what was checked, in plain words.

## 7. Merge and close

**Builder run** (login is not `naokicodes`): comment on the PR
`Ready to merge: all gates passed on <short head commit hash>.` and stop. Do not
approve, merge or push to `main`. Report that Naoki's next `/naoki-qs` merges it
first.

**Naoki's run:**
1. `gh pr review <n> --approve`. If GitHub refuses because you cannot approve
   your own PR, skip it.
2. `gh pr merge <n> --merge`. If the only thing blocking it is the required
   review, use `gh pr merge <n> --merge --admin`. If that is refused too, stop and
   say the one click to make on GitHub.
3. Close the step exactly as `.claude/commands/review.md` section 6 does: the
   `**CLOSED ...**` line in `docs/dispatch-queue.md` and `docs/session-status.md`,
   commit those two paths only, push to `main`. Then `gh pr update-branch` for
   every other open PR that is `BEHIND`. Leave `DIRTY` ones alone.

## 8. Report in plain words

At most nine short lines, no jargon, no file names unless someone must act on one:
- **Merged** / **Ready for Naoki** / **Stopped:** what this does, in words a
  restaurant person would understand (PR #n), or why it stopped, in one sentence.
- **See it:** where to look in the app, or "nothing to see, it works behind the
  scenes".
- **You need to:** the one thing a person must do, if anything.
- **Private words:** PASS, or FAIL with the files and lines, or SKIPPED with the reason (section 5).
- **cubic:** only when something was left as Contradicts or Not in this step: how many, and "see
  the PR comment".
- **Skipped:** for the automatic order, each candidate passed over and why
  (one line each, at most three; "and N more" after that).
- **Next:** "`/clear`, then `/naoki-qs`" (or `/naoki-qs <n>` for a specific PR).

**A stop that waits on Cowork** (a `needs-architect` issue opened or found, "Waiting on Cowork", a
domain question): before the report, run
`node scripts/status-report.js --out "$env:USERPROFILE\Desktop\Naoki\AuditApp-Assets\exports\naoki-status-<yyyy-mm-dd-hhmm>.md"`
and copy that file to the clipboard (for a chat without a sandbox)
(`powershell -NoProfile -Command "Get-Content -Raw -Encoding UTF8 '<file>' | Set-Clipboard"`).
It carries the issue, the PR's left-out points and any to-cowork note in full (ADR-139), so the
report's **You need to:** line is "Open a fresh Cowork chat and say: answer #<n>" (or "notes" for a to-cowork note), never a summary
of the question.

Verify, don't assert: every gate above cites real command output, never a belief.

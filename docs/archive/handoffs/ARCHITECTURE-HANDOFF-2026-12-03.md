> **ARCHIVED 2026-12-04 - history, not current.** Kept word for word for the
> reasoning and the record of what changed, except one example's two staff names, replaced with
> made-up ones (the repo is public, ADR-009). Current state: `docs/session-status.md`. Current
> decisions: `docs/decisions/` (the item map in its README shows where each numbered decision
> went). Timeline: `docs/archive/handoffs/README.md`.
>
> **Changed after this file:**
> - 12-03: PR #119 roster-day-status merged (`e2a2711`) and closed in session-status (`d6ad374`);
>   `/naoki-qpr` and `/naoki-qs` read all cubic inline findings (`18f9048`).
> - 12-04: roster-fill checked against the code; its answers and ADR-137 by drop-in 2026-12-04-01,
>   which also archived this file. Replaced by the 2026-12-04 handoff.

# Architecture Handoff - 2026-12-03 (A0: #115-#117 merged; the parked three decided; roster-day-status built as PR #119; ADR-136)

**Lead, not source.** Written in Cowork from Naoki's pasted Code reports, not checked against git
(no clone, per USAGE-BUDGET). Session-status wins. Replaces `claude/ARCHITECTURE-HANDOFF-2026-12-02.md`
(archived in the repo, `50b0a13`). Everything in the 12-02 handoff not changed here (Still open,
Working notes, later queue) carries over.

## State (12-03 ~08:10)

- Merged: #115 cost-guard-ii; drop-in 2026-12-03-01 (ADR-135, `88dcf2d`); #116 roster-week; #117
  roster-views (#118 answered: 3 days stays in the week; People is remembered; "not set" only when
  nobody is placed that day). `50b0a13`: the 12-02 handoff archived to
  `docs/archive/handoffs/`, the three decisions below in session-status as roster-views follow-ups.
- Open: **PR #119 roster-day-status** (Opus build; 1,063 tests green, audit clean). Pre-build check
  in Code: spec matched the code, no schema change. Contains the three follow-ups and ADR-136.
  Not yet reviewed: `/clear` then `/naoki-qs 119` (Sonnet, Medium). Untested on paper: the 70% print
  floor (checked in code only). Staff-meal prefill from the head count read: not wired (parked).
- Code's banner lines on the 12-02 archive were written by Code, not checked by Cowork.

## Decided 12-03 (Cowork)

- **Print shrink:** fit-to-page shrinks to 70% at most; past that, a second page.
- **Switched-off row:** "<station> · <row>", greyed, "switched off" tag.
- **People tab, cross-site covers:** a "Covers" section below home staff; read-only (ADR-133).
- **ADR-136 (amends ADR-107):** a head chef may mark Absent, Sick and Leave (and pick the cover) for
  kitchen jobs at her own restaurant; refused if it touches a non-kitchen job (message names the
  job) or another restaurant. Floater and Swap days stay supervisor-only (Swap checks the
  supervisor switch on both people's restaurants).
- **Swaps in amber:** shown on both people's affected days ("Ana swapped with Ben"), read from the
  change history; no schema change. A swap later swapped back: both stay shown (they happened).

## Working notes (new)

- Code's end-of-build reports are hard for Naoki to answer alone: he pastes them into Cowork, which
  turns the questions into one AskUserQuestion card and hands back a paste for the same Code
  session. Suggested `CLAUDE.md` line (not confirmed added): questions as numbered options,
  recommendation first.
- `/naoki-qs` must start in a fresh conversation (`/clear` after a build).

## Queue (Naoki, in order)

1. `/clear`, `/naoki-qs 119` - Code, Sonnet, Medium.
2. roster-fill: pre-build check against the code, then build - Code, Opus, High.
3. Unchanged from 12-02: item 6 (ui-checks, smoke list in Code, Naoki's rehearsal, beta-5), then A9.

## Project files after this

Keep: this handoff, `claude/USAGE-BUDGET.md`, `architect-notes-PRIVATE.md`, the AREAS-PRIVATE-NOTES
files, the workbooks. Can be deleted (archived or replaced): the 12-02 handoff and
`claude/NEXT-CHAT-PROMPT-AFTER-2026-12-02.md`, and the older 11-16 to 11-30c handoffs and prompts.

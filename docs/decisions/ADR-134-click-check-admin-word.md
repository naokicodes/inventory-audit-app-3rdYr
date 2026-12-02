# ADR-134 A throwaway admin word for click-checks

- Status: Accepted 2026-12-02
- Decided by: Naoki
- Supersedes: none (adds to ADR-039 and ADR-118)

## Context
The click-checker could not walk Test Admin's lines on the laptop (PR #111 ran them as Test Head
Chef RA). The laptop's `.env` has no ADMIN_PASSWORD; the server then takes any typed word for an
admin (and warns at start), but the login page still asks for a password, and the click-checker
cannot know that. A fixed word written in the repo would be a credential in a public repo
(ADR-009).

## Decision
- The session that starts a server for a click-through (a build's Verify, the smoke list) sets
  ADMIN_PASSWORD in that same shell to a throwaway word it makes up, and gives the word to the
  click-checker with the test accounts. The shell's value wins over `.env`.
- The word is never written in the repo, a PR, an issue or a comment.
- The restaurant PC keeps its own ADMIN_PASSWORD (set since beta-3.2). The laptop's own `.env` gets
  an ADMIN_PASSWORD and a COOKIE_SECRET that Naoki chooses (never sent in a chat): without them
  anyone on the Wi-Fi can log in as an admin on the laptop's server, and every restart logs
  everyone out.

## Why
It works whether `.env` has a password or not, and keeps every credential out of the repo.

## Consequences
`docs/click-through.md`'s test accounts section and the Verify line of
`.claude/commands/continue.md`.

## Reopen only if
The click-checker starts its own server, or previews need a shared admin login.

## Sources
Architect chat 2026-12-02 (question 7; Naoki: "REC, and the resto PC has a password to their
superadmin").

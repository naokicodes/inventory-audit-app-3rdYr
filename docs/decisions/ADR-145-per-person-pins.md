# ADR-145 Per-person PINs before Live

- Status: Accepted 2026-12-13
- Decided by: Naoki
- Supersedes: none; settles ADR-011's "PINs before Live: decided later" and details ADR-140
  decision 6

## Context
Login is pick-your-name (ADR-040, ADR-098): anyone on the Wi-Fi can pick a supervisor's name,
accepted for the staff test (ADR-140). Before Live each person needs something only they know.
No tablets yet; staff log in on their own phones.

## Decision
1. Each person picks their name, then types a **4-digit PIN**. Everyone who logs in has one.
2. **The person sets their own PIN at their first login.** A supervisor or an admin can reset it;
   the person then sets a new one at their next login. Nobody can see a PIN.
3. **Admins** type the shared admin password from the PC's `.env` (ADR-098) as well as their PIN.
4. **Five wrong PINs lock that name for 15 minutes.** A supervisor or admin reset clears the lock.
5. It comes as a step **pins**, before login-tonight, specced by Cowork before the logins track
   starts. The PIN is stored only as a salted hash (Node's built-in crypto, no new package).

## Why
Four digits is what staff can manage on a phone in the kitchen; their own PIN means nobody hands
them out; the lock stops guessing; admin keeps its second word because admin changes costs, roles
and sites.

## Consequences
Step pins (planned) adds a PIN hash and a lock time per user, a set and reset flow and a PIN pad on
the login page. login-tonight then lists tonight's people, each with their PIN.

## Reopen only if
Staff cannot keep a PIN (resets every week), or the app moves off the restaurant's Wi-Fi (then real
passwords, ADR-007).

## Sources
Cowork 2026-12-13 (architecture chat; Naoki took the recommendations a to e).

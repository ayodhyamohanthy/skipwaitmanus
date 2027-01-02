---
id: D-10000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
date: 2027-01-01
status: active
affects: PROCESS-decision-id-monotonic
---
**CEO review (D-085, D-515 stand-in), 1 Jan 2027: a decision a pull request adds must carry an id above origin/main's highest, so no ruling lands where the picker cannot see it as newer; register PROCESS-decision-id-monotonic.**

Evidence, measured on origin/main on 1 Jan 2027:

- **Five rulings landed below the register's highest id on 1 Jan, two of them in the evening.** `d153c4b3fc` (05:03Z) added a 20-digit id (`D-861803398874…`) while main's highest was 250 digits. `41545bfbce` (14:36Z) added a 21-digit id (`D-271828182845…`) against 248. `fad72f7a1e` (10:14Z) added `D-1000…86231` (250 digits) under main's `D-9000…0000`. `c1dee6ab97` (17:25Z) and `f42e0c2af2` (19:08Z) added date-shaped 247-digit ids (`D-20270101…42601`, `D-20270102…42602`) under main's 250 nines. The picker orders ids by digit count, then lexically (`compareDecisionIds` in `scripts/nextTaskCore.mjs`). So a task whose `syncedTo` was already past them never counts any of them as newer. Their `Affects tasks:` never put a task out of sync, which defeats D-202.
- **Ids are being chosen by hand.** The register's highest id went from 7 digits (30 Dec, `c64375be23`) to 250 digits (1 Jan, `d73bde3476`) through chosen values, not assigned ones: `1000…`, `9000…`, `999…9`, `2027…`, and the digits of pi, e, phi, √2 and √3. It reached the 255-byte file-name limit. BUG-7994 (#7995) now spells ids past that limit in base 36 (`D-z…`), but that runs out at about 387 digits.
- **Nothing checks growth.** `scripts/decision-id-check.mjs` refuses duplicate ids and duplicate migration numbers and nothing else. `node scripts/decision-id-assign.mjs --base origin/main` already gives the next free id, and the land path runs it on a `D-PENDING` file (D-1289). A hand-picked id skips both.

Ruling: the id check refuses a pull request whose added decision id is not above origin/main's highest at check time, or is more than the number of decisions it adds above that highest. The failure names the assigner and says the id comes from the register, never by hand. It makes no exception for a "round" or "memorable" id. Existing entries stay as they are: no renumbering, because `syncedTo` stamps and links point at them.

Rating 8/10. Strongest counter-argument: two open pull requests that both take the next id still collide, so this does not remove PROCESS-decision-id-allocation's renumber cost. It does stop invisible rulings and the race to the file-name limit, which cost more: a missed re-sync is silent, and a collision fails loudly. What would make it 10: the land step assigning every id, so no branch carries a number at all (PROCESS-decision-id-allocation).

Affects tasks: PROCESS-decision-id-monotonic

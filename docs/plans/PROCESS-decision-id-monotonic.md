# PROCESS-decision-id-monotonic

**Tier 2 · process · registered by the CEO review of 1 Jan 2027** (the registering decision is the one whose `affects` names this row).

**Human:** a session reads the board and trusts that "newer decisions" lists every ruling it must honour. Today a ruling with a smaller id than the register's highest never appears there, so the session builds against a rule that was changed and cannot tell.

## Evidence

- On 1 Jan five decision ids landed below origin/main's highest:
  - `d153c4b3fc` (05:03Z): 20 digits, against 250;
  - `fad72f7a1e` (10:14Z): `D-1000…86231`, under `D-9000…0000`;
  - `41545bfbce` (14:36Z): 21 digits, against 248;
  - `c1dee6ab97` (17:25Z) and `f42e0c2af2` (19:08Z): date-shaped 247-digit ids, under 250 nines.
- `compareDecisionIds` (`scripts/nextTaskCore.mjs`) orders by digit count, then lexically. Any task whose `syncedTo` is at the highest id never counts either entry as newer, so their `Affects tasks:` never mark it out of sync (D-202).
- Hand-chosen ids took the register from 7 to 250 digits in two days and reached the 255-byte file-name limit (BUG-7994, fixed by #7995 with base-36 names that end at about 387 digits).
- `scripts/decision-id-check.mjs` refuses duplicate decision ids and migration numbers only.

## What to build (`owns`)

- `scripts/decision-id-check.mjs`: for every decision id the head adds relative to origin/main (ids read through `decisionIdFromFileName`, so `D-z…` names count; `D-PENDING` placeholders keep their existing rule), refuse the check when:
  - the id is not above origin/main's highest by `compareDecisionIds`; or
  - the id is more than the number of decisions the head adds above that highest (a chosen id far above the register).

  The message names `node scripts/decision-id-assign.mjs --base origin/main`, gives the next free id (shortened to its first digits and length), and says the id comes from the register, never by hand.
- `scripts/decisionIdCheck.test.ts`: red first, over a fake git:
  - an added id below the highest is refused;
  - a chosen id far above it is refused;
  - a head adding exactly the assigner's next ids passes;
  - a `D-z…` base-36 id passes when it is the next one;
  - a placeholder is still handled by the existing rule;
  - entries already on origin/main are never reported.
- `docs/decisions/README.md`: rule 2 says the same in one sentence.

## Not in scope

- Renumbering any existing entry (their `syncedTo` stamps and links point at them).
- Assigning every id at land (PROCESS-decision-id-allocation).
- Runtime, schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal text.

## Red-first check

Run the new tests with the check unchanged: the below-highest and far-above cases pass the current check, so the tests fail. Then they pass with the change, and `node scripts/decision-id-check.mjs` on current main reports nothing (no head-added ids).

## Status

- PROCESS-decision-id-monotonic: in progress — DeepSeek V4.1 Flash 1214 · d706 — 2027-01-02 — branch agent/queue/process-decision-id-monotonic

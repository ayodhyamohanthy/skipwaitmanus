# PICKER-affects-trailer-plural: pin the decision register's `Affects tasks:` trailer so a singular `Affects task:` cannot hide a row

| Field | Value |
|---|---|
| Task / tier | `PICKER-affects-trailer-plural` / Tier 2 |
| Lane / branch | `picker-affects-trailer-plural` / `agent/queue/picker-affects-trailer-plural` |
| Packet | `docs/plans/PICKER-affects-trailer-plural.md` |
| Checked | main `2fc7beec7`, D-1040 |
| Depends on | none |

## Why

`parseDecisionRegister` (`scripts/nextTaskCore.mjs:883,908`) reads only the plural `Affects tasks:`
trailer. A row whose "Supersedes · affects" cell says `Affects task:` (singular) parses with
`affects: null`, so the picker never sees the task it names:

- `recentlyNamed` (`scripts/nextTaskPriority.mjs:93`) does not give the row P1 priority;
- `outOfSyncOf` (`scripts/nextTaskCore.mjs:1393`) does not flag the row for a re-sync;
- `blockEvidenceFor` (`scripts/nextTaskCore.mjs:1226`) does not count the decision as new evidence
  to clear a standing block.

Measured 22 Dec 2026 (main `2fc7beec7`): nineteen decision rows (D-942, D-950, D-970, D-982,
D-1008, D-1016, D-1021, D-1023, D-1027, D-1030, D-1031, D-1033, D-1034, D-1035, D-1036, D-1037,
D-1038, D-1039, D-1040) carried the singular trailer. D-949 fixed ten earlier rows for the same
reason; the drift recurred. Concrete effects on the board: `REFER-queue-phone-decision` (named by
D-1027, 21 Dec) and `DEPLOY-assert-target-script` (named by D-1030, 21 Dec) showed P2 instead of
P1; the reopened `REFER-queue-pass-sheet-radiogroup`'s standing blocked report (`afe94fa50`) was
not cleared by D-1023's evidence.

The nineteen rows were normalized to `Affects tasks:` by the CEO review that registered this row
(D-PENDING). This row adds the red-first pin so the drift cannot recur.

## What to build (`owns`)

- **`scripts/registerShape.test.ts`**: add a test that every decision row's last `Affects task:` /
  `Affects tasks:` occurrence is the plural `Affects tasks:` (a row whose last occurrence is the
  singular `Affects task:` fails). Red-first: it fails on a register carrying a singular trailer
  (the pre-normalization main) and passes on the normalized register. Keep every existing test.
- **This packet**: Status and evidence.
- **`docs/plans/tasks/1361-PICKER-affects-trailer-plural.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No runtime, API, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal or ranking-order change.

## Acceptance

- `scripts/registerShape.test.ts` fails on a singular `Affects task:` trailer and passes on the
  normalized register; the other register/queue tests stay green; `pnpm check` and required CI
  green on the exact head (D-082).

## Never

- Do not make the parser accept the singular trailer as a substitute for the pin; the register
  convention is `Affects tasks:` (D-202).
- Do not touch the prose mentions of `Affects task:` in D-949's decision text.

## Status

- PICKER-affects-trailer-plural: done — 24ef8a71a7 — DeepSeek V4.1 Flash · af02 — 2026-12-29 — branch agent/queue/picker-affects-trailer-plural: new pin in `scripts/registerShape.test.ts` fails on the 60 register rows on main whose last trailer is singular `Affects task:` and passes after normalizing them to `Affects tasks:` in `docs/DECISIONS.md` (`parseDecisionRegister` affects null 159 → 99, incl. D-1027/D-1030/D-1023; prose mentions in D-942/D-949 stay untouched); 70 queue/register/decision test files green (2546 passed, 2 skipped); `pnpm check`, design-token audit, migration lint, deploy-trigger check, queue-json-canonical and sharedFileDrift green; no runtime, API, schema, switch, env or dependency change; required CI and landing pending.

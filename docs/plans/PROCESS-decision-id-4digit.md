# PROCESS-decision-id-4digit: the decision register has run out of 3-digit IDs and the parser rejects D-1000

| Field | Value |
|---|---|
| Task / tier | `PROCESS-decision-id-4digit` / Tier 2 |
| Lane / branch | `process-decision-id-4digit` / `agent/queue/process-decision-id-4digit` |
| Packet | `docs/plans/PROCESS-decision-id-4digit.md` |
| Checked | main `551a1bebf`, D-997 (newest decision on main) |
| Depends on | none |

## Why

The decision register's IDs are three digits (`D-001` … `D-999`), and the parser and validators
enforce exactly three digits:

- `scripts/nextTaskCore.mjs:909` — `if (!/^D-\d{3}$/.test(id)) throw new Error(... "is not D-nnn")`
  in `parseDecisionRegister`.
- `scripts/nextTaskCore.mjs:944` — `syncedTo` must match `/^D-\d{3}$/`.
- `scripts/nextTaskCore.mjs:1155` — block-evidence `decisions` must match `/^D-\d{3}$/`.
- `scripts/nextTaskPriority.mjs:102` — `const DECISION_ID = /^D-\d{3}$/;` (priority overrides).
- `scripts/nextTask.test.ts:92` and `scripts/nextTaskCompactBoard.test.ts:78` — test helpers and
  the compact-board assertion use `D-\d{3}`.

Every 3-digit ID near the top is already used or claimed by an open pull request:

- main's newest decision is **D-997** (`docs/DECISIONS.md`).
- open PR #4236 claims **D-996**; open PR #4228 claims **D-997**; open PRs #4248 and #4234 both
  claim **D-998**; open PRs #4251 and #4242 both claim **D-999** (board and open PRs checked
  21 Dec 2026).

What an agent hits: the register rule says "take the highest existing ID + 1 across main and every
open branch" (`docs/DECISIONS.md:40`), which is now **D-1000**. Adding a `| D-1000 |` row makes
`parseDecisionRegister` throw `DECISIONS.md:<line>: row id "D-1000" is not D-nnn`, so the picker
cannot read the register, `validateAssignments` fails, and no new decision can be registered at all.
`scripts/decision-id-check.mjs` already accepts 4-digit IDs (`ROW_ID = /^\| (D-(\d+)) \|/` and
`padStart(3, "0")`), so only the picker's parser and validators need widening.

This row is registered **without a new decision row** because the register cannot parse D-1000 yet;
its `syncedTo` is the newest decision on main, D-997. Once this row lands, the next CEO review can
register D-1000.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026): `PROCESS-id-check`
(D-166) is the CI check that already accepts 4 digits; `BOARD-stuck-docs-prs` (D-949) resolved
colliding IDs by renumbering, not by widening the format; no row or PR mentions D-1000 or a 4-digit
decision ID.

## What to build (`owns`)

- **`scripts/nextTaskCore.mjs`**: widen the three `D-\d{3}` checks to `D-\d{3,}` (three or more
  digits): `parseDecisionRegister` row id (`:909`), `syncedTo` validation (`:944`) and block-evidence
  `decisions` (`:1155`). Keep the error messages' meaning (`D-nnn` → `D-nnn or D-nnnn`).
- **`scripts/nextTaskPriority.mjs`**: `DECISION_ID = /^D-\d{3,}$/` (`:102`).
- **`scripts/nextTask.test.ts`** (red first): `parseDecisionRegister` reads a `| D-1000 |` row after
  `D-999` with `number: 1000`; `validateAssignments` accepts `syncedTo: "D-1000"` and rejects
  `"D-10"`; block-evidence `decisions` accepts `"D-1000"`; update the test helper regex at `:92`.
- **`scripts/nextTaskPriority.test.ts`** (red first): a `priorityBy: "D-1000"` override is accepted
  and resolves to `set by D-1000`.
- **`scripts/nextTaskCompactBoard.test.ts`**: the compact-board row regex accepts `D-1000`
  (`:78`), with a fixture row carrying D-1000.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1335-PROCESS-decision-id-4digit.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, database schema, migration, route, switch, environment key, dependency,
price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any agent on any model:** the picker reads a register containing D-1000 and later IDs, validates
  rows with `syncedTo: D-1000`, and accepts `priorityBy: D-1000`.
- **Truth:** the register rule (highest existing ID + 1) keeps working past D-999; existing D-001 …
  D-999 rows are unchanged.
- **Failure stays honest:** malformed IDs (`D-10`, `D-abc`, `D-`) still fail loudly with the line
  number; duplicates still throw.
- **No new cost or risk:** regex widening in one parser and its validators, with red-first tests.

## Acceptance

- Red-first `scripts/nextTask.test.ts`, `scripts/nextTaskPriority.test.ts` and
  `scripts/nextTaskCompactBoard.test.ts`; the picker suites pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- After landing, a register row `| D-1000 |` parses and validates; the next CEO review registers
  D-1000.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `551a1bebf`):
  `scripts/nextTaskCore.mjs:909,944,1155`; `scripts/nextTaskPriority.mjs:102`;
  `scripts/nextTask.test.ts:92`; `scripts/nextTaskCompactBoard.test.ts:78`;
  `scripts/decision-id-check.mjs:27,46`; `docs/DECISIONS.md:40` (register ID rule).
- D-166, D-202, D-509, D-949, D-997, D-437, D-434, D-200, D-085.

## Status

- PROCESS-decision-id-4digit: built — DeepSeek V4.1 Flash 1214 · 60d1 — 2026-12-21 — branch agent/queue/process-decision-id-4digit — widened the three `D-\d{3}` checks in `scripts/nextTaskCore.mjs` (`parseDecisionRegister` row id, `syncedTo`, block-evidence `decisions`) and `DECISION_ID` in `scripts/nextTaskPriority.mjs` to `D-\d{3,}`; red-first tests in `scripts/nextTask.test.ts` (D-1000 register row, `syncedTo: D-1000`, block-evidence D-1000, D-10 still refused), `scripts/nextTaskPriority.test.ts` (`priorityBy: D-1000` accepted and resolves to `set by D-1000`) and `scripts/nextTaskCompactBoard.test.ts` (D-1000 row in the newest-decisions block); picker suites 9 files / 315 tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 1639 files / 28,931 tests passed with 7 unrelated environment/parallel-load failures (the picker files pass alone: `nextTask.test.ts` + `nextTaskAuthoritativeRefs.test.ts` 227 pass). After landing, a `| D-1000 |` register row parses and validates; the next CEO review registers D-1000.

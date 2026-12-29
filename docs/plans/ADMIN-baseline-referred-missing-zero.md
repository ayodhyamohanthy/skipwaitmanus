# ADMIN-baseline-referred-missing-zero: the D-018 baseline weekly table shows an absent "Referred ≤7d" count as 0

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4100.md) · `agent/queue/admin-baseline-referred-missing-zero` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/admin/flow-health` the D-018 baseline weekly table has a `Referred ≤7d` column. When an answer does not carry a week's `referredWithin7Days` value (the shared schema keeps it optional so older API answers still parse), the column renders `0` — a measured zero — while the window tile above it renders `—` when its percentage is absent and the panel's own helper prints `not reported` for the other absent fields. An unmeasured count must not read as zero.

## Evidence (28 Dec 2026, origin/main `5e9b158b9`; code and tests read; rows, decisions and open PR files checked)

- **The reading.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:52-53`:

  ```tsx
  head={["Week of", "Asks", "Accepted", "Passed", "Expired", "Declined", "Withdrawn", "Waiting", "No coverage", "Referred ≤7d"]}
  rows={[...baseline.weeks].reverse().map(week => [week.weekStart, ..., number(week.referredWithin7Days ?? 0)])}
  ```

  A week whose answer carried no `referredWithin7Days` renders `0` under `Referred ≤7d`.
- **Optional in the schema.** `shared/flowBaseline.ts:38` `referredWithin7Days: z.number().int().nonnegative().optional()`, alongside the optional `referredWithin7DaysPct` (`:112`). Current main's server sets the value on every bucket (`server/flowBaseline.ts:336` initialises `referredWithin7Days: 0`, `:187` increments it; `server/flowBaseline.test.ts:409,751,775` assert weekly counts), so only an older API answer — the schema's own reason for optionality — or a partially built payload reaches the client without it.
- **Sibling absent values are shown honestly.** `GoalFlowBaselinePanel.tsx:65` renders the `Referred within 7 days` window tile as `baseline.referredWithin7DaysPct === undefined ? "—" : ...`; `:38` `totalOr` prints `"not reported"` for absent `coverageSummary` fields; `:26-28` fall older answers back to the top-12 slices. Only the weekly column coerces absence to zero.
- **The false reading.** The weekly table reads `Referred ≤7d = 0` for a week where nothing was reported, which looks like a measured zero while the tile for the same data shape shows `—`. D-153's truth rule and the baseline's own "an unmeasured median is unknown, never zero" convention (`shared/flowBaseline.ts:153-158`) say the absent count must read as not reported.
- **Not covered** (28 Dec 2026, origin/main `5e9b158b9`; `docs/plans/rows/`, `docs/decisions/` and the files of open pull requests checked): `ADMIN-north-star-pct` (1092), `ADMIN-baseline-weekly-scope` (1230), `ADMIN-baseline-hired-outcome` (1156) and `ADMIN-baseline-no-transition-buckets` (1621) fix other defects; no row, packet, decision or open PR names the `referredWithin7Days ?? 0` fallback or the weekly column's absent value. Open PR #6563 (`ADMIN-baseline-plan-mix-labels`, row 2800) changes line 91 of the same file (paid plan names), not this column.

## What to build (`owns`)

- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`** — in the weekly table row map at `:53` render `week.referredWithin7Days === undefined ? "—" : number(week.referredWithin7Days)` (the same dash the sibling tile at `:65` uses), so an absent count reads as not reported and a present zero still reads `0`. Leave every other cell, column, header, panel and sentence unchanged.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** — red first: a fixture week with no `referredWithin7Days` must render `—` in that cell (fails on today's file, which renders `0`); a week with the present value keeps its number; the existing flow-health tests stay green.
- **Docs:** this packet and its row file (row state only).

## Never

- Do not change the server, `shared/flowBaseline.ts`, the schema or another panel, other columns or cells, copy in other words, routes, API, migration, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** an absent weekly count reads as `—` (not reported), never as a measured zero; a present zero still reads `0`.
- **Instrument:** red-first test renders the panel with an absent field and fails on today's file; present-value tests keep their number.
- **States:** absent field → `—`; present zero → `0`; present positive → the number; the existing panel states (unparseable baseline, empty window) are unchanged.
- **Scope:** `GoalFlowBaselinePanel.tsx` + `flowHealth.goal.test.tsx` + docs; no runtime or product change beyond the admin cell.

## Acceptance

- The weekly `Referred ≤7d` cell renders `—` when the field is absent and the number when present; the red-first pin and the existing flow-health tests pass; required CI on the exact head is green (D-082).
- No change to server, schema, other cells or columns, copy, route, API, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `5e9b158b9`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:52-53,65,38`; `shared/flowBaseline.ts:38,112,153-158`; `server/flowBaseline.ts:187,336`; `server/flowBaseline.test.ts:409,751,775`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:75,82`.
- Rows: `ADMIN-north-star-pct` (1092), `ADMIN-baseline-weekly-scope` (1230), `ADMIN-baseline-hired-outcome` (1156), `ADMIN-baseline-no-transition-buckets` (1621); open PR #6563.
- D-018, D-038-B, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-baseline-referred-missing-zero: todo — registered by CEO review, ZCode DeepSeek · e86c, 28 Dec 2026 — weekly "Referred ≤7d" absent-field dash only.
- ADMIN-baseline-referred-missing-zero: in progress — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/admin-baseline-referred-missing-zero.
- ADMIN-baseline-referred-missing-zero: done — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/admin-baseline-referred-missing-zero: the weekly `Referred ≤7d` cell in `GoalFlowBaselinePanel.tsx:53` now renders `week.referredWithin7Days === undefined ? "—" : number(week.referredWithin7Days)` so an absent optional field reads as not reported, never a measured 0 (present zero still shows 0); red-first test in `flowHealth.goal.test.tsx` failed with expected '0' to be '—' then the flow-health suite passed 67/67 and the admin-ops directory 213/213; `pnpm check`, design-token-audit, migration lint, deploy-triggers and `pnpm build` pass; required CI and landing follow.

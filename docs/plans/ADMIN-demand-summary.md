# ADMIN-demand-summary: the D-064 corridor list silently drops companies beyond the top 12 — report the total and show the top-12 note like the coverage table

| Field | Value |
|---|---|
| Task / tier | `ADMIN-demand-summary` / Tier 2 |
| Lane / branch | `admin-demand-summary` / `agent/queue/admin-demand-summary` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `fc79a3750`, D-799 |

## Why

The D-018 baseline's "Waiting demand by company" table is the founder's D-064 corridor list ("Where seekers are
waiting and for how long — choose a corridor from this, never from a guess",
`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:87-88`). `buildFlowBaseline` builds every company with
waiting demand, sorts by waiting asks descending, oldest waiting descending, then domain, and slices to
`MAX_COMPANY_ROWS = 12` (`server/flowBaseline.ts:26,195-197`). The panel renders only those 12 rows and says
nothing about the rest.

The coverage table beside it had the same top-12 slice; D-729 (`ADMIN-supply-bar-count`) added `coverageSummary`
(`totalCompanies`, `shownCompanies`, `atOrAboveThreeAvailable`) and the panel note "Showing the top 12 of N
verified companies by waiting demand" (`GoalFlowBaselinePanel.tsx:61`). The demand table has no equivalent:
`FlowBaseline` has no `demandSummary` (`shared/flowBaseline.ts:57-65`), and the panel renders `baseline.demand`
with no note (`GoalFlowBaselinePanel.tsx:88`).

Fixture run on main `fc79a3750` (`buildFlowBaseline`, fixed clock 2026-10-16 12:00 UTC, 15 companies each with one
pending unassigned ask created 1-15 days before `nowMs`):

```
FIXTURE demand.length: 12
FIXTURE demand domains: demand15.example,...,demand04.example
FIXTURE keys: windowDays,generatedAt,weeks,expiries,decisionLatency,coverage,coverageSummary,demand,externalReferrers,subscribers,referredWithin7DaysPct,dataQuality
FIXTURE demandSummary: undefined
```

Three companies (`demand01.example`, `demand02.example`, `demand03.example`) are absent from the corridor list with
no count anywhere on the panel. The founder cannot tell whether the 12 rows are all the waiting demand or the top
12 of more.

### Duplicate check

The prior D-064 corridor-list rows are done: `ADMIN-waiting-demand-all` (D-624, out-of-window waiting asks),
`ADMIN-demand-operator-excluded` (D-704), `ADMIN-demand-eligibility` (D-710), `ADMIN-flow-health-coverage`
(D-610), `ADMIN-supply-bar-count` (D-729, the coverage table's summary). Board and open pull requests checked
20 Dec 2026: no open row or pull request adds a demand total or top-12 note.

## What to build (`owns`)

- **`shared/flowBaseline.ts`**: add an additive optional `demandSummary` to `flowBaselineSchema`:
  `{ totalCompanies: number; shownCompanies: number }` (non-negative ints; optional so older API answers still
  parse). Include zeros in `emptyFlowBaseline`.
- **`server/flowBaseline.ts`**: keep the full sorted demand list before slicing; compute `demandSummary` from it
  (`totalCompanies`, `shownCompanies`) and return it beside the unchanged `demand` top-12 rows. Keep sort,
  `MAX_COMPANY_ROWS`, coverage, `coverageSummary` and every other metric unchanged.
- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`**: when `demandSummary` is present and
  `totalCompanies > demand.length`, show the same note style as the coverage table: "Showing the top
  {demand.length} of {totalCompanies} companies with waiting demand." Keep the empty state and every other panel
  unchanged.
- **Tests (red first):** `server/flowBaseline.test.ts` (15 companies with waiting demand → `demand.length` 12 and
  `demandSummary { totalCompanies: 15, shownCompanies: 12 }`; an empty baseline reports
  `{ totalCompanies: 0, shownCompanies: 0 }`; the existing demand tests stay green),
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (the note renders when `totalCompanies >
  demand.length` and is absent when equal or when the summary is missing). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, API shape break, panel copy for existing rows, switch, environment key, dependency, provider
call, price, money, login, identity, privacy or legal-text change (aggregates only).

## 10/10 precheck (D-437)

- **Any admin:** the corridor list says when it is showing the top 12 of more companies with waiting demand;
  loading, empty and error states unchanged.
- **Truth:** the total is the count of companies with waiting demand before the slice, computed from the same
  `waitingByDomain` map; no invented company or count.
- **First page and other inputs unchanged:** the 12 rows, their order, the coverage table, `coverageSummary` and
  every other baseline number stay as today.
- **Failure stays honest:** an older API answer without `demandSummary` renders exactly as today; the empty state
  is unchanged.
- **No new cost or risk:** one integer count over the map the builder already has; no provider call, schema,
  migration, switch, dependency or environment key.

## Acceptance

- Red-first `server/flowBaseline.test.ts` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`; existing
  `flowBaseline`, flow-health and admin-ops suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; a live
  `/admin/flow-health` readback after deploy confirms the note when more than 12 companies have waiting demand.

No schema change, no migration, no API shape break, no switch, no environment key, no dependency, no provider call,
no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `fc79a3750` (temporary vitest file, then deleted): 15 companies with one pending
  unassigned ask each → `demand.length` 12, `demandSummary` undefined.
- Code on main `fc79a3750`: `server/flowBaseline.ts:26,195-197`; `shared/flowBaseline.ts:57-65,220`;
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:61,87-88`; `server/flowBaseline.test.ts:212-224`;
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:72,156,236`.
- Decisions: D-064, D-018, D-729, D-624, D-704, D-710, D-610, D-153, D-437, D-434, D-515, D-085.

## Status

- ADMIN-demand-summary: done — e02cf75aa — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f194 — 2026-12-20 — branch agent/queue/admin-demand-summary.
- Evidence — ADMIN-demand-summary — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f194 — 2026-12-20: Branch agent/queue/admin-demand-summary @ e02cf75aa, merged with origin/main dc92a6ca5. Red first: 2 failing before the fix in server/flowBaseline.test.ts and client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused vitest 68 passed · full vitest 26,036 passed / 70 skipped / 8 failed (5 pass on rerun; 3 known macOS /private/var script-harness failures branchHygiene, syncClone, syncTidy) · build 0. Live: pending deploy; /admin/flow-health readback pending. Left out: landing held while main/release red (D-324/D-212); live readback after deploy.
- 20 Dec 2026: registered by CEO review D-799 under D-200; docs-only carrier.

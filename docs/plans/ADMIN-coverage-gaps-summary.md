# ADMIN-coverage-gaps-summary: the admin “Company coverage gaps” list silently drops uncovered companies beyond the top 12 and shows an always-zero Verified coverage column

| Field | Value |
|---|---|
| Task / tier | `ADMIN-coverage-gaps-summary` / Tier 2 |
| Lane / branch | `admin-coverage-gaps-summary` / `agent/queue/admin-coverage-gaps-summary` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `7830dd953`, D-819 |

## Why

The admin flow-health page's “Company coverage gaps” table is the D-064 outreach list for companies with
eligible waiting requests and no verified external referrer (“Use this to improve liquidity with a careful,
company-specific invitation—not a broadcast or contact scrape.”,
`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:199`). It silently drops companies beyond the first
12 and gives the founder no total:

- `shared/flowBaseline.ts:179-201`: `computeCoverageGaps(..., limit = 12)` maps waiting companies with
  `verifiedCoverage === 0`, filters to zero coverage, sorts by waiting count only, and `.slice(0, limit)`.
- `server/db.ts:4577-4581`: `getReferralFlowHealth` calls it with no limit argument and returns only the
  sliced `coverageGaps` array; no summary/total exists.
- `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:200-204`: renders the returned rows in an
  `OpsTable` with columns `Company corridor`, `Private requests waiting`, `Verified coverage` and no
  `Showing the top 12 of N` note. Every row's `Verified coverage` is 0 by construction (the filter keeps only
  zero-coverage companies), so that column adds no information while the total is hidden.
- The coverage table beside the baseline already got the summary-before-slice treatment (`coverageSummary`,
  D-729), and `ADMIN-demand-summary` (D-799) adds the equivalent for “Waiting demand by company”; this third
  admin supply list was left without one.

Fixture run on main `7830dd953` (`computeCoverageGaps([], requests, [])`, 15 pending unassigned requests at
`gap01.example` ... `gap15.example`, one each):

```
FIXTURE gaps length: 12
FIXTURE domains: gap01.example,gap02.example,...,gap12.example
FIXTURE verifiedCoverage values: 0
```

`gap13.example`–`gap15.example` are absent and the panel shows no count saying the list is truncated.

### Duplicate check

No open row or pull request adds a coverage-gaps total or note: `ADMIN-supply-bar-count` (D-729) covered the
baseline coverage table, `ADMIN-demand-summary` (D-799) the baseline demand table, and
`ADMIN-coverage-gaps-summary` was not found on the board or in open PRs on 20 Dec 2026. `D-610` created this
table (done).

## What to build (`owns`)

- **`shared/flowBaseline.ts`**: extract the full sorted uncovered-coverage-gap list into an exported helper
  (or add an additive summary helper over the same predicate) so one function computes the list; keep
  `computeCoverageGaps` returning the same top-12 `CoverageGap[]` for existing callers and tests.
- **`server/db.ts`**: compute the full uncovered list before the top-12 slice and return an additive
  `coverageGapsSummary: { totalCompanies, shownCompanies }` beside the unchanged `coverageGaps` array in
  `getReferralFlowHealth`; update the zero-health fallback with zeros. `totalCompanies` is the count of
  eligible uncovered company domains before the slice, `shownCompanies` the displayed rows.
- **`client/src/pages/goal/admin-ops/adminOpsApi.ts`**: add optional `coverageGapsSummary` (non-negative
  ints, optional so older API answers parse) to `flowHealthSchema` and zeros to `EMPTY_FLOW_HEALTH`.
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`**: keep the table and empty state unchanged;
  when `coverageGapsSummary` is present and `totalCompanies > coverageGaps.length`, show the same note style
  as the other admin tables: “Showing the top {shown} of {total} uncovered companies by waiting requests.”
  Keep the column unchanged (a separate copy change is not required), and render exactly as today when the
  summary is missing.
- **Tests (red first):** `shared/flowBaseline.test.ts` (15 uncovered companies → full list length 15,
  `computeCoverageGaps` still length 12, summary `{ totalCompanies: 15, shownCompanies: 12 }`; operator,
  suspended/admin and covered-company exclusions unchanged); `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`
  (the note renders when `totalCompanies > coverageGaps.length`; absent when equal; absent when the older
  answer has no `coverageGapsSummary`); keep existing fixtures intent-compatible where they pin the 3 columns.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, API shape break (additive optional fields), switch, environment key, dependency,
provider call, price, money, login, identity, privacy, legal-text or ranking-order change. Aggregates only.

## 10/10 precheck (D-437)

- **Any admin:** the coverage-gaps table says when it is showing the top 12 of more uncovered companies;
  loading, empty, error and older-API states stay honest.
- **Truth:** the total is the count of uncovered eligible company domains before the slice, computed by the same
  helper that decides the rows; no count is estimated or derived from visible rows.
- **Device and inputs:** the note uses the existing `text-g-meta text-g-ink-2` style and wraps at 1280 and 390;
  no new control or action.
- **Failure stays honest:** a missing summary renders exactly today's panel; an empty health answer reports
  zeros.
- **No new cost or risk:** one integer count over rows the server already loads; no provider call, schema,
  migration, switch, dependency or environment key.

## Acceptance

- Red-first `shared/flowBaseline.test.ts` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`; existing
  flow-health, admin-ops and referral-operating-system route suites stay green; `pnpm check`,
  `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; an admin `GET /api/admin/flow-health`
  readback after deploy confirms the summary and the note at 1280 and 390 when more than 12 uncovered
  companies exist.

No schema change, no migration, no API shape break, no switch, no environment key, no dependency, no provider
call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `7830dd953` (temporary vitest file, then deleted): 15 uncovered domains →
  `computeCoverageGaps` returns 12 rows, all `verifiedCoverage` 0.
- Code on main `7830dd953`: `shared/flowBaseline.ts:179-201`; `server/db.ts:4577-4581`;
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:198-204`;
  `client/src/pages/goal/admin-ops/adminOpsApi.ts:145,166`; `server/privateReferralRoutes.ts:2346`;
  `server/flowBaseline.ts:185-193` (D-729 summary pattern); `shared/flowBaseline.ts:57-62` (coverageSummary).
- Decisions: D-064, D-018, D-610, D-729, D-799, D-624, D-704, D-710, D-174, D-153, D-437, D-434, D-515, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-819 (D-515 stand-in, D-064 supply focus); docs-only carrier.
- ADMIN-coverage-gaps-summary: done — d490fdea2 — new-provider-18/deepseekv4.1-flash-1214 · a081 — 2026-12-20 — branch agent/queue/admin-coverage-gaps-summary. `shared/flowBaseline.ts` extracts `listCoverageGaps` (the full sorted uncovered list) and `summarizeCoverageGaps` while `computeCoverageGaps` keeps the same top-12 `CoverageGap[]`; `server/db.ts` `getReferralFlowHealth` computes the full list before the slice and returns `coverageGapsSummary { totalCompanies, shownCompanies }` beside the unchanged `coverageGaps` array (zeros in the fallback); `adminOpsApi.ts` adds optional `coverageGapsSummary` to `flowHealthSchema` and zeros to `EMPTY_FLOW_HEALTH`; `GoalAdminFlowHealth.tsx` shows "Showing the top {shown} of {total} uncovered companies by waiting requests." when `totalCompanies > coverageGaps.length` and renders exactly as today when missing. Red-first `shared/flowBaseline.test.ts` (2 new; 3 pass) and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (3 new; 37 pass); flow-health suites 114 pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 26,359 passed / 70 skipped with 4 unrelated flakes (3 pre-existing macOS script tests failing on main too, 1 parallel-load server test passing alone). Live admin readback pending the merge and deploy.

# ADMIN-coverage-gaps-zero-column: the flow-health "Company coverage gaps" table renders a "Verified coverage" column that is 0 on every row

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-11000000000.md) · `agent/queue/admin-coverage-gaps-zero-column` · no dependencies. Implementation needs a separate assignment.

**Human:** an operator on `/admin/flow-health` reads the "Company coverage gaps" table to choose which corridor to recruit a first referrer for. The table has three columns — Company corridor, Private requests waiting, Verified coverage — but the server's gap list keeps only companies whose verified coverage is 0 (`shared/flowBaseline.ts:315` `.filter(item => item.verifiedCoverage === 0)`), so the third column reads `0` on every row by construction and adds no information while taking mobile width; the real coverage numbers are in the "Verified coverage by company" table beside it.

## Evidence (31 Dec 2026; origin/main `4ce2d28b4f046d89b33e9ea67d5df5aa523a547f`; code read)

- **Every gap row is zero-coverage by construction.** `shared/flowBaseline.ts:294-317` `listCoverageGaps` counts eligible waiting requests (`isDemandEligibleSeeker`, operator-domain exclusion, D-086/D-710, D-828 company-domain family) per company with no verified external referrer, computes `verifiedCoverage: coverage.get(companyDomain) ?? 0` (`:314`) and ends `.filter(item => item.verifiedCoverage === 0)` (`:315`). A returned row always carries `verifiedCoverage: 0`; a company with any verified coverage never enters the list.
- **The API returns those rows unchanged.** `server/db.ts:5074-5076` builds `allCoverageGaps = listCoverageGaps(coverageReferrers, requests, operatorDomains(), companyDomainRows)`, `coverageGaps = allCoverageGaps.slice(0, COVERAGE_GAP_LIMIT)` and `coverageGapsSummary` from the same list; `GET /api/admin/flow-health` returns them in `health.coverageGaps`, whose schema still requires `verifiedCoverage` (`client/src/pages/goal/admin-ops/adminOpsApi.ts:137`).
- **The table renders the always-zero column.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:285-296` renders the "Company coverage gaps" panel with `<OpsTable label="Company coverage gaps" head={["Company corridor", "Private requests waiting", "Verified coverage"]} rows={health.coverageGaps.map(gap => [gap.companyDomain, gap.waitingRequests, gap.verifiedCoverage])} />` (`:288`), the "Showing the top X of Y uncovered companies by waiting requests." note (`:289-291`) and the empty note "No uncovered pending company corridors are currently recorded. This does not reveal individual employee availability." (`:294`). On every row the third cell reads `0`.
- **D-820 noted the column and left it.** `docs/plans/ADMIN-coverage-gaps-summary.md:24-25` records that "Every row's `Verified coverage` is 0 by construction (the filter keeps only zero-coverage companies), so that column adds no information while the total is hidden"; its build instruction (`:60-63`) says "Keep the column unchanged (a separate copy change is not required)". The total was added (D-820, row done); the column was only deferred.
- **The real coverage numbers live in the table beside it.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:69-83` renders "Verified coverage by company" with Verified / Available now / Paused or full / Waiting asks for every verified company; the gaps table is explicitly the zero-coverage remainder ("Company coverage gaps", "uncovered companies", empty note "No uncovered pending company corridors").
- **Mobile width is scarce.** The admin-ops scroll region (`A11Y-admin-ops-scroll-region`, row done) already has to make the 520 px tables keyboard-reachable at 390 because the gaps table scrolls sideways; a third column that always reads 0 spends that width for no information (D-153: names and wording state the actual fact plainly).
- **Tests today.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:51` seeds a synthetic `verifiedCoverage: 1` gap (never produced by the server), `:438-443` pins the D-820 slice note, `:447-455` pin its absence with a full/older answer, and `:514-518` lists "Company coverage gaps" among the named scroll regions; no test pins the column headers.
- **Not covered** (31 Dec 2026, origin/main `4ce2d28b4f`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `ADMIN-flow-health-coverage` (D-610) built the table, `ADMIN-supply-domain-family` (D-828) grouped domains, `ADMIN-coverage-gaps-summary` (D-820) added the total and deferred this column, `ADMIN-coverage-full-list` (D-1480) owns the baseline table; no row, packet, decision or open pull request names removing the always-zero "Verified coverage" column.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — in the "Company coverage gaps" `OpsTable` (`:288`) change `head` to `["Company corridor", "Private requests waiting"]` and each row to `[gap.companyDomain, gap.waitingRequests]`. Keep the panel title, subtitle, the D-820 slice note (`:289-291`), the empty note (`:294`), loading, error and retry states, the `coverageGaps` payload shape and every other panel unchanged.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** — red-first pin that the "Company coverage gaps" region's column headers are `Company corridor` and `Private requests waiting` and do not include `Verified coverage`, and that its rows render the company domain and waiting count; the D-820 slice-note tests, the empty state and the scroll-region list stay green.
- **This packet** and its row file.

**Not in scope:** the server or API (`server/db.ts`, `shared/flowBaseline.ts`, `client/src/pages/goal/admin-ops/adminOpsApi.ts`, the `CoverageGap.verifiedCoverage` field), `listCoverageGaps` / `computeCoverageGaps` / `summarizeCoverageGaps` or their exclusions, the D-018 baseline "Verified coverage by company" table (`GoalFlowBaselinePanel.tsx`), other `/admin/flow-health` panels, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new header pin fails before the change (the third header `Verified coverage` renders) and passes after (only `Company corridor` and `Private requests waiting`); the row pin continues to find the company domain and waiting count. Existing slice-note, empty-state and scroll-region tests stay green.

## 10/10 precheck (D-437)

- **Any admin on desk and phone:** the "Company coverage gaps" table shows only Company corridor and Private requests waiting; the D-820 "Showing the top X of Y" note and the empty state stay; the table is narrower at 390; loading and error states are unchanged.
- **Truth (D-153):** the table names only values that vary per row; the always-zero figure is gone rather than implied, and the D-018 baseline "Verified coverage by company" table beside it still holds every coverage number.
- **Privacy:** display-only change; the same aggregate payload is read, no person, email or request text appears, and the API shape is untouched.
- **No new cost or risk:** one table's header and row cells; no query, schema, switch, dependency or capture change.

## Acceptance

- Red-first header pin fails before and passes after; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` and the admin-ops suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- The "Company coverage gaps" region has exactly the two headers and two cells per row; the slice note, empty state, payload and every other panel are unchanged.
- No change to `shared/flowBaseline.ts`, `server/db.ts`, `adminOpsApi.ts`, the baseline table, other panels, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `4ce2d28b4f046d89b33e9ea67d5df5aa523a547f`: `shared/flowBaseline.ts:294-317` (`:314-315`); `server/db.ts:5074-5080`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:285-296` (`:288-294`); `client/src/pages/goal/admin-ops/adminOpsApi.ts:137`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:69-83`.
- Tests: `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:51,438-455,514-518`.
- Decisions: D-11000000000, D-610, D-820, D-828, D-153, D-437, D-434, D-200, D-018, D-085, D-515.

## Status

- ADMIN-coverage-gaps-zero-column: done — fdaf4c286 — Claude Code · db76 — 2026-12-31 — branch agent/queue/admin-coverage-gaps-zero-column. The "Company coverage gaps" table (`GoalAdminFlowHealth.tsx`) now renders only Company corridor and Private requests waiting. The payload, the D-820 slice note, the empty state and the baseline "Verified coverage by company" table are unchanged. Red first: the new header pin in `flowHealth.goal.test.tsx` failed with "Verified coverage" rendered (1 failed, 70 passed) and passes after. Results: admin-ops suites 13 files, 227 tests; `tsc` clean; design-token audit OK.

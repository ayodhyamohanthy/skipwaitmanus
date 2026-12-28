# ADMIN-demand-available: the D-064 corridor list shows verified referrers, not how many are available now

| Field | Value |
|---|---|
| Task / tier | `ADMIN-demand-available` / Tier 2 |
| Lane / branch | `admin-demand-available` / `agent/queue/admin-demand-available` |
| Packet | `docs/plans/ADMIN-demand-available.md` |
| Checked | main `0d3961778`, D-1092 |
| Depends on | none |

## Why

The D-064 corridor list is the admin flow-health "Waiting demand by company" table: its subtitle
says "Where seekers are waiting and for how long — choose a corridor from this, never from a
guess." (`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:96`). Its columns are
`Company`, `Waiting asks`, `Oldest waiting`, `Verified referrers` (`:99`), and the server builds
each row with `verifiedReferrers: coverageByDomain.get(companyDomain)?.verified ?? 0` and no
available count (`server/flowBaseline.ts:220`).

The coverage table beside it already distinguishes availability with the directory's own
predicate: `isOpenReferrer` counts `availableReferrers` and `pausedOrFull`
(`server/flowBaseline.ts:100-101`), and the panel renders `Verified`, `Available now`,
`Paused or full`, `Waiting asks` (`GoalFlowBaselinePanel.tsx:66`). The demand table does not.

So a company with waiting demand and one verified referrer who is paused or at capacity reads as
covered in the corridor list (`Verified referrers: 1`) while its waiting requests are still
uncovered. The flow-health "Company coverage gaps" table does not show it either: `listCoverageGaps`
keeps only `verifiedCoverage === 0` (`shared/flowBaseline.ts:264`), and
`countVerifiedCoverageByDomain` counts verified referrers, not available ones (`:175-184`). The
existing fixture is exactly this case: `server/flowBaseline.test.ts:165` has beta.com with
`verifiedReferrers: 1, availableReferrers: 0, pausedOrFull: 1, waitingAsks: 1`.

The founder's weekly D-064 reading records "Available at the focus company" and "Companies with
1+ / 2+ / 3+ available" from the panel (`docs/SUPPLY_SPRINT.md` §5, §8); the corridor choice
should not read a paused or full referrer as coverage.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`ADMIN-demand-summary` (D-799) added the demand total, `ADMIN-supply-bar-count` (D-805) added the
1+/2+ counts, `ADMIN-waiting-demand-all` (D-624) counts waiting asks older than 28 days,
`ADMIN-demand-eligibility` (D-710) and `ADMIN-demand-operator-excluded` (D-704) filter the
demand rows, and `ADMIN-flow-health-coverage` (D-610) fixed the coverage-gaps verified count.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: add `availableReferrers` and `pausedOrFull` to each `demandRows`
  entry from the same `coverageByDomain` entry the coverage table uses (`available` and
  `pausedOrFull`, computed with `isOpenReferrer`), keeping the existing sort, slice and
  `demandSummary` unchanged.
- **`shared/flowBaseline.ts`**: add `availableReferrers` and `pausedOrFull` to the `demand` row
  schema (non-negative integers).
- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`**: show `Available now` and
  `Paused or full` in the "Waiting demand by company" table (for example columns `Company`,
  `Waiting asks`, `Oldest waiting`, `Verified`, `Available now`, `Paused or full`), keeping the
  existing columns and the top-12 note.
- **`server/flowBaseline.test.ts`** and **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`**:
  red-first checks that a company with waiting demand and a paused or at-capacity referrer shows
  `availableReferrers: 0` and `pausedOrFull: 1` in the demand row and in the rendered table, and
  that an available referrer shows `availableReferrers: 1`; keep the existing demand, coverage and
  summary tests green.
- **`client/src/pages/adminFlowHealth.test.tsx`** and **`server/flowHealth.test.ts`**: add the two
  new fields to their baseline demand fixtures/assertions so the shared schema and the
  buildFlowBaseline agreement test still pass.
- **This packet** and **`docs/plans/tasks/1369-ADMIN-demand-available.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server route, API shape beyond the additive baseline fields, schema,
migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Founder choosing a corridor** sees how many referrers can take an ask now beside the verified
  count, so a company whose only referrer is paused or full is not read as covered.
- **Any entry path and audience:** `/admin/flow-health` at 1280 and 390; loading, error, empty
  and top-12-slice states still work; screen-reader table labels stay on every column.
- **Truth and privacy:** aggregate counts only; no person, email or request text; the same
  availability predicate the coverage table uses.
- **No new cost or risk:** additive fields and columns only; no schema, migration, route, switch,
  key, dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests fail before the fix and pass after; affected baseline, flow-health and admin
  suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- Live check on `/admin/flow-health` after deploy: the "Waiting demand by company" table shows
  `Available now` and `Paused or full` beside `Verified` (D-547).
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528).

## Sources

- Code read 22 Dec 2026 (main `0d3961778`): `server/flowBaseline.ts:100-101,220,222,225`;
  `shared/flowBaseline.ts:51-52,73-74,175-184,247,264`;
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:61,66,96,99`;
  `server/flowBaseline.test.ts:165`; `docs/SUPPLY_SPRINT.md` §5, §8.
- D-064, D-018, D-153, D-437, D-434, D-200, D-085.

## Status

- ADMIN-demand-available: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/admin-demand-available.
- Implementation: `server/flowBaseline.ts` demand rows now carry `availableReferrers` and `pausedOrFull` from the same `coverageByDomain` entry the coverage table uses (`isOpenReferrer`), keeping the sort, slice and `demandSummary` unchanged; `shared/flowBaseline.ts` adds both non-negative integers to the demand row schema; `GoalFlowBaselinePanel.tsx` shows `Available now` and `Paused or full` beside `Verified referrers` in the "Waiting demand by company" table, keeping the existing columns and top-12 note.
- Red-first tests: `server/flowBaseline.test.ts` (10 updated demand assertions plus the new paused/at-capacity case) and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (new table-columns case) failed 11 tests before the change and pass after; `server/flowHealth.test.ts` and `client/src/pages/adminFlowHealth.test.tsx` fixtures/assertions updated for the new fields.
- Affected suites: `server/flowBaseline.test.ts`, `server/flowBaselineNoTransition.test.ts`, `server/flowBaselineSource.test.ts`, `shared/flowBaseline.test.ts`, `server/flowHealth.test.ts`, `server/flowHealthFunnel.test.ts`, `server/referralOperatingSystemRoutes.test.ts`, `client/src/pages/adminFlowHealth.test.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `smoke.goal.test.tsx`, `schema.goal.test.tsx`, `GoalJobsCoverage.test.tsx`, `unmatchedCompanyDomains.test.tsx`, `client/src/pages/adminOverview.test.tsx`, `client/src/pages/goal/admin/admin.goal.test.tsx` pass.
- Gate: `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 29,686 passed / 70 skipped with 13 failed files that are the 4 known macOS script flakes (`branchHygiene`, `classifyCiChange`, `syncClone`, `syncTidy`) and 9 load flakes that pass alone (`shellParts.goal`, `explore`, `jobAsk`, `jobLinkPrefill`, `goalPostOpportunity`, `postOpportunity`, `jobLinkPreview.roleTitle`, `seekerAgentBlocks`, `wallCareersPicksRoutes`).

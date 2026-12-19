# ADMIN-demand-operator-excluded: the D-064 corridor list counts operator-domain requests as external waiting demand

| Field | Value |
|---|---|
| Task / tier | `ADMIN-demand-operator-excluded` / Tier 2 |
| Lane / branch | `admin-demand-operator-excluded` / `agent/queue/admin-demand-operator-excluded` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `2f889486a`, D-704 |

## Why

The admin flow-health page's "Waiting demand by company" table is the founder's D-064 corridor list:
"Where seekers are waiting and for how long — choose a corridor from this, never from a guess"
(`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:83-84`).

D-593 and D-610 fix one rule for referrer supply: the operator's own domains — `skipwait.me` (the
launch-seed own company), `SANDBOX_DOMAIN` = `reviewer.skipwait.me` and the admin mailbox domain, from
`operatorDomains()` (`server/flowBaseline.ts:28-32`) — are not marketplace supply. `buildFlowBaseline`
excludes them from verified coverage and active external referrers (`server/flowBaseline.ts:65,155-165`),
and `computeCoverageGaps` counts coverage with the same rule (`shared/flowBaseline.ts:157-190`).

The waiting-demand path does not apply that exclusion:

- `buildFlowBaseline` (`server/flowBaseline.ts:79-91`) accumulates `waitingByDomain` from every pending
  unassigned request, operator domains included. It feeds `coverage.waitingAsks`
  (`server/flowBaseline.ts:169`) and `demand` (`server/flowBaseline.ts:173`).
- `computeCoverageGaps` (`shared/flowBaseline.ts:176-190`) filters waiting requests by
  `verifiedCoverage === 0` while `countVerifiedCoverageByDomain` excludes operator referrers, so a
  pending request at an operator domain is reported as an uncovered "Company coverage gap" with
  `verifiedCoverage: 0` even though the operator itself is the only verified referrer there.

A fixture run on main `ad00f0649` (same files on `2f889486a`; today): one pending unassigned request at
`skipwait.me` created two days before `nowMs`, with one verified referrer at `skipwait.me`,
`operatorDomains: ["skipwait.me"]`:

```
DEMAND   [{"companyDomain":"skipwait.me","waitingAsks":1,"oldestWaitingDays":2,"verifiedReferrers":0}]
COVERAGE []
GAPS     [{"companyDomain":"skipwait.me","waitingRequests":1,"verifiedCoverage":0}]
```

The same fixture through `computeCoverageGaps` also reports `reviewer.skipwait.me` today
(`server/flowHealth.test.ts:80-90` pins that expectation with the comment "only the demo referrer
'covers' it"). The public demand list already skips the operator slug (`shared/companyDemand.ts:67,99`)
and the sandbox seeker (`server/companyDemand.ts`), so only the admin corridor readings still treat
operator domains as external market demand. The founder's reading and the panel advice to invite at a
"Company coverage gap" can point at skipwait.me itself instead of a real external company.

No open row or pull request covers this (`ADMIN-waiting-demand-all` and `ADMIN-baseline-sandbox-exclusion`
are done; `ADMIN-flow-health-coverage` is done and covers referrer coverage, not waiting demand).

## What to build (`owns`)

- **`server/flowBaseline.ts`**: in `buildFlowBaseline`, skip a request whose normalised `companyDomain`
  is in the same `operatorDomains()` list when accumulating `waitingByDomain`, so `demand` and
  `coverage.waitingAsks` count external market demand only. Keep the weekly asks/outcomes/`uncovered`
  buckets and every other metric unchanged (operator asks stay counted as asks in the weekly history).
- **`shared/flowBaseline.ts`**: in `computeCoverageGaps`, skip waiting requests whose normalised
  `companyDomain` is in `operatorDomains` (the parameter it already receives). Keep the verified
  coverage rule, sort and `limit`.
- **`server/flowBaseline.test.ts`** (red first): a pending unassigned request at `skipwait.me` with a
  verified `skipwait.me` referrer does not appear in `demand` or `coverage.waitingAsks`; an
  external-domain waiting request in the same fixture still appears; the existing baseline tests stay
  green (update only the operator-domain expectation in the D-593 fixture if it asserted the operator
  request).
- **`server/flowHealth.test.ts`** (red first): `computeCoverageGaps` with a waiting request at
  `skipwait.me` or `reviewer.skipwait.me` does not return it as a gap; an external uncovered company
  still is returned; largest-first and limit stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

## 10/10 precheck (D-437)

- **Any admin:** the "Waiting demand by company" and "Company coverage gaps" panels name only external
  companies; a skipped operator request is never shown as a corridor to invite; loading, empty and error
  states are unchanged.
- **Truth:** operator activity is not marketplace supply on every count, matching the coverage rule
  already on the same screen (D-593, D-610); no real external demand is dropped.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **No new cost or risk:** read-only aggregate, no provider call, no schema change.
- **Failure stays honest:** a failed read shows the error state, never zeros.

## Acceptance

- Red-first tests fail before the filters and pass after; the baseline, flow-health, admin-ops and
  directory suites stay green.
- Live admin readback of `/admin/flow-health` after deploy: no operator domain appears in "Waiting
  demand by company" or "Company coverage gaps".

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no
dependency, no provider call, no price, money-rule, login, identity or privacy change (aggregates only).

## Status

- ADMIN-demand-operator-excluded: in progress — DeepSeek V4.1 Flash 1214 · b1aa — 2026-12-19 — branch agent/queue/admin-demand-operator-excluded — claimed from the picker; red-first tests next.
- ADMIN-demand-operator-excluded: done — DeepSeek V4.1 Flash 1214 · b1aa — 2026-12-19 — branch agent/queue/admin-demand-operator-excluded (D-704, D-064, D-018, D-593, D-610). `buildFlowBaseline` skips pending unassigned requests whose normalised `companyDomain` is in `operatorDomains()` when accumulating `waitingByDomain`, so `demand` and `coverage.waitingAsks` count external market demand only; the weekly asks/outcomes/`uncovered` buckets stay unchanged. `computeCoverageGaps` skips waiting requests at operator domains while keeping the verified coverage rule, largest-first sort and limit. No schema, migration, API shape, panel copy, switch, environment key, dependency, provider call, price, money, login, identity or privacy change. Proof: red-first `server/flowBaseline.test.ts` and `server/flowHealth.test.ts` failed 4 tests before the filters (operator domains in demand and gaps) and pass 32/32 after; baseline/flow-health/admin-ops suites 75/75 and company-directory suites 153/153; `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0; scope-check 6 owned paths. Unverified until deploy: live `/admin/flow-health` shows no operator domain in "Waiting demand by company" or "Company coverage gaps".

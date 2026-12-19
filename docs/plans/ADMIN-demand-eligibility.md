# ADMIN-demand-eligibility: the D-064 corridor list counts suspended and admin accounts' requests that the public demand rule excludes

| Field | Value |
|---|---|
| Task / tier | `ADMIN-demand-eligibility` / Tier 2 |
| Lane / branch | `admin-demand-eligibility` / `agent/queue/admin-demand-eligibility` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `7f0023dd5`, D-710 |

## Why

The product has one published definition of live demand (D-086, `shared/companyDemand.ts:81-85`
`countsAsDemand`): a pending request counts only while it is live, and a suspended user, a suspended
canonical person and an admin account never count
(`shared/companyDemand.test.ts:124-127`: "counts nothing for a suspended user, a suspended person, an
admin, an unlisted domain or the operator company"). The public demand list and the company-page
demand line use that rule.

The D-064 corridor list on `/admin/flow-health` does not:

- `server/flowBaselineSource.ts:15,35-39` `loadRequests` returns every request except the sandbox
  seeker's, and `BaselineRequestRow` carries no user, role or suspension field;
- `server/flowBaseline.ts:89` adds every pending unassigned request (operator domains were excluded by
  D-704) to `waitingByDomain`, feeding `coverage.waitingAsks` (`:171`) and `demand` (`:175`) — the
  table the founder reads to choose a corridor ("choose a corridor from this, never from a guess",
  `GoalFlowBaselinePanel.tsx:83-84`);
- `server/db.ts:4542` flow-health's requests select is `{ id, companyDomain: jobs.company, status,
  referrerId }` filtered only by `notSandbox`, and `computeCoverageGaps(referrerProfiles, requests,
  operatorDomains())` (`:4565`) reports those rows as "Company coverage gaps".

So an admin account's test request or a suspended person's still-pending request is counted as real
external waiting demand in the founder's corridor list (and can show as an uncovered gap) while the
public demand list reports `{ "state": "none" }` for the same request.

Fixture run on main `7f0023dd5`: with one pending unassigned request at `acme.com` created 2 days
before `nowMs`, an admin-role seeker row and a suspended-user seeker row both give
`countDemandPeople` people `0` and `toPublicDemand` `{"state":"none"}`, while `buildFlowBaseline` on
the same pending request returns:

```
BASELINE demand: [{"companyDomain":"acme.com","waitingAsks":1,"oldestWaitingDays":2,"verifiedReferrers":0}]
```

No open row or pull request covers this (`ADMIN-waiting-demand-all`, `ADMIN-baseline-sandbox-exclusion`,
`ADMIN-flow-health-coverage` and `ADMIN-demand-operator-excluded` are done and cover other rules).

## What to build (`owns`)

- **Shared rule**: export the admin/suspended/person-suspended exclusion from `shared/companyDemand.ts`
  (or move it to a shared helper both modules import) so the public demand list, the D-018 baseline and
  flow health use one predicate, no duplicated condition list.
- **`server/flowBaselineSource.ts`**: carry the seeker eligibility fields onto `BaselineRequestRow`
  (user role, user suspended, canonical-person suspended) from the request query's join to `users` and
  `canonicalPeople`; keep the sandbox seeker exclusion and all existing columns.
- **`server/flowBaseline.ts`**: skip a pending request whose seeker the shared predicate excludes when
  accumulating `waitingByDomain` (so `demand` and `coverage.waitingAsks` count eligible external demand
  only). Weekly asks/outcomes/`uncovered`, the funnel and every other metric stay unchanged.
- **`shared/flowBaseline.ts`**: `computeCoverageGaps` applies the same shared predicate to
  `CoverageGapRequest` (extend it with optional seeker eligibility fields) so suspended/admin rows are
  not reported as company coverage gaps.
- **`server/db.ts`**: `getReferralFlowHealth` selects the seeker role/suspension fields with the
  requests (join `users` and `canonicalPeople`) and passes them to `computeCoverageGaps`; funnel counts,
  sandbox exclusion and admin-only no-store stay unchanged.
- **`server/flowBaseline.test.ts`** (red first): a pending unassigned admin-role request, a
  suspended-user request and a suspended-person request do not appear in `demand` or
  `coverage.waitingAsks`; an eligible request in the same fixture still does; existing baseline tests
  stay green.
- **`server/flowHealth.test.ts`** (red first): `computeCoverageGaps` with an admin or suspended seeker
  waiting request does not return it as a gap; an eligible uncovered company still is returned;
  largest-first and `limit` stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

## 10/10 precheck (D-437)

- **Any admin:** the "Waiting demand by company", "Verified coverage by company" and "Company coverage
  gaps" panels count the same eligible live demand as the public demand rule; loading, empty and error
  states are unchanged.
- **Truth:** suspended users, suspended canonical people and admin accounts never count as marketplace
  demand on any surface (D-086); weekly history and the funnel keep recording what happened.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **No new cost or risk:** read-only aggregate, no provider call, no schema change.
- **Failure stays honest:** a failed read shows the error state, never zeros.

## Acceptance

- Red-first tests fail before the shared predicate and filters and pass after; the baseline,
  flow-health, admin-ops and company-demand suites stay green.
- Live admin readback of `/admin/flow-health` after deploy: an admin/suspended request is not counted
  in the corridor tables.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no
dependency, no provider call, no price, money-rule, login, identity or privacy change (aggregates only).

## Status

- ADMIN-demand-eligibility: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 70cb — 2026-12-19 — branch agent/queue/admin-demand-eligibility — D-086 eligibility rule applied to waiting demand and Company coverage gaps (shared predicate; flowBaseline source/db joins); red-first 2 failed then 72 passed, adjacent 52 passed, pnpm check clean, scope 10 owned paths; PR #3517; landing waits on live release recovery (D-212).
- ADMIN-demand-eligibility: done — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 70cb — 2026-12-19 — branch agent/queue/admin-demand-eligibility (D-710, D-064, D-086, D-018). One shared isDemandEligibleSeeker rule (admin role, suspended user, suspended canonical person) in shared/companyDemand.ts (countsAsDemand uses it) is applied by shared/flowBaseline.ts computeCoverageGaps; server/flowBaselineSource.ts and server/db.ts getReferralFlowHealth load role/userSuspended/personSuspended via left joins to users/canonicalPeople, and server/flowBaseline.ts skips ineligible pending requests in waitingByDomain, so demand, coverage.waitingAsks and coverageGaps count only eligible live external demand while weekly asks/outcomes/uncovered, funnel, sandbox exclusion and public demand behavior stay unchanged. Red-first tests failed 2 before the change and pass after: flowBaseline/flowHealth/companyDemand 72/72; adjacent suites 52/52; pnpm check clean; scope-check 10 owned paths; required CI run 50446990093 green on 0d25507f7; PR #3517. Live admin readback of /admin/flow-health after deploy is unverified.

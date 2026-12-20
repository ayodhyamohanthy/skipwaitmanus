# ADMIN-flow-health-funnel-scope: the admin flow-health "Referral funnel" and activation funnel count operator-domain, admin and suspended asks

| Field | Value |
|---|---|
| Task / tier | `ADMIN-flow-health-funnel-scope` / Tier 2 |
| Lane / branch | `admin-flow-health-funnel-scope` / `agent/queue/admin-flow-health-funnel-scope` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `dc92a6ca5`, D-801 (D-800 on `agent/queue/admin-baseline-weekly-scope`) |

## Why

The admin flow-health page shows two funnel surfaces above the D-018 baseline:

- the **Referral funnel** cards (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:74-79`):
  Requests created ("Private Job Seeker requests routed"), Requests claimed, Decisions recorded and
  Waiting for coverage ("Pending requests at companies with no available verified employee yet");
- the **Activation funnel** table (last 30 days): Sign in, Request sent, Seen by a verified referrer,
  Accepted, Referred.

The same endpoint's coverage-gap table (`server/db.ts:4577`) and the baseline's "Waiting demand by company"
(`server/flowBaseline.ts:103`, D-704/D-710) apply the real-ask scope: `isDemandEligibleSeeker`
(`shared/companyDemand.ts:81-86`: not an admin account, not a suspended user, not a suspended canonical
person; pinned by `shared/companyDemand.test.ts:124-127`) and the operator-domain exclusion
(`!operatorSet.has(domain)`: `skipwait.me`, the sandbox domain and the admin mailbox domain; D-593/D-704).
The activation funnel's sign-in step was scoped to seeker-plane events by D-644 and sandbox events were
excluded by D-712, and the baseline's weekly scope is registered as D-800 (`ADMIN-baseline-weekly-scope`).

Neither funnel request count applies that scope:

- `getReferralFlowHealth` (`server/db.ts:4551`) selects every non-sandbox request with `companyDomain`,
  `role`, `userSuspended` and `personSuspended`, then `buildFlowHealthFunnel(requests, funnelTransitions)`
  (`server/db.ts:4579`; builder `server/flowHealthFunnel.ts:55-79`) returns `requestsCreated: requests.length`
  and `waitingForCoverage: requests.filter(pending && waitingForCoverage).length` with no demand-eligibility
  or operator-domain check. `FlowHealthFunnelRequest` (`:26-31`) does not even carry those fields.
- The activation funnel's request cohort (`server/db.ts:4565-4566`) is `createdAt >= since` and non-sandbox
  only; `buildActivationFunnel` (`shared/activationFunnel.ts:143`) filters by window and `sandboxSeekerId`
  only, so `request_sent` (`:185`, `requests.length`), `seen_by_referrer` (`:186`), `accepted` (`:187`) and
  `referred` (`:188`) all count requests from admin accounts, suspended users/persons and operator domains.

So the cards at the top of the page can show a larger "Requests created" / "Waiting for coverage" /
"Request sent" count than the coverage-gap table and baseline demand sitting directly below them for the
same rows, and the card detail "Pending requests at companies with no available verified employee yet" is
untrue for the operator/admin/suspended rows it includes.

### Fixture run (main `dc92a6ca5`, temporary `/tmp` tsx script, not committed)

Clock `nowMs` 2026-12-20 12:00 UTC; operator domains `["skipwait.me", "reviewer.skipwait.me"]`; four requests
created 1 hour before `nowMs`, all pending, unassigned and `waitingForCoverage: true`:

1. `acme.com`, ordinary seeker (id 11) — the one real ask;
2. `acme.com`, `role: "admin"` (id 12);
3. `acme.com`, `userSuspended: true` (id 13);
4. `skipwait.me`, ordinary seeker (id 14) — operator domain.

```
FIXTURE flowHealthFunnel: {"requestsCreated":4,"requestsClaimed":0,"decisionsRecorded":0,"waitingForCoverage":4}
FIXTURE activationFunnel steps: [{"key":"request_sent","label":"Request sent","measured":true,"count":4,"conversionPct":null},{"key":"seen_by_referrer","label":"Seen by a verified referrer","measured":true,"count":0,"conversionPct":0}]
FIXTURE coverageGaps (same rows): [{"companyDomain":"acme.com","waitingRequests":1,"verifiedCoverage":0}]
FIXTURE demand eligible per row: 1:true,2:false,3:false,4:true
```

The Referral funnel says **4 created / 4 waiting for coverage** and the activation funnel says
**4 request sent**, while the coverage-gap table for the same rows says **one waiting request** at
`acme.com`. The real-ask answer is **requestsCreated 1, waitingForCoverage 1, request_sent 1**.

No open row or pull request covers these funnel surfaces: `ADMIN-waiting-coverage-flag` (D-733),
`ADMIN-activation-signin-plane` (D-644), `ADMIN-funnel-sandbox-exclusion` (D-712) and
`ADMIN-flow-health-funnel` (D-637) are done; the D-800 row (`ADMIN-baseline-weekly-scope`) owns
`server/flowBaseline.ts` and its weekly table/north-star share only, and `ADMIN-flow-health-coverage`
(D-610) covers the coverage-gap table itself.

## What to build (`owns`)

- **`server/flowHealthFunnel.ts`**: extend `FlowHealthFunnelRequest` with the fields the query already
  reads (`companyDomain?`, `role?`, `userSuspended?`, `personSuspended?`), accept the operator domains
  (an options argument or parameter, defaulting to none so existing calls stay valid), and apply one
  real-ask predicate — `!operatorSet.has(companyDomain.trim().toLowerCase()) && isDemandEligibleSeeker(request)`
  (import `isDemandEligibleSeeker` from `../shared/companyDemand`) — to the request list before
  `requestsCreated`, the claimed/decided sets, `waitingForCoverage` and the request-id filter for
  transitions. Keep the existing claim/decision/legacy rules, counts-only shape and every key unchanged.
- **`server/db.ts` (`getReferralFlowHealth`, around `:4551` and `:4579`)**: pass `operatorDomains()` (already
  called at `:4577`) into `buildFlowHealthFunnel`. Keep the existing request query and coverage-gap call.
- **`shared/activationFunnel.ts`**: extend `ActivationFunnelRequestRow` with optional `companyDomain`,
  `role`, `userSuspended`, `personSuspended` and `ActivationFunnelInput` with optional
  `operatorDomains?: readonly string[]`; after the window + sandbox filter at `:143`, drop requests where the
  domain is an operator domain or `isDemandEligibleSeeker` is false, so `request_sent`, `seen_by_referrer`,
  `accepted` and `referred` all use the real-ask cohort. Keep the sign-in step, sandbox/plane rules and
  every label/conversion formula unchanged.
- **`server/db.ts` (`getReferralFlowHealth`, around `:4565-4566` and `:4589`)**: join `jobs`, `users` and
  `canonicalPeople` on the activation request query the same way the `:4551` request query does, select
  `companyDomain`, `role`, `userSuspended` and `personSuspended`, and pass `operatorDomains()` into
  `buildActivationFunnel`.
- **`server/flowHealthFunnel.test.ts`** (red first): one real pending waiting ask beside an admin-role ask,
  a suspended-user ask, a suspended-person ask and an operator-domain ask gives
  `{ requestsCreated: 1, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 1 }`; transitions on
  excluded request ids do not count; an excluded request does not become a claim/decision; existing fixtures
  stay green.
- **`shared/activationFunnel.test.ts`** (red first): the same excluded rows beside one real request give
  `request_sent` 1, `seen_by_referrer` 1 (when the real ask has `coverageVisibleAt`), `accepted` and
  `referred` from the real ask only; sandbox, window and D-644/D-712 fixtures unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/db.ts` with other open rows; whoever lands second merges current main and keeps both changes.
The D-800 row changes `server/flowBaseline.ts` and its test, not these funnel files; both fixes use the same
`isDemandEligibleSeeker` predicate.

## 10/10 precheck (D-437)

- **Any admin:** the top Referral funnel cards, the activation funnel's request steps, the coverage-gap table
  and the baseline's demand row report the same real-ask cohort; the "Private Job Seeker requests routed"
  and "Pending requests at companies with no available verified employee yet" details are true; loading,
  empty and error states unchanged.
- **Truth:** one scope predicate reused from the demand rule (`isDemandEligibleSeeker` + operator domains);
  no invented requests or counts; admin/suspended/operator rows never inflate the funnels.
- **Failure stays honest:** empty lists and missing optional fields behave as today; existing fixed-clock
  fixtures keep their answers.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **Reversible / no new cost:** one predicate per builder; no schema, migration, API shape, panel copy,
  switch, environment key, dependency or provider call.

## Acceptance

- Red-first tests fail before the change (funnels count the excluded asks) and pass after; existing
  `flowHealthFunnel`, `activationFunnel`, `funnelSandboxExclusion`, `flowHealth` and admin-ops suites stay
  green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; a live `/admin/flow-health` readback after
  deploy confirms the Referral funnel and activation request counts match the real-ask cohort.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no dependency,
no provider call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `dc92a6ca5` (temporary `/tmp` tsx script; `buildFlowHealthFunnel`,
  `buildActivationFunnel`, `computeCoverageGaps`): clock 2026-12-20 12:00 UTC, four pending unassigned
  `waitingForCoverage` asks (one real `acme.com`, one admin-role, one suspended user, one `skipwait.me`
  operator) → Referral funnel `requestsCreated 4, waitingForCoverage 4`; activation `request_sent 4`;
  coverage gaps `acme.com waitingRequests 1`.
- Code on main `dc92a6ca5`: `server/flowHealthFunnel.ts:26-31,55-79`; `shared/activationFunnel.ts:54-81,143,185-188`;
  `server/db.ts:4551,4565-4566,4577,4579,4589`; `shared/companyDemand.ts:81-86`; `shared/companyDemand.test.ts:124-127`;
  `shared/flowBaseline.ts:186-196`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:74-79,86-109,199-203`.
- Decisions: D-018, D-054, D-086, D-593, D-610, D-637, D-644, D-704, D-710, D-712, D-733, D-800, D-153,
  D-437, D-528, D-434, D-200, D-085.

## Status

- ADMIN-flow-health-funnel-scope: in progress — DeepSeek V4.1 Flash 1214 · 39d5 — 2026-12-20 — branch agent/queue/admin-flow-health-funnel-scope

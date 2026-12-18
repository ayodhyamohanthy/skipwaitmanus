# ADMIN-flow-health-coverage: admin flow health counts every referrer profile as verified coverage

| Field | Value |
|---|---|
| Task / tier | `ADMIN-flow-health-coverage` / Tier 2 |
| Lane / branch | `admin-flow-health-coverage` / `agent/queue/admin-flow-health-coverage` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `1baf7134b`, D-610 |

## Why

The admin `/admin/flow-health` page carries two verified-coverage readings on one screen:

- the D-018 baseline's "Verified coverage by company" (`server/flowBaseline.ts:65, 226`) counts only
  verified, unsuspended referrers and excludes operator domains (`operatorDomains()`: the launch seed's
  own domains, `SANDBOX_DOMAIN` = `reviewer.skipwait.me` and the admin mailbox domain, D-593); the
  directory's presence rule is the same (`server/companyDirectory.ts:37`, D-536); and
- the flow-health "Company coverage gaps" panel (`GoalAdminFlowHealth.tsx:132-135`) prints its
  `verifiedCoverage` from `getReferralFlowHealth` (`server/db.ts:4515-4540`), which builds
  `coverageByCompany` from every `profiles` row with `accountType = "referrer"` and a truthy
  `workEmailDomain` (lines 4525-4533): no work-email verification, no account or canonical-person
  suspension, and no operator or sandbox domain exclusion.

So a company whose only referrer profile is the demo referrer (`referrer@reviewer.skipwait.me`), an
operator domain (skipwait.me, the admin mailbox domain) or an unverified or suspended account reads
`verifiedCoverage >= 1` in flow health and drops out of the gap list, while the D-018 baseline beside
it shows 0 verified referrers for the same company. The gap list is the panel's own advice for choosing
a corridor to invite ("Use this to improve liquidity with a careful, company-specific invitation",
D-064), so the wrong count hides real gaps. The D-393 (a) boundary is applied on one side only too: the
requests funnel excludes the sandbox seeker's requests (`db.ts:4520-4524`) while the demo referrer's
profile still counts as verified coverage. No test covers these numbers (the route suite mocks
`getReferralFlowHealth`), and no open row or PR covers it.

## What to build (`owns`)

- **`shared/flowBaseline.ts`** (or a shared module beside it): export the baseline's one
  verified-referrer predicate (accountType referrer, work email verified, account and canonical person
  not suspended) beside `isExternalReferrerDomain`, so `buildFlowBaseline` and the flow-health read
  cannot drift.
- **`server/flowBaseline.ts`**: use that exported predicate in place of its private `isVerified`.
- **`server/db.ts`**: `getReferralFlowHealth` reads the fields the predicate needs
  (`workEmailDomain`, `workEmailVerifiedAt`, account suspension, canonical-person suspension) with the
  same `operatorDomains()` exclusions as the baseline, and computes `coverageGaps` from that count.
  Keep `coverageGaps` the largest 12 by waiting requests; keep the funnel counts, sign-in code step,
  instrumentation and revenue unchanged.
- **Tests**: a new `server/flowHealth.test.ts` (red first) for the pure coverage helper and for
  agreement with `buildFlowBaseline` on one fixture source: the demo referrer, operator domains,
  unverified and suspended referrers do not count; a verified referrer counts; a coverage gap appears
  in both readings; the route tests still pass.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema change, no migration, no switch, no environment key, no dependency, no provider call, no
price, money-rule, login, identity or privacy change (aggregates only; these counts are already on the
admin page).

## 10/10 precheck (D-437)

- **Any admin:** the "Verified coverage" column and the coverage gap list agree with the D-018 baseline
  and `/api/companies` on the same screen; the empty state says no company has a verified referrer yet;
  loading and error states are explicit.
- **Truth:** one verified-referrer predicate for both reads; operator and sandbox domains never count as
  marketplace supply (D-593, D-393); a real gap is never hidden behind the demo or an operator profile.
- **Privacy:** aggregate counts only; no person, email or profile row leaves the server; admin-gated.
- **No new cost or risk:** read-only aggregate, no provider call, no schema change.
- **Failure stays honest:** a failed read shows the error state, never zeros.

## Acceptance

- Red-first tests fail before the shared predicate and flow-health change and pass after; the baseline,
  flow-health, admin-ops and directory suites stay green.

Ran for 0 s.

## Status

- ADMIN-flow-health-coverage: done — 3f66fd83a — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · ef3f — 2026-12-19 — branch agent/queue/admin-flow-health-coverage — one shared verified-referrer rule and coverage-gap helper in shared/flowBaseline.ts now drive both buildFlowBaseline and getReferralFlowHealth (query joins users/canonicalPeople, reads workEmailVerifiedAt/userSuspended/personSuspended, applies operatorDomains() exclusions; coverageGaps still largest 12 waiting); red-first server/flowHealth.test.ts failed 5/5 before the change and passes 5/5 after, flowBaseline 22/22 and route/directory/admin-ops suites 153/153, pnpm check, token audit, migration lint, deploy triggers and build pass, full vitest 24,117 passed with the 12 failures reproducing on main alone; exact-head CI, landing and live admin readback pending.

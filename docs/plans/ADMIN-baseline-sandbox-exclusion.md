# ADMIN-baseline-sandbox-exclusion: exclude the sandbox demo referrer from the D-018 flow-health baseline

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-sandbox-exclusion` / Tier 2 (admin metrics truthfulness) |
| Lane / branch | `admin-baseline-sandbox-exclusion` / `agent/queue/admin-baseline-sandbox-exclusion` |
| Depends on | none |
| Checked | main `ac792814e`, D-589 |

## Why

The admin-only D-018 baseline panel (`/admin/flow-health`, `GET /api/admin/flow-health` `baseline` block) counts the
demo sandbox referrer as a real external verified referrer.

- The live-QA demo referrer is `referrer@reviewer.skipwait.me` (`shared/sandboxRequests.ts`). Its profile is
  created verified at the company domain `reviewer.skipwait.me` (`server/_core/reviewerLogin.ts:60`;
  `docs/plans/OPS-live-qa-runner.md`: "The referrer demo account is verified at the company domain
  `reviewer.skipwait.me`").
- The live-QA referrer journey (`scripts/live-qa-referrer-journey.mjs`) makes two sandbox requests each run,
  accepts one, steps back and passes the other; those calls write `referralTransitionEvents` rows whose actor is
  the demo referrer (actions `claim`, `approve`, `pass`, `step_back`). The same sandbox accounts produced the 65
  Wipro and 5 Stripe decisions measured live on 2026-12-18 in D-582.
- `server/flowBaseline.ts` `operatorDomains()` returns only the `skipwait.me` seed domain (`LAUNCH_COMPANY_SEED`
  slug `skipwait`) plus the admin mailbox domain. With `SKIPWAIT_ADMIN_EMAIL` on `skipwait.me`, that is
  `["skipwait.me"]`. `shared/flowBaseline.ts` `isExternalReferrerDomain` is an exact match, so
  `reviewer.skipwait.me` is treated as external.
- `buildFlowBaseline` therefore:
  - puts the demo referrer in `coverageByDomain` (it passes `isVerified`), so "Verified coverage by company"
    renders a `reviewer.skipwait.me` row with one verified/available referrer and the "No company has a verified
    referrer yet" empty state cannot show when only the demo referrer exists;
  - counts the demo referrer's transitions in `externalReferrers.activeLast7Days` / `activeInWindow`, because
    `ACTIVITY_ACTIONS` includes `claim`, `approve`, `pass` and the loop only filters on the profile's verified
    state and `isExternalReferrerDomain`. A live-QA run in the last 7 days is always one "external active
    referrer" even when real external supply is zero.
- The panel's own copy says "Operator domains excluded" and "Operator activity never counts as marketplace
  supply, so these domains are excluded"; D-018 defines the panel's supply row as "weekly active external
  referrers (operator domains excluded)", and `shared/sandboxRequests.ts` (D-393) says "No real person is ever
  notified, shown or counted with one."
- `server/companyOutcomeCounts.ts` `outcomeOperatorDomains()` already lists `skipwait.me`,
  `reviewer.skipwait.me` and the admin mailbox domain; `server/flowBaseline.ts` is the outlier.
- `server/flowBaselineSource.ts` `loadRequests` already excludes the sandbox seeker's requests (D-393), so the
  ask/outcome/decision totals are clean; only the supply counts leak.

The admin endpoint itself requires administrator sign-in and was not read live by a session; the finding is
proven from the checked code paths and the fixed sandbox identity.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: import `SANDBOX_DOMAIN` from `../shared/sandboxRequests` and include it in
  `operatorDomains()` so the baseline's excluded list names `reviewer.skipwait.me` (matching
  `outcomeOperatorDomains`); filter the verified coverage list to external domains
  (`isVerified(row) && isExternalReferrerDomain(row.workEmailDomain, operator)`) so demo and operator-domain
  accounts produce no "Verified coverage by company" row and do not affect uncovered counts; the existing
  `isExternalReferrerDomain` check on active referrers then excludes the demo domain from
  `externalReferrers`.
- **`server/flowBaseline.test.ts`**: update the `operatorDomains` expectation; add red-first cases — a verified
  `reviewer.skipwait.me` referrer's transitions do not count in `externalReferrers` and it has no coverage row;
  real referrers and their transitions still count; only-demo coverage is empty; existing explicit-operator
  fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. `server/db.ts` `getReferralFlowHealth` also builds a coverage map from unfiltered
referrer profiles (its coverageGaps list only shows real waiting requests and never the reviewer domain), and
the switched-off signals already tracked by D-582 are unchanged; this row changes neither. No schema, migration,
switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## 10/10 precheck (D-437)

- **Truth:** every supply number on the D-018 baseline is a real external referrer; the excluded-domains list
  shows `skipwait.me` and `reviewer.skipwait.me`, and the demo referrer appears nowhere in coverage, demand or
  active supply.
- **Any admin, desktop or phone:** the panel renders the same shape and loading/error/offline states; the only
  change is fewer false counts.
- **No new cost or block risk:** a filter in the existing pure aggregation, no new query, table, route, switch
  or dependency; the API contract and `FlowBaseline` schema are unchanged.
- **Privacy:** aggregate counts only, no identity added.

## Acceptance

- Red-first `server/flowBaseline.test.ts` and the affected flow-health/client tests pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact
  head.
- After deploy, an admin readback of `GET /api/admin/flow-health` (signed-in runner or owner) shows
  `externalReferrers.excludedOperatorDomains` includes `reviewer.skipwait.me`, no `reviewer.skipwait.me` row in
  the baseline `coverage`, and `activeLast7Days` does not count the demo referrer.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Live reads on 2026-12-18: `https://skipwait.me/api/health` (`commitSha` `443e9dbf5`), `/api/public-proof`.
- `server/flowBaseline.ts`, `server/flowBaselineSource.ts`, `server/flowBaseline.test.ts`,
  `shared/flowBaseline.ts`, `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`.
- `server/companyOutcomeCounts.ts` (`outcomeOperatorDomains`), `shared/sandboxRequests.ts`,
  `server/_core/reviewerLogin.ts`, `scripts/live-qa-referrer-journey.mjs`, `docs/plans/OPS-live-qa-runner.md`.
- D-018, D-393, D-582, D-437, D-153, D-454.

## Status

- ADMIN-baseline-sandbox-exclusion: done — 5be6c7714 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 53fb — 2026-12-18 — branch agent/queue/admin-baseline-sandbox-exclusion — operatorDomains() now includes SANDBOX_DOMAIN (reviewer.skipwait.me) and buildFlowBaseline filters verified coverage to external domains, so the demo referrer gets no Verified coverage by company row and demo/operator transitions never count in externalReferrers; real referrers still count. Red first: 3 new cases failed on the old aggregation (coverage held reviewer.skipwait.me and skipwait.me rows; operatorDomains lacked reviewer.skipwait.me), then 17/17 flowBaseline pass; 173 flow-health/open-to-referrals tests and 83 admin panel/route tests pass. Gate: pnpm check 0, token audit OK, migration lint 0, deploy triggers OK, pnpm build 0; full local vitest 23,972 passed / 59 skipped / 6 unrelated failures (3 known macOS temp-path scripts + 3 server flakes that pass 31/31 alone). Exact-head CI, landing and live admin readback remain pending.

# ADMIN-waiting-demand-all: waiting demand counts every pending unassigned request, not only the last 28 days

| Field | Value |
|---|---|
| Task / tier | `ADMIN-waiting-demand-all` / Tier 2 |
| Lane / branch | `admin-waiting-demand-all` / `agent/queue/admin-waiting-demand-all` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `50e75ea54`, D-624 |

## Why

The D-018 baseline's "Waiting demand by company" table is the founder's corridor list (D-064: "Aggregate
waiting demand from the panel. Count every waiting ask the same"; the panel says "Where seekers are
waiting and for how long — choose a corridor from this, never from a guess",
`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:83-84`). D-174 removed request expiry, so a
pending request at a company with no referrer stays open indefinitely.

`buildFlowBaseline` (`server/flowBaseline.ts:79-97`) accumulates `waitingByDomain` inside the request
loop **after** `if (!bucket) continue;` (line 86). A pending, unassigned request created before the
28-day window therefore never reaches the waiting-demand block. The same `waitingByDomain` feeds both
the coverage table's `waitingAsks` (`server/flowBaseline.ts:167`) and the demand table (`:171`), so both
understate demand and `oldestWaitingDays`.

Fixture run on main `50e75ea54`: one pending unassigned request at `old.example` created 40 days before
`nowMs` and one at `new.example` created 2 days before returns
`demand: [{ companyDomain: "new.example", waitingAsks: 1, oldestWaitingDays: 2, verifiedReferrers: 0 }]`
— `old.example` is absent. The test comment at `server/flowBaseline.test.ts:65-67` says the Sep 18
pending ask "does still show up in waiting demand below", but the code drops it, and no test asserts an
out-of-window waiting ask. The weekly buckets, `uncovered` and `referredWithin7DaysPct` are correctly
windowed and stay that way.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: compute `waitingByDomain` from every request with
  `status === "pending" && referrerId === null` regardless of its creation week (move the block before
  the bucket `continue`), so `demand` and `coverage.waitingAsks` count all current waiting demand and
  `oldestWaitingDays` is the true oldest. Keep the weekly buckets, `uncovered`, `referredWithin7DaysPct`,
  decision latency and every other metric windowed exactly as they are.
- **`server/flowBaseline.test.ts`** (red first):
  - a pending unassigned request created 40 days before `nowMs` appears in `demand` with
    `waitingAsks: 1` and `oldestWaitingDays: 40`, and in `coverage.waitingAsks` for its company;
  - a company with an old and a recent waiting ask counts both and reports the old one's age;
  - out-of-window non-waiting asks (approved, claimed, withdrawn) stay out of `demand` and out of the
    weekly buckets and `uncovered`;
  - existing baseline, flow-health, admin-ops and directory suites stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no
dependency, no provider call, no price, money-rule, login, identity or privacy change (aggregates only;
these counts are already on the admin page).

## 10/10 precheck (D-437)

- **Any admin:** the "Waiting demand by company" and "Verified coverage by company" tables count every
  pending unassigned request, including older than 28 days; the oldest waiting age is the true oldest;
  loading and error states are unchanged.
- **Truth:** current waiting demand is not windowed; weekly outcomes stay windowed; the panel's own copy
  and the test comment become true.
- **Privacy:** aggregate counts only; no person, email or request text leaves the server; admin-gated.
- **No new cost or risk:** read-only aggregate, no provider call, no schema change.
- **Failure stays honest:** a failed read shows the error state, never zeros.

## Acceptance

- Red-first tests fail before the change and pass after; the baseline, flow-health, admin-ops and
  directory suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check
  and `pnpm build`; required CI green on the exact head; live admin readback and 1280/390 captures.

## Status

- ADMIN-waiting-demand-all: done — 434ca66db — DeepSeek V4.1 Flash 1214 Free · e5eb — 2026-12-19 — branch agent/queue/admin-waiting-demand-all (D-624). `server/flowBaseline.ts` now records pending unassigned requests in `waitingByDomain` before the weekly bucket check, so `demand` and `coverage.waitingAsks` count every current waiting request regardless of age and `oldestWaitingDays` is the true oldest; weekly buckets, `uncovered`, `referredWithin7DaysPct`, decision latency and every other metric stay windowed. Red first: `server/flowBaseline.test.ts` new cases failed 2/2 for missing out-of-window demand and the wrong oldest age; after the fix 25/25 pass, and baseline, flow-health, admin-ops and directory suites 223/223. Gate on branch merged with main `3c667bbab`: `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` pass; full Vitest 24,372 passed / 59 skipped / 6 failed (3 known macOS script-process tests that fail the same way on main alone; `opportunityAskRulesStore` 401 and `resumeAutofill` parse error that pass alone). Unverified until landing: exact-head CI, merge, live admin readback and 1280/390 captures.

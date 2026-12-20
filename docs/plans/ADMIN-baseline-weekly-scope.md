# ADMIN-baseline-weekly-scope: the D-018 baseline's weekly table and north-star share count operator-domain and admin/suspended asks

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-weekly-scope` / Tier 2 |
| Lane / branch | `admin-baseline-weekly-scope` / `agent/queue/admin-baseline-weekly-scope` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `64c3933e0`, D-800 |

## Why

The D-018 baseline's **"Waiting demand by company"** row already applies the D-704/D-710 exclusions at
`server/flowBaseline.ts:103`:

```ts
if (request.status === "pending" && request.referrerId === null && !operatorSet.has(domain) && isDemandEligibleSeeker(request)) {
```

`isDemandEligibleSeeker` (`shared/companyDemand.ts:82-86`) drops admin accounts, suspended users and suspended
canonical people (D-086 (2), D-710); `operatorSet` drops `skipwait.me`, the sandbox domain and the admin mailbox
domain (D-704, D-593). The panel's own note says "A baseline starts on the first real ask — nothing here is
backfilled or assumed" (`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:31`).

The **weekly table** directly below it (`server/flowBaseline.ts:109-115`) does not apply that scope: every
request row in the window increments `bucket.asks`, its outcome column and (when its company has no verified
external referrer) `bucket.uncovered`. The **north-star share** (`server/flowBaseline.ts:156-169`) also iterates
every request: `referredWithin7DaysTotal` and `bucket.referredWithin7Days` include those asks, and
`referredWithin7DaysPct` divides by `windowAsks`, the sum of the same buckets. So operator-domain test requests
(e.g. at `skipwait.me`, which by construction has no verified external referrer and therefore counts as
"No coverage"), admin-account requests and suspended accounts' requests inflate the weekly asks, the outcome
columns, the No-coverage column and the north-star denominator — while the "Waiting demand by company" table
beside them excludes the same rows.

### Fixture run (main `fc79a3750`, temporary vitest, then deleted)

Clock `nowMs` 2026-12-20 12:00 UTC; `operatorDomains: ["skipwait.me", "reviewer.skipwait.me", "ops@skipwait.me"]`;
five requests created 2026-12-15 (inside the latest week of 2026-12-14), with one fresh verified `acme.com` referrer:

1. `acme.com`, pending, ordinary seeker — the one real ask;
2. `skipwait.me`, pending, ordinary seeker — operator domain;
3. `acme.com`, pending, `role: "admin"` — admin account;
4. `acme.com`, approved, `userSuspended: true`;
5. `acme.com`, pending, `personSuspended: true`.

```
FIXTURE demand: [{"companyDomain":"acme.com","waitingAsks":1,"oldestWaitingDays":5,"verifiedReferrers":1}]
FIXTURE latest week: {"weekStart":"2026-12-14","asks":5,"accepted":1,"passed":0,"expired":0,"declined":0,"withdrawn":0,"waiting":4,"uncovered":1}
FIXTURE referredWithin7DaysPct: 0
```

The demand row says **1** real waiting ask; the weekly table says **5 asks**, **1 accepted**, **4 waiting** and
**1 no-coverage** from the same rows. The correct real-ask week is **asks 1, accepted 0, waiting 1, uncovered 0**.
(No open row or pull request covers the weekly cohort; D-704 fixed `ADMIN-demand-operator-excluded`, D-710 fixed
`ADMIN-demand-eligibility`, D-593/D-610 fixed supply/coverage, D-736 fixed the Hired outcome, D-601 fixed the
percentage denominator, D-794 fixed the active-referrer freshness rule.)

## What to build (`owns`)

- **`server/flowBaseline.ts`**: define the real-ask scope once — a request counts for the baseline's weekly
  cohort when `!operatorSet.has(domain) && isDemandEligibleSeeker(request)` — and apply it before the weekly
  bucket accumulation (`:109-115`, which also feeds `uncovered`), before `createdById` is used for the latency
  samples (`:95-97`, `:130-135`), and in the referred-within-7-days loop (`:157-167`) so `referredWithin7Days`,
  `referredWithin7DaysTotal`, `windowAsks` and `referredWithin7DaysPct` all use the same real-ask cohort. Keep
  the existing waiting-demand condition (`:103`) and its numbers, expiries, external referrers, coverage,
  coverageSummary and every other field unchanged.
- **`server/flowBaseline.test.ts`** (red first): a week with one real `acme.com` ask beside an operator-domain
  ask, an admin-account ask, and suspended-user/suspended-person asks gives `asks: 1`, `waiting: 1`,
  `accepted: 0`, `uncovered: 0`, and `demand` unchanged at the one real ask; a referred real ask plus a referred
  operator/admin ask gives `referredWithin7DaysPct` over the real asks only (50% with one referred and one
  un-referred real ask, not 25% with the two excluded asks in the denominator); existing fixtures (including
  the fixed 2026-10-16 clock) stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/flowBaseline.ts` and `server/flowBaseline.test.ts` with the open row
`ADMIN-baseline-active-reverify` (PR #3786); whoever lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any admin:** the weekly table, the north-star share and the demand row report the same real-ask cohort; the
  panel note "A baseline starts on the first real ask" is true; loading, empty and error states unchanged.
- **Truth:** one scope predicate reused from the demand rule (`isDemandEligibleSeeker` + `operatorSet`); no
  invented asks or counts; suspended/admin/operator rows never inflate the baseline.
- **Failure stays honest:** existing fixed-clock fixtures and every other baseline metric behave as before; the
  scope is read from the fields `loadRequests` already selects (`role`, `userSuspended`, `personSuspended`,
  `companyDomain`).
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **Reversible / no new cost:** one predicate in the builder; no schema, migration, API shape, panel copy,
  switch, environment key, dependency or provider call.

## Acceptance

- Red-first tests fail before the change (weekly table counts the excluded asks) and pass after; existing
  `flowBaseline`, flow-health and admin-ops suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; a live
  `/admin/flow-health` readback after deploy confirms the baseline's weekly table and north-star share exclude
  operator/admin/suspended asks.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no dependency, no
provider call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `fc79a3750` (temporary vitest file, then deleted): clock 2026-12-20 12:00 UTC,
  `operatorDomains: ["skipwait.me","reviewer.skipwait.me","ops@skipwait.me"]`, one fresh verified `acme.com`
  referrer, five asks created 2026-12-15 → `demand` acme.com waiting 1; latest week `asks: 5, accepted: 1,
  waiting: 4, uncovered: 1`; real-ask answer `asks: 1, accepted: 0, waiting: 1, uncovered: 0`.
- Code on main `fc79a3750`: `server/flowBaseline.ts:15,95-115,130-135,144-169,185-195`;
  `server/flowBaselineSource.ts:15`; `shared/companyDemand.ts:81-86`; `shared/companyDemand.test.ts:124-127`;
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:31,35-39,48,53`.
- Decisions: D-018, D-086, D-593, D-610, D-704, D-710, D-736, D-601, D-794, D-153, D-437, D-528, D-085.

## Status

- ADMIN-baseline-weekly-scope: done — 73b72e12c — DeepSeek V4.1 Flash 1214 · 1411 — 2026-12-20 — branch agent/queue/admin-baseline-weekly-scope — `server/flowBaseline.ts` now defines the real-ask scope once (`!operatorSet.has(domain) && isDemandEligibleSeeker(request)`) and applies it before the weekly bucket accumulation (which feeds `uncovered`), before `createdById` for the latency samples, and in the referred-within-7-days loop, so the weekly table, No-coverage column, latency samples and north-star share count real asks only; the waiting-demand row, expiries, external referrers, coverage and every other field are unchanged. Owns widened to `server/flowHealth.test.ts` for the D-610 agreement test's weekly counts. Red-first: 4 tests failed before the change (D-704/D-710 weekly counts and the two new D-800 tests) and pass after; focused flowBaseline 35/35 and related flowHealth/flowBaselineSource/admin-ops/companyDemand/routes 114/114; `pnpm check` clean. Unverified until deploy: live `/admin/flow-health` readback.

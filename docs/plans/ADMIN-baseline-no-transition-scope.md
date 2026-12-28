# ADMIN-baseline-no-transition-scope: the D-018 baseline "Asks with no state-machine record" row counts operator-domain, admin and suspended asks

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-no-transition-scope` / Tier 2 |
| Lane / branch | `admin-baseline-no-transition-scope` / `agent/queue/admin-baseline-no-transition-scope` |
| Depends on | none |
| Tracked issue | none open (#3466 fixed the window and sandbox only by D-727) |
| Checked | main `f65fbc957`, D-1313, D-1295, D-727, D-907, D-910 |

## Why

The D-018 admin flow-health baseline's **Data quality** panel says "Every data-quality check passed in this window."
when the list is empty (`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:108-109`). The baseline's notes
(D-910, `server/flowBaseline.ts:247-248`) say a data-quality row counts the same real-ask cohort inside the window
as the weekly table: not operator domains, not admin accounts, not suspended people.

The `asks_without_transition` row does not. `buildFlowBaseline` reads
`source.countRequestsWithoutTransitions(windowStartMs)` (`server/flowBaseline.ts:64-66`) and reports it as the
row (`:255-259`). `drizzleFlowBaselineSource.countRequestsWithoutTransitions` (`server/flowBaselineSource.ts:67-78`)
filters only:

```ts
and(
  isNull(referralTransitionEvents.id),
  gte(referralRequests.createdAt, new Date(sinceMs)),
  ...(sandboxSeekerId === null ? [] : [ne(referralRequests.jobSeekerId, sandboxSeekerId)]),
)
```

It never joins `users` or `canonicalPeople`, reads `role` or `suspended`, or checks the company domain. The
weekly table, latency samples, north-star share, expiries, waiting demand, coverage gaps and the sibling
`companies_off_directory` data-quality row all use `isRealAsk` (`server/flowBaseline.ts:108-110`):
`!operatorSet.has(domain) && !operatorSet.has(companyKey(domain)) && isDemandEligibleSeeker(request)`, where
`isDemandEligibleSeeker` rejects `role === "admin"`, `userSuspended === true` and `personSuspended === true`
(`shared/companyDemand.ts:83-87`, D-086/D-710).

So the row counts in-window operator-domain, admin-role, suspended-user and suspended-person asks that the
weekly table beside it excludes. D-727 (`ADMIN-flow-no-transition-window`) added the window and the sandbox
exclusion; D-910 fixed the sibling row's scope with `isRealAsk`; this row was left as a raw SQL count.

### Fixture run (main `f65fbc957`, temporary Vitest file then deleted)

In-memory drizzle (`server/inMemoryDrizzle.testkit.ts`), clock `nowMs` 2026-12-27 12:00 UTC,
`operatorDomains: ["skipwait.me"]`, listed company `acme.com`, no transition events, seven asks:

1. `acme.com`, ordinary seeker, in window — real ask (user 1);
2. `skipwait.me`, ordinary seeker, in window — operator domain (user 1);
3. `acme.com`, `role: "admin"`, in window — admin account (user 3);
4. `acme.com`, user `suspended: true`, in window — suspended user (user 4);
5. `acme.com`, canonical person 50 `suspended: true`, in window — suspended person (user 5);
6. `acme.com`, user 9 `seeker@reviewer.skipwait.me`, in window — sandbox seeker;
7. `acme.com`, ordinary seeker, 60 days ago — outside the window.

```
PROBE countRequestsWithoutTransitions = 5 | window real asks = 1 | dataQuality row = {"id":"asks_without_transition","label":"Asks with no state-machine record","count":5,"hint":"A request row in this window with no transition event at all, sandbox excluded; the next read of that ask should be audited."}
```

The window's weekly table counts **1** real ask, the data-quality row says **5**, and the real-ask answer is **1**
(asks 1, 3, 4 and 5 are operator/admin/suspended; ask 6 is sandbox and ask 7 is old).

## What to build (`owns`)

- **`server/flowBaseline.ts`**: compute the `asks_without_transition` count from the request rows and windowed
  transitions `buildFlowBaseline` already loads, with the same `isRealAsk` predicate the weekly table uses: a
  `transitionedIds` set from `transitions` (every transition for an in-window ask happens after its creation, so
  `loadTransitionsSince(windowStartMs)` covers it), then count requests with `toMs(createdAt) >= windowStartMs`,
  `isRealAsk(request, domain)` true and `!transitionedIds.has(request.id)`. Keep `windowStartMs` as D-727 defined
  it, keep the row's id, label and position, and update the hint to name the scope ("A request row in this window
  with no transition event at all; operator, admin, suspended and sandbox asks excluded; ..."). Keep every other
  baseline card unchanged.
- **`server/flowBaselineSource.ts`**: remove the now-unused `countRequestsWithoutTransitions` from
  `FlowBaselineSource` and `drizzleFlowBaselineSource` (one rule in the builder, not a second SQL predicate that
  can drift). Keep `loadRequests` and every other query unchanged.
- **`server/flowBaselineNoTransition.test.ts`** (red first): rewrite the D-727 test to drive
  `buildFlowBaseline(drizzleFlowBaselineSource(db))` and assert the `asks_without_transition` data-quality row,
  not the source method. Cases: the seven-ask fixture above answers **1**; an added real in-window ask with no
  transition answers 2; a real ask with a transition is not counted; the existing D-727 case (old ask, sandbox
  ask, recent ask with a transition, recent ask without) answers 1 (sandbox and old excluded, transitioned ask
  excluded, recent transition-less ask counted); a real ask at an operator company alias does not count.
- **This packet**: Status line.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/flowBaseline.ts` and `server/flowBaselineSource.ts` with the open `ADMIN-baseline-hired-outcome`
row and the in-flight registration `ADMIN-baseline-paid-subscribers` (PR #5855); whoever lands second merges
current main and keeps both changes and their tests.

## 10/10 precheck (D-437)

- **Any admin:** the "Asks with no state-machine record" row counts the same real asks in the window as the
  weekly table beside it; the panel's "Every data-quality check passed in this window." is true; loading, empty
  and error states unchanged.
- **Truth:** one scope predicate already defined in the builder (`isRealAsk`), one window definition carried from
  D-727; operator, admin, suspended, sandbox and out-of-window asks never inflate the row.
- **Failure stays honest:** a real in-window ask without a transition still counts; existing fixed-clock fixtures
  and every other baseline metric behave as before; the scope is read from rows `loadRequests` already returns.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **Reversible / no new cost:** one predicate reuse in the builder plus removal of the duplicate query; no
  schema, migration, API shape, panel copy, switch, environment key, dependency or provider call.

## Acceptance

- Red-first tests fail before the change (the seven-ask fixture reports 5 instead of 1) and pass after; existing
  `flowBaseline`, flow-health and admin-ops suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; a live
  `/admin/flow-health` readback after deploy confirms the row matches the windowed real-ask cohort.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no dependency, no
provider call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 27 Dec 2026 on main `f65fbc957` (in-memory drizzle, temporary Vitest file then deleted):
  `countRequestsWithoutTransitions` 5, weekly asks 1, `dataQuality` count 5 with seven asks (real, operator
  domain, admin role, suspended user, suspended person, sandbox, 60-day-old).
- Code on main `f65fbc957`: `server/flowBaselineSource.ts:30-44,67-78`; `server/flowBaseline.ts:64-66,108-110,
  247-259`; `shared/companyDemand.ts:83-87`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:108-109`;
  `server/flowBaselineNoTransition.test.ts:1-40`.
- Decisions: D-018, D-086, D-393 (a), D-593, D-704, D-710, D-727, D-800, D-907, D-910, D-153, D-437, D-528, D-085.

## Status

- ADMIN-baseline-no-transition-scope: registered by CEO review (D-1313; D-515 stand-in, money and funnel numbers focus) on 2026-12-27 from main `f65fbc957`; `todo`.
- ADMIN-baseline-no-transition-scope: in progress — ZCode DeepSeek V4.1 Flash 1214 · e259 — 2026-12-27 — branch agent/queue/admin-baseline-no-transition-scope
- ADMIN-baseline-no-transition-scope: built — ZCode DeepSeek V4.1 Flash 1214 · e259 — 2026-12-27 — `ddbfa45f5`: the row is computed in `buildFlowBaseline` from the loaded requests and transitions (`toMs(createdAt) >= windowStartMs`, `isRealAsk`, `!transitionedIds.has(id)`); `countRequestsWithoutTransitions` removed from `FlowBaselineSource` and `drizzleFlowBaselineSource`; hint names the scope; red-first `server/flowBaselineNoTransition.test.ts` drives `buildFlowBaseline` (seven-ask fixture answers 5 → 1); the `flowBaseline`/`flowHealth`/`flowBaselineEmail` fixtures drop the removed method and the D-910 test isolates its row; focused vitest 104/104 (7 files), `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass.
- ADMIN-baseline-no-transition-scope: done — 4c2bb2d36 — verified 2026-12-27 (verification re-sync, D-986) by DeepSeek V4.1 Flash · d1e3 — PR #5937 merged as `4c2bb2d369bacbbd95aad7a119399bf453e0ec30` (an ancestor of main; changed `server/flowBaseline.ts`, `server/flowBaselineSource.ts`, `server/flowBaselineNoTransition.test.ts`, `server/flowBaseline.test.ts`, `server/flowHealth.test.ts`, `server/flowBaselineEmail.test.ts` and this packet): the row is computed in `buildFlowBaseline` over the windowed real-ask cohort (`isRealAsk`, `createdAt >= windowStartMs`, no transition), the duplicate SQL method is removed and the hint names the scope. Merged flow-baseline suites (`flowBaseline`, `flowHealth`, `flowBaselineEmail`, `flowBaselineNoTransition`) 74/74; live API+web `d0864f95fe3a` and Live QA `admin-flow-health` run 52121001769 (PASS at 1280/390/320, release `d0864f95fe3a` stable): signed-in `/admin/flow-health` Baseline section shown, weekly table week 2026-12-21 asks 1, Data quality row "Asks with no state-machine record" count 1 with the new scope hint — matches the windowed real-ask cohort.

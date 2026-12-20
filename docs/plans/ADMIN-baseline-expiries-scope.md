# ADMIN-baseline-expiries-scope: the D-018 baseline Expiries card counts operator, admin, suspended and sandbox expiries

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-expiries-scope` / Tier 2 |
| Lane / branch | `admin-baseline-expiries-scope` / `agent/queue/admin-baseline-expiries-scope` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `68b702292`, D-907 |

## Why

The D-018 baseline's **Expiries** card (`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:53`) reads
"Expiries, last 7 days" and "`N` unclaimed asks expired in the window." Its numbers come from
`server/flowBaseline.ts:135-145`:

```ts
for (const transition of transitions) {
  const at = toMs(transition.createdAt);
  if (transition.action === "expire") {
    expiriesTotal += 1;
    if (at >= nowMs - WEEK_MS) expiriesLast7 += 1;
  }
```

`transitions` is every `referralTransitionEvents` row since the window start
(`server/flowBaselineSource.ts:47-48`, no request filter), so the card counts every `expire` event in the
window — including asks the baseline itself excludes everywhere else:

- **operator domains** (`skipwait.me`, the sandbox domain, the admin mailbox domain) — excluded from
  waiting demand and the weekly cohort by `isRealAsk` (`server/flowBaseline.ts:110`, D-704/D-800);
- **admin accounts and suspended users/persons** — excluded by `isDemandEligibleSeeker`
  (`shared/companyDemand.ts:83-87`, D-086/D-710/D-800);
- **sandbox requests** — `loadRequests` drops the sandbox seeker's rows (`server/flowBaselineSource.ts:36-39`,
  D-393 (a)), so a sandbox ask is not in `requests` at all, yet its `expire` transition still counts.

D-800 (`ADMIN-baseline-weekly-scope`) applied the real-ask scope to the weekly table, latency samples and
north-star share and explicitly kept expiries unchanged; this row closes that remaining field.

### Fixture run (main `68b702292`, temporary tsx script, then deleted)

Clock `nowMs` 2026-12-20 12:00 UTC; `operatorDomains: ["skipwait.me"]`; five request rows created 2026-12-15
(inside the latest week of 2026-12-14), each with an `expire` transition on 2026-12-18, plus one `expire`
transition for request id 99 (a sandbox request absent from `loadRequests`):

1. `acme.com`, closed, ordinary seeker — the one real ask;
2. `skipwait.me`, closed, ordinary seeker — operator domain;
3. `acme.com`, closed, `role: "admin"` — admin account;
4. `acme.com`, closed, `userSuspended: true`;
5. `acme.com`, closed, `personSuspended: true`;
6. request 99 — sandbox request not in `loadRequests`.

```
FIXTURE expiries: {"total":6,"last7Days":6}
FIXTURE latest week: {"weekStart":"2026-12-14","asks":1,"accepted":0,"passed":0,"expired":1,"declined":0,"withdrawn":0,"waiting":0,"uncovered":1}
```

The weekly table says **1 ask, 1 expired**; the Expiries card beside it says **6 unclaimed asks expired in
the window**. The correct real-ask answer is `{ total: 1, last7Days: 1 }`.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: count an `expire` transition only when its request is a real ask — the
  `createdById` map already holds every request that passed `isRealAsk` (`:110,125-126`, set before the
  weekly bucket lookup, so a real ask created before the window still counts when it expires in the window).
  Change the expiry branch (`:142-145`) to `if (transition.action === "expire" && createdById.has(transition.requestId))`.
  Keep the weekly table, latency, north-star share, waiting demand, external referrers, coverage,
  coverageSummary, demandSummary, subscribers and dataQuality unchanged.
- **`server/flowBaseline.test.ts`** (red first): a window with one real `acme.com` ask expiring beside an
  operator-domain ask, an admin-account ask, suspended-user and suspended-person asks, and an expire
  transition for a request id not in `loadRequests` (sandbox) gives `expiries: { total: 1, last7Days: 1 }`;
  a real ask created before the window whose expire transition is inside the window still counts; existing
  fixtures (including the fixed 2026-10-16 clock) stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/flowBaseline.ts` and `server/flowBaseline.test.ts` with the open rows `ADMIN-baseline-hired-outcome`
and `ADMIN-baseline-weekly-scope`; whoever lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any admin:** the Expiries card counts real asks only, matching the weekly table's Expired column and the
  panel's "A baseline starts on the first real ask" note; loading, empty and error states unchanged.
- **Truth:** one scope predicate already defined in the builder (`isRealAsk` via `createdById`); no invented
  or dropped expiries; sandbox, operator, admin and suspended asks never inflate the card.
- **Failure stays honest:** existing fixed-clock fixtures and every other baseline metric behave as before;
  the scope is read from the request rows `loadRequests` already returns.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **Reversible / no new cost:** one condition in the builder; no schema, migration, API shape, panel copy,
  switch, environment key, dependency or provider call.

## Acceptance

- Red-first tests fail before the change (the Expiries card counts the excluded asks) and pass after; existing
  `flowBaseline`, flow-health and admin-ops suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; a live
  `/admin/flow-health` readback after deploy confirms the Expiries card matches the real-ask weekly Expired column.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no dependency, no
provider call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `68b702292` (temporary tsx script, then deleted): clock 2026-12-20 12:00 UTC,
  `operatorDomains: ["skipwait.me"]`, five asks created 2026-12-15 with an `expire` transition on 2026-12-18
  plus an `expire` transition for request id 99 not in `loadRequests` → `expiries: {total: 6, last7Days: 6}`;
  latest week `asks: 1, expired: 1`; real-ask answer `{total: 1, last7Days: 1}`.
- Code on main `68b702292`: `server/flowBaseline.ts:110-111,125-126,135-145,252`;
  `server/flowBaselineSource.ts:36-39,47-48`; `shared/companyDemand.ts:83-87`;
  `shared/flowBaseline.ts:43`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:53`;
  `server/flowBaseline.test.ts:70,98`.
- Decisions: D-018, D-086, D-393 (a), D-593, D-704, D-710, D-800, D-174, D-153, D-437, D-528, D-085.

## Status

- ADMIN-baseline-expiries-scope: done — 2d7f2b9a4 — ZCode · 3dab — 2026-12-20 — branch agent/queue/admin-baseline-expiries-scope. Built: `server/flowBaseline.ts` counts an `expire` transition only when `createdById.has(transition.requestId)` (the map already holds every real ask, including one created before the window); weekly table, latency, north-star share, waiting demand, external referrers, coverage, coverageSummary, demandSummary, subscribers and dataQuality unchanged.
- Evidence: red-first `server/flowBaseline.test.ts` — the D-907 fixture failed with `{ total: 6, last7Days: 6 }` before the change and passes with `{ total: 1, last7Days: 1 }` (latest week `asks: 1, expired: 1`); a real ask created before the window whose expire transition is inside the window still counts; existing fixtures unchanged. Focused suites 7 files / 129 tests pass; `pnpm check`, `pnpm build`, design-token audit, migration lint and deploy-trigger check pass. Live `/admin/flow-health` readback after deploy is reported separately.

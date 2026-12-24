# ADMIN-north-star-pct: the D-038-B "Referred within 7 days" share divides only by referred asks and counts asks outside the window

| Field | Value |
|---|---|
| Task / tier | `ADMIN-north-star-pct` / Tier 2 (admin metrics truthfulness) |
| Lane / branch | `admin-north-star-pct` / `agent/queue/admin-north-star-pct` |
| Depends on | none |
| Checked | main `57d81b78b`, D-599 |

## Why

The admin-only D-018 baseline panel (`/admin/flow-health`, `GET /api/admin/flow-health` `baseline`
block) shows the D-038-B north-star metric "Referred within 7 days" as a single percentage. The
panel copy states what that percentage is: "Share of asks first marked Referred within 7 days of
first visibility (D-038-B north star)." (`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:48`).
The client fixture agrees: 40 asks with 6 referred within 7 days expects `referredWithin7DaysPct: 15`
(`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:55,62` — 6 / 40 = 15%).

`server/flowBaseline.ts:136-149` computes it as something else:

- `referredWithin7DaysCount` increments for every request that has a Referred mark in the transition
  window (line 141), not for every ask; line 149 divides
  `referredWithin7DaysTotal / referredWithin7DaysCount`. The percentage is therefore the share of
  *referred* asks that were marked within 7 days, not the share of *asks*: asks that never got
  referred drop out of the denominator. A fixture of 10 asks in the window with 2 referred within 7
  days, 1 after 9 days and 7 never referred reports **67%** where the true share of asks is **20%**;
  10 asks with only 2 referred within 7 days and 8 never referred reports **100%**.
- `referredWithin7DaysTotal` increments before the week lookup (lines 143-146), so an ask created
  before the 28-day window whose `coverageVisibleAt` is recent and is marked Referred within 7 days of
  that visibility joins the numerator while having no weekly bucket. A fixture with 10 window asks (2
  referred within 7 days) plus one 60-day-old ask that became visible 8 days ago and was marked
  Referred 3 days ago reports **75%** where the weekly row correctly stays 2 of 10 asks (**20%**).
- `loadRequests` returns all asks without a date filter (`server/flowBaselineSource.ts:35-40`); the
  28-day window is applied only per week bucket in `buildFlowBaseline`, so the top-line percentage is
  not measured on the window the panel subtitle and weekly table describe.
- No covering test exists: `server/flowBaseline.test.ts` has no case for `referredWithin7DaysPct`; the
  only pin is the client fixture (15 for 6 of 40).

This is the same family as D-593 (`ADMIN-baseline-sandbox-exclusion`): an admin D-018 baseline number
that does not mean what its own copy and definition say. The weekly `Referred ≤7d` column is already
correct (it only increments inside a real bucket); only the single top-line percentage is wrong.

The review also checked the other money and funnel numbers and registers no defect for them: the
expiries, decision-latency, coverage, demand, active-external-referrer and subscriber formulas match
the D-018 definition after D-593; live `GET https://skipwait.me/api/health` (18 Dec 2026, 18:46 UTC,
API `ee6d7ece3`) reports `schemaReconciled: true`, and `GET /api/health/jobs` lists 32 jobs with zero
overdue, including `daily-money-check` (`overdue: false`). The admin endpoint itself requires
administrator sign-in and was not read live by a session; the finding is proven from the checked code
paths, the client fixture and a local fixture run of `buildFlowBaseline` on `57d81b78b`.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: compute `referredWithin7DaysPct` over the 28-day window asks exactly
  as the weekly table counts them — numerator = window asks whose first Referred mark
  (`progress`/`seeker_confirmed_referred` to `intro_made`) is within 7 days of first visibility
  (`coverageVisibleAt`, else `createdAt`), i.e. the same requests counted in
  `week.referredWithin7Days`; denominator = all window asks (`sum(week.asks)`); result is `0` when
  the window has no asks. Never add an ask created outside the window to the numerator or the
  denominator. Keep the weekly `referredWithin7Days` column, the field name/type
  (`shared/flowBaseline.ts:72`), the `FlowBaseline` schema, every other baseline metric, the panel
  copy and the UI unchanged.
- **`server/flowBaseline.test.ts`**: red-first cases —
  1. 10 window asks, 2 referred within 7 days, 1 after 7 days, 7 never referred → `20` (old formula:
     67);
  2. 10 window asks, 2 referred within 7 days, 8 never referred → `20` (old formula: 100);
  3. an ask created before the window that becomes visible inside it and is marked Referred within 7
     days of that visibility leaves `referredWithin7DaysPct` and the weekly counts unchanged (old
     formula inflated both numerator and denominator);
  4. all window asks referred within 7 days → `100`; only after-7-day referrals → `0`; no window asks
     → `0`;
  5. existing fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal-text, API-shape, UI, copy, ranking or filter change. The
metric stays an admin-only aggregate count; no person, email, hash or request text is read or added.

## 10/10 precheck (D-437)

- **Truth:** the top-line "Referred within 7 days" is the share of the window's asks whose first
  Referred mark was within 7 days of first visibility, matching its label and the weekly table; an
  inflated north star would mislead the D-037/D-056 and pricing decisions it exists to inform.
- **Any admin, desktop or phone:** the same API field and panel; no loading, error, offline or layout
  change.
- **Empty and edge states:** no asks → `0`; asks with no referral stay in the denominator only;
  out-of-window asks never enter either side; the result can never exceed 100 because the numerator
  is a subset of the window asks.
- **No new cost or risk:** pure aggregation inside the existing read; no new query, table, route,
  switch, provider or dependency.
- **Privacy:** aggregate counts only; no identity, address or text field added.

## Acceptance

- Red-first `server/flowBaseline.test.ts` fails on the old formula (20 vs 67/100 and the out-of-window
  case) and passes after the fix; existing `server/flowBaseline`, flow-health route and client panel
  suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy an administrator readback of
  `GET /api/admin/flow-health` (signed-in runner or owner) shows `baseline.referredWithin7DaysPct`
  equal to `round(sum(weeks[].referredWithin7Days) / sum(weeks[].asks) * 100)` and consistent with the
  weekly table.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- `server/flowBaseline.ts:126-149`, `server/flowBaselineSource.ts:35-40`, `shared/flowBaseline.ts:35,72`,
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:48`,
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:55,62`, `server/flowBaseline.test.ts`.
- Local fixture run of `buildFlowBaseline` on `57d81b78b` (18 Dec 2026): 10 window asks with 2
  referred within 7 days → `referredWithin7DaysPct` 67 vs true 20; adding one 60-day-old ask visible
  in-window and marked 3 days later → 75 vs 20, weekly row still 2/10.
- Live reads 2026-12-18 18:46 UTC: `GET https://skipwait.me/api/health` (API `ee6d7ece3`, schema
  ready), `GET https://skipwait.me/api/health/jobs` (32 jobs, 0 overdue, `daily-money-check`
  `overdue: false`).
- D-018, D-038 (D-038-B north star), D-593, D-437, D-085, D-153.

## Status

- ADMIN-north-star-pct: done — 370f85848 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 9761 — 2026-12-19 — branch agent/queue/admin-north-star-pct — `referredWithin7DaysPct` now divides the window's asks first Referred within 7 days of first visibility by all window asks (out-of-window asks excluded), matching the weekly table and the panel copy; red-first 4 new cases failed on the old formula (67/20, 100/20, 100/20, 100/50) and flowBaseline 22/22 plus flow-health route/panel 47/47 pass; pnpm check, token audit, migration lint, deploy triggers and build pass; full vitest 24,048 passed / 59 skipped (5 unrelated flakes pass 46/46 alone, 3 known macOS script failures); exact-head CI, landing and live admin readback remain pending.

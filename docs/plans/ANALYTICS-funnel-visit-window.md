# ANALYTICS-funnel-visit-window: the activation funnel's visit step rounds the 30-day window start down to a whole UTC day, counting previews from before the window

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-funnel-visit-window` / Tier 2 |
| Lane / branch | `analytics-funnel-visit-window` / `agent/queue/analytics-funnel-visit-window` |
| Depends on | none |
| Tracked issue | none open (D-1495; measured on main `d27dc95ce`, 28 Dec 2026) |
| Checked | main `d27dc95ce`, D-937, D-1435, D-1482, D-1483, D-153 |

**Human:** The admin flow-health "Activation funnel" panel says **Last 30 days** and shows **Total N valid preview call(s) in the last 30 days** with a source and device breakdown. Its visit step reads `funnelDaily` rows (one UTC day each) from the UTC date containing the window start, so a check run at any non-midnight UTC time counts previews recorded before the 30-day window began — while every other step in the same table starts at the exact instant. The admin reads a wider window than the label names.

## Why

- `buildActivationFunnel` computes `since = nowMs - windowDays * DAY_MS` (`shared/activationFunnel.ts:240`) and every event step filters by exact timestamp through `inWindow` (`:241-244`).
- The visit step instead computes `sinceDay = new Date(since).toISOString().slice(0, 10)` (`:315`) and keeps rows where `day >= sinceDay && day <= todayDay` (`:327`). `funnelDaily` stores one UTC day per row (`server/funnelCounter.ts:1-2,26-29,45-49`), so the whole `since`-date row is included even when `since` is mid-day: up to ~24 hours of visits from before the window window are counted.
- `readFunnelDailyRows` (`server/db.ts:4880-4896`) does the same rounding in SQL: `sinceDay = since.toISOString().slice(0, 10)` and `WHERE day >= ${sinceDay} AND day <= ${todayDay}` (`:4882-4887`), called with `activationSince = new Date(nowMs - DEFAULT_ACTIVATION_FUNNEL_DAYS * 86_400_000)` (`:4900-4901,4943`) — `Date.now()` minus 30 days, any time of day.
- The panel says `Last ${windowDays} days` and `Total N valid preview calls in the last ${windowDays} days` (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:120,142`). The D-937 packet defines the counter to read the same window as the activation funnel (`docs/plans/ANALYTICS-funnel-visit.md:81,104`).
- The tests fix `NOW` at exact UTC midnight (`shared/activationFunnel.test.ts:22,464`), where `sinceDay` equals `since`'s date and the rounding is invisible; no test uses a non-midnight `nowMs`.

**Measured, 28 Dec 2026, main `d27dc95ce`, tsx probe on the real `shared/activationFunnel.ts` (no mocks):**

- `nowMs = 2026-12-28T18:00:00.000Z`, `windowDays = 30` → `since = 2026-11-28T18:00:00.000Z`.
- `visitCounts: [{ day: "2026-11-28", count: 100 }, { day: "2026-12-28", count: 1 }, { day: "2026-11-27", count: 7 }]` → visit step `{"key":"visit","measured":true,"count":101}` (the `2026-11-28` row is counted whole; only `2026-11-27` is dropped).
- Same build with requests created `2026-11-28T10:00:00Z` and `2026-11-28T19:00:00Z` → `request_sent` count 1: the earlier request on the same UTC date is excluded by `inWindow`.
- With `since` exactly at midnight the two rules agree (existing tests stay green).

**Not covered** (checked 28 Dec 2026, main `d27dc95ce`; `docs/plans/rows/` through 1686 and every open pull request's files): no row, packet, decision or open pull request names the `sinceDay` rounding. `ANALYTICS-preview-visit-step` (D-1482) narrows the preview route's step guard; `ANALYTICS-journey-source-match` (D-1435) fixes the source classifier; `ADMIN-activation-funnel-window-caps` (D-1483) pages the auth and draft reads; `ADMIN-funnel-drawer-counters` (D-1365) reads the drawer steps; `ADMIN-signin-code-funnel-window` (D-1420) scopes the sign-in code read.

## What to build (`owns`)

`shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, `server/db.ts`, this packet and its row file.

- **`shared/activationFunnel.ts`** — add and export a pure helper, e.g. `funnelVisitWindowStartDay(sinceMs: number): string`, returning the UTC date key (`YYYY-MM-DD`) of the first UTC midnight at or after `sinceMs`:
  `new Date(Math.ceil(sinceMs / DAY_MS) * DAY_MS).toISOString().slice(0, 10)`.
  Exact midnight returns the same date (the existing midnight case keeps that day); otherwise it returns the next date (the partial day before the window start is dropped).
  In `buildActivationFunnel`, replace `sinceDay` (`:315`) with `funnelVisitWindowStartDay(since)`; keep `day <= todayDay`, the closed step/source/device sets, the positive-whole-count rule, absent/null = not measured and the `visitCounts` shape unchanged.
- **`server/db.ts`** — in `readFunnelDailyRows` (`:4880-4896`), replace `const sinceDay = since.toISOString().slice(0, 10)` with the same exported helper (import from `../shared/activationFunnel`), keeping `day <= todayDay` and the null-on-failure return, so both readers include the same days for the same `since`.
- **Red-first tests in `shared/activationFunnel.test.ts`** (in the D-937 visit block, with a non-midnight `nowMs` such as `Date.parse("2026-12-28T18:00:00.000Z")`):
  - a visit row on the `since` UTC date (`2026-11-28`, count 100) is excluded while rows on `2026-11-29` and `2026-12-28` are counted (fails before: 101 counted; after: only the in-window rows);
  - a request created earlier on the `since` UTC date (`2026-11-28T10:00:00Z`) is excluded by `inWindow` in the same build, pinning the visit and request steps to one window;
  - a midnight `nowMs` (`2026-12-28T00:00:00.000Z`) still counts a row on `2026-11-28` (a window that starts at exact midnight keeps that day);
  - direct `funnelVisitWindowStartDay` cases: exact midnight (`2026-11-28T00:00:00.000Z`) → `"2026-11-28"`; one millisecond before midnight (`2026-11-27T23:59:59.999Z`) → `"2026-11-28"`; non-midnight (`2026-11-28T18:00:00.000Z`) → `"2026-11-29"`;
  - every existing visit and funnel test stays green.

## 10/10 precheck (D-437)

- **Truth (D-153):** the panel's "Last 30 days" visit count and source/device breakdown contain only `funnelDaily` days that start at or after the window start; no pre-window visit is counted.
- **Same window for every row:** with `since` at exact UTC midnight the boundary day is kept (unchanged); with a non-midnight `since` the partial boundary day is dropped so no out-of-window data is counted.
- **Any viewer and admin read:** pure helper and builder tests at 390 and 1280 are unaffected (no UI or API shape change); the admin panel copy stays as it is.
- **No new cost or risk:** no query shape change beyond the date bound, no schema, migration, route, switch or dependency.
- **Failure stays honest:** `readFunnelDailyRows` still returns null on a failed read so the visit step stays not measured; `funnelDaily` writes and closed labels are untouched.

## Acceptance

- Red-first tests fail before (the `since`-date row is counted) and pass after; `shared/activationFunnel.test.ts`, `server/funnelCounter.test.ts` and all existing funnel/flow-health suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- No schema, migration, route, API shape, panel copy, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `d27dc95ce`: `shared/activationFunnel.ts:236-244,312-332` (`buildActivationFunnel`, `since`, `inWindow`, `sinceDay`, `todayDay`, day filter); `server/db.ts:4880-4896,4900-4901,4943` (`readFunnelDailyRows`, `activationSince`, call); `server/funnelCounter.ts:1-2,26-29,45-49` (`funnelDayKey` UTC day rows); `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:120,142` (panel copy); `shared/activationFunnel.test.ts:22,464,513-523` (midnight `NOW`, visit helper and out-of-window test).
- Packets and decisions: `ANALYTICS-funnel-visit` (D-937, `docs/plans/ANALYTICS-funnel-visit.md:81,104`); D-1435 `ANALYTICS-journey-source-match`; D-1482 `ANALYTICS-preview-visit-step`; D-1483 `ADMIN-activation-funnel-window-caps`; D-1365 `ADMIN-funnel-drawer-counters`; D-1420 `ADMIN-signin-code-funnel-window`; D-054, D-018, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- ANALYTICS-funnel-visit-window: registered by CEO review (D-085, D-515 stand-in, money and funnel numbers focus) as D-1495 on `docs/ceo-review-funnel-visit-window-20261228`; `todo`, no implementation yet.

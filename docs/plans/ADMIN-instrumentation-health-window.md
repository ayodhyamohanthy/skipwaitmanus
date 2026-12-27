# ADMIN-instrumentation-health-window: the flow-health instrumentation counts read only the newest 1,000 activity rows

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1406.md) · `agent/queue/admin-instrumentation-health-window` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder opens `/admin/flow-health` after a busy billing or auth day and reads "Secure document uploads recorded" or "Chat money requests flagged" as the signal quality behind the funnel and baseline above it. The three numbers are in fact drawn from an arbitrary sample — the newest 1,000 rows of the whole activity log — so a real upload or flagged money request silently stops being counted the moment 1,000 newer unrelated rows exist, and the panel never says what period it measured.

## Evidence (28 Dec 2026; main `60491d1c9`; code read; existing tests)

- **The sample.** `getReferralFlowHealth` loads the activity rows with `db.select({ action, outcome }).from(operationalActivityLogs).orderBy(desc(operationalActivityLogs.createdAt)).limit(1000)` (`server/db.ts:4911`). There is no `where` clause: every action's row (auth, billing, admin, scheduled jobs, chat guard) counts toward the 1,000-row cap.
- **The counts derived from it.** `server/db.ts:4951-4955`: `uploadedDocuments` counts the sample's `action === "document.uploaded" && outcome === "success"` rows, `recordedFailures` counts `outcome === "failure" || outcome === "denied"`, `moneyRequestsDetected` counts `action === "chat.money_request_detected"`. None is a query over the table; all three are `.filter(...).length` over that capped array.
- **The panel shows no period.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:263-267` renders the panel "Instrumentation health" with subtitle "Signal quality behind the numbers above." and the labels "Secure document uploads recorded", "Recent denied or failed metadata events" and "Chat money requests flagged" beside the bare numbers. The contract `client/src/pages/goal/admin-ops/adminOpsApi.ts:139` is `z.object({ uploadedDocuments: z.number(), recordedFailures: z.number(), moneyRequestsDetected: z.number().optional() })`; `EMPTY_FLOW_HEALTH` (`:159`) and the no-database fallback (`server/db.ts:4897`) return zeros.
- **The log grows from everywhere and is kept.** 298 non-test files reference `operationalActivityLogs` writers/readers; sign-in rows are retained 90 days (`server/authActivityRetention.ts:1`, `AUTH_ACTIVITY_RETENTION_DAYS`), other actions stay longer. More than 1,000 rows across all actions is enough to push a matching row out of the sample: a quiet stretch reads fewer uploads or flagged chat lines than the day before with no change in the underlying events, and the count reads 0 while matching rows exist.
- **Not covered.** Board rows (`docs/plans/rows/`, highest 1645 on main `60491d1c9`) and open pull requests checked 28 Dec 2026 name no instrumentation-count window: `ADMIN-funnel-ask-drafted` (D-1325) and `ADMIN-funnel-drawer-counters` (PR #6161) touch the activation funnel; open PR #6198 (`ADMIN-funnel-seen-referrer`) touches the seen step; the `ADMIN-baseline-*` and `MONEY-check-*` rows touch other checks. The existing `flowHealth.goal.test.tsx:52` pins the three numbers only, with no window.

## What to build (`owns`)

- **`server/db.ts`** — in `getReferralFlowHealth`, drop the unfiltered newest-1,000 `activities` read and compute the three instrumentation counts with aggregate `COUNT(*)` queries over `operationalActivityLogs` restricted to `createdAt >= since`, where `since = new Date(nowMs - 30 * 86_400_000)` (the same `DEFAULT_ACTIVATION_FUNNEL_DAYS` window the activation funnel uses in the same read). Keep each metric's existing predicate: `action = "document.uploaded"` AND `outcome = "success"`; `outcome IN ("failure","denied")`; `action = "chat.money_request_detected"`. Keep `domainIntegrityAffected` and every other flow-health field unchanged. Return `windowDays: 30` in `instrumentation`, and keep zeros plus `windowDays` in the no-database fallback. If a testable helper is extracted (e.g. `countInstrumentationHealth(db, since)`), it may live in `server/flowHealthInstrumentation.ts` beside the read.
- **`client/src/pages/goal/admin-ops/adminOpsApi.ts`** — add `windowDays: z.number().int().positive().optional()` to the `instrumentation` schema and set `windowDays: 30` in `EMPTY_FLOW_HEALTH` (older answers without it stay valid).
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — state the period in the Instrumentation health panel's subtitle using the answer's `windowDays` when present, for example "Signal quality behind the numbers above. Last 30 days." (fall back to the current sentence on an older payload). Keep the three labels and the existing `/admin/activity` link.
- **`server/flowHealthInstrumentation.test.ts`** (new, red first; against the in-memory drizzle store like `dailyMoneyCheck.banded.test.ts`) — seed more than 1,000 newer non-matching activity rows plus matching `document.uploaded` success, `failure`/`denied`, and `chat.money_request_detected` rows inside the 30-day window and matching rows outside it: the helper/read returns the exact in-window counts (not truncated by the non-matching rows) and excludes the out-of-window rows; the no-database response keeps zeros. **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** — pins the stated window in the panel subtitle.
- **`docs/plans/ADMIN-instrumentation-health-window.md`** and its row file **`docs/plans/rows/1651-ADMIN-instrumentation-health-window.json`** — row state only.

Not in scope: any schema, migration, route, API shape beyond the additive `windowDays`, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change; no new activity rows; counts stay aggregate only (ids, counts and durations, never names, emails, request text or metadata).

## 10/10 precheck (D-437)

- **Any operator, any device:** the panel states the period it measures, so the number reads the same on phone and desktop and the operator can compare two days.
- **Empty, error, offline:** a missing database and an older payload keep the current honest zeros/sentence; the new field is additive.
- **Truth (D-153):** each count is a real `COUNT(*)` over the stated 30-day window with the same predicate as today; no number is a sample of unrelated rows.
- **Privacy:** aggregate counts only; the query reads no metadata, actor or email.

## Acceptance

- Red-first tests fail before the change and pass after; `flowHealth.goal.test.tsx` and the other flow-health/admin-ops suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build`, the focused `pnpm vitest run` set and required CI on the exact head pass (D-082).
- No schema, migration, route, API shape beyond the additive `windowDays`, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `60491d1c9`: `server/db.ts:4911,4951-4955,4897`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:263-267`; `client/src/pages/goal/admin-ops/adminOpsApi.ts:139,159`; `server/authActivityRetention.ts:1`.
- D-1406, D-018, D-054, D-153, D-088, D-437, D-434, D-085, D-515, D-200.

## Status

- Registered 28 Dec 2026 by CEO review under D-085 and D-515 (money and funnel numbers): row `todo`, `syncedTo: D-1406`, no dependencies. No code change; packet is the build handoff.
- ADMIN-instrumentation-health-window: in progress — DeepSeek V4.1 Flash 1214 · e795 — 2026-12-28 — branch agent/queue/admin-instrumentation-health-window
- ADMIN-instrumentation-health-window: done — 1800939f6 — DeepSeek V4.1 Flash 1214 · e795 — 2026-12-28 — `server/flowHealthInstrumentation.ts` `countInstrumentationHealth(db, since)` runs three aggregate `COUNT(*)` queries over `operationalActivityLogs` with each metric's existing predicate and `createdAt >= since` (the same 30-day window as the activation funnel); `getReferralFlowHealth` returns `instrumentation.windowDays: 30` (including the no-database zeros); `adminOpsApi.ts` accepts optional `windowDays` (`EMPTY_FLOW_HEALTH` sets 30); the Instrumentation health panel states "Last 30 days." when the answer carries `windowDays` and keeps the old sentence otherwise. Red-first tests: `server/flowHealthInstrumentation.test.ts` (1,200 newer unrelated rows do not truncate the counts; out-of-window rows excluded; no-db answer zeros+windowDays) and `flowHealth.goal.test.tsx` (window in subtitle, older payload fallback); 158/158 across 9 flow-health/admin-ops suites; `pnpm check`/`build`, token audit, migration lint and deploy triggers pass on merged head `02594aee4` (merged `origin/main` `47ba2763e`); live readback pending release.

# ADMIN-signin-code-funnel-window: the flow-health "Sign-in code step (Last 30 days)" reads the newest 5,000 code-event rows of all time, not the 30-day window

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1420.md) · `agent/queue/admin-signin-code-funnel-window` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads `/admin/flow-health` to see how far people get through the sign-in code step. That panel says **"Last 30 days, counted from the auth events already recorded"** and shows Codes sent, Resends, Codes verified and Finished the step. But the server reads only the newest 5,000 code-event rows of all time, with no `createdAt` window filter and no paging, and that 5,000-row cap also includes failed/denied attempts and the sandbox accounts' events the funnel then discards. Once the activity log carries 5,000 code-event rows, the "30-day" numbers silently lose in-window events and the completion share skews.

## Evidence (28 Dec 2026; main `0334ce9bf`)

- **The panel promises the window.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:161-176`: the "Sign-in code step" panel subtitle is `Last ${health.signInCodes.windowDays} days, counted from the auth events already recorded. Counts only — no address, code or link.`; `DEFAULT_CODE_FUNNEL_DAYS = 30` (`shared/signInCodeFunnel.ts:11`).
- **The read is not window-scoped.** `server/db.ts:4914-4916`:
  ```
  db.select({ action, outcome, actorUserId, metadata, createdAt }).from(operationalActivityLogs)
    .where(inArray(operationalActivityLogs.action, [...SIGN_IN_CODE_ACTIONS]))
    .orderBy(desc(operationalActivityLogs.createdAt)).limit(5000)
  ```
  — no `gte(operationalActivityLogs.createdAt, …)`, no keyset loop. The activation funnel's auth read right below (`server/db.ts:4922-4924`) adds `gte(operationalActivityLogs.createdAt, activationSince)` before its `.limit(5000)`.
- **The builder filters the window after the cut.** `server/signInCodeFunnel.ts:50-56` drops rows outside `nowMs - windowDays * DAY_MS`; `:33-40` (`kindOf`) keeps only `outcome === "success"`; `:4958` runs `buildSignInCodeFunnel(withoutSandboxAuthEvents(codeEvents, sandboxFunnelFilter), Date.now())` — so the cap is spent on failed/denied and D-393 sandbox events that never count, and an in-window event older than the 5,000th newest row is never fetched. `nowMs` (`:4901`) and `Date.now()` (`:4958`) are two clocks for one window.
- **Probe** (28 Dec 2026, main `0334ce9bf`, temporary vitest on `buildSignInCodeFunnel`, 1/1, deleted after the run): 5,001 successful code-event rows, all inside the 30-day window — 4,999 sends today, one verify today for recipient `late`, and `late`'s send 10 days ago. Full window → `{"windowDays":30,"sent":5000,"resent":0,"verified":1,"peopleSent":5000,"peopleFinished":1,"completionPct":0}`. The query's `orderBy(desc(createdAt)).limit(5000)` slice (the newest 5,000 rows, as the SQL returns them) → `{"windowDays":30,"sent":4999,"resent":0,"verified":1,"peopleSent":4999,"peopleFinished":0,"completionPct":0}` — the 10-day-old in-window send is gone, and with it the finished person.
- **Not covered.** Board rows (`docs/plans/rows/`) and open pull requests (#6223, #6218, #6213, #6215, #6180, #6161) checked 28 Dec 2026: no row, packet or open pull request names the sign-in code funnel read; `AUDIT-referrer-code-help` (D-490, done) built the panel; `ADMIN-funnel-sandbox-exclusion` (D-712, done) added the sandbox filter; `ADMIN-funnel-drawer-counters` (D-1365) and `ADMIN-instrumentation-health-window` (#6218) cover other reads; `ADMIN-funnel-seen-referrer` (D-1405) is the activation funnel's seen step.

## What to build (`owns`)

- **`server/signInCodeFunnel.ts`**
  - Add an exported loader `readSignInCodeEventsSince(db, since, batch?)` that selects `action, outcome, actorUserId, metadata, createdAt` from `operationalActivityLogs` where `action in SIGN_IN_CODE_ACTIONS` and `createdAt >= since`, ordered by `id` ascending and paged by keyset (`gt(id, afterId)`) through every matching row in the window. A page that does not advance throws rather than returning a partial read; an injectable small `batch` for tests.
  - Keep `buildSignInCodeFunnel` and its counting rules unchanged.
- **`server/db.ts`** (`getReferralFlowHealth`)
  - Replace the `codeEvents` query at `:4914-4916` with `readSignInCodeEventsSince(db, new Date(nowMs - DEFAULT_CODE_FUNNEL_DAYS * 86_400_000))` in the existing `Promise.all`.
  - Pass the same `nowMs` to `buildSignInCodeFunnel(withoutSandboxAuthEvents(codeEvents, sandboxFunnelFilter), nowMs)` at `:4958` — one clock for query and window.
  - Keep every other flow-health read unchanged.
- **`server/signInCodeFunnel.test.ts`** (red first)
  - Using `createInMemoryDrizzle` (`server/inMemoryDrizzle.testkit.ts`) seeded with `operationalActivityLogs` rows: with a batch smaller than the in-window row count, every in-window code-event row is returned (more than one page); rows older than `since` and actions outside `SIGN_IN_CODE_ACTIONS` are excluded; the existing builder cases stay green.
- **`docs/plans/ADMIN-signin-code-funnel-window.md`** and **`docs/plans/rows/1660-ADMIN-signin-code-funnel-window.json`** — row state only.

**Not in scope:** no change to `shared/signInCodeFunnel.ts`, the builder's counts (`sent`, `resent`, `verified`, `peopleSent`, `peopleFinished`, `completionPct`), `withoutSandboxAuthEvents`, the panel copy or layout, any other flow-health read, API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. Counts only: no address, code or link leaves the server.

## 10/10 precheck (D-437)

- **Truth (D-153):** the panel's "Last 30 days" counts every successful code event in that window, including rows older than the 5,000th newest; failed/denied and sandbox rows are still excluded by the builder as today.
- **Empty, error, offline:** an empty window returns zeros; a failed read fails the health read as today and never shows zero.
- **Any admin reader, desktop and phone:** the numbers still render in the existing Sign-in code step panel; no layout change.
- **Privacy:** the same five aggregate columns are read; no address, code or link enters the contract.

## Acceptance

- Red-first `server/signInCodeFunnel.test.ts` fails before the change (one page is returned / in-window rows beyond the batch are missing) and passes after; existing sign-in code funnel and flow-health suites stay green.
- `pnpm check`, focused `pnpm vitest run server/signInCodeFunnel.test.ts server/flowHealth.test.ts`, and required CI on the exact head pass (D-082).
- No schema, migration, route, API shape, panel copy, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:161-176`; `shared/signInCodeFunnel.ts:11`; `server/signInCodeFunnel.ts:33-40,50-56`; `server/db.ts:4901,4914-4916,4922-4924,4958`; `server/inMemoryDrizzle.testkit.ts:228`.
- D-1420, D-490 (A3), D-018, D-054, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-signin-code-funnel-window: done — 15d8143b7 — DeepSeek V4.1 Flash · c22c — 2026-12-28 — branch agent/queue/admin-signin-code-funnel-window. Built: `readSignInCodeEventsSince(db, since, batch)` in `server/signInCodeFunnel.ts` reads every `SIGN_IN_CODE_ACTIONS` row with `createdAt >= since` in ascending-id keyset pages (throws if a page does not advance); `server/db.ts` `getReferralFlowHealth` uses it for the 30-day window and passes the same `nowMs` to `buildSignInCodeFunnel`; builder counts unchanged. Evidence: red-first `server/signInCodeFunnel.test.ts` 2 failed before / 9 pass after; signInCodeFunnel + flowHealth + funnelSandboxExclusion + flowHealthInstrumentation 31/31; `pnpm check`, design-token audit, migration lint, deploy trigger check and `pnpm build` pass. Live readback after release unverified.

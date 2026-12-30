# MONEY-check-status-alert-scan: the money-check alert status reads only the 100 newest alert rows

**Implementation · 31 Dec 2026 · Tier 2 · ROADMAP.** [Decision](../decisions/D-19000000.md) · `agent/queue/money-check-status-alert-scan` · no dependencies.

**Human:** the founder reads `/admin/money-check` ("Keep the money truthful.") to see whether the daily money check's owner alert went out: "Latest attempt", "Last successful delivery" and "Failed sends in the last 7 days". `GET /api/admin/money-check/status` computes those from only the 100 newest `billing.daily_money_check_alert` rows, so after 100 newer failure rows the count caps at 100 and an earlier real success falls outside the slice, showing "Not recorded".

## Evidence (31 Dec 2026; origin/main `eecce05d7fa24d67dd53deac6218cb15297679fb`)

- **Route default reader (`server/scheduledJobsRoutes.ts:196-208`, `:202`):** `deps.listMoneyCheckAlerts ?? (async () => (await listOperationalActivity({ action: "billing.daily_money_check_alert", limit: 100 })) as Array<{ outcome: string; createdAt: Date | string }>)`.
- **`listOperationalActivity` (`server/db.ts:2248-2271`):** applies the limit at `:2250` (`Math.min(input.limit ?? 100, ACTIVITY_PAGE_MAX + 1)`; `ACTIVITY_PAGE_MAX = 250` in `shared/adminActivity.ts:26`), supports `before` id keyset at `:2266` and returns newest-first rows by id (`:2270`).
- **Summary (`server/scheduledJobsRoutes.ts:61-73`):** `latestOutcome`/`latestAt` from the newest row; `lastSuccessAt` from the first `outcome === "success"` in the passed rows (`:65`); `failuresLast7Days` counts failures in the passed rows at or after `now - 7 days` (`:70`); `ownerNotReached` is newest outcome `failure` (`:71`). Rows outside the passed slice are invisible.
- **Rows accumulate:** one `billing.daily_money_check_alert` row per run with findings (`server/dailyMoneyCheck.ts:1559`); `POST /api/admin/money-check/run` (`server/scheduledJobsRoutes.ts:238-258`) can run once per 5 minutes per process (`:247`) and writes another row per finding run; the daily job writes its own (plus retries). `MONEY-check-skippie-readonly-write` (D-11400000) removes one extra writer (the read-only Skippie tool) but leaves the daily and on-demand writers.
- **Panel (`client/src/pages/goal/admin-money/GoalAdminMoneyCheck.tsx:145,151-154`):** shows "Failed sends in the last 7 days" from `failuresLast7Days`, "Last successful delivery" from `lastSuccessAt` ("Not recorded" when null), and the `ownerNotReached` alert.
- **Tests (`server/scheduledJobsRoutes.test.ts:320-346`):** inject `listMoneyCheckAlerts` with three rows; nothing tests the default reader or a page boundary.
- **Not covered:** no row or decision names `listMoneyCheckAlerts`, `failuresLast7Days` or this cap (only the new D-11400000 files mention the status endpoint in passing and own only `server/dailyMoneyCheck.ts` and its test). No open PR touches `server/scheduledJobsRoutes.ts` or its test.

## What to build (`owns`)

`server/scheduledJobsRoutes.ts`, `server/scheduledJobsRoutes.test.ts`, this packet and its row file.

1. **`server/scheduledJobsRoutes.ts`** — extract the default reader into an exported helper used by `GET /api/admin/money-check/status` when `deps.listMoneyCheckAlerts` is absent (for example `readMoneyCheckAlertRows(listPage = listOperationalActivity, nowMs = Date.now())`). Page `listOperationalActivity` newest first with `limit: ACTIVITY_PAGE_MAX` and `before: <oldest id of the previous page>` until every row created at or after `nowMs - 7 days` is read **and** the newest `outcome: "success"` row (any age) is found, or the log ends; a page whose last id does not move below the previous `before` throws a clear error rather than returning a partial read. Pass the collected rows to `summarizeMoneyCheckAlerts` unchanged; keep the route path, admin guard, response shape, `deps.listMoneyCheckAlerts` injection path and error handling byte-identical.
2. **`server/scheduledJobsRoutes.test.ts`** — red-first tests for the helper with a fake paged reader: (a) 120 failure rows inside the week followed by a success on page 2 → two page reads, `failuresLast7Days: 120`, `lastSuccessAt` set; (b) 120 failure rows newer than a success older than 7 days → pages continue to that success and `lastSuccessAt` is its date; (c) one short page → one read, same summary as today. Keep the existing route tests (`:320-346`) green unchanged.
3. **Nothing else.** No change to `summarizeMoneyCheckAlerts`, the response schema/copy, `GoalAdminMoneyCheck.tsx`, the `billing.daily_money_check_alert` action or metadata, the alert writer, the daily job, `POST /api/admin/money-check/run`, `listOperationalActivity`, SQL/schema, migration, switch, env key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

Before the change the helper does not exist and the route reads one page: a fake reader with page size 100 returning 120 failures + a success on page 2 yields only page 1, so `failuresLast7Days` is 100 and `lastSuccessAt` is null. After the change the same fixture returns 120 and the success date, and the short-page test reads one page. Record both runs in the Status line.

## 10/10 precheck (D-437)

- **Truth (D-153):** the panel's 7-day failure count and last-success time come from every row they claim to cover.
- **Any admin and any path:** the injected `deps.listMoneyCheckAlerts` test path and the response shape stay identical; no UI change.
- **Privacy and truth:** reads the same aggregate rows, no new data, no new query surface.
- **No new cost or risk:** one helper and unit tests; paged reads only when the route is called; no schema, switch or env change.

## Acceptance

- Red-first tests fail before the change (count capped at 100, `lastSuccessAt` null) and pass after; existing status route tests stay green; a page that does not move throws.
- `pnpm check` and `server/scheduledJobsRoutes.test.ts` pass. The implementation PR needs green checks on its exact head (D-082).

## Sources

- `server/scheduledJobsRoutes.ts:61-73,196-208,238-258`; `server/db.ts:2248-2271`; `shared/adminActivity.ts:26`; `server/dailyMoneyCheck.ts:1559`; `client/src/pages/goal/admin-money/GoalAdminMoneyCheck.tsx:142-157`; `server/scheduledJobsRoutes.test.ts:320-346`.
- Decisions `D-065`, `D-437`, `D-153`, `D-434`, `D-200`, `D-085`, `D-515`, `D-11400000`, `D-19000000`.

## Status

- MONEY-check-status-alert-scan: done — be9569f6ae — GPT-6 · 392d — 2026-12-31 — agent/queue/money-check-status-alert-scan with main ff8c507594. Before the fix, 7 new tests failed and 33 passed. With 120 failures and a prior delivery, the status route reported 100 and null. After the fix, all 40 passed and the same two-page fixture returned 120 and 2026-10-14T08:15:00.300Z. At the real page size of 250, all 560 generated histories matched the full-history summary (up to 2,750 attempts and 12 reads). Type check, token audit, migration lint, deploy triggers and production build passed. Full suite, required CI and live verification pending at handoff. No UI changes.

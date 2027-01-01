# MONEY-check-skippie-readonly-write: admin Skippie's read-only money check writes a false owner-alert failure row

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-11400000.md) · `agent/queue/money-check-skippie-readonly-write` · no dependencies. Implementation needs a separate assignment.

**Human:** the founder reads `/admin/money-check` ("Keep the money truthful.") to know whether the daily money check's owner alert actually went out (D-065). The admin Skippie assistant offers a `money_check` tool whose own text says "Run the read-only daily money check now and return its findings (no email is sent)" (`server/skippieAdmin.ts:31`), and its deps file says "Nothing here writes" (`server/skippieAdminDeps.ts:1`). But on any day the audit has a finding, that read-only run writes a `billing.daily_money_check_alert` row with outcome `failure`, so the panel flips to "Latest alert failed — do not assume the owner was reached" and the 7-day failed-send count rises by one, although no email was attempted.

## Evidence (31 Dec 2026; origin/main `11fc72d4bfc9656253a6dc5c3ccf6aa6f004cf32`)

- **The tool is live and described as read-only, no email.** `server/skippieAdmin.ts:8` lists `money_check` in `SKIPPIE_READ_TOOLS`; `:31` says "Run the read-only daily money check now and return its findings (no email is sent)."; `server/skippieAdminDeps.ts:1` says "Nothing here writes." and `:15` wires `money_check: async () => readMoneyCheckFindings(Date.now())`. `POST /api/admin/skippie/ask` (`server/scheduledJobsRoutes.ts:272-297`) serves it when `deps.skippie?.enabled()` (`:274`); production wires `enabled: () => process.env.SKIPPIE_ADMIN_ENABLED === "true"` (`server/_core/index.ts:606`) and `wrangler.jsonc:146` sets `"SKIPPIE_ADMIN_ENABLED": "true"`.
- **The read-only entry point passes a false send result.** `server/dailyMoneyCheck.ts:1594-1598` `readMoneyCheckFindings(nowMs)` calls `runMoneyCheckNow(nowMs, { ...defaultMoneyCheckDeps, sendEmail: async () => false })`. `runMoneyCheckNow` (`:1578-1592`) wraps `sendEmail` to capture the text and sets `delivered = await deps.sendEmail(input)`, so `delivered` is false and the findings still come back.
- **A finding writes the alert-failure row.** `createDailyMoneyCheck` (`server/dailyMoneyCheck.ts:1558-1559`) calls `deps.recordActivity({ action: "billing.daily_money_check_alert", outcome: sent ? "success" : "failure", resourceType: "scheduled_job", resourceId: "daily-money-check", metadata: { findings: findings.length, checkedWallets: audit.checkedWallets, checkedPayments } })` whenever `findings.length > 0`; `sent` is false for the read-only call, and `defaultMoneyCheckDeps.recordActivity` is `recordOperationalActivity` (`:1332`, `:1308-1333`). `readMoneyCheckFindings` overrides only `sendEmail`, so the row is written. The module header (`:17-20`) says the only writes are the job's run record and one operational-activity row when an alert email goes out.
- **The admin panel reads it as a failed owner alert.** `summarizeMoneyCheckAlerts` (`server/scheduledJobsRoutes.ts:61-73`) sets `latestOutcome` from the newest `billing.daily_money_check_alert` row (`GET /api/admin/money-check/status`, `:196-208`), `ownerNotReached: latest?.outcome === "failure"` (`:71`) and `failuresLast7Days` (`:70`). `client/src/pages/goal/admin-money/GoalAdminMoneyCheck.tsx:145` shows "Latest alert failed" and `:154` shows "The latest owner alert failed. Review the money-check result and delivery status; do not assume the owner was reached." when `ownerNotReached` is true; `:151-153` prints the outcome and failed count.
- **No test covers the read-only path.** `server/dailyMoneyCheck.test.ts:711-736` pins `runMoneyCheckNow`; `server/scheduledJobsRoutes.test.ts:239-254` pins the admin run route; no test file on main references `readMoneyCheckFindings` and no test asserts the Skippie tool writes nothing.
- **Not covered and overlap.** No row or decision names `readMoneyCheckFindings`, `skippieAdminDeps` or the `money_check` activity write (checked on main). Old open PRs #625 (24 Oct 2026, merge state DIRTY, no checks) and #3588 (19 Dec 2026, Skippy large-job-pages) touch `server/dailyMoneyCheck.ts` / `.test.ts` on other hunks (D-314 declared); neither edits `readMoneyCheckFindings`, the `recordActivity` line at `:1559`, or the new tests. All 115 open PRs' file lists were read.

## What to build (`owns`)

`server/dailyMoneyCheck.ts`, `server/dailyMoneyCheck.test.ts`, this packet and its row file.

1. **`server/dailyMoneyCheck.ts` `readMoneyCheckFindings`** — accept optional deps (`readMoneyCheckFindings(nowMs: number, deps: DailyMoneyCheckDeps = defaultMoneyCheckDeps)`) and call `runMoneyCheckNow(nowMs, { ...deps, sendEmail: async () => false, recordActivity: async () => undefined })`; keep the return shape (`findingsFound`, `subject`, `text`) and the findings text byte-identical. Leave `runMoneyCheckNow`, `createDailyMoneyCheck`, `defaultMoneyCheckDeps` and the daily runner unchanged.
2. **`server/dailyMoneyCheck.test.ts`** — red-first tests for `readMoneyCheckFindings`: with a parked-payment finding and mock `sendEmail` / `recordActivity`, `findingsFound` is true, `text` contains the finding, and neither mock is called; a clean ledger returns `findingsFound: false` and calls neither. Keep the existing `runMoneyCheckNow` tests (`:711-736`) green unchanged.
3. **Nothing else.** No change to the daily job, `POST /api/admin/money-check/run`, `summarizeMoneyCheckAlerts`, `/api/admin/money-check/status`, `GoalAdminMoneyCheck.tsx`, the `billing.daily_money_check_alert` action or metadata, `server/skippieAdmin.ts`, the Skippie route or quota, email content/recipients, thresholds, wallet/payment/ledger readers, schema, migration, switch, env key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

Before the edit, a test that spies on `sendEmail` and `recordActivity` and calls `readMoneyCheckFindings(NOW, deps)` with one parked-payment finding fails: `recordActivity` is called once with `billing.daily_money_check_alert` and outcome `failure` (and the function takes no deps argument today, so the signature changes in the same commit). After the edit the same test passes and the existing `runMoneyCheckNow` tests still pass. Record both runs in the Status line.

## 10/10 precheck (D-437)

- **Truth (D-153):** the read-only tool returns findings without writing an alert-status row; the panel shows only real alert attempts.
- **Any admin and any path:** `/admin/skippie/ask` and `POST /api/admin/money-check/run` keep their existing behaviour; the daily job is untouched.
- **Privacy and truth:** no new data; metadata unchanged.
- **No new cost or risk:** server-only change behind the existing admin tool; two unit tests; no schema, switch or env change.

## Acceptance

- Red-first test fails on `recordActivity` being called before the change and passes after; clean-ledger test passes; the existing `runMoneyCheckNow` and scheduled-job route tests stay green.
- `pnpm check` and the affected Vitest files (`server/dailyMoneyCheck.test.ts`, `server/scheduledJobsRoutes.test.ts`, `server/skippieAdmin.test.ts`) pass; docs-only PR with every check green on the exact head (D-082).

## Sources

- `server/dailyMoneyCheck.ts:17-20,1308-1333,1548-1598`; `server/skippieAdmin.ts:1,8,31`; `server/skippieAdminDeps.ts:1,15`; `server/scheduledJobsRoutes.ts:61-73,195-208,238-258,272-297`; `server/_core/index.ts:606`; `wrangler.jsonc:146`; `client/src/pages/goal/admin-money/GoalAdminMoneyCheck.tsx:142-157`.
- `server/dailyMoneyCheck.test.ts:711-736`; `server/scheduledJobsRoutes.test.ts:239-254`; `server/skippieAdmin.test.ts:1-60`.
- Decisions `D-065`, `D-437`, `D-153`, `D-434`, `D-200`, `D-085`, `D-515`, `D-11400000`.

## Status

- MONEY-check-skippie-readonly-write: todo — registered by CEO review (D-085, D-515 stand-in — the money and funnel numbers), 31 Dec 2026, origin/main `11fc72d4bf`.
- MONEY-check-skippie-readonly-write: done — 0e450347ba — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · e087 — 2026-12-31 — branch agent/queue/money-check-skippie-readonly-write — `readMoneyCheckFindings(nowMs, deps = defaultMoneyCheckDeps)` now runs `runMoneyCheckNow(nowMs, { ...deps, sendEmail: async () => false, recordActivity: async () => undefined })` so the read-only admin Skippie `money_check` tool never sends email and never writes the `billing.daily_money_check_alert` row; return shape and findings text unchanged; `runMoneyCheckNow`, `createDailyMoneyCheck`, `defaultMoneyCheckDeps`, the daily job and the admin run route are untouched. Red-first `server/dailyMoneyCheck.test.ts` (2 new tests): before the fix both fail (the read-only entry point took no deps and ran the default DB deps); after, 115/115 pass including the parked-payment finding with zero `sendEmail` and zero `recordActivity` calls and the clean-ledger case; `server/skippieAdmin.test.ts` 9/9 and `server/scheduledJobsRoutes.test.ts` 33/33 pass alone; `pnpm check` passes; no schema, migration, switch, env key, dependency, price, money rule, login, identity, privacy, legal or ranking change.

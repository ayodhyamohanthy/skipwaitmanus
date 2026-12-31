# ADMIN-instrumentation-sandbox-exclusion: the flow-health Instrumentation health counts include the fixed sandbox accounts

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-80000000.md) · `agent/queue/admin-instrumentation-sandbox-exclusion` · no dependencies. Implementation needs a separate assignment.

**Human:** an operator on `/admin/flow-health` reads "Secure document uploads recorded", "Recent denied or failed metadata events" and "Chat money requests flagged" under "Instrumentation health — Signal quality behind the numbers above" as the live signal behind the sandbox-excluded market funnel and baseline beside them. Those three counts still include the two fixed sandbox accounts (`seeker@reviewer.skipwait.me`, `referrer@reviewer.skipwait.me`), which QA and the reviewer drive all day, so a quiet day's upload/failure/chat-flag count can be mostly demo activity.

## Evidence (31 Dec 2026; origin/main `dcad79f2aa41fee0b81e7781028562dfcc8b6ecd`; live API `31cfc0fdb04584a6916d1ea026e4f9116c44f6ad`; code read)

- **The three counts have no actor filter.** `server/flowHealthInstrumentation.ts:21-36` `countInstrumentationHealth(db, since)` runs three aggregate `COUNT(*)` queries over `operationalActivityLogs` for `createdAt >= since`: `uploadedDocuments` (`action = "document.uploaded"` AND `outcome = "success"`, `:24`), `recordedFailures` (`outcome IN ("failure", "denied")`, `:26`), `moneyRequestsDetected` (`action = "chat.money_request_detected"`, `:29`). None filters `actorUserId` or the sandbox accounts.
- **The same read excludes the sandbox everywhere else.** `server/db.ts:5017` calls `countInstrumentationHealth(db, activationSince)` in the same `Promise.all` that loads the two fixed sandbox account ids (`:5039`: `users` where email in `[SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]`); `:5046` builds `sandboxFunnelFilter = buildSandboxFunnelFilter(sandboxUsers, process.env.JWT_SECRET)` and applies it to the sign-in-code events (`:5067`) and the activation funnel's auth events (`:5068`); the request queries carry `notSandbox` (`:5004-5006`); the D-018 baseline excludes the sandbox seeker's requests and wallets (`server/flowBaselineSource.ts:31,105-110`); the daily money check skips the sandbox wallets (`server/db.ts` `getFullCreditLedgerAudit`). The instrumentation counts are the one block of the same flow-health answer that still counts the sandbox (D-712, D-393 (a)).
- **Sandbox activity writes these rows with its actor id.** `server/privateReferralRoutes.ts:471` records `{ actorUserId: identity.account.id, action: "document.uploaded", outcome: "success", … }`; `server/dmRoutes.ts:121` records `{ actorUserId, action: "chat.money_request_detected", … }`; `server/privateReferralRoutes.ts:2206` and `server/seekerAgentRoutes.ts:2313,9237` record the same action with `actorUserId`/`userId`; `recordAuthEvent` resolves the sandbox's verified login alias to its account id. The fixed sandbox seeker is driven by QA and the reviewer all day (`server/db.ts` `sandboxWalletUserIds` comment).
- **What the panel says.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:297-301` renders "Instrumentation health" with subtitle `Signal quality behind the numbers above. Last ${windowDays} days.` and the labels "Secure document uploads recorded", "Recent denied or failed metadata events" and "Chat money requests flagged" — the numbers above are the sandbox-excluded market funnel and baseline.
- **Tests today.** `server/flowHealthInstrumentation.test.ts:17-65` seeds `operationalActivityLogs` rows with no `actorUserId` and no sandbox users; the D-1406 tests pin only the window and predicates; nothing pins an actor exclusion for the three counts.
- **Not covered** (31 Dec 2026, origin/main `dcad79f2aa41fee0b81e7781028562dfcc8b6ecd`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): no row, packet or decision names a sandbox exclusion for `countInstrumentationHealth`, `uploadedDocuments`, `recordedFailures` or `moneyRequestsDetected`. `ADMIN-instrumentation-health-window` (D-1406) set the 30-day window and kept the three predicates as they were. No open pull request touches `server/flowHealthInstrumentation.ts` or its test.

## What to build (`owns`)

`server/flowHealthInstrumentation.ts`, `server/flowHealthInstrumentation.test.ts`, this packet and its row file.

- **`server/flowHealthInstrumentation.ts` `countInstrumentationHealth(db, since)`** — resolve the two fixed sandbox account ids inside the helper (a small read of `users` where email in `[SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]`, the same ids `server/db.ts:5039` loads) and exclude rows whose `actorUserId` is one of them from all three queries (`or(isNull(operationalActivityLogs.actorUserId), notInArray(operationalActivityLogs.actorUserId, ids))` when ids exist; a row with no actor stays counted). Keep the signature, the 30-day window, the three predicates, the return shape and the no-database response unchanged.
- **`server/flowHealthInstrumentation.test.ts`** — red-first tests: seed `users` rows with the two sandbox emails and matching in-window activity rows carrying their ids (`document.uploaded` success, a `failure` and a `denied` row, `chat.money_request_detected`) beside non-sandbox rows with the same predicates — the three counts equal the non-sandbox rows only; a row with `actorUserId` null still counts; absent sandbox users the counts are exactly as today (the existing D-1406 tests stay green).
- **This packet** and its row file.

**Not in scope:** the 30-day window or its `windowDays` field and panel subtitle, the three predicates, `getReferralFlowHealth`'s other reads, the sign-in-code or activation funnel code, `buildSandboxFunnelFilter`, `withoutSandboxAuthEvents`, the panel labels/title/copy, `server/db.ts`, `operationalActivityLogs` writers or auth events, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

New cases in `server/flowHealthInstrumentation.test.ts` fail on main `dcad79f2aa` (seed sandbox rows carrying the sandbox `actorUserId` and they are counted in all three numbers today) and pass after; the existing D-1406 tests stay green.

## 10/10 precheck (D-437)

- **Any operator on `/admin/flow-health`:** the Instrumentation health numbers describe real-user activity like the funnel and baseline above them (D-712, D-393 (a)).
- **Truth (D-153):** sandbox rows count in none of the three numbers; rows with no actor and non-sandbox rows count as today; the counts and payload carry no name, email or request text.
- **Privacy:** aggregate counts only; the helper reads the two fixed sandbox ids and returns the same three numbers.
- **No new cost or risk:** one small indexed email lookup (`users` by email) plus the existing three counts; no table, endpoint, switch or dependency.

## Acceptance

- Red-first pins fail before and pass after; `server/flowHealthInstrumentation.test.ts` and `server/flowHealth.test.ts` are green and `pnpm check` and required CI on the exact head pass (D-082).
- Sandbox `document.uploaded` success, failure/denied and `chat.money_request_detected` rows count in none of the three numbers; a null-actor row and a normal user's row count unchanged; the window, predicates, return shape and panel are unchanged.
- No change to the funnel, baseline, panel copy or labels or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `dcad79f2aa41fee0b81e7781028562dfcc8b6ecd`: `server/flowHealthInstrumentation.ts:21-36`; `server/db.ts:5004-5006,5017,5039,5046,5067-5068`; `server/privateReferralRoutes.ts:471,2206`; `server/dmRoutes.ts:121`; `server/seekerAgentRoutes.ts:2313,9237`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:297-301`; `server/flowHealthInstrumentation.test.ts:17-65`; `server/funnelSandboxExclusion.ts:53-65`.
- Live 31 Dec 2026: `GET https://skipwait.me/api/health/ready` → `31cfc0fdb04584a6916d1ea026e4f9116c44f6ad`.
- D-80000000, D-712, D-393, D-1406, D-018, D-054, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-instrumentation-sandbox-exclusion: todo — registered by CEO review (D-085, D-515 stand-in — the money and funnel numbers: D-018 panel, D-054 analytics, D-065 money check), 31 Dec 2026, origin/main `dcad79f2aa41fee0b81e7781028562dfcc8b6ecd`.
- ADMIN-instrumentation-sandbox-exclusion: done — afc2dff7ec — DeepSeek · f456 — 2026-12-31 — `countInstrumentationHealth(db, since)` resolves the two fixed sandbox account ids from `users` (email in `[SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]`) and excludes rows whose `actorUserId` is one of them from all three counts, keeping `actorUserId` null and real-user rows; window, predicates, return shape and no-database payload unchanged. Red-first tests in `server/flowHealthInstrumentation.test.ts` (sandbox `document.uploaded` success, failure/denied and `chat.money_request_detected` rows excluded; null-actor and real-user rows counted; absent sandbox users unchanged); `flowHealthInstrumentation.test.ts` + `flowHealth.test.ts` 17/17, scoped tsc clean; CI on the exact head pending.

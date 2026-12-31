# ADMIN-instrumentation-account-scope: the flow-health Instrumentation health counts include admin-role, suspended and operator-domain actors

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3000000000000000000000.md) · `agent/queue/admin-instrumentation-account-scope` · no dependencies. Implementation needs a separate assignment.

**Human:** an operator on `/admin/flow-health` reads "Secure document uploads recorded", "Recent denied or failed metadata events" and "Chat money requests flagged" under "Instrumentation health — Signal quality behind the numbers above". Every number above it on the page excludes admin-role, suspended and operator-domain accounts. These three counts exclude only the two fixed sandbox accounts (D-80000000), so rows acted by an admin-role account, a suspended account or an operator-domain account still count. The change applies the same market-account exclusion to the three counts.

## Evidence (31 Dec 2026; origin/main `585d91f0c8`; code read and temporary probe)

- **The three counts exclude only the two fixed sandbox accounts.** `server/flowHealthInstrumentation.ts:24-29` `sandboxAccountIds` reads `users` where email in `[SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL]`; `:31-38` `nonSandboxActorFilter` returns `OR(actorUserId IS NULL, AND(actorUserId <> id…))` for those ids only; `:41-57` `countInstrumentationHealth` applies it to `document.uploaded` success (`:45`), `outcome IN ("failure","denied")` (`:47`) and `chat.money_request_detected` (`:50`). An actor account that is admin-role, suspended (user or canonical person) or on an operator-domain email is not excluded.
- **Every sibling read on the same page excludes those accounts.** `shared/companyDemand.ts:92-109` `isOperatorAccountEmail` (exact or `.subdomain`) and `isDemandEligibleSeeker(row, operatorDomains)` refuse `role === "admin"`, a suspended user or canonical person, and an operator-domain email; `server/companyOutcomeCounts.ts:32-45` `isOutcomeCountsExcludedAccount` excludes sandbox, admin role, suspended and operator-domain addresses/subdomains; `server/companyReferralDemandRoutes.ts:154-170` `isRealDemandActor` drops operator-domain emails; the D-054 activation funnel (`shared/activationFunnel.ts:283`, D-40000000000) and the sign-in code funnel (`server/signInCodeFunnel.ts:121-126`, D-9000000000000000) exclude the same accounts.
- **Activity writers record the actor account.** `server/privateReferralRoutes.ts:471` records `document.uploaded` success with `actorUserId: identity.account.id`; `server/dmRoutes.ts:121` and `server/privateReferralRoutes.ts:2212` record `chat.money_request_detected` with `actorUserId`; failure and denied rows carry `actorUserId` too (for example `server/privateReferralRoutes.ts:382` failure, `:668` `opportunity.rules_save_failed`).
- **What the panel says.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:300-306` renders "Instrumentation health" (`:300`) with subtitle `Signal quality behind the numbers above. Last ${windowDays} days.` and the labels "Secure document uploads recorded", "Recent denied or failed metadata events" and "Chat money requests flagged".
- **Probe (temporary `server/__probe_instrumentation_account_scope__.test.ts`, run and deleted).** Window `SINCE = 2026-11-28T00:00:00Z`; `users` rows: real user (role user, unsuspended), admin role, suspended user, user under a suspended canonical person, `ops@skipwait.me`, `qa@reviewer.skipwait.me`; rows: seven successful `document.uploaded` (one per actor plus one null actor), two `denied` (admin + real), two `chat.money_request_detected` (operator + real). `countInstrumentationHealth` returns `{ uploadedDocuments: 7, recordedFailures: 2, moneyRequestsDetected: 2 }` today; expected after the change `{ uploadedDocuments: 2, recordedFailures: 1, moneyRequestsDetected: 1 }` (real user + null actor only).
- **Tests today.** `server/flowHealthInstrumentation.test.ts:64-116` covers only the two fixed sandbox accounts beside a real user and a null actor; no test gives any activity row an admin-role, suspended or operator-domain actor.
- **Not covered** (31 Dec 2026, origin/main `585d91f0c8`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `ADMIN-instrumentation-sandbox-exclusion` (D-80000000) excluded only the two sandbox accounts; `ADMIN-instrumentation-health-window` (D-1406) owns the 30-day window; the sibling account-scope rows cover other panels; no row, packet, decision or open pull request names admin-role, suspended or operator-domain actor scope for `countInstrumentationHealth`.

## What to build (`owns`)

`server/flowHealthInstrumentation.ts`, `server/flowHealthInstrumentation.test.ts`, this packet and its row file.

- **`server/flowHealthInstrumentation.ts` `countInstrumentationHealth(db, since)`** — replace the sandbox-id-only filter with the market-account scope: join `users` on `operationalActivityLogs.actorUserId = users.id` and left-join `canonicalPeople` on `users.canonicalPersonId` in all three aggregate queries, and exclude a row whose actor is admin-role (`role === "admin"`), a suspended user (`users.suspended = true`), a suspended canonical person (`canonicalPeople.suspended = true`) or has a sandbox/operator-domain email (domain after the last `@` equals or ends with `.` + one of `operatorDomains()` from `server/flowBaseline.ts:33-37`, the same exact-or-subdomain rule as the shared `isOperatorAccountEmail`). Keep rows with `actorUserId IS NULL` and rows whose actor has no `users` row counted, as today; keep the 30-day window, the three predicates, the return shape and the no-database answer unchanged. Apply the exclusion in the SQL of the three queries (aggregate with joins, no unbounded id list, no row cap).
- **`server/flowHealthInstrumentation.test.ts`** — red-first tests: seed `users`/`canonicalPeople` rows for an admin-role actor, a suspended user, a suspended canonical person and operator-domain emails (`ops@skipwait.me`, `qa@reviewer.skipwait.me`, `dev@sub.skipwait.me`) with matching in-window rows of all three predicates — none of those is counted; a real user and a null-actor row still count (the probe above: `{7, 2, 2}` before, `{2, 1, 1}` after); the existing sandbox, window, 1,000-row and no-database tests stay green.
- **This packet** and its row file.

**Not in scope:** the panel copy or labels, the 30-day window or `windowDays`, the three predicates, `server/db.ts` or `getReferralFlowHealth`, the other flow-health reads, the definitions of `isDemandEligibleSeeker` / `isOperatorAccountEmail` / `isOutcomeCountsExcludedAccount` (reuse the rule; do not fork it or merge the duplicate declaration in `shared/activationFunnel.ts:283` here), schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new `server/flowHealthInstrumentation.test.ts` market-account case fails before the change (`{7, 2, 2}` where the test expects `{2, 1, 1}`) and passes after. Existing sandbox, 1,000-row, window and no-database tests stay green.

## 10/10 precheck (D-437)

- **Any operator on desk and phone:** the Instrumentation health panel keeps the same three numbers, labels and subtitle; admin-role, suspended and operator-domain accounts no longer move them.
- **Truth (D-153):** the three counts now report the same market-account cohort as every sibling count on `/admin/flow-health`.
- **Privacy:** the join reads account role, suspension and email only to exclude rows in SQL; no email, name or metadata text enters the counts or the API response.
- **No new cost or risk:** the same three aggregate queries with indexed joins on `users.id` / `canonicalPeople.id` and no row cap; no schema, switch, dependency or capture change.

## Acceptance

- Red-first market-account pins fail before and pass after; `server/flowHealthInstrumentation.test.ts` and the flow-health suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- An activity row acted by an admin-role account, a suspended user, a suspended canonical person or an operator-domain email (`skipwait.me`, `reviewer.skipwait.me` or a subdomain) is excluded from all three counts; a real user and a null-actor row still count; the existing sandbox test stays green.
- No change to the panel copy, the window, the three predicates, `server/db.ts`, the other reads, the shared scope predicates, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `585d91f0c8`: `server/flowHealthInstrumentation.ts:24-29, 31-38, 41-57`; `shared/companyDemand.ts:92-109`; `server/companyOutcomeCounts.ts:32-45`; `server/companyReferralDemandRoutes.ts:154-170`; `shared/activationFunnel.ts:283`; `server/signInCodeFunnel.ts:121-126`; `server/flowBaseline.ts:33-37`; `server/privateReferralRoutes.ts:382, 471, 668, 2212`; `server/dmRoutes.ts:121`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:300-306`.
- Tests: `server/flowHealthInstrumentation.test.ts:64-116`.
- Decisions: D-3000000000000000000000, D-1406, D-80000000, D-712, D-393, D-807, D-400000000, D-1300000000, D-300000000, D-40000000000, D-20000000000000, D-9000000000000000, D-086, D-710, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-instrumentation-account-scope: todo — registered 31 Dec 2026 by CEO review D-3000000000000000000000 (D-085, D-515 stand-in). No build yet.
- ADMIN-instrumentation-account-scope: in progress — DeepSeek V4.1 Flash 1214 · d3ec — 2026-12-31 — branch agent/queue/admin-instrumentation-account-scope
- ADMIN-instrumentation-account-scope: done — 08a30f273 — DeepSeek V4.1 Flash 1214 · d3ec — 2026-12-31 — `countInstrumentationHealth` now joins `users`/`canonicalPeople` and applies the market-account scope to all three counts: excludes admin-role, suspended user, suspended canonical person and operator/sandbox-domain actor emails (exact or subdomain via `operatorDomains()`, LIKE patterns under the CI collation) while keeping null-actor and missing-user-row rows; red-first test in `server/flowHealthInstrumentation.test.ts` fails on the old source (counts every actor) and passes after, all 6 tests in the file pass; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers, `pnpm build`, focused flow-health suites (124 tests) green; no panel, window, predicate or config change.

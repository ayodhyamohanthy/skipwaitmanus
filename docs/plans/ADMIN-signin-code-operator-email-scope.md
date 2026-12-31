# ADMIN-signin-code-operator-email-scope: the sign-in code step funnel counts accounts whose email is on an operator domain

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-20000000000000.md) · `agent/queue/admin-signin-code-operator-email-scope` · no dependencies. Implementation needs a separate assignment.

**Human:** an operator on `/admin/flow-health` reads the "Sign-in code step" panel to see how many people who were sent a sign-in code finish the step. Every panel beside it on the same page — signup attribution, paying subscribers, wish-demand ranking and the D-054 activation funnel — excludes accounts whose email is on an operator domain (`skipwait.me`, `reviewer.skipwait.me`, the admin mailbox domain or a subdomain). The code-step funnel excludes admin-role and suspended accounts (D-4000000000) but not operator-domain accounts, so an internal `@skipwait.me` test account's code sends and verifies count in its numbers and completion share. D-4000000000 listed "operator-domain email exclusion on code events" as not in scope; this row builds it.

## Evidence (31 Dec 2026; origin/main `c731dfe478`; code read and temporary probe)

- **The code-step read has role and suspension but no email.** `server/signInCodeFunnel.ts:30-68` `readSignInCodeEventsSince` selects `action`, `outcome`, `metadata`, `createdAt`, `actorUserId` plus `role: users.role`, `userSuspended: users.suspended`, `personSuspended: canonicalPeople.suspended` (`:42-44`) over `leftJoin(users)` / `leftJoin(canonicalPeople)`; its comment (`:25-29`) says "role and the two suspended flags only — no email, name or other account field leaves the query". No `users.email`.
- **The builder applies only `isDemandEligibleSeeker`.** `server/signInCodeFunnel.ts:115-121` `buildSignInCodeFunnel` drops a row with `if (!isDemandEligibleSeeker(row)) return;` (`:120`); `shared/companyDemand.ts:83-89` `isDemandEligibleSeeker` refuses `role === "admin"`, a suspended user and a suspended canonical person only — no email or domain. The signature `(rows, nowMs, windowDays)` has no `operatorDomains` parameter.
- **Call sites.** `server/db.ts:5066` reads the events with `readSignInCodeEventsSince(db, new Date(nowMs - DEFAULT_CODE_FUNNEL_DAYS * 86_400_000))` and `:5115` calls `buildSignInCodeFunnel(withoutSandboxAuthEvents(codeEvents, sandboxFunnelFilter), nowMs)`; the sibling activation funnel call at `:5116` already receives `operatorDomains: operatorDomains()` (`operatorDomains` is imported at `:143`).
- **The sibling panels exclude operator-domain accounts.** `server/companyOutcomeCounts.ts:32-45` `isOutcomeCountsExcludedAccount` excludes operator-domain addresses and their subdomains and backs `server/signupAttribution.ts:32-43` `isMarketSignupAccount` (D-400000000) and `server/flowBaselineSource.ts:111-121` `isMarketSubscriberWallet` (D-1300000000); `server/companyReferralDemandRoutes.ts:154-170` `isRealDemandActor` (D-300000000) refuses an operator-domain email; the D-054 activation funnel excludes the same accounts through `isOperatorAccountEmail` (`shared/activationFunnel.ts:283`, D-40000000000, PR #7543).
- **What the panel claims.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:196-212` renders "Sign-in code step" (`:199`) with subtitle `Last ${health.signInCodes.windowDays} days, counted from the auth events already recorded. Counts only — no address, code or link.` (`:200`), the metrics "Codes sent", "Resends", "Codes verified" and "Finished the step" (`:203-210`), beside the activation funnel on the same market-scoped page.
- **Probe (temporary `shared/__probe_signin_code_operator_email__.test.ts`, run and deleted).** `nowMs` 2026-12-31T12:00:00Z, three seeker code send + verify pairs (accounts 1 `seeker@acme.com`, 2 `ops@skipwait.me`, 3 `qa@reviewer.skipwait.me`, all `role: "user"`, not suspended): `buildSignInCodeFunnel(rows, NOW)` returns `{ sent: 3, verified: 3, peopleSent: 3, peopleFinished: 3, completionPct: 100 }` today; after the change the operator-domain pairs must not count (expected `{ sent: 1, verified: 1, peopleSent: 1, peopleFinished: 1, completionPct: 100 }`).
- **Tests today.** `server/signInCodeFunnel.test.ts:75-99` (D-4000000000) covers admin-role, suspended-user and suspended-person rows beside a normal and a scope-less row; `:147-...` covers the joined `role`/suspension columns on the read. No test gives any code event an operator-domain email.
- **Not covered** (31 Dec 2026, origin/main `c731dfe478`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `D-4000000000` / `ADMIN-signin-code-account-scope` added role and suspension and its decision (`docs/decisions/D-4000000000.md:32`) lists "operator-domain email exclusion on code events" as **not in scope**; `ADMIN-signin-code-funnel-window` (D-1420) owns the paging; `ADMIN-funnel-sandbox-exclusion` (D-712) and `AUDIT-referrer-code-help` (D-490) own the sandbox filter and the contract; no row, packet, decision or open pull request names operator-domain email scope for the sign-in code funnel.

## What to build (`owns`)

`shared/signInCodeFunnel.ts`, `server/signInCodeFunnel.ts`, `server/signInCodeFunnel.test.ts`, `server/db.ts` (the `buildSignInCodeFunnel` call only), this packet and its row file.

- **`shared/signInCodeFunnel.ts`** — add an optional `email?: string | null` to `SignInCodeRow` (`:27-36`) with a comment that the email is read only for the operator-domain scope check (D-20000000000000) and never enters the response; the response schema stays unchanged.
- **`server/signInCodeFunnel.ts`** — in `readSignInCodeEventsSince` (`:30-68`) select `email: users.email` and return `email` on each row beside `role`, `userSuspended` and `personSuspended`; update the `:25-29` comment. In `buildSignInCodeFunnel` (`:115-121`) add a fourth parameter `operatorDomains: readonly string[] = []` and skip a row when `isOperatorAccountEmail(row.email, operatorDomains)` (reuse the exported helper in `shared/activationFunnel.ts:283`, same exact-or-subdomain rule; import it, do not fork it). Keep the `isDemandEligibleSeeker` check, the window, resend and recipient rules, the return shape and calls with three arguments valid (an empty operator list excludes nothing, as today).
- **`server/db.ts`** — pass `operatorDomains()` as the fourth argument at the `signInCodes:` call (`:5115`): `buildSignInCodeFunnel(withoutSandboxAuthEvents(codeEvents, sandboxFunnelFilter), nowMs, DEFAULT_CODE_FUNNEL_DAYS, operatorDomains())`. Leave the read call (`:5066`), the activation funnel call (`:5116`) and every other read untouched.
- **Red-first tests** — `server/signInCodeFunnel.test.ts`: with `operatorDomains: ["skipwait.me", "reviewer.skipwait.me"]`, a seeker/referrer send + verify pair for `ops@skipwait.me`, `qa@reviewer.skipwait.me` and `dev@sub.skipwait.me` is excluded while `seeker@acme.com` counts, and a row without an `email` field still counts (the probe above: 3/3/3/3/100 before, 1/1/1/1/100 after); the existing D-4000000000 and paging tests stay green; add `email` to the read fixtures and assert `readSignInCodeEventsSince` returns it beside role and suspension with nulls when there is no user row.
- **This packet** and its row file.

**Not in scope:** the response schema or panel copy/labels (`GoalAdminFlowHealth.tsx`), `isDemandEligibleSeeker` or `isOperatorAccountEmail` themselves, the activation funnel, the sandbox filter (`withoutSandboxAuthEvents`), the send/verify/resend/people rules, other `/admin/flow-health` panels, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new `server/signInCodeFunnel.test.ts` operator-email case fails before the change (3/3/3/3/100 where the test expects 1/1/1/1/100) and passes after. The new read assertion fails before the select change (no `email` returned) and passes after. Existing D-4000000000, D-1420 and window tests stay green.

## 10/10 precheck (D-437)

- **Any admin on desk and phone:** the Sign-in code step panel keeps the same metrics, labels, subtitle and completion share; an operator-domain account no longer moves any of its counts.
- **Truth (D-153):** the code-step funnel's account cohort matches the activation funnel and the sibling panels on the same page.
- **Privacy:** the email is read from the account join only to compute a boolean exclusion; it is not added to the API response, the schema, the labels or any log or activity row, and counts stay aggregate.
- **No new cost or risk:** one extra selected column in one keyset read and a pure filter in the builder; no query shape, schema, switch, dependency or capture change.

## Acceptance

- Red-first operator-email pins fail before and pass after; `server/signInCodeFunnel.test.ts` and the flow-health suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- A send or verify by an operator-domain account (`skipwait.me`, `reviewer.skipwait.me` or a subdomain of either) is excluded from every sign-in code step count and the completion share; an ordinary account is unchanged; a row without an `email` field still counts.
- No change to the response schema or panel copy, `isDemandEligibleSeeker`, `isOperatorAccountEmail`, the activation funnel, the sandbox filter, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `c731dfe478`: `server/signInCodeFunnel.ts:25-29, 30-68, 42-44, 115-121, 120`; `shared/signInCodeFunnel.ts:27-36`; `server/db.ts:143, 5066, 5115, 5116`; `shared/companyDemand.ts:83-89`; `shared/activationFunnel.ts:283`; `server/companyOutcomeCounts.ts:32-45`; `server/companyReferralDemandRoutes.ts:154-170`; `server/signupAttribution.ts:32-43`; `server/flowBaselineSource.ts:111-121`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:196-212`.
- Tests: `server/signInCodeFunnel.test.ts:75-99, 147-...`.
- Decisions: D-20000000000000, D-490, D-1420, D-4000000000, D-40000000000, D-300000000, D-400000000, D-1300000000, D-712, D-086, D-710, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-signin-code-operator-email-scope: todo — registered 31 Dec 2026 by CEO review D-20000000000000 (D-085, D-515 stand-in). No build yet.

# ADMIN-activation-operator-email-scope: the D-054 activation funnel counts seeker accounts whose email is on an operator domain

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-40000000000.md) · `agent/queue/admin-activation-operator-email-scope` · no dependencies. Implementation needs a separate assignment.

**Human:** an operator on `/admin/flow-health` reads the "Activation funnel" to see how many real seekers visit, sign in, draft and send. Its sibling panels on the same page (Signup attribution, Paying subscribers, the wish-demand ranking) already exclude accounts whose email is on an operator domain (`skipwait.me`, `reviewer.skipwait.me`, the admin mailbox domain and their subdomains). The activation funnel does not: its Signed in, Drafted a request and request-cohort steps check only role and suspension, so an internal test account on `@skipwait.me` that uses the seeker flow moves the funnel's counts and its request-conversion percentage. The change makes the funnel use the same operator-email account rule.

## Evidence (31 Dec 2026; origin/main `3f549f4638`; code read and temporary probe)

- **The funnel's account scope is role and suspension only.** `shared/companyDemand.ts:83-89` `isDemandEligibleSeeker(row)` refuses `role === "admin"` and a suspended user or suspended canonical person; it reads no email or domain. The activation funnel applies it to the request cohort (`shared/activationFunnel.ts:287-289`), the sign-in loop (`:310-312`, D-1000000000) and the drafted cohort (`:422-432`, D-1530).
- **The funnel's operator-domain filter is the ask's company domain, not the seeker's email domain.** `shared/activationFunnel.ts:287-289` builds `operator` from `input.operatorDomains` and tests `!operator.has((row.companyDomain ?? "").trim().toLowerCase())` — a request *at* skipwait.me is dropped, a request at acme.com by a seeker whose account email is `ops@skipwait.me` is not.
- **The reads join role and suspension but not email.** `server/activationFunnelReads.ts:23-57` `readActivationAuthEventsSince` and `:66-95` `readActivationDraftSavesSince` join `users` and `canonicalPeople` (`:43-44`, `:83-84`) and select `role`, `users.suspended`, `canonicalPeople.suspended` (`:39-41`, `:79-81`); neither selects or returns `users.email`. `server/db.ts:5051-5052` (the D-054 activation request query) selects `role`, `userSuspended`, `personSuspended` and no email; `server/db.ts:5097` passes `operatorDomains: operatorDomains()` to `buildActivationFunnel`.
- **The sibling panels exclude operator-domain accounts.** `server/companyReferralDemandRoutes.ts:154-170` `isRealDemandActor` (D-300000000) refuses sandbox, admin role, suspended accounts and an operator-domain email (`domain === entry || domain.endsWith("." + entry)`); `server/signupAttribution.ts:32-43` `isMarketSignupAccount` (D-400000000) and `server/flowBaselineSource.ts:111-121` `isMarketSubscriberWallet` (D-1300000000) both route through `server/companyOutcomeCounts.ts:32-45` `isOutcomeCountsExcludedAccount`, which excludes operator-domain addresses and their subdomains.
- **Probe (temporary `shared/__probe_activation_operator_email__.test.ts`, run and deleted).** `nowMs` 2026-12-23T00:00:00Z, `operatorDomains: ["skipwait.me", "reviewer.skipwait.me"]`, two in-window eligible requests at acme.com (seeker 1 `seeker@acme.com`, seeker 2 `ops@skipwait.me`), three seeker-plane password sign-ins (accounts 1, 2 and 3 `qa@reviewer.skipwait.me`) and one `ask_draft.saved` by account 2: `buildActivationFunnel` returns `sign_in: 3`, `request_sent: 2`, `ask_drafted: 1`, `requestConversion: { signedInAccounts: 3, sendingAccounts: 2, conversionPct: 67 }` today; after the change it must return `sign_in: 1`, `request_sent: 1`, `ask_drafted: 0`, `{ signedInAccounts: 1, sendingAccounts: 1, conversionPct: 100 }`.
- **Tests today.** `shared/activationFunnel.test.ts:348-413` (D-807 real-ask scope) covers admin, suspended and operator-company-domain requests; `:413-462` (D-1000000000) covers admin and suspended sign-ins; no test gives any request, auth event or draft row an operator-domain email. `server/activationFunnelReads.test.ts:20-100` seeds users without an `email` field and pins only role and suspension columns.
- **Not covered** (31 Dec 2026, origin/main `3f549f4638`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `ADMIN-flow-health-funnel-scope` (D-807), `ADMIN-activation-signin-scope` (D-1000000000), `ADMIN-funnel-ask-drafted` (D-1325) and `ADMIN-funnel-drafted-conversion-cohort` (D-1530) own the existing scope rules; `ADMIN-signup-attribution-exclusions` (D-400000000), `ADMIN-baseline-subscriber-scope` (D-1300000000) and `ADMIN-demand-ranking-real-askers` (D-300000000) added the operator-domain email rule on their own surfaces; no row, packet, decision or open pull request names operator-domain seeker accounts or `users.email` in the D-054 activation funnel.

## What to build (`owns`)

`shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, `server/activationFunnelReads.ts`, `server/activationFunnelReads.test.ts`, `server/db.ts` (the D-054 activation request select only), this packet and its row file.

- **`shared/activationFunnel.ts`** — add an optional `email?: string | null` to `ActivationFunnelRequestRow`, `ActivationFunnelAuthEventRow` and `ActivationFunnelDraftSaveRow`, and one pure helper (for example `isOperatorAccountEmail(email, operatorDomains)`): lowercase and trim the address, take the domain after the last `@`, return true when any operator domain equals that domain or the domain ends with `.${operator}`. In the request cohort (`:287-289`) keep rows only when `!isOperatorAccountEmail(row.email, input.operatorDomains ?? [])`; in the sign-in loop (`:310-312`) skip an account-linked event (`actorUserId != null`) whose `email` is an operator-domain address (anonymous/email-key events with no account stay as today); in the drafters loop (`:427`) skip a draft-save row whose `email` is an operator-domain address. Step order, labels, `requestConversion`, `visitCounts` and `drawerCounts` stay unchanged.
- **`server/activationFunnelReads.ts`** — select `email: users.email` in both keyset reads (`:39-41`, `:79-81`) and return `email` on each row beside `role`, `userSuspended` and `personSuspended`. Keep paging, the throw on a non-moving page and the aggregate-only output unchanged.
- **`server/db.ts`** — add `email: users.email` to the D-054 activation request select at `:5051-5052` (whose rows go to `buildActivationFunnel` at `:5097`). Leave the flow-health funnel query at `:5031` and the coverage-gap read untouched.
- **Red-first tests** — `shared/activationFunnel.test.ts`: with `operatorDomains: ["skipwait.me", "reviewer.skipwait.me"]`, an eligible `ops@skipwait.me` or `qa@reviewer.skipwait.me` request, sign-in and draft save are excluded while a `seeker@acme.com` request, sign-in and draft count (the probe above: `sign_in: 1`, `request_sent: 1`, `ask_drafted: 0`, `{ signedInAccounts: 1, sendingAccounts: 1, conversionPct: 100 }`); a row without an `email` field still counts (older callers); the existing D-807, D-1000000000, D-1325 and D-1530 tests stay green. `server/activationFunnelReads.test.ts`: add `email` to the users fixtures and assert both reads return it beside role and suspension, with the paging cases green.
- **This packet** and its row file.

**Not in scope:** `buildFlowHealthFunnel` (`server/flowHealthFunnel.ts`), `listCoverageGaps` / `computeCoverageGaps` and `shared/flowBaseline.ts`, the D-018 baseline, the daily ops check, the sign-in code funnel, `shared/companyDemand.ts` / `isDemandEligibleSeeker` and every public demand surface that calls it, `isOutcomeCountsExcludedAccount` or its other callers, the panel copy, labels, schema or API shape, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new `shared/activationFunnel.test.ts` operator-email case fails before the change (sign_in 3, request_sent 2, ask_drafted 1, conversion 67 where the test expects 1, 1, 0 and 100) and passes after. The new reads test fails before the select change (no `email` returned) and passes after. Existing D-807, D-1000000000, D-1325, D-1530 and paging tests stay green.

## 10/10 precheck (D-437)

- **Any admin on desk and phone:** the Activation funnel panel keeps the same steps, labels, percentages and footnote; an operator-domain account no longer moves any of its counts.
- **Truth (D-153):** the funnel's cohorts say "real seekers" and match the signup attribution, subscriber and wish-demand rules on the same page.
- **Privacy:** the email is read from the account join only to compute a boolean exclusion; it is not added to the API response, the schema, the labels or any log or activity row, and counts stay aggregate.
- **No new cost or risk:** one extra selected column in three reads and a pure filter in the shared builder; no query shape, schema, switch, dependency or capture change.

## Acceptance

- Red-first operator-email pins fail before and pass after; `shared/activationFunnel.test.ts`, `server/activationFunnelReads.test.ts` and the flow-health suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- A request, sign-in or draft by an operator-domain account (`skipwait.me`, `reviewer.skipwait.me` or a subdomain of either) is excluded from every activation funnel step; an ordinary seeker is unchanged; a row without an `email` field still counts.
- No change to the response schema or panel copy, the flow-health Referral funnel, coverage gaps, the D-018 baseline, `isDemandEligibleSeeker`, `isOutcomeCountsExcludedAccount`, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `3f549f4638`: `shared/companyDemand.ts:83-89`; `shared/activationFunnel.ts:155-218, 284-291, 305-315, 420-436`; `server/activationFunnelReads.ts:23-95`; `server/db.ts:5051-5052, 5097`; `server/companyReferralDemandRoutes.ts:154-170`; `server/signupAttribution.ts:32-43`; `server/flowBaselineSource.ts:111-121`; `server/companyOutcomeCounts.ts:32-45`.
- Tests: `shared/activationFunnel.test.ts:348-413, 413-462`; `server/activationFunnelReads.test.ts:20-100`.
- Decisions: D-40000000000, D-054, D-807, D-1325, D-1000000000, D-1530, D-300000000, D-400000000, D-1300000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-activation-operator-email-scope: in progress — DeepSeek · 5bbd — 2026-12-31 — branch agent/queue/admin-activation-operator-email-scope.

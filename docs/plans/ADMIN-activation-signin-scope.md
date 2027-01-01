# ADMIN-activation-signin-scope: the D-054 activation funnel's Signed in step counts admin-role and suspended seeker-plane sign-ins that its request and draft cohorts exclude

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000.md) · `agent/queue/admin-activation-signin-scope` · no dependencies. Implementation needs a separate assignment.

**Human:** the owner opens `/admin/flow-health` to read the D-054 activation funnel: how many people signed in in the 30-day window and how many of those sent a request. The funnel's `Signed in` step and its request-conversion denominator count every successful seeker-plane sign-in event, including admin-role accounts and suspended accounts whose in-window sign-in happened before suspension, while the request cohort (`request_sent`) and the drafted cohort (`ask_drafted`) exclude those accounts through `isDemandEligibleSeeker`. The top of the funnel therefore describes a different population from the steps below it and a single admin or suspended sign-in lowers the conversion percentage and makes the funnel's own numbers disagree.

## Evidence (31 Dec 2026, origin/main `636ee9dda7`; code read and temporary red-first probe)

- **The request and draft cohorts apply the real-seeker rule.** `shared/activationFunnel.ts:284-285` keeps requests whose seeker is not the sandbox, is in the window, is not an operator domain and passes `isDemandEligibleSeeker(row)`; `:420` applies `isDemandEligibleSeeker` to each draft save. `isDemandEligibleSeeker` (`shared/companyDemand.ts:85-89`) refuses `role === "admin"` and a suspended user or canonical person. `server/db.ts:5024-5025` and `server/activationFunnelReads.ts:69-90` select and join `role`, `users.suspended` and `canonicalPeople.suspended` for those reads.
- **The Signed in step has no account-scope check.** `shared/activationFunnel.ts:293-321` filters `input.authEvents` by success, a sign-in action in `ACTIVATION_SIGN_IN_ACTIONS`, the window and a recorded or legacy `plane === "seeker"`, then adds every event's key to `people` and every safe positive non-sandbox `actorUserId` to `firstSignInByAccount` with no role or suspension test. `sign_in` is `people.size` (`:431`), `signedInAccounts` is `firstSignInByAccount.size` (`:449`) and `requestConversionPct` is `sendingAccounts / signedInAccounts` (`:124`).
- **The auth read selects no account scope.** `server/activationFunnelReads.ts:23-57` `readActivationAuthEventsSince` selects only `id, action, outcome, actorUserId, metadata, createdAt` from `operationalActivityLogs` with no join to `users` or `canonicalPeople`; the draft read beside it (`:61-90`) joins both and returns `role`, `userSuspended`, `personSuspended`. `server/db.ts:5030,5068` passes the auth rows through only `withoutSandboxAuthEvents`.
- **The plane is the flow, not the account's role.** `server/_core/passwordResponses.ts:151`, `server/_core/seekerEmailCode.ts:63`, `server/_core/passkeyLogin.ts:143` and `server/_core/workosAuth.ts:664` record `plane: "seeker"` for seeker password, email-code, passkey and social sign-ins. An admin-role account that signs in through the seeker flow, or a suspended account with an in-window sign-in before suspension, produces successful seeker-plane events that pass every current filter. The existing `server/activationFunnelReads.test.ts:33-42` fixture already carries an `admin` user (id 2, suspended) with a seeker-plane event.
- **Probe (31 Dec 2026, temporary `server/activationFunnel.probe.test.ts` on this tree, deleted after).** With `nowMs` fixed, three successful seeker-plane password sign-ins (admin role user 5, suspended user 6, normal seeker user 7) and one eligible request by user 7: `buildActivationFunnel` returned `sign_in: 3` and `requestConversion: { signedInAccounts: 3, sendingAccounts: 1, conversionPct: 33 }`; expected `sign_in: 1` and `{ signedInAccounts: 1, sendingAccounts: 1, conversionPct: 100 }`.
- **Not covered** (31 Dec 2026, origin/main `636ee9dda7`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): `ADMIN-activation-signin-plane` (D-644) added the plane filter; `ADMIN-funnel-sandbox-exclusion` (D-712) added the sandbox filter; `ADMIN-funnel-ask-drafted` (D-1325) and `ADMIN-flow-health-funnel-scope` (D-807) scoped the draft and request cohorts; none names admin or suspended account scope on the sign-in events, and no open pull request touches `shared/activationFunnel.ts`, `server/activationFunnelReads.ts` or their tests.

## What to build (`owns`)

`shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, `server/activationFunnelReads.ts`, `server/activationFunnelReads.test.ts`, this packet and its row file.

- **`server/activationFunnelReads.ts`** — left-join `users` on `operationalActivityLogs.actorUserId` and `canonicalPeople` on `users.canonicalPersonId` in `readActivationAuthEventsSince`; select and return `role: users.role`, `userSuspended: users.suspended`, `personSuspended: canonicalPeople.suspended` beside the existing columns. Keep the keyset paging, the no-id output and the throw on a non-moving page.
- **`shared/activationFunnel.ts`** — add optional `role`, `userSuspended`, `personSuspended` fields to `ActivationFunnelAuthEventRow`; in the sign-in loop (`:293-321`) skip an event whose `actorUserId` is set and for which `isDemandEligibleSeeker(event)` is false (role `admin`, suspended user or suspended canonical person), before it enters `people` or `firstSignInByAccount`. Anonymous/email-key events with no actor account stay as today. Keep the request and draft filters, step order, schema and fallback unchanged.
- **Red-first tests** — `shared/activationFunnel.test.ts`: admin-role, suspended and normal seeker-plane sign-in events with one eligible request produce `sign_in: 1` and `requestConversion: { signedInAccounts: 1, sendingAccounts: 1, conversionPct: 100 }`; a normal seeker sign-in and an anonymous event still count; a referrer-plane event still does not. `server/activationFunnelReads.test.ts`: the auth read returns the joined scope fields for an admin, a suspended and a normal account with the existing paging cases green.
- **This packet** and its row file.

**Not in scope:** the request, draft, visit, seen, accepted or referred steps; `readActivationDraftSavesSince`; the sign-in code funnel; the sandbox filter; `getReferralFlowHealth`'s other reads; the D-054 schema, labels or panel copy; the D-018 baseline; the D-065 money check; schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the `Signed in` step and the request-conversion denominator describe the same eligible seeker population as the request and draft steps; an admin-role or suspended account's seeker-plane sign-in no longer inflates the top step or lowers the conversion.
- **Any admin reader:** the flow-health panel needs no client change; the response shape and every step stay unchanged.
- **Privacy:** counts only; the auth read returns role and suspension flags, never an email, id or per-person row; no person-level field leaves the module.
- **Empty, error, offline:** rows with no actor account or no joined user keep counting as today; paging failure behavior is unchanged.
- **Owner boundary:** no owner decision is required.

## Acceptance

- Red-first pins fail before and pass after: admin-role and suspended seeker-plane sign-in events do not enter `sign_in` or `requestConversion`; a normal seeker or anonymous sign-in still counts; the auth read returns the joined account scope; existing request, draft, sandbox, plane and paging cases stay green.
- `shared/activationFunnel.test.ts`, `server/activationFunnelReads.test.ts`, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- No change to another step, another funnel, the schema, labels, routes, switches, environment keys, prices, money rules, login, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `636ee9dda7`: `shared/activationFunnel.ts:124,284-285,293-321,415-425,431,449`; `server/activationFunnelReads.ts:23-57,61-90`; `server/db.ts:5024-5030,5068`; `server/companyDemand.ts:85-89`; `server/_core/passwordResponses.ts:151`; `server/_core/seekerEmailCode.ts:63`; `server/_core/passkeyLogin.ts:143`; `server/_core/workosAuth.ts:664`; `server/funnelSandboxExclusion.ts`.
- Tests: `shared/activationFunnel.test.ts`; `server/activationFunnelReads.test.ts:31-42`.
- Probe: temporary `server/activationFunnel.probe.test.ts` on this tree — `sign_in: 3`, `requestConversion { signedInAccounts: 3, sendingAccounts: 1, conversionPct: 33 }`; deleted after.
- Decisions: D-1000000000, D-054, D-807, D-1325, D-644, D-712, D-086, D-710, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-activation-signin-scope: done — c07e65b5fe — ZCode deepseek-v4.1 · 0bc9 — 2026-12-31 — branch agent/queue/admin-activation-signin-scope — sign-in loop skips actor-account events failing `isDemandEligibleSeeker` before `people`/`firstSignInByAccount`; `readActivationAuthEventsSince` left-joins `users`/`canonicalPeople` and returns `role`, `userSuspended`, `personSuspended`; red-first shared 1 failed then 82 pass and server 1 failed then 4 pass, focused 86/86; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass on main `db88bdedf6`; full local vitest 37,075 passed with 12 failures in 12 unrelated files (3 Mac-env script tests `branchHygiene`/`syncClone`/`syncTidy`; 9 rate-limit/timing files passing serially 353/353); exact-head CI and post-release live readback pending (unverified).

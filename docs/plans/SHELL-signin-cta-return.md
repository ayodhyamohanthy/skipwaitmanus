# SHELL-signin-cta-return: the signed-out page CTAs on `/radar` and `/referral-proof` drop the page at sign-in

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1349.md) · `agent/queue/shell-signin-cta-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker whose session has expired (or who opens a shared link) on `/radar` or `/referral-proof` sees one control: `Sign in`. Tapping it opens `/sign-in` with no `returnTo`, so after signing in they land on `/explore` instead of the radar or the referral proofs they chose — the page is lost and has to be found again. Every other signed-out page CTA already brings the person back to their page.

## Evidence (27 Dec 2026; main `e1601ab83`)

- **`/radar`.** `client/src/pages/goal/radar/GoalRadar.tsx:145-154` — the signed-out branch renders `<GoalNextStep reason="Sign in to see the companies on your radar.">` with `<GoalButton variant="primary" asChild><Link href="/sign-in">Sign in</Link></GoalButton>`. `/radar` is inside `AppShell` (`client/src/App.tsx:302-304`); the shell offers "My radar" (`client/src/components/goal/nav.ts:25`) only while signed in (`AppShell.tsx:111`, `GoalAppShell.tsx:90`).
- **`/referral-proof`.** `client/src/pages/goal/referral-proof/GoalReferralProof.tsx:182-190` — the signed-out branch renders `<GoalNextStep reason="Sign in to see the referrals you can share proof of.">` with the same bare `<Link href="/sign-in">Sign in</Link>`. The route is inside `AppShell` (`client/src/App.tsx:305-307`) and is linked from the account menu (`AccountMenu.tsx:221`) and the conversation "Share proof" links (`SeekerConversation.tsx:213`, `ReferrerConversation.tsx:478`).
- **Where bare `/sign-in` lands.** `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,16-20` returns `SEEKER_DEFAULT_RETURN_TO = "/explore"` when no `returnTo` is supplied; `postSignInCompletionReturnTo` (`postSignInCompletion.ts:33-35`) reads only the `returnTo` query parameter.
- **Contrast.** `openSignIn()` passes `window.location.href` through `signInPagePath` (`client/src/_core/auth.tsx:99-105`), used by `GoalSkippy.tsx:246`, `GoalAgents.tsx:140`, `GoalGroupPermissions.tsx:250`; `GoalVerifiedHistory.tsx:122-126` uses `referDoorHref("/verified-history")`; the shells use `signInRedirectTarget(window.location) ?? "/sign-in"` (`GoalAppShell.tsx:52-53`, `AppShell.tsx:63`; rule `client/src/lib/signInRedirect.ts:22-28`).
- **Existing pins:** `client/src/pages/goal/radar/radar.test.tsx:52` and `client/src/pages/goal/referral-proof/referralProof.test.tsx:57` assert `href === "/sign-in"` on the signed-out link.
- **Not covered:** no row, packet, decision or open pull request on 27 Dec 2026 names these two CTAs; `SHELL-appshell-signin-return` (D-1322) covers the AppShell header Sign in only, and `REFER-request-verify-return` (D-1281) carries only `/referrer?request=<n>`.

## What to build (`owns`)

- **`client/src/pages/goal/radar/GoalRadar.tsx`** — in the signed-out branch (`:145-154`), compute the CTA href with `signInRedirectTarget(window.location) ?? "/sign-in"` (`@/lib/signInRedirect`, the shells' rule) and use it on the `Link`, so `/radar` opens `/sign-in?returnTo=%2Fradar` and `/radar?<query>` carries the query. Keep the label, copy, layout and every signed-in branch unchanged.
- **`client/src/pages/goal/referral-proof/GoalReferralProof.tsx`** — the same change on the signed-out branch (`:182-190`), so `/referral-proof` opens `/sign-in?returnTo=%2Freferral-proof`.
- **`client/src/pages/goal/radar/radar.test.tsx`** (red first) — update the signed-out pin (`:52`) to `/sign-in?returnTo=%2Fradar`; add a query-carrying case (`window.history.replaceState(null, "", "/radar?tab=roles")` → `/sign-in?returnTo=%2Fradar%3Ftab%3Droles`); reset the location after the test.
- **`client/src/pages/goal/referral-proof/referralProof.test.tsx`** (red first) — update the signed-out pin (`:57`) to `/sign-in?returnTo=%2Freferral-proof`; add the matching query-carrying case; reset the location after the test.
- **`docs/plans/SHELL-signin-cta-return.md`** and its row file **`docs/plans/rows/1621-SHELL-signin-cta-return.json`** — row state only.

Not in scope: the loading, error, empty and signed-in branches of either page; the sign-in page or its return rules; the shell header links; any API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, any device:** at 390, 320 and 1280 the signed-out CTA is the same one black commit with the same label; its href carries the current page (with query and hash) as an encoded `returnTo`.
- **Keyboard and screen reader:** the control remains one link with the name `Sign in`; no new focus stop.
- **Truth (D-153):** no copy change; after sign-in the seeker lands on the page they chose, not `/explore`.
- **Failures stay honest:** no new state; offline/loading/signed-in branches unchanged.

## Acceptance

- Red-first: both updated pins and both query-carrying cases fail before the change and pass after; `pnpm vitest run client/src/pages/goal/radar/radar.test.tsx client/src/pages/goal/referral-proof/referralProof.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- The signed-out href on `/radar` is `/sign-in?returnTo=%2Fradar`, on `/referral-proof` is `/sign-in?returnTo=%2Freferral-proof`; a query-carrying URL round-trips through `signInPagePath`/`safeSignInReturnTo` (existing helper tests stay green).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/radar/GoalRadar.tsx:145-154`; `client/src/pages/goal/referral-proof/GoalReferralProof.tsx:182-190`; `client/src/pages/goal/radar/radar.test.tsx:52`; `client/src/pages/goal/referral-proof/referralProof.test.tsx:57`.
- `client/src/lib/signInRedirect.ts:22-28`; `client/src/components/AppShell.tsx:63,111`; `client/src/components/goal/GoalAppShell.tsx:52-53,90`; `client/src/_core/auth.tsx:99-105`; `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,16-20`; `client/src/pages/goal/sign-in/postSignInCompletion.ts:33-35`; `shared/authReturnTo.ts:25-50`.
- `client/src/App.tsx:302-307`; `client/src/components/goal/nav.ts:25`; `client/src/components/AccountMenu.tsx:221`; `client/src/pages/conversation/SeekerConversation.tsx:213`; `client/src/pages/conversation/ReferrerConversation.tsx:478`.
- D-1349, D-1322, D-1281, D-095, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SHELL-signin-cta-return: done — 4a2e9816c — DeepSeek V4.1 Flash · 0c78 — 2026-12-27 — branch agent/queue/shell-signin-cta-return; both signed-out CTAs now use `signInRedirectTarget(window.location) ?? "/sign-in"` so `/radar` opens `/sign-in?returnTo=%2Fradar` (query carried) and `/referral-proof` opens `/sign-in?returnTo=%2Freferral-proof`. Red first: 4 failed (2 pins + 2 query cases, received bare `/sign-in`), then 12/12 in radar.test.tsx + referralProof.test.tsx; pnpm check, design-token audit, migration lint, deploy triggers and build pass; full local vitest 33,911 passed / 12 failed in unrelated files (scripts git-hook env + pre-existing employerBillingPrefetch prefetch pin), none in the two page tests. Exact-head CI follows. No login rule, API, server, schema, migration, switch, env key, dependency, price, money, identity, privacy, legal or ranking-order change.

---
id: D-PENDING
date: 2026-12-27
status: active
affects: SHELL-appshell-signin-return
---
**CEO review (seeker journey, pay and signed-out entries; D-085, D-515 stand-in): the AppShell signed-out header Sign in drops the current page — on `/plans?offer=early-bird` it points at `/sign-in` with no `returnTo`, so a signed-out seeker who taps it lands on `/explore` after sign-in instead of back on the plans and offer, and the same loss hits `/alerts`, `/inbox`, `/help` and every other non-referrer AppShell route while GoalAppShell already carries `returnTo` — register Tier 2 row `SHELL-appshell-signin-return` to use the GoalAppShell rule in `AppShell` (D-1269, D-1281, D-1316, D-1118, D-1206, D-437, D-153, D-434, D-200; changeable; rated 6/10).**

CEO review under D-085 and D-515 (stand-in, seeker journey: search, request, pay), with D-1269, D-1281, D-1316, D-1118, D-1206, D-437, D-153, D-434 and D-200. Register only; registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `66149d85e`; live web/API `4dfa145c8eada8b06517091e924cb18eddc26b36`)

- **The loss is live, signed out, 393×844.** `/plans?offer=early-bird` renders two header **Sign in** links with `href="/sign-in"`; `/alerts` header **Sign in** is `/sign-in`; `/inbox` header **Sign in** is `/sign-in` while its own work-email link carries `/refer?returnTo=%2Finbox`; `/help` header **Sign in** is `/sign-in`. The page CTAs use `SignInButton`/`openSignIn()`, which pass `window.location.href` (`client/src/_core/auth.tsx:99-105`), so only the header link loses the page.
- **GoalAppShell already solves it.** On the same build `/explore?q=product%20manager` and `/ask` (GoalAppShell) render header **Sign in** as `/sign-in?returnTo=%2Fexplore%3F...` and `/sign-in?returnTo=%2Fask`; `client/src/components/goal/GoalAppShell.tsx:52` uses `signInRedirectTarget(window.location) ?? "/sign-in"` and `:33` uses `referDoorHref(referrerPageReturnTo(...))` for referrer routes.
- **Why AppShell misses it.** `client/src/components/AppShell.tsx:73` renders `<Link href={onReferrerSurface ? referDoorHref() : "/sign-in"}>Sign in</Link>`. `client/src/lib/signInRedirect.ts:22-28` returns the door for referrer surfaces and `signInPagePath(currentPath + search + hash, origin)` for every other page; `shared/authReturnTo.ts:25-50` lands a signed-in seeker on `/explore` when no returnTo is given (only auth pages, `/` and `/pricing` have no landing). `client/src/App.tsx` wraps 25 routes in `AppShell`, including `/plans`, `/billing`, `/alerts`, `/inbox`, `/help`, `/settings`, `/profile` and `/work`.
- **Nothing covers it.** `REFER-appshell-signin-nesting` (todo) changes only the nested anchor/button on that line and keeps the hrefs; `REFER-request-verify-return` (todo) owns the referrer `/referrer?request=<n>` header destination; `D-1281` fixed `GoalAppShell`; `D-1269` and `D-1316` fixed doors and password recovery. Board and open pull requests checked 27 Dec 2026: no row or PR covers the non-referrer AppShell header destination.

## (2) Ruling

Register Tier 2 row `SHELL-appshell-signin-return` (lane `shell-appshell-signin-return`, branch `agent/queue/shell-appshell-signin-return`, packet `docs/plans/SHELL-appshell-signin-return.md`, `syncedTo: D-1321`, `dependsOn: []`, owns `client/src/components/AppShell.tsx`, `client/src/components/appShell.test.tsx`, `client/src/pages/loginRule.test.tsx`, `docs/plans/SHELL-appshell-signin-return.md`, `docs/plans/tasks/1493-SHELL-appshell-signin-return.json`, `docs/plans/assignments.json`):

- set the signed-out AppShell header href for non-referrer routes with the same rule as `GoalAppShell`: `signInRedirectTarget` on the current path plus search/hash, falling back to `/sign-in` (so `/plans?offer=early-bird` -> `/sign-in?returnTo=%2Fplans%3Foffer%3Dearly-bird`, `/alerts` -> `/sign-in?returnTo=%2Falerts`, `/` and `/pricing` stay `/sign-in`);
- keep referrer routes on the employer-policy door and pass `referrerPageReturnTo` as `GoalAppShell` does; leave the referrer `/referrer?request=<n>` leg to `REFER-request-verify-return` and keep the single interactive element required by `REFER-appshell-signin-nesting`; whoever lands second merges current main;
- update the pinned regex in `client/src/pages/loginRule.test.tsx:176` and the href pins in `client/src/components/appShell.test.tsx:127,136-145`; red-first tests for `/alerts`, `/plans?offer=early-bird`, `/help`, `/` and `/pricing` and referrer routes;
- no login-rule, copy, API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## (3) Why 6/10, and the case against

The signed-out header **Sign in** is the top-of-page affordance on the pay surface (`/plans`) and on every old-shell page; losing the page drops a seeker who was reading a plan or offer onto search after signing in, costing a step and losing the claim context. The fix is the helper GoalAppShell already uses, plus test pins. Rated 6 not higher because the page's own primary CTA preserves the destination and the header path still signs the person in; nothing is blocked or charged wrongly.

**Strongest counterargument:** every AppShell page has its own sign-in control that keeps the destination, and AppShell is being replaced page by page by the newer shells, so fixing the old header may be short-lived. Answer: 25 routes still render AppShell today, `/plans` is one of them, and the change is one expression plus pins; it also closes the inconsistency between the two shells while both exist.

Affects tasks: SHELL-appshell-signin-return

## Unchanged

No product behaviour beyond the returned-to page, scope, owner, runtime, price, money, login rule, identity, privacy or legal text.

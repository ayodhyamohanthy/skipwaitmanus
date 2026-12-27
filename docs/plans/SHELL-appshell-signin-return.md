# SHELL-appshell-signin-return

**Status:** todo · **Lane:** shell-appshell-signin-return · **Branch:** agent/queue/shell-appshell-signin-return

## Problem

The signed-out header **Sign in** in `AppShell` drops the page the person is on.
`client/src/components/AppShell.tsx:73` renders
`<Link href={onReferrerSurface ? referDoorHref() : "/sign-in"}>Sign in</Link>`.
On a seeker route that is the bare `/sign-in` with no `returnTo`, and the default
post-sign-in destination is `/explore` (`shared/authReturnTo.ts`), so a signed-out
seeker who taps the header Sign in on `/plans?offer=early-bird` comes back to
search instead of the plans and offer they were reading, with the same loss on
`/alerts`, `/inbox`, `/help` and every other AppShell-wrapped route.

`GoalAppShell` already carries the destination: `client/src/components/goal/GoalAppShell.tsx:52`
uses `signInRedirectTarget(window.location) ?? "/sign-in"` (the EXT-flow-returnTo fix),
and the page CTAs on `/alerts` and `/inbox` use `SignInButton`/`openSignIn()`, which
passes `window.location.href` (`client/src/_core/auth.tsx:99-105`). Only the old shell's
header link loses it.

## Evidence (27 Dec 2026, main `66149d85e`, live web/API `4dfa145c8`)

- Live, signed out, 393×844: `/plans?offer=early-bird` renders two header **Sign in**
  links with `href="/sign-in"`; `/alerts` header **Sign in** is `/sign-in`; `/inbox`
  header **Sign in** is `/sign-in` while its work-email link carries
  `/refer?returnTo=%2Finbox`; `/help` header **Sign in** is `/sign-in`.
- Contrast, same build: `/explore?q=product%20manager` and `/ask` (GoalAppShell) render
  header **Sign in** as `/sign-in?returnTo=%2Fexplore%3F...` and
  `/sign-in?returnTo=%2Fask`.
- Code: `client/src/components/AppShell.tsx:73` (the literal `/sign-in`),
  `client/src/components/goal/GoalAppShell.tsx:33,52` (both helpers),
  `client/src/lib/signInRedirect.ts:22-28` (`signInRedirectTarget`: referrer surfaces use the
  door, everything else `signInPagePath` with the current path+query+hash),
  `shared/authReturnTo.ts:25-50` (only auth pages, `/` and `/pricing` have no landing), and
  `client/src/App.tsx` lines 220-260, 336-358 (25 routes wrapped in `AppShell`, including
  `/plans`, `/billing`, `/alerts`, `/inbox`, `/help`, `/settings`, `/profile`, `/work`).
- Not covered: `REFER-appshell-signin-nesting` (todo) changes only the nested anchor/button
  in the same line and keeps the hrefs; `REFER-request-verify-return` (todo) owns the
  referrer `/referrer?request=<n>` header destination only; `D-1281` fixed `GoalAppShell`.
  No row or open pull request covers the non-referrer AppShell header destinations
  (board and open PRs checked 27 Dec 2026).

## Fix

In `client/src/components/AppShell.tsx`, for the signed-out account menu:

- non-referrer routes use the same rule as `GoalAppShell`: `signInRedirectTarget` with the
  current location (`path` plus search/hash) `?? "/sign-in"`, so `/plans?offer=early-bird`
  becomes `/sign-in?returnTo=%2Fplans%3Foffer%3Dearly-bird`, `/alerts` becomes
  `/sign-in?returnTo=%2Falerts`, and `/`, `/pricing` and auth pages keep `/sign-in`;
- referrer routes keep the employer-policy door and the `GoalAppShell` return rule:
  `referDoorHref(referrerPageReturnTo(...))`, leaving `REFER-request-verify-return`'s
  referrer request leg to that row; do not duplicate or conflict with it;
- preserve the existing single interactive element and styling (`REFER-appshell-signin-nesting`),
  label, and every signed-in behaviour;
- update the pinned regex in `client/src/pages/loginRule.test.tsx:176` and the href
  assertions in `client/src/components/appShell.test.tsx:127,136-145` to the new rule;
- red-first tests in `client/src/components/appShell.test.tsx`: a signed-out seeker on
  `/alerts`, `/plans?offer=early-bird` and `/help` gets the encoded same-origin `returnTo`;
  `/` and `/pricing` stay `/sign-in`; referrer routes still start `/refer?returnTo=`; an
  unsafe location is reduced by the helper.

## Acceptance

- Red-first tests fail before the change and pass after; focused
  `client/src/components/appShell.test.tsx` and `client/src/pages/loginRule.test.tsx` pass;
  `pnpm check`, token audit, migration lint, deploy triggers and the required CI on the
  exact head pass (D-082).
- Live readback after release at 1280 and 390, signed out: the header Sign in on
  `/plans?offer=early-bird` points at `/sign-in?returnTo=%2Fplans%3Foffer%3Dearly-bird`;
  `/alerts`, `/inbox` and `/help` carry their page; `/explore` and `/ask` are unchanged;
  `/referrer-home` still starts `/refer?returnTo=`.
- No login-rule, copy, API, schema, migration, switch, environment key, dependency, price,
  money, identity, privacy, legal-text or ranking-order change.

## Sources

- Live reads 27 Dec 2026 (web and API `4dfa145c8eada8b06517091e924cb18eddc26b36`): `/plans?offer=early-bird`,
  `/alerts`, `/inbox`, `/help`, `/referrer-home`, `/explore?q=product%20manager`, `/ask`, 393×844 signed out.
- `client/src/components/AppShell.tsx:73`; `client/src/components/goal/GoalAppShell.tsx:33,52`;
  `client/src/lib/signInRedirect.ts:22-28`; `client/src/lib/referrerSignIn.ts:18-56`;
  `shared/authReturnTo.ts:25-50`; `client/src/_core/auth.tsx:99-105`;
  `client/src/components/appShell.test.tsx:120-145`; `client/src/pages/loginRule.test.tsx:171-176`;
  `client/src/App.tsx:220-260,336-358`.
- D-1269, D-1281, D-1316, D-1118, D-1206, D-085, D-515 stand-in, D-437, D-153, D-434, D-200.

## Status

- SHELL-appshell-signin-return: registered by a CEO review (D-085, D-515 stand-in, seeker
  journey: search, request, pay) on `docs/ceo-review-appshell-signin-return-20261227`; row
  `todo`, no implementation yet.
- SHELL-appshell-signin-return: in progress — DeepSeek V4.1 Flash 1214 · f4f3 — 2026-12-27 — branch agent/queue/shell-appshell-signin-return
- Evidence — SHELL-appshell-signin-return — DeepSeek V4.1 Flash 1214 · f4f3 — 2026-12-27
  Branch agent/queue/shell-appshell-signin-return @ b7adc6201, merged with origin/main 336979365
  Red first: 6 failing before the fix in client/src/components/appShell.test.tsx + client/src/pages/loginRule.test.tsx
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused vitest 46 passed / 46 / 0 skipped / 0 failed · build 0; full suite 33,548 passed, 11 environment/base failures (3 local git-template/var-symlink process tests, decisionIdAssign from main's pending D-1322 file, rootArtifacts from main's pr2.json later removed, 6 load flakes that pass individually)
  Live: pending deployment
  Left out / follow-ups: none

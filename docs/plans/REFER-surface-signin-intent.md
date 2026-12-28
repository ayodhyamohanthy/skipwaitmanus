# REFER-surface-signin-intent: referrer surfaces keep the work-email sign-in

Status: registered by CEO review D-721 (D-085, D-434) from the live referrer journey review, 2026-12-19.
Focus: referrer supply at the companies seekers ask for most (D-064): the signed-out doors on the referrer's
Find-candidates page and on the AppShell-wrapped referrer routes.

## Finding (live, 19 Dec 2026; live web and API `46641d085951d1258e929111638f89f5c6b6817c`)

- **`/referrer/find-candidates` signed out (1280).** The page says "Sign in with your work email to find
  opted-in candidates at your company." and its one page action, **Sign in**, calls
  `window.location.assign("/sign-in")`. The arrival URL is `/sign-in` with no `intent` and no `returnTo`; the
  page then opens with the seeker **Find a referral** card selected (`aria-pressed="true"`), the
  "Use your personal email or Google." line, the `you@example.com` placeholder and "Email me a sign-in link";
  **Give a referral** is unselected, and `/referrer/find-candidates` is lost. A verified employee who followed
  the referrer-search entry cannot get back to it through the sign-in.
- **The page shell offers the same seeker sign-in first (390 and 1280).** `/referrer/find-candidates` is
  wrapped in `AppShell` (`client/src/App.tsx:225`). At 390 its top banner shows two actions side by side:
  **Sign in** → `/sign-in` (seeker) and **Give a referral · Work email only** →
  `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`. The first action contradicts the page's own
  "Sign in with your work email" sentence.
- **The same header control is wrong on every AppShell-wrapped referrer route.** Live signed-out `/referrer`
  (1280) shows the work-email dialog ("Sign in with your work email", `you@company.com`, "Use a passkey",
  "Send my code") while its sidebar **Sign in** link points at `/sign-in`, the seeker default. `/verify`,
  `/referrer-home`, `/referrer-setup` and `/referrer/impact` are the other `AppShell` referrer routes
  (`client/src/App.tsx:199-231,314-318`). `GoalAppShell` already solved this for its own referrer routes
  (`client/src/components/goal/GoalAppShell.tsx:28,60`: `onReferrerSurface ? referrerSignInHref() :
  "/sign-in"`, B8/D-490); `AppShell` computes `onReferrerSurface` (`AppShell.tsx:48`) but never uses it for
  the signed-out menu.

## Source (main `0e428dd33`)

- `client/src/components/AppShell.tsx:61-70` — the signed-out account menu is unconditional
  `<Link href="/sign-in"><GoalButton>Sign in</GoalButton></Link>`; `onReferrerSurface` is already computed
  from `REFERRER_SURFACE = /^\/(queue|referrer(\/|-|$)|verify|post-opportunity)/` (`:25,48`) and used for the
  claim-offer slot and referral-count linkage only. The `useMemo` dependency list (`[isLoaded, isSignedIn,
  user, access]`) would also need `onReferrerSurface` if the menu reads it.
- `client/src/pages/goal/referrer/FindCandidates.tsx:301-308` — the signed-out gate is a bare
  `GoalButton` with `onClick={() => { window.location.assign("/sign-in"); }}`; no `referrerSignInHref`
  import, no `returnTo`.
- `client/src/lib/referrerSignIn.ts` — `referrerSignInHref(returnTo)` builds
  `/sign-in?intent=referrer&returnTo=<safe path>`; the live target `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`
  opens with **Give a referral** selected and `you@company.com` (D-030/D-081).
- `client/src/pages/loginRule.test.tsx:160-175` — the no-`SignInButton|openSignIn|auth/workos` pin loops
  `ReferrerSetup`, `ReferrerHome`, `ReferrerImpact`, `Verify`, `Referrer`, `MyCompanyInbox`, `ReferDoor`, a
  short `pages/goal/referrer/*` list, and the `components/refer/*` files, but not
  `pages/goal/referrer/FindCandidates.tsx` and not `components/AppShell.tsx`, and its regex would not catch
  `window.location.assign("/sign-in")` or a plain `href="/sign-in"` anyway.
- Existing coverage checked on 19 Dec 2026 (`docs/plans/assignments.json` and open PRs): `REFER-queue-signin-intent`
  (D-708) owns `MyCompanyInbox.tsx` only; `REFER-inbox-conversation-signin` (D-712) owns
  `GoalInbox.tsx` and `SeekerConversation.tsx` only; no row or PR covers `FindCandidates.tsx` or the
  `AppShell` signed-out menu. `client/src/pages/goal/referrer/findCandidates.test.tsx` has no signed-out
  assertion; `client/src/components/appShell.test.tsx:107-116` pins the signed-out seeker `/requests` link
  as `/sign-in`.

## Fix

- **`AppShell.tsx`:** build the signed-out `menu` from `onReferrerSurface ? referrerSignInHref() : "/sign-in"`
  (same rule and default destination as `GoalAppShell.tsx:60`), import `referrerSignInHref`, and include
  `onReferrerSurface` in the `useMemo` deps. Keep the signed-out seeker link `/sign-in` unchanged.
- **`FindCandidates.tsx`:** replace the signed-out `window.location.assign("/sign-in")` button with a link
  to `referrerSignInHref("/referrer/find-candidates")` (the shared sign-in page keeps its `Give a referral`
  intent and returns the employee to the page they came for). Keep the heading, reason copy and the rest of
  the page unchanged.
- **Pins:** add `pages/goal/referrer/FindCandidates.tsx` and `components/AppShell.tsx` to the
  `loginRule.test.tsx` referrer-surface pin set, and add a focused assertion that the Find-candidates
  signed-out gate and the `AppShell` signed-out menu on a referrer route carry `intent=referrer` (with the
  seeker `/requests` assertion in `appShell.test.tsx` kept). Extend `findCandidates.test.tsx` with the
  signed-out gate (work-email sign-in href with `returnTo=/referrer/find-candidates`, no fetch).
- No login method, sign-in page, server, route, API shape, schema, migration, switch, env key, dependency,
  price, money, identity, privacy or legal-text change.

## Owns

`client/src/components/AppShell.tsx`, `client/src/pages/goal/referrer/FindCandidates.tsx`,
`client/src/pages/loginRule.test.tsx`, `client/src/components/appShell.test.tsx`,
`client/src/pages/goal/referrer/findCandidates.test.tsx`, `docs/plans/REFER-surface-signin-intent.md`,
`docs/plans/assignments.json`.

Rows sharing an owned file (build ahead, D-309/D-314): `SHELL-who-signed-in`, `OFFER-claim-button-shell`
and `RADAR-seeker-home` list `AppShell.tsx`; `REFER-fears-signin` and `AUTH-password-everyone-release`
list `loginRule.test.tsx`.

## Acceptance

- Red-first tests: `findCandidates.test.tsx` signed-out gate offers the work-email sign-in
  (`/sign-in?intent=referrer&returnTo=%2Freferrer%2Ffind-candidates`) and fetches nothing; `appShell.test.tsx`
  signed-out on `/referrer-home`, `/verify`, `/referrer-setup`, `/referrer/impact` and
  `/referrer/find-candidates` links **Sign in** to `/sign-in?intent=referrer...`, while `/requests` still
  links `/sign-in`; `loginRule.test.tsx` pins both files.
- `pnpm check`, focused Vitest files, `pnpm build`; exact-head required CI.
- Live readback at 1280 and 390 after release: signed-out `/referrer/find-candidates` **Sign in** lands on
  `/sign-in?intent=referrer&returnTo=%2Freferrer%2Ffind-candidates` with **Give a referral** selected and
  `you@company.com`; the signed-out `/referrer` header **Sign in** does the same. Gauge 8/8 with captures
  and the `Gauge:` line; Human line ("a person at a company is never defaulted into a personal-email/Google
  sign-in while the page asks them to use their work email").
- Rollback: one-line revert.

## Why now

Every company page, job result and referrer-search entry ends at this door. A verified employee at a company
seekers ask for most who clicks Sign in on the referrer route currently sees the seeker's personal-email and
Google form, the opposite of the work-email-only rule, at the exact step where supply is won (D-064, L4).

## Status

- REFER-surface-signin-intent: done — 9c9fde75c — verified 2026-12-24 (verification re-sync, D-986) by Claude Code · db76.
  - **The build.** PR #3558 (head `0cc5a3d3c`, exact-head CI 13 passed / 2 skipped) merged as `9c9fde75c`, an ancestor of live web `a9eeb0544`.
  - **The rule since then.** D-1118 (REFER-appshell-door, done) routes every referrer Sign in through the employer-policy door `/refer?returnTo=…` before the work-email sign-in. So this packet's literal `/sign-in?intent=referrer` destination is now reached through the door.
  - **Pins on main, updated for the door.**
    - `loginRule.test.tsx` pins `FindCandidates.tsx` and `AppShell.tsx` (`referDoorHref`).
    - `findCandidates.test.tsx` covers the signed-out gate (`/refer?returnTo=%2Freferrer%2Ffind-candidates`, no fetch).
    - `appShell.test.tsx` checks referrer routes, while `/requests` keeps `/sign-in`.
  - **Live readback, signed out, Playwright on `https://skipwait.me` at 1280×840 and 390×844.**
    - `/referrer/find-candidates` gate **Sign in** → `/refer?returnTo=%2Freferrer%2Ffind-candidates` → **Continue with work email** → `/sign-in?intent=referrer&returnTo=%2Freferrer%2Ffind-candidates`.
      - At 1280: **Give a referral** selected, "Company email" `you@company.com`.
      - At 390: "Sign in with your work email.", "You chose I can refer someone", `you@company.com`.
    - The `/referrer` header **Sign in** → `/refer?returnTo=%2Freferrer-setup` → `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, in the same state.
    - The header **Sign in** on `/referrer-home`, `/verify`, `/referrer-setup`, `/referrer/impact` and `/referrer/find-candidates` is `/refer?returnTo=%2Freferrer-setup`.
    - The seeker control `/requests` keeps `/sign-in?returnTo=%2Frequests`.
    - No referrer surface opens the seeker personal-email/Google sign-in.
  - **Captures:** `design/goal-ui/captures/refer-surface-signin-intent/`.
  - **Related, but not this row's acceptance:** the nested button-in-link (D-1206) belongs to `REFER-appshell-signin-nesting`.
- REFER-surface-signin-intent: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2f8d — 2026-12-19 — branch agent/queue/refer-surface-signin-intent

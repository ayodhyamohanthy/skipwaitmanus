# SHELL-developers-header-signin-return: the /developers page's header Sign in drops the page the seeker is on

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1562.md) · `agent/queue/shell-developers-header-signin-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker reads `/developers` (connect an assistant, MCP tools, personal tokens) and taps the header **Sign in**. The link is bare `/sign-in`, so after signing in they land on `/explore` instead of `/developers`. `SHELL-public-header-signin-return` (D-1369, PR #6208 merged as `f72ad7aec`) fixed the policy pages, the seeker guides, `/how-it-works`, `/status`, `/for-companies` and `/company/claim`; `/developers` is the one remaining static public page on `GoalStaticFrame` with no `signInHref`. `/pricing` stays bare `/sign-in` on purpose (`NO_SIGN_IN_LANDING_PATHS`).

## Evidence (28 Dec 2026; origin/main `3deef9155`)

- **Page default.** `client/src/pages/goal/developers/GoalDevelopers.tsx:40` — `<GoalStaticFrame status="Open to every account">` with no `signInHref`; `client/src/pages/Developers.tsx:3-6` lazy-loads `GoalDevelopers`; `client/src/App.tsx:277` mounts it at `/developers`.
- **Frame default.** `client/src/components/goal/GoalStaticFrame.tsx:31` — `signInHref = "/sign-in"`; `:34` hands it to `PublicHeader`; `client/src/components/nav/PublicNav.tsx:79,82` — `PublicHeader` defaults `signInHref = "/sign-in"` and renders `<a href={signInHref}>Sign in</a>`.
- **Bare `/sign-in` lands on `/explore`.** `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,15-18` — `SEEKER_DEFAULT_RETURN_TO = "/explore"`; `safeSignInReturnTo` (`shared/authReturnTo.ts:33-40`) rejects only auth pages, root and `/pricing` (`:24`), so `/developers` is a valid destination; `signInPagePath("/developers", "https://skipwait.me")` → `/sign-in?returnTo=%2Fdevelopers` (`:47-50`).
- **Helper exists.** `client/src/lib/staticSignInHref.ts:11` (D-1369, in main `3deef9155`) — `staticSignInHref("/how-it-works")` → `/sign-in?returnTo=%2Fhow-it-works`; the same `signInHref` pass is on `GoalForCompanies.tsx:137`, `GoalPricing.tsx:83`, `GoalPolicyPage.tsx:79`, `GoalGuidePage.tsx:59`, `GoalHowItWorks.tsx:18`, `Status.tsx:20` and `CompanyClaim.tsx:76,97`.
- **Not covered.** No row, packet, decision or open PR on 28 Dec 2026 names `/developers`' header Sign in; `SHELL-public-header-signin-return` (D-1369) names other surfaces only; `A11Y-developers-code-region` (1052) and `AGENT-ACT-developer-apps` (1341) are different rows.

## What to build (`owns`)

- **`client/src/pages/goal/developers/GoalDevelopers.tsx`** — import `staticSignInHref` from `@/lib/staticSignInHref` and pass `signInHref={staticSignInHref("/developers")}` to `GoalStaticFrame` at `:40`. Nothing else changes: no copy, layout, next step or link.
- **`client/src/pages/goal/developers/developersGoal.test.tsx`** — add a red-first pin that the public `/developers` header Sign in is `/sign-in?returnTo=%2Fdevelopers` (fails before: `/sign-in`); keep the existing `/developer-console` and connected-assistant tests green.
- **`docs/plans/SHELL-developers-header-signin-return.md`** and its row file **`docs/plans/rows/1723-SHELL-developers-header-signin-return.json`** — row state only.

Not in scope: `GoalStaticFrame`'s bare default, `/pricing`'s bare link, the callout employee guides' refer door, `HomeSignedIn`, `ReferDoor`, routes, API, copy, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, any device:** the header Sign in on `/developers` returns to `/developers` after signing in, on desktop and phone; `/pricing` still lands `/explore` as designed; the employee guides still open the referrer door.
- **Keyboard and screen reader:** the same single header link, name and order; only its href changes.
- **Truth (D-153):** no copy change; a missing or unsafe return path still yields today's bare `/sign-in`.
- **Failures stay honest:** no fetch or router state added; `/developers` keeps prerendering its snapshot without JavaScript.

## Acceptance

- Red-first: the new `developersGoal.test.tsx` header pin fails before the change and passes after; `pnpm vitest run client/src/pages/goal/developers/` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Rendered `/developers` header contains `href="/sign-in?returnTo=%2Fdevelopers"`; `/developer-console` is unchanged.
- No schema, migration, switch, environment key, dependency, copy, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/developers/GoalDevelopers.tsx:40`; `client/src/pages/Developers.tsx:3-6`; `client/src/App.tsx:277`; `client/src/components/goal/GoalStaticFrame.tsx:31,34`; `client/src/components/nav/PublicNav.tsx:79,82,134-140`; `client/src/lib/staticSignInHref.ts:11`; `client/src/lib/staticSignInHref.test.ts`; `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,15-18`; `shared/authReturnTo.ts:24,33-40,47-50`.
- D-1369, D-1349, D-1322, D-153, D-437, D-434, D-200, D-085.

## Status

- SHELL-developers-header-signin-return: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · f97b — 2026-12-28 — branch agent/queue/shell-developers-header-signin-return

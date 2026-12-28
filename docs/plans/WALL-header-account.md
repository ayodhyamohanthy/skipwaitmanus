# WALL-header-account: the /wall header has no account control — signed out it drops the page at sign-in, signed in it still says "Sign in"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1376.md) · `agent/queue/wall-header-account` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/wall` ("Referrals offered" / Openings) taps the header **Sign in**: the link is bare `/sign-in`, so after signing in they land on `/explore` instead of the wall and any filters they set (`?company=stripe`). A signed-in seeker on `/wall` still sees **Sign in** in the header instead of their account ("My referrals"), because the page passes no account control to `DiscoveryFrame` — unlike its sibling `/jobs`, which does.

## Evidence (28 Dec 2026; main `54719d35d`; live web `2af99eadf` — no diff to main on these files — API `d3a72e8aa`; live readback 27 Dec 2026 18:35–18:45Z)

| check | route | result |
|---|---|---|
| live 390x844 | `/wall?company=stripe` | one header account control: `<a>` "Sign in" `href="/sign-in"` (50x44) |
| live 1280x800 | `/wall?company=stripe` | same `<a>` `href="/sign-in"` (50x24) |
| live 390x844 | `/wall` | same `<a>` `href="/sign-in"` (50x44) |
| live 1280x800 | `/wall` | same `<a>` `href="/sign-in"` (50x24) |
| live 390x844 | `/jobs?q=software+engineer` (sibling) | header Sign in `<a href="/sign-in?returnTo=%2Fjobs%3Fq%3Dsoftware%2Bengineer%26loc%3DIndia">` |
| live 1280x800 | `/jobs?q=software+engineer` (sibling) | header Sign in `<button>` (`openSignIn()`, carries the URL) |

- **No `account` passed.** `client/src/pages/goal/discovery/GoalWall.tsx:332` — `<DiscoveryFrame screen="opportunity-wall" page="discovery-wall" current="/wall">` with no `account`. `client/src/pages/goal/discovery/DiscoveryFrame.tsx:62` passes `account` straight to `PublicHeader`; `:29` takes it as an optional prop.
- **Default is a bare anchor.** `client/src/components/nav/PublicNav.tsx:82` — `signInHref = "/sign-in"`; `:134-140` renders `{account ?? (<a href={signInHref}>Sign in</a>)}` for every visitor, signed in or not. `PublicHeader` is fetch-free by design and takes no `useAuth`, so only the caller can supply an account control. `/wall` uses `PublicHeader` at phone and desktop (`DiscoveryFrame` switches to `GoalAppShell` only for `current === "/jobs"`), so on a phone the wrong-state anchor is `/wall`'s only account control.
- **What the bare link costs.** `signInPagePath` (`shared/authReturnTo.ts:47-50`) keeps a safe `returnTo`; `seekerSignInReturnTo` (`client/src/pages/goal/sign-in/seekerReturnTo.ts:5,15-20`) falls back to `/explore`; `safeSignInReturnTo` (`shared/authReturnTo.ts:33-40`) rejects only auth pages, root and `/pricing`, so `/wall` and its query are valid destinations. The wall mirrors its filters in the URL (`GoalWall.tsx:87`; `client/src/components/wall-front/wallFront.ts:43,57`), so the filters are lost with the page.
- **The sibling already does it.** `client/src/pages/goal/discovery/GoalJobs.tsx:35` (`useAuth()`), `:147` (`isSignedIn ? <a href={GOAL_NAV.asks.href}>…My referrals…</a> : <GoalButton … onClick={() => openSignIn()}>Sign in</GoalButton>`), `:220` (`account={account}`). `openSignIn` (`client/src/_core/auth.tsx:99-104`) sends `signInPagePath(window.location.href, window.location.origin)`. `GOAL_NAV.asks` = `{ label: "My referrals", href: "/requests" }` (`client/src/components/goal/nav.ts:14`).
- **Phone target rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 — every target at least 44x44. On a phone `/wall` renders `PublicHeader`, so the account control it gets must keep the header's phone target classes (the default anchor carries `min-h-11 max-gdesk:min-w-11`).
- **Not covered.** 27–28 Dec 2026: row files on main `54719d35d`, decisions and open pull requests checked — #6154 (`SHELL-public-header-signin-return`, D-1369) covers the static public pages only via `staticSignInHref`; #6156 (`EXPLORE-results-touch-targets`, D-1368) is two `/explore` text links; #4161 is the PublicNav/DiscoveryFrame chrome with no `GoalWall.tsx` change. No row, packet, decision or open pull request names `/wall`'s header account control.

## What to build (`owns`)

- **`client/src/pages/goal/discovery/GoalWall.tsx`** — add `useAuth()` (`isSignedIn`, `openSignIn`) and import `GOAL_NAV` from `@/components/goal`; build the account control as `GoalJobs.tsx:147` does and pass `account={account}` to `DiscoveryFrame` at `:332`:
  - signed out → `<GoalButton size="sm" variant="ghost" onClick={() => openSignIn()} className="max-gdesk:min-w-11">Sign in</GoalButton>` — `openSignIn()` carries `/wall` and its filter query;
  - signed in → `<a href={GOAL_NAV.asks.href} className="inline-flex min-h-11 items-center whitespace-nowrap text-g-ink hover:underline max-gdesk:min-w-11 max-gdesk:justify-center">{GOAL_NAV.asks.label}</a>` — "My referrals" → `/requests`, with the header's phone target classes;
  - keep the page body, filters, rows, share links and the `DiscoveryFrame` call otherwise unchanged.
- **`client/src/pages/goal/discovery/goalShare.goal.test.tsx`** — red-first pins (it already mocks `useAuth` with `openSignIn` at `:15-19` and renders `GoalWall`): signed out, `/wall` has no `a[href="/sign-in"]` and one "Sign in" button whose click calls `openSignIn`; signed in (`auth.isSignedIn = true`), the header has "My referrals" linking to `/requests` and no "Sign in"; existing GoalWall and GoalJobs tests stay green.
- **`docs/plans/WALL-header-account.md`** and its row file **`docs/plans/rows/1633-WALL-header-account.json`** — row state only.

Not in scope: `PublicHeader`, `DiscoveryFrame`, `GoalJobs`, `useAuth`, the sign-in page, `/jobs`, the wall's body or copy, the login rule, routes, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, any device:** signed out, the `/wall` header Sign in returns the person to `/wall` (filters included) after signing in, on desktop and phone; signed in, the header shows "My referrals" (not "Sign in").
- **Keyboard and screen reader:** the header keeps one account control, named "Sign in" (button) or "My referrals" (link), same order as `/jobs`.
- **Truth (D-153):** no copy change; the label comes from `GOAL_NAV.asks.label`.
- **Failures stay honest:** no new fetch; `useAuth()` is the same state `/jobs` already reads; no change to wall loading, empty or error states.

## Acceptance

- Red-first: the new GoalWall pins fail before the change and pass after; `pnpm vitest run client/src/pages/goal/discovery/goalShare.goal.test.tsx client/src/pages/goal/discovery/discovery.goal.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after release: `https://skipwait.me/wall?company=stripe` signed out shows a "Sign in" control that carries `returnTo=%2Fwall%3Fcompany%3Dstripe` (via `openSignIn()`), and signed in shows "My referrals"; 390x844 header control is at least 44x44.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/discovery/GoalWall.tsx:87,186,332`; `client/src/pages/goal/discovery/DiscoveryFrame.tsx:29,62`; `client/src/pages/goal/discovery/GoalJobs.tsx:35,147,220`; `client/src/components/nav/PublicNav.tsx:82,134-140`; `client/src/components/goal/nav.ts:14`; `client/src/_core/auth.tsx:99-104`; `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,15-20`; `shared/authReturnTo.ts:33-40,47-50`; `client/src/components/wall-front/wallFront.ts:43,57`.
- Tests: `client/src/pages/goal/discovery/goalShare.goal.test.tsx:15-19,153-161`; `client/src/pages/goal/discovery/discovery.goal.test.tsx:22`.
- D-1376, D-1369, D-1349, D-1322, D-1340, D-1362, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- WALL-header-account: done — ZCode · 9a19 — 2026-12-28 — `/wall` passes the goal account control from `useAuth()` to `DiscoveryFrame`/`PublicHeader` (signed out: one **Sign in** button via `openSignIn()` carrying the wall and its filters; signed in: **My referrals** → `/requests`); branch `agent/queue/wall-header-account`; PR #6184.

```text
Evidence — WALL-header-account — ZCode · 9a19 — 2026-12-28
Branch agent/queue/wall-header-account @ 75cc55b30, merged with origin/main 6dce03456
Red first: 2 failing before the fix in client/src/pages/goal/discovery/goalShare.goal.test.tsx
Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 34,078 passed / 70 skipped / 3 known macOS script flakes · build 0
Live: pending after landing (PR #6184)
Left out / follow-ups: none
```

# REFER-appshell-door: the AppShell signed-out header "Sign in" on referrer surfaces skips the employer-policy door

| Field | Value |
|---|---|
| Task / tier | `REFER-appshell-door` / Tier 2 |
| Lane / branch | `refer-appshell-door` / `agent/queue/refer-appshell-door` |
| Packet | `docs/plans/REFER-appshell-door.md` |
| Checked | main `942b4310e292299c04505d7295e4df110bab2849`, D-1121 |
| Depends on | none |

## Decision sync

D-1118 expressly matches this packet's existing header policy-door behavior: signed-out referrers
use `referDoorHref()`, preserving seeker and signed-in behavior. D-1119 (the `/api/health` release
reader and `REL-api-sample-truth`) is a deploy-verification rule and does not touch this row's
AppShell, auth or route scope. D-1121 (`PUBLIC-chrome-touch-targets`)
owns PublicNav, static and landing footers, breadcrumbs, guide navigation and cookie controls; it
does not alter this row's AppShell, auth or route scope. This docs-only re-sync makes no runtime
change; implementation and 390/1280 live acceptance remain pending.

## Why

D-508 (5) puts the employer-policy choice before the work-email field, and D-511 (1) keeps a
"No" answer out of sign-in. `REFER-door-referrer-pages` (D-973) and `REFER-door-remaining-entries`
(D-1017) routed the referrer page CTAs and `GoalAppShell` through `referDoorHref()`, but the
`AppShell` signed-out header "Sign in" on the referrer surfaces still goes straight to the
work-email sign-in.

Live 22 Dec 2026 (web `b61c9ccf5`, 390x844, signed out):

| route | header "Sign in" href |
|---|---|
| `/referrer` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/referrer-home` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/referrer-setup` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/verify` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/referrer/impact` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/referrer/find-candidates` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` (page CTA: `/refer?returnTo=%2Freferrer%2Ffind-candidates`) |
| `/verified-history` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/drives/new` | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/queue` | `/refer?returnTo=%2Freferrer-setup` (GoalAppShell) |
| `/post-opportunity` | `/refer?returnTo=%2Freferrer-setup` (GoalAppShell) |

Code read (main `e623838a9`):

- `client/src/components/AppShell.tsx:18,69` — imports `referrerSignInHref` and renders
  `onReferrerSurface ? referrerSignInHref() : "/sign-in"` for the signed-out menu.
- `client/src/components/goal/GoalAppShell.tsx:6,65` — the same control already renders
  `onReferrerSurface ? referDoorHref() : "/sign-in"`.
- `client/src/lib/referrerSignIn.ts:18-35` — `referDoorHref(returnTo = "/referrer-setup")` builds
  `/refer?returnTo=<safe path>`; `isReferrerSurfacePath` covers `/queue`, `/referrer*`, `/verify`,
  `/post-opportunity`, `/drives/new` and `/verified-history`.
- `client/src/App.tsx:201,223,226,232,291,312,322,325` — the AppShell-wrapped referrer routes:
  `/verify`, `/referrer-home`, `/referrer/find-candidates`, `/referrer-setup`, `/verified-history`,
  `/drives/new`, `/referrer`, `/referrer/impact`.
- `client/src/components/appShell.test.tsx:126-133` — pins the referrer routes' Sign in to
  `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`.
- `client/src/pages/loginRule.test.tsx:174-176` — pins `AppShell.tsx` to
  `onReferrerSurface ? referrerSignInHref() : "/sign-in"`.

No open row or pull request covers the door on AppShell (board and open PRs checked 22 Dec 2026):
`REFER-surface-signin-intent` (D-721) is still `todo` but its fix (the work-email sign-in in
AppShell and the Find-candidates gate) is already on main (`22e77301b`) and its packet predates
the door; `REFER-door-remaining-entries` (D-1017, PR #4452) explicitly left `AppShell.tsx` to
D-721; `REFER-door-invite-links` (D-987) owns only `AskInviteLink.tsx` and `RequestShare.tsx`.

## The ruling

A referrer who clicks the header "Sign in" on a referrer page should meet the same
employer-policy question (D-508 (5)) as the page's own CTA and `/queue`'s header, before the
work-email field. Rated 6/10 (changeable): the header still opens the work-email sign-in (not the
seeker default), so the referrer can still sign in, but the header contradicts the page's own door
CTA and skips the policy answer at the top of every referrer page.

Strongest counterargument: the header is a small text link and the page's primary CTA already
goes through the door, so the gap is a consistency and policy-order defect rather than a blocked
journey.

## What to build (`owns`)

- **`client/src/components/AppShell.tsx`**: import `referDoorHref` instead of `referrerSignInHref`
  and render `onReferrerSurface ? referDoorHref() : "/sign-in"` for the signed-out menu (same rule
  as `GoalAppShell.tsx:65`), keeping the signed-in menu, the seeker `/sign-in` link and the shell's
  other behaviour unchanged.
- **`client/src/components/appShell.test.tsx`** (red first): the referrer routes' Sign in is
  `/refer?returnTo=%2Freferrer-setup` (for `/queue`, `/referrer-home`, `/referrer-setup`,
  `/referrer/impact`, `/referrer/find-candidates`, `/verify`, `/post-opportunity`, `/drives/new`,
  `/verified-history`), and the seeker route stays `/sign-in`.
- **`client/src/pages/loginRule.test.tsx`**: update the AppShell source pin to expect
  `onReferrerSurface ? referDoorHref() : "/sign-in"`; keep the login-rule pins (work-email only,
  no personal email/social) unchanged. Shared file with open rows `REFER-fears-signin` and
  `AUTH-password-everyone-release`: keep the edit to the one pin and merge `origin/main` before
  landing.
- **This packet**, **`docs/plans/tasks/1382-REFER-appshell-door.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone, signed out:** the header "Sign in" on every referrer surface
  opens `/refer?returnTo=%2Freferrer-setup` (the door) before the work-email field; the seeker
  surfaces keep `/sign-in`; the signed-in menu is unchanged.
- **Truth:** no copy changes; the door's question and the five employer-rules points stay word for
  word.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** one href and two test pins; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first tests fail before the change and pass after; `appShell.test.tsx` and
  `loginRule.test.tsx` stay green; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- Live readback at 390 and 1280 after deploy: the header "Sign in" on `/referrer`,
  `/referrer-home`, `/referrer-setup`, `/verify`, `/referrer/impact`, `/referrer/find-candidates`,
  `/verified-history` and `/drives/new` is `/refer?returnTo=%2Freferrer-setup`; `/queue` and
  `/post-opportunity` stay on the door; a seeker route keeps `/sign-in`.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 22 Dec 2026 (web `b61c9ccf5`, 390x844, signed out): header Sign in hrefs on the ten routes
  above.
- Code read 22 Dec 2026 (main `e623838a9`): `client/src/components/AppShell.tsx:18,69`;
  `client/src/components/goal/GoalAppShell.tsx:6,65`; `client/src/lib/referrerSignIn.ts:18-35`;
  `client/src/App.tsx:201,223,226,232,291,312,322,325`;
  `client/src/components/appShell.test.tsx:126-133`; `client/src/pages/loginRule.test.tsx:174-176`;
  D-508 (5), D-511 (1), D-721, D-973, D-1017, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-appshell-door: done — e474021ae — DeepSeek V4.1 Flash 1214 · f2bd — 2026-12-22 — branch agent/queue/refer-appshell-door. `AppShell.tsx` imports `referDoorHref` and renders `onReferrerSurface ? referDoorHref() : "/sign-in"` for the signed-out menu (same rule as `GoalAppShell.tsx`); `appShell.test.tsx` pins all nine referrer routes to `/refer?returnTo=%2Freferrer-setup` and the seeker route to `/sign-in`; `loginRule.test.tsx` pins the AppShell source to `referDoorHref()`. Red-first tests failed before the change and pass 38/38 after; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 31,081 passed / 70 skipped with only the 3 known macOS script host failures and parallel flakes that pass alone; merged origin/main (`e474021ae`). Live 390/1280 readback follows the deploy.

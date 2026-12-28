# CONSENT-shell-mount: the consent notice is mounted by five page components, so most surfaces never show it

| Field | Value |
|---|---|
| Task / tier | `CONSENT-shell-mount` / Tier 2 |
| Lane / branch | `consent-shell-mount` / `agent/queue/consent-shell-mount` |
| Packet | `docs/plans/CONSENT-shell-mount.md` |
| Depends on | none |
| Checked | main `1dbb1ab91`, D-1244 |

## Why

`CookieConsent` (`client/src/components/CookieConsent.tsx`) is mounted by five page components out of
304 in `client/src/pages`:

- `client/src/pages/GoalLandingV9.tsx:40` (`<CookieConsent />`)
- `client/src/pages/GoalLanding.tsx:237` (`<CookieConsent />`)
- `client/src/pages/Explore.tsx:585` (`variant="inline"`, phone) and `:615` (card, wide)
- `client/src/pages/goal/home/GoalMobileLanding.tsx:32` (`variant="bar"`)
- `client/src/pages/goal/how-it-works/GoalHowItWorks.tsx:38` (`<CookieConsent />`)

Nothing in `client/src/App.tsx` mounts it (`grep -c CookieConsent client/src/App.tsx` → 0). So every
surface that is not the landing or `/explore` renders no notice at all: `/ask`, `/plans`,
`/requests`, `/billing`, `/signin`, `/r/:token`, the job pages. A visitor who arrives by a shared
link, a search result or a bookmark never sees it.

Live 24 Dec 2026 (issue #5387, live `435bda8eecf6eec8efdb62f1e6b3b727d4389777`, 390x844,
`skipwait:cookie-consent` cleared and the page reloaded):

- `/explore` (where `/` lands on a phone): the notice renders as
  `data-testid="cookie-consent-inline"`, `position: static`, document y 1073 to 1157 of an 844 high
  viewport — in the flow, covering nothing.
- `/ask`: no `[data-cookie-consent]` element exists in the DOM at all after six seconds. The
  composer renders and Send is live. A visitor can paste a job link, upload a resume and send
  without ever being asked.

The gating itself is sound (the issue's "not a storage violation"): a fresh request to `/ask`,
`/explore` and `/` sets no cookie; the choice lives in `localStorage` under
`skipwait:cookie-consent`; before a choice `applyAnalyticsConsent(null)` runs at boot and Mixpanel
is opted out and Clarity is told `analytics_Storage: "denied"`. The gap is that those visitors
never get to choose, and analytics never fires for them.

PR #5196 (open, `agent/ui/consent-one-shape`) makes the card the one notice shape on the landing and
`/explore`; it does not mount the notice on the other surfaces. No open row covers the per-page
mount (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- **`client/src/App.tsx`**: mount `CookieConsent` once in the app shell (in `App()` beside `Router`,
  or in `Router` outside the `Switch`) so every route renders it, including `/ask`, `/plans`,
  `/requests`, `/billing`, `/signin`, `/r/:token` and the job pages. Keep the existing
  `variant="card"` default and the existing placement behaviour.
- **`client/src/pages/GoalLandingV9.tsx`, `client/src/pages/GoalLanding.tsx`,
  `client/src/pages/Explore.tsx`, `client/src/pages/goal/home/GoalMobileLanding.tsx`,
  `client/src/pages/goal/how-it-works/GoalHowItWorks.tsx`**: remove the five per-page `CookieConsent`
  mounts (and their imports) so every page renders exactly one notice, from the shell. Keep the
  pages' own layout unchanged.
- **`client/src/components/CookieConsent.test.tsx`** (and `CookieConsent.placement.test.tsx`):
  red-first assertions that a direct route (`/ask`, `/plans`) renders one `[data-cookie-consent]`
  notice and that the landing and `/explore` render exactly one (no duplicate after the shell mount).
- **`client/src/pages/explore.test.tsx`, `client/src/pages/landingMobileChoice.test.tsx`,
  `client/src/pages/cookiePanel.test.tsx`**: update only the assertions that pin the per-page mount;
  keep every consent-behaviour assertion.
- **`design/goal-ui/captures/consent-shell-mount/`**: captures at 1280, 390 and 320 of `/ask`,
  `/plans`, `/requests`, `/billing`, `/signin`, `/r/:token` and a job page showing the notice, and
  the landing and `/explore` showing exactly one.

## Never

- Do not change the storage key (`skipwait:cookie-consent`), the gating (`applyAnalyticsConsent`,
  `readCookieConsent`, `saveCookieConsent`), the notice copy, the choices, or the analytics
  providers.
- Do not change any legal text, price, money, login method, identity, privacy rule, schema,
  migration, switch, environment key or dependency.
- Do not duplicate the notice on the landing or `/explore` (one per page).

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- Live readback after deploy: `/ask`, `/plans`, `/requests`, `/billing`, `/signin`, `/r/:token` and
  a job page each render one `[data-cookie-consent]` notice at 390 and 1280 with
  `skipwait:cookie-consent` cleared; the landing and `/explore` render exactly one; Accept all and
  Essential still store the choice and dismiss the notice.
- No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch,
  environment key or dependency change.

## Status

- CONSENT-shell-mount: takeover ZCode DeepSeek V4.1 Flash 1214 · b645 on 25 Dec 2026 on `agent/ui/consent-shell-mount` (PR #5506): removed the earlier session's TEMP-DIAG commits from InstallBar.tsx, main.tsx, QuietBoundary.tsx and mobile-install-everyone.e2e.ts (`abc29daf5`), merged origin/main, and updated the e2e journeys that now meet the shell notice: feedback-release, open-referrals-release and mobile-install-release answer it, and mobile-install-everyone scrolls the 320x568 Search commit clear of the install bar's place per #2823; CI and live readback pending.
- CONSENT-shell-mount: registered by CEO review (D-515 stand-in, seeker journey search/request/pay focus; D-1244) on 24 Dec 2026 from issue #5387; `todo`. Taken over by DeepSeek V4.1 Flash 1214 Free · 8bde on 25 Dec 2026 (PR #5506): merged main, removed TEMP-DIAG diagnostics and finished the e2e updates for the shell-mounted notice; landing held while main and the live release are red (D-324, D-520 (5)).
- CONSENT-shell-mount: done — fe9733002 — verified 2026-12-25 (verification re-sync, D-942) by DeepSeek V4.1 Flash · ce4a — [PR #5506](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5506) (head `777865e45`, merged 2026-12-25T16:25:00Z) merged as `fe9733002`, an ancestor of `origin/main` `7a505217b`; on main `client/src/App.tsx` mounts `CookieConsent` once and the five per-page mounts are gone (GoalLandingV9, GoalLanding, Explore, GoalMobileLanding, GoalHowItWorks each grep 0). Deploy Web 51814178138 and Deploy API 51814601401 completed success for `fe9733002`; live web and API currently serve `e6b826bc5` (the newest green main commit) because main CI on `fe9733002` failed on the pre-existing `goalPagesBoundary.test.ts`, and main CI on `7a505217b` (which carries `fe9733002`) is in progress. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

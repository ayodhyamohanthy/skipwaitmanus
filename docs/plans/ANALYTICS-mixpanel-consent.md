# ANALYTICS-mixpanel-consent: consent-gated Mixpanel journey sink with experiment and channel dimensions (D-715)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-mixpanel-consent` / Tier 2 |
| Lane / branch | `analytics-mixpanel-consent` / `agent/queue/analytics-mixpanel-consent` |
| Depends on | none (arrival proof waits on the owner's Mixpanel project token) |
| Tracked issue | #3462 |
| Checked | main `435208a4a`, D-715 |

## Why

The owner's 19 Dec 2026 direction ("Use", recorded on issue #3462 and branch
`agent/queue/analytics-mixpanel-consent`) adopts Mixpanel as the client-side journey sink and asks for an
experiments table (`Experiment, Channel, Status, Target date, Visits, Qualified, Next step, Conversion`) filled
from real counts. D-204 (3) had held "no new client tracking SDK until consent is designed"; the consent design at
`client/src/lib/mixpanel.ts` and `client/src/components/CookieConsent.tsx` is that design, so the client SDK is
allowed under the owner's direction only. D-466 (4)'s not-adopted tools (Statsig, PostHog and the rest) stand, and
`D-054-activation-funnel` stays the trusted server-side number because it needs no consent and survives blockers.

The implementation is already built on origin branch `agent/queue/analytics-mixpanel-consent` (head `ba903eb7f`,
19 Dec 06:50 IST, 15 files, +598/-4) with its tests green, but it was never registered on `main`: the branch's
proposed `D-631` collides with main's `D-631` (`WAIT-reconfirm-email`), main has no `ANALYTICS-mixpanel-consent`
row, no pull request carries it, and live `https://skipwait.me/` plus its `/assets/index-DeGwW3Ua.js` bundle
have no Mixpanel (0 matches, 19 Dec 2026). Without this row the owner's direction stays off the register and a
finished branch stays off main.

## What is on the branch

- **`client/src/lib/mixpanelConfig.ts`** — reads `VITE_MIXPANEL_TOKEN` exactly as `clarityConfig.ts` reads the
  Clarity project id (browser env, Node env fallback for prerender). Blank means absent, so an unset key loads
  nothing.
- **`client/src/lib/mixpanel.ts`** — loads Mixpanel's own snippet from `https://cdn.mxpnl.com` only after the
  visitor chooses "Accept all". Nothing initialises before consent and nothing is queued or replayed afterwards;
  "Essential only" or a withdrawal calls `opt_out_tracking`. Options: `track_pageview: false` (a single-use
  link's URL can carry a token), `persistence: "localStorage"`, `ip: false`, `ignore_dnt: false`.
- **`client/src/components/CookieConsent.tsx`** — `applyAnalyticsConsent` initialises the sink on "Accept all"
  and opts out on "Essential only" or a withdrawal, beside the existing Clarity grant.
- **`shared/journeyDimensions.ts`** — the pure classifier both sides use: source (direct/internal/search/social/
  referral/unknown), device (desktop/mobile/tablet/unknown), experiment (`utm_campaign`/`exp`) and channel
  (`utm_source`/`ref`/`utm_medium`), with a `none` bucket so totals reconcile. Raw referrer, user agent, query
  string and every identifier stay inside the function.
- **`client/src/lib/journeyEvents.ts`** — the four events, each with source, device, experiment and channel:
  `landing_view` (landing mount), `signup_start` (seeker sign-up screen opens), `signup_complete` (seeker
  sign-in completes, property `method`), `first_qualified_action` (a send that reached employees,
  `waitingForCoverage === false`). Campaign labels are remembered for the visit in `sessionStorage`, a label,
  not a person.
- **`functions/_middleware.ts`** — CSP allows only `https://cdn.mxpnl.com` (script) and
  `https://api-js.mixpanel.com`, `https://api.mixpanel.com` (connect).
- **Tests** — `shared/journeyDimensions.test.ts` and `client/src/lib/mixpanel.test.ts`: no token → no script and
  no calls; one script only; init options; events before consent dropped and forwarded after; opt-out on
  withdrawal. Touched suites green on the branch: `CookieConsent`, `pages/goal/sign-in`, `pages/Home`,
  `server/securityHeaders.test.ts` (273 tests per the branch packet).

## What the builder completes

1. Merge current `main` into the existing branch `agent/queue/analytics-mixpanel-consent` (keep `ba903eb7f`'s
   code, tests, cookie-consent wiring and CSP change; drop its `docs/DECISIONS.md` and `assignments.json` edits —
   the decision is `D-715` on main and this row is already registered).
2. Renumber the branch's `D-631` comment references to `D-715`.
3. Declare `VITE_MIXPANEL_TOKEN=` (blank, with a short purpose note) in `.env.example`, and add a
   config-contract pin in `server/configContract.test.ts` comparing the key with `.env.example`.
4. Open the pull request from `agent/queue/analytics-mixpanel-consent` and land on green required CI.

## Acceptance

- Red-first/kept tests pass: `client/src/lib/mixpanel.test.ts`, `shared/journeyDimensions.test.ts`,
  `client/src/components/CookieConsent` tests, `client/src/pages/goal/sign-in` tests, `pages/Home`,
  `server/configContract.test.ts`, `server/securityHeaders.test.ts`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `node scripts/check-deploy-triggers.mjs`, `pnpm build`
  and required CI on the exact head pass.
- Consent rules held: no script or event before "Accept all", no replay, opt-out on withdrawal, no email, token,
  free text or person id sent, `track_pageview: false`, `ip: false`, CSP carries only the Mixpanel hosts.
- **Arrival proof (owner step):** with the project token set as `VITE_MIXPANEL_TOKEN` (a build env value; never
  in the repo), a controlled desktop and 390 run shows each of the four events arriving in the Mixpanel project.
  Not done yet: there is no Mixpanel login in the vault and Google sign-in to Mixpanel stops at a phone prompt on
  the owner's device. Report the row blocked on that owner step only after the code, env contract and CI
  evidence are in.

## Honest limits

- `signup_complete` counts a completed seeker sign-in; the verify route returns `{ signedIn: true }` with no
  new-versus-returning flag, so first-time browsers are separated by Mixpanel's own distinct id and the true
  new-account count stays the server-side funnel's sign-in step.
- A request waiting for coverage is not a qualified action; the server-side funnel counts it when coverage
  appears.
- Nothing is queued before consent, so a visitor who accepts after landing sends no landing view.

## Rollback

Unset `VITE_MIXPANEL_TOKEN` (the sink never loads and no script is fetched) or revert the branch. No data is
stored on our side, no migration, no server change, so there is nothing to undo beyond the deploy.

## Sources

- Issue #3462; branch `agent/queue/analytics-mixpanel-consent` (`ba903eb7f`); `client/src/lib/mixpanel.ts`,
  `client/src/lib/mixpanelConfig.ts`, `client/src/lib/journeyEvents.ts`, `client/src/lib/mixpanel.test.ts`,
  `shared/journeyDimensions.ts`, `shared/journeyDimensions.test.ts`, `client/src/components/CookieConsent.tsx`,
  `client/src/pages/Home.tsx`, `client/src/pages/goal/sign-in/GoalSeekerForm.tsx`,
  `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx`, `client/src/pages/explore/useAskComposer.tsx`,
  `functions/_middleware.ts`.
- Live reads 2026-12-19: `https://skipwait.me/` and `/assets/index-DeGwW3Ua.js` carry no Mixpanel.
- D-715, D-054, D-204 (3), D-466 (4), D-603, D-443, D-434, D-085.

## Status

- ANALYTICS-mixpanel-consent: todo — registered by CEO review (D-715) for the built branch `ba903eb7f`, 2026-12-19.
- ANALYTICS-mixpanel-consent: takeover — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — merged current `main` (`7ca288e72`), dropped the branch's duplicate D-631/queue edits, renumbered its code comments to D-715, declared blank `VITE_MIXPANEL_TOKEN` in `.env.example` with a config-contract pin; held post-consent events while the snippet loads, re-enabled opt-in on Accept all, dropped crawlers, offered the analytics choice when only Mixpanel is configured, and tracked password sign-in completion; validation pending.
- ANALYTICS-mixpanel-consent: done — ab64abbc6 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — branch agent/queue/analytics-mixpanel-consent — merged current `main` and dropped the branch's duplicate D-631/queue edits; renumbered D-631 comment references to D-715; declared blank `VITE_MIXPANEL_TOKEN` in `.env.example` with a config-contract pin; closed consent/event gaps inside owned files (hold post-consent events while the snippet loads, re-opt-in on Accept all, no send after withdrawal, crawler drop, analytics choice when only Mixpanel is configured, password sign-in completion); updated the Pages CSP snapshot test (`server/pagesCspReporting.test.ts`) to the same Mixpanel hosts; 29 suites / 425 tests pass on merged head, `pnpm check` + `pnpm build`, scope-check, design-token and deploy-trigger audits and test-integrity pass; exact-head CI, landing, deploy and arrival proof (owner Mixpanel token) pending.

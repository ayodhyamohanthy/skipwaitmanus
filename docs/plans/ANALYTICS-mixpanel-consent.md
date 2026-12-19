# ANALYTICS-mixpanel-consent: consent-gated Mixpanel journey sink with experiment and channel dimensions (D-631)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-mixpanel-consent` / Tier 2 |
| Lane / branch | `analytics-mixpanel-consent` / `agent/queue/analytics-mixpanel-consent` |
| Depends on | none (arrival proof waits on the project token) |
| Tracked issue | filed with this branch |
| Checked | main `84e9acf61` |

## Why

The owner's 19 Dec brief asked to verify the Mixpanel project and instrumentation. There was none: the live bundle
carries no Mixpanel, PostHog or Umami, the served HTML has no analytics script, and D-204 (3) and D-466 (4) had
rejected a new client tracking SDK until consent was designed. Shown that, he answered "Use". D-631 records the
instruction and supersedes those two entries on the client-SDK point only; `D-054-activation-funnel` stays, because
the server-side counts survive ad blockers and need no consent.

His second message fixed the shape the measurement must feed: an experiments table with Experiment, Channel, Status,
Target date, Visits, Qualified, Next step, Conversion. So a visit must carry an experiment and a channel, and the same
two dimensions must travel with signup start, signup complete and the qualified action.

## What is built

- **`client/src/lib/mixpanelConfig.ts`** — `VITE_MIXPANEL_TOKEN`, read exactly as `clarityConfig.ts` reads the Clarity
  project id (browser env, Node env fallback for prerender). Blank means absent, so an unset key loads nothing.
- **`client/src/lib/mixpanel.ts`** — `initMixpanel()` fetches Mixpanel's own snippet from `https://cdn.mxpnl.com` and
  initialises it with `track_pageview: false` (a single-use link's URL can carry a token), `persistence:
  "localStorage"`, `ip: false`, `ignore_dnt: false`. `trackMixpanel()` is a no-op until the sink is active, so
  consent gates every event; `optOutMixpanel()` stops sending when consent is withdrawn.
- **`client/src/components/CookieConsent.tsx`** — `applyAnalyticsConsent` initialises the sink on "Accept all" and opts
  out on "Essential only" or a withdrawal, beside the existing Clarity grant.
- **`shared/journeyDimensions.ts`** — the pure classifiers both sides use: `classifySource` (direct/internal/search/
  social/referral/unknown), `classifyDevice` (desktop/mobile/tablet/unknown), `isBotUserAgent`, `readCampaign`
  (`utm_campaign`/`exp` → experiment, `utm_source`/`ref`/`utm_medium` → channel, `none` bucket when absent) and
  `normalizeLabel`. Only labels leave these functions; the raw referrer, user agent and query string never do.
- **`client/src/lib/journeyEvents.ts`** — the four events, each with `source`, `device`, `experiment`, `channel`:
  `landing_view` (landing mount), `signup_start` (seeker sign-up screen opens), `signup_complete` (seeker sign-in
  completes, property `method`), `first_qualified_action` (a send that reached employees, `waitingForCoverage ===
  false`). The campaign labels are remembered for the visit in `sessionStorage`, which is a label, not a person.
- **`functions/_middleware.ts`** — CSP allows only `https://cdn.mxpnl.com` (script) and `https://api-js.mixpanel.com`,
  `https://api.mixpanel.com` (connect).
- **Tests** — `shared/journeyDimensions.test.ts` (device classes, bot drop, source classes, label cleanup, campaign
  parsing) and `client/src/lib/mixpanel.test.ts` (no token → no script and no calls; one script only; init options;
  events before consent dropped and forwarded after; opt-out on withdrawal).

## Honest limits, recorded rather than papered over

- `signup_complete` counts a completed seeker sign-in. The code verify route returns `{ signedIn: true }` with no
  new-versus-returning flag, so a first-time browser is separated by Mixpanel's own distinct id, and the true
  new-account count stays the server-side funnel's sign-in step. Adding a `created` flag to the verify response is a
  one-line follow-up if he wants it inside this event.
- `first_qualified_action` fires at the send that reached employees. A request waiting for coverage is not counted; it
  is counted by the server-side funnel when coverage appears.
- Nothing is queued before consent, so a visitor who accepts after landing does not send a landing view.

## Acceptance

- Red-first tests fail before the modules exist and pass after; the touched suites stay green
  (`CookieConsent`, `pages/goal/sign-in`, `pages/Home`, `server/securityHeaders.test.ts`: 273 tests pass).
- `pnpm check`, `pnpm build` and the deploy-trigger check pass on the branch merged with current main.
- **Arrival proof (blocked):** with the project token as `VITE_MIXPANEL_TOKEN`, a controlled run on desktop and at 390
  shows each of the four events arriving in the project. Not done yet: there is no Mixpanel login in the vault and
  Google sign-in to Mixpanel stops at a phone prompt on the owner's device.

## Rollback

Unset `VITE_MIXPANEL_TOKEN` (the sink never loads and no script is fetched) or revert the branch. No data is stored on
our side, no migration, no server change, so there is nothing to undo beyond the deploy.

## Sources

- `client/src/lib/clarity.ts`, `client/src/lib/clarityConfig.ts`, `client/src/main.tsx`, `client/src/components/CookieConsent.tsx`;
  `client/src/pages/Home.tsx`; `client/src/pages/goal/sign-in/GoalSeekerForm.tsx`, `GoalSeekerEmailCode.tsx`;
  `client/src/pages/explore/useAskComposer.tsx:930`; `server/_core/seekerEmailCode.ts:90-110`; `functions/_middleware.ts:205-216`.
- D-631, D-204 (3), D-466 (4), D-054, D-603, D-087.

## Status

- ANALYTICS-mixpanel-consent: built, arrival proof blocked on the project token — 2026-12-19 — branch
  `agent/queue/analytics-mixpanel-consent`; modules and wiring above, 10 focused tests plus 273 touched-suite tests
  green; Mixpanel project token not yet available (no vault login; Google sign-in stops at a phone prompt), so no
  event has been seen arriving in the project.

# Mixpanel live proof (D-962, D-715, D-823)

`ANALYTICS-mixpanel-live` proves the consent-gated Mixpanel journey sink on the deployed site
after the owner added the repository variable `VITE_MIXPANEL_TOKEN` (`gh variable list` updated
`2026-12-20T23:14:18Z`). The release row `ANALYTICS-mixpanel-release` (D-823) wired the Pages
build env and the config pin; this row carries the live proof and the defect found while running it.

## Defect found and fixed (21 Dec 2026)

The sink loaded `https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js` directly and called
`window.mixpanel.init(...)` on load, but Mixpanel's library expects the snippet's global stub:
`window.mixpanel` as an **array** carrying `__SV` (version 1.1 or later) and `_i` with the queued
`[token, options, name]` init call. Without it the library logs
`"mixpanel" object not initialized. Ensure you are using the latest version of the Mixpanel JS
Library along with the snippet we provide.` and never creates the instance, so no event was ever
sent even with a token configured.

- `client/src/lib/mixpanel.ts`: `initMixpanel()` now sets `window.mixpanel` to the snippet stub
  (`__SV = 1.2`, `_i = [[token, options, "mixpanel"]]`) before appending the library script; the
  library creates the instance during its bootstrap and `initialise()` flushes held events.
- `client/src/lib/mixpanel.test.ts`: red-first test `sets up the snippet stub the Mixpanel library
  expects before loading it` (fails without the fix: 1 failed / 12 passed; passes with it: 13/13).

## Local proof (exact head, test token, real library, no real project)

Build: `VITE_MIXPANEL_TOKEN=test-public-token-not-a-real-project pnpm build` — the bundle inlines
the token (`const o="test-public-token-not-a-real-project".trim()`). The local e2e server served
the built client; Playwright ran at 1280 (desktop Chrome UA) and 390 (iPhone Safari UA) with the
real library fetched from `cdn.mxpnl.com` (200) and `api-js.mixpanel.com` intercepted locally
(no event left the machine; the token is a test string).

| Case | 1280 | 390 |
|---|---|---|
| Before consent | 0 `cdn.mxpnl.com` scripts, 0 events | 0 scripts, 0 events |
| Accept all | 1 script (200); SDK initialised; `signup_start` sent with `source: direct`, `device: desktop`, `experiment: none`, `channel: none` | 1 script (200); `signup_start` sent with `source: direct`, `device: mobile`, `experiment: none`, `channel: none` |
| Returning visitor with stored consent (`/?utm_campaign=referral-guide&utm_source=organic`) | `landing_view` sent with `source: direct`, `device: desktop`, `experiment: referral-guide`, `channel: organic` | `landing_view` sent with `source: direct`, `device: mobile`, `experiment: referral-guide`, `channel: organic` |
| Essential only | 0 scripts, 0 events | 0 scripts, 0 events |
| Withdrawal after Accept all (stored choice set to `essential`, reload) | 0 new scripts, 0 new events | 0 new scripts, 0 new events |

The SDK batches events (`batch_flush_interval_ms` 5 s by default); the proof waited for the batch
flush. No email, token, free text or person id appears in the event payloads (only the closed
`source`, `device`, `experiment`, `channel` labels and Mixpanel's own ids).

Focused tests: `client/src/lib/mixpanel.test.ts` 13/13, `shared/journeyDimensions.test.ts` 5/5,
`client/src/components/CookieConsent.test.tsx` + `CookieConsent.placement.test.tsx` 34/34,
`server/configContract.test.ts -t mixpanel` 3/3; `pnpm check` clean.

## Live proof (21 Dec 2026, live web `528555206`)

- The owner added the repository variable `VITE_MIXPANEL_TOKEN` (`gh variable list` updated
  `2026-12-20T23:14:18Z`).
- Live web `5285552060e207075ce07a63e2f0c5f803b18018` (live API the same SHA) serves
  `assets/index-CI-dO5aH.js`, whose Mixpanel token reader inlines the owner's public project token
  (`function Uw(){const a="3982532103638a9f2a1af7e810c77279".trim();return a.length>0?a:null}`) and
  the snippet stub (`__SV=1.2`, `_i=[[token, options, "mixpanel"]]`).
- Playwright (Chromium; desktop Chrome UA at 1280×900 and iPhone Safari UA at 390×844) against
  `https://skipwait.me`, observing requests to `cdn.mxpnl.com` and `api-js.mixpanel.com` with no
  interception (the events went to the owner's Mixpanel project):

| Case | 1280 | 390 |
|---|---|---|
| Before consent | 0 `cdn.mxpnl.com` scripts, 0 events | 0 scripts, 0 events |
| Essential only | 0 scripts, 0 events | 0 scripts, 0 events |
| Accept all, then open the seeker sign-up screen (`/sign-in` → "I want a referral") | 1 script (200); `signup_start` sent with `source: direct`, `device: desktop`, `experiment: none`, `channel: none` | 1 script (200); `signup_start` sent with `source: direct`, `device: mobile`, `experiment: none`, `channel: none` |
| Returning visitor with stored consent (`/?utm_campaign=referral-guide&utm_source=organic`) | `landing_view` sent with `source: direct`, `device: desktop`, `experiment: referral-guide`, `channel: organic` | `landing_view` sent with `source: direct`, `device: mobile`, `experiment: referral-guide`, `channel: organic` |
| Withdrawal after Accept all (stored choice set to `essential`, reload) | 0 new scripts, 0 new events | 0 new scripts, 0 new events |

- Payload check: the `landing_view` event carried only Mixpanel's own properties (`$os`, `$browser`,
  `$current_url`, `$browser_version`, `$screen_height`, `$screen_width`, `mp_lib`, `$lib_version`,
  `$insert_id`, `time`, `utm_source`, `utm_campaign`, `distinct_id` = Mixpanel's own `$device:` id,
  `$device_id`, `$initial_referrer`, `$initial_referring_domain`, `token` = the public project
  token) and the closed labels `source`, `device`, `experiment`, `channel`. No email, auth token,
  free text or person id.
- `signup_complete` and `first_qualified_action` were not exercised live: they need a completed
  seeker sign-in and a sent request, and this session has no live test-account credentials (the
  demo passwords live only in repository secrets, D-373 (3)). They are wired and unit-tested; live
  arrival for those two events is unverified.

## Honest limits

- The local proof used a test token and intercepted `api-js.mixpanel.com`; the live proof above
  used the deployed site and the owner's public project token with no interception.
- `signup_complete` and `first_qualified_action` were not exercised in either browser run (they are
  wired and unit-tested); live arrival for those two events is unverified.
- Arrival counts in the Mixpanel dashboard need the owner's login; the agent's proof is the
  deployed bundle and the browser's network requests.

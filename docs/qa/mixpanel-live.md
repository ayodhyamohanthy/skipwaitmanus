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

## Live proof (21 Dec 2026, deployed head `5285552060e207075ce07a63e2f0c5f803b18018`)

- The owner added the repository variable `VITE_MIXPANEL_TOKEN` (`gh variable list` updated
  `2026-12-20T23:14:18Z`). Deploy Web shipped `528555206` (bundle `assets/index-CI-dO5aH.js`,
  664,033 bytes) after incident #4166 closed; the bundle's Mixpanel token reader inlines a
  non-empty token (the public project token value is omitted here).
- Playwright Chromium, fresh context per case, 1280×800 desktop Chrome UA and 390×844 iPhone Safari
  UA, landing URL `https://skipwait.me/?utm_campaign=referral-guide&utm_source=organic`; requests
  to `cdn.mxpnl.com` and `api-js.mixpanel.com` captured and decoded:

| Case | 1280 | 390 |
|---|---|---|
| Before consent | 0 `mxpnl`/`mixpanel` requests, 0 script tags, no `window.mixpanel` | 0 requests, 0 scripts, no `window.mixpanel` |
| Accept all | 1 `cdn.mxpnl.com` script (200); `window.mixpanel` present | 1 script (200); `window.mixpanel` present |
| Returning visitor with stored consent | `landing_view` POST to `api-js.mixpanel.com` with `source: direct`, `device: desktop`, `experiment: referral-guide`, `channel: organic` | `landing_view` POST with `source: direct`, `device: mobile`, `experiment: referral-guide`, `channel: organic` |
| Seeker sign-up screen opens | `signup_start` POST with `source: direct`, `device: desktop`, `experiment: referral-guide`, `channel: organic` | `signup_start` POST with `source: direct`, `device: mobile`, `experiment: referral-guide`, `channel: organic` |
| Essential only | 0 requests, 0 scripts, no `window.mixpanel` (also after reload) | 0 requests, 0 scripts, no `window.mixpanel` (also after reload) |
| Withdrawal after Accept all (stored choice set to `essential`, reload) | 0 new requests, 0 scripts, no `window.mixpanel` | 0 new requests, 0 scripts, no `window.mixpanel` |

- Payload check: no `@`, no email key and no `userId`/`accountId` key in any event; the only
  identity is Mixpanel's own `distinct_id` and the public project `token` property the SDK adds.
- Not exercised live in this session: `signup_complete` and `first_qualified_action` need a
  signed-in seeker (the demo password lives in repository secrets and is not available to this
  session). `client/src/lib/mixpanel.test.ts` covers `signup_complete` with its `method` and the
  four journey dimensions and the pre-consent/crawler drops; `first_qualified_action` is wired at
  `client/src/pages/explore/useAskComposer.tsx:964` on a send that reached employees. Both are
  labelled **unverified live** until a signed-in seeker journey runs with consent "all".

## Honest limits

- The local proof used a test token and intercepted `api-js.mixpanel.com`; it proves the consent
  gate, the SDK initialisation and the event payloads, not arrival in the owner's Mixpanel project.
- The live proof exercised `landing_view` and `signup_start` at 1280 and 390; `signup_complete`
  and `first_qualified_action` remain unverified live (signed-in journey needs the demo seeker
  password from repository secrets).
- Arrival counts in the Mixpanel dashboard need the owner's login; the agent's proof is the
  deployed bundle and the browser's network requests.

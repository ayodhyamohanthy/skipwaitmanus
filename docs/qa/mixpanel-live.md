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

## Live state (21 Dec 2026)

- The owner added the repository variable `VITE_MIXPANEL_TOKEN` (`gh variable list` updated
  `2026-12-20T23:14:18Z`).
- Live web `1bec87b3a` still serves `assets/index-C5wxhIhz.js` whose Mixpanel token reader inlines
  `""` (`function p2(){const n="".trim();return n.length>0?n:null}`), because no Pages deploy has
  shipped a build after the variable was added: Deploy Web is held by open incident #4166
  (`Deploy failed: Deploy Web (Cloudflare Pages)`, light 7 red, D-212).
- Live proof still to run on the first Pages deploy after the variable: the deployed bundle carries
  the token; before "Accept all", after "Essential only" and after withdrawal no script loads and
  no event is sent; after "Accept all" the SDK loads and `landing_view`, `signup_start`,
  `signup_complete` and `first_qualified_action` are sent with their labels at 1280 and 390; no
  email, token, free text or person id appears in any event.

## Honest limits

- The local proof used a test token and intercepted `api-js.mixpanel.com`; it proves the consent
  gate, the SDK initialisation and the event payloads, not arrival in the owner's Mixpanel project.
- `signup_complete` and `first_qualified_action` were not exercised in the local browser run (they
  are wired and unit-tested); the live proof covers all four events.
- Arrival counts in the Mixpanel dashboard need the owner's login; the agent's proof is the
  deployed bundle and the browser's network requests.

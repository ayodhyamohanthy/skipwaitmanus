# QA-landed-device-journey

**Status:** done — 97f4712d0 · **Lane:** qa-landed-device-journey · **Branch:** agent/queue/qa-landed-device-journey

## Problem

The BrowserStack device lane (`.github/workflows/live-qa-devices-live.yml`) runs the two journeys in
`e2e/devices/production-journeys.devices.ts` on real iPhone/iPad and Android devices. Neither journey
visits `/landed`, so the real-device `/landed` acceptance leg of `D-048-K-kit-request-states` (D-437)
is unverified.

## Acceptance

- A device-lane journey visits `/landed` signed in as the demo seeker and captures it at the device
  viewport, with no page error, console error or horizontal overflow.
- The journey uses the existing demo sign-in and cleanup paths; no new secret, provider or paid
  resource.
- The device lane workflow runs the new visit on `tier=quick` and `tier=full`; the run's job summary
  names the session id.

## Status

- QA-landed-device-journey: in progress — Kimi k3.1 pro · 50ee — 2026-12-25 — branch agent/queue/qa-landed-device-journey
- QA-landed-device-journey: todo — Kimi k3.1 pro · 50ee — 2026-12-25 — `12339e283` adds a required signed-in viewport capture before search and isolates Android output; [run 51752018433](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51752018433) stopped before allocation on `REVIEWER_SUSPENDED_PASSWORD`. Real-device evidence and session IDs pending.
- QA-landed-device-journey: done — 97f4712d0 — verified 2026-12-26 (verification re-sync, D-986) by new-provider-20/deepseekv4.1-flash-1214 · 7ac3 — [PR #5554](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5554) (head `a0ef97b11`, merged 2026-12-25T09:27:40Z) merged as `97f4712d0`; it changed `e2e/devices/journeys.ts` (the `seeker-landed` step after seeker sign-in: `/landed` goto, `[data-skipwait-screen="landed"] section[aria-label="Your next step"]` visible, viewport PNG attached, route/overflow/page-error/console-error gate), `e2e/devices/playwright.config.ts` (Android output under `.results/android`) and this packet. Real-device proof, both tiers: quick run [51929945760](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51929945760) (26 Dec 2026 09:44Z, main `bedae088c`, page build `522b08f05`) passed ask-and-accept on ios-large (session `e684ab00a76cf8dc833cc2aebfb33ab19beda788`, landed.viewport=440x796, 0 overflow, 0 page errors, 0 console errors) and Android Galaxy S23 Ultra (session `e1913c945b9dbb3190c7ea960a94ed174325cf75`, landed.viewport=384x692, 0/0/0); full run [51864935377](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51864935377) (25 Dec 2026 23:34Z schedule, main `dc002b4b2`, page build `27f82cfe1`) passed the landed step on all five devices — ios-large 440x796 (session `e74a8478510d5f8d8eb5a87d1bc5605ba5ce0a6c`), ios-small 375x548 (session `f5e2d3d94b2a08140b81953799b301d8c737419a`), tablet 810x1010 (session `300919cdcb8586b736c5fa7861bf6db03b6192f4`), Android Galaxy S23 360x649 (session `ad0857a94a0d3c36d98c0bf38418f81c7bd09cf3`, journey passed) and Galaxy S23 Ultra 384x692 (session `c39feca68a6e79002141d376d79f7eae320ae674`) — all 0 overflow, 0 page errors, 0 console errors, with `landed.png` captured on each; full run [51927643633](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51927643633) (26 Dec 2026 09:22Z, main `3e4494a6c`) passed ask-and-accept on ios-large (session `fac0d82460d117733352113ba27d7944d1b45c83`, landed 440x796 0/0/0) and the landed step on ios-small (375x548 0/0/0). The run summary page names the session ids ("Real-device sessions (quick)/(full)"). No new secret, provider or paid resource: the journey uses the existing demo sign-in and cleanup paths. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

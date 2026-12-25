# QA-landed-device-journey

**Status:** todo · **Lane:** qa-landed-device-journey · **Branch:** agent/queue/qa-landed-device-journey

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
- QA-landed-device-journey: unblock (D-PENDING) — new-provider-20/deepseekv4.1-flash-1214 · 91a7 — 2026-12-25 — block cleared: run [51821519156](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51821519156) (25 Dec 17:24Z, head `7a505217b`, live `e6b826bc5`, tier `quick`, build `skipwait-devices-51821519156`) allocated sessions and the seeker-ask/referrer-accept journey passed on both devices including the `/landed` visit — `ios-large` iPhone 16 Pro Max session `2e209023d41300040f167f17ecad1c4c71bbf26a` (`landed.viewport=440x796`, overflow 0, page errors 0, console errors 0) and Galaxy S23 Ultra session `5c0e96e5ffc5b939d11059220e6bc7756d8e3096` (`landed.viewport=384x692`, overflow 0, page errors 0, console errors 0). Row stays `todo` pending the `tier=full` nightly run (19:47 UTC) and the verification re-sync; the run's overall failure is the suspended-account notice test (`SUSPENDED-signin-ios-form` / `QA-device-cloud`).

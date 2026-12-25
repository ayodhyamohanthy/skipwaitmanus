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
- QA-landed-device-journey: build landed, live device proof pending — Kimi k3.1 pro · 50ee — 2026-12-25 — branch agent/queue/qa-landed-device-journey — the shared `runAskAndAccept` journey now visits `/landed` right after `seeker-sign-in` (`e2e/devices/journeys.ts:328`), waits for the signed-in title, captures the device viewport to `.results/landed.png` and attaches it, records horizontal overflow and page/console errors, and fails the step on any of them. `e2e/devices/playwright.config.ts` gives the Android SDK runner its own `.results/android` output directory so its startup wipe cannot delete the iOS `/landed` capture. Local: `pnpm check` passes; focused device/config tests 71/71 pass; a mocked copy of the extracted journey step rejects signed-out, page-error, console-error, overflow and missing-capture cases and passes the clean case. No new secret, provider, session or workflow change; both entrypoints call the shared journey, which `live-qa-devices-live.yml` runs on `tier=quick` and `tier=full` and names session ids in the job summary. Unverified until the next automatic post-deploy real-device run: run 51752018433 (25 Dec 08:03Z) stopped before allocating a device because repository secret `REVIEWER_SUSPENDED_PASSWORD` is missing/malformed; no device workflow was dispatched by hand.

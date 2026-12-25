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

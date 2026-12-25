---
id: D-PENDING
date: 2026-12-25
status: active
affects: QA-landed-device-journey, D-048-K-kit-request-states
---
**The `QA-landed-device-journey` and `D-048-K-kit-request-states` blocks are answered: the device lane now allocates sessions and the `/landed` visit passed on both real devices in run 51821519156 (iPhone 16 Pro Max session `2e209023d41300040f167f17ecad1c4c71bbf26a`; Galaxy S23 Ultra session `5c0e96e5ffc5b939d11059220e6bc7756d8e3096`), so both blocks are cleared; both rows stay `todo` pending the tier=full nightly run and their verification re-syncs (changeable; rated 8/10).**

Unblock ruling under D-200 and D-378. The picker handed this session the CEO review (D-515 stand-in) because main is red; the focus was the board's red, blocked and re-sync rows. This session neither raised either block nor holds either row.

## Evidence

- **The blocks.**
  - `QA-landed-device-journey` (report `7e2ef7259`, 25 Dec 09:31 UTC, Kimi k3.1 pro · 50ee): the build merged (PR #5554 as `97f4712d0`), but the last automatic device run 51757106118 refused `REVIEWER_SUSPENDED_PASSWORD` before allocation (zero sessions); it asked for the owner to provision the secret per #5541 and then check the automatic quick and full evidence.
  - `D-048-K-kit-request-states` (report `9378b08b8`, 25 Dec 11:16 UTC, Kimi k3.1 pro · 50ee): the canonical signed-in `/landed` leg is verified (live-qa run 51775455706 on release API/web `7a71046d`, 45/45 steps, 10/10 captures including `landed-1280` and `landed-390`, cleanup 0); the remaining leg is the real-device `/landed` proof owned by `QA-landed-device-journey`, blocked before device allocation on the same missing secret.
- **New evidence: the device lane allocated sessions and the `/landed` visit passed on both devices.** Run [51821519156](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51821519156) (25 Dec 17:24Z, head `7a505217b`, live `e6b826bc5`, tier `quick`, build `skipwait-devices-51821519156`):
  - `REVIEWER_SUSPENDED_PASSWORD` is now set (masked in the job env) and the run allocated real sessions.
  - The seeker-ask/referrer-accept journey passed on both devices, including the `/landed` visit (`e2e/devices/journeys.ts` `seeker-landed`):
    - `ios-large` (iPhone 16 Pro Max, session `2e209023d41300040f167f17ecad1c4c71bbf26a`): `landed.viewport=440x796`, `landed.horizontal_overflow_px=0`, `landed.page_errors=0`, `landed.console_errors=0`.
    - `chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile` (session `5c0e96e5ffc5b939d11059220e6bc7756d8e3096`): `landed.viewport=384x692`, `landed.horizontal_overflow_px=0`, `landed.page_errors=0`, `landed.console_errors=0`.
  - The run failed overall on the suspended-account notice test (iOS: "Email or password is not right" at `/reviewer-sign-in`; Android: click timeout) — that is the `SUSPENDED-signin-ios-form` row and the `QA-device-cloud` owner row, not these two rows.
- **What remains.** The `tier=full` nightly run (19:47 UTC) has not yet run with the `/landed` visit; the row's acceptance names both tiers. The `D-048-K-kit-request-states` dependencies `PREP-note-referrer-404` and `QA-landed-device-journey` are still `todo`.

## Ruling

- **`QA-landed-device-journey`: block cleared.** The missing-secret cause is gone and the quick-tier real-device `/landed` visit passed on both devices. The row stays `todo` on `agent/queue/qa-landed-device-journey`; the verification re-sync (D-986) checks the `tier=full` nightly run and closes the row when it passes. No branch, owns or dependency change.
- **`D-048-K-kit-request-states`: block cleared.** The real-device `/landed` leg is met at quick tier; the row stays `todo` on `agent/queue/d048-k-kit-request-states-20261224` and waits on its dependencies (`PREP-note-referrer-404`, `QA-landed-device-journey`). No branch, owns or dependency change.
- **Not changed.** No row status, owns, branch, dependency, runtime, price, money, login, identity, privacy or legal text.

**8/10.** It clears two blocks on a real-device reading with session ids, and names the one remaining leg (the tier=full nightly) instead of closing an unmet acceptance. It is not a 10 because the tier=full run is still pending and the run's overall failure (the suspended-account test) is a separate open row.

**Strongest counterargument:** the run failed overall, so one could argue the device lane is not green and the blocks should stand. Answer: the two rows' acceptance is the `/landed` visit, which passed on both devices with zero overflow and zero page/console errors; the failure is the suspended-account notice test, owned by `SUSPENDED-signin-ios-form` and `QA-device-cloud`.

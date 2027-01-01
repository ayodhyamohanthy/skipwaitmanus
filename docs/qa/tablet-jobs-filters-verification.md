# Tablet /jobs filters on a real device: PR #7818 verification (#7816)

Task `QA-tablet-fix` (packet `docs/plans/QA-tablet-fix.md`, branch `agent/queue/qa-tablet-fix`), checked 1 Jan 2027 by Claude Code · db76.

## The fix is on main

- `git merge-base --is-ancestor 3dbf10407cbef44e18af9ee9216bda1ddb46f4eb origin/main` is true on `4282b9822c`.
- `e2e/devices/journeys.ts` on that main:
  - `JOBS_FILTERS_TRIGGER_NAME = /^filters\b/i` is at `:541`;
  - `jobsFiltersLayout` is at `:545`;
  - the `jobs-filters-sheet` step is at `:788`, and it takes the inline branch through `jobsFiltersLayout(reading)` at `:873`.
- `./node_modules/.bin/vitest run scripts/deviceJobsFiltersLayout.test.ts scripts/deviceJobsFiltersScroll.test.ts scripts/deviceSearchLocator.test.ts --maxWorkers=2` passed: 3 files, 18 tests.

## The full-tier real-device run

- Workflow: `live-qa-devices-live.yml`, run 53125523024. It was a `workflow_dispatch` on `main` created at 2027-01-01T10:26:53Z, with `TIER: full`.
- Head: `b74ddd2765799847aacca5a51b32871c40293f91`, which contains `3dbf10407c` (PR #7818).
- The site served build `3fb41a73a58c` to the tablet, iPhone 16 Pro Max and Android legs, and build `1b2752361dda` to the iPhone SE leg.
- BrowserStack build: `skipwait-devices-53125523024`.

### Tablet: iPad 9th (iOS 18, Safari)

- Session `e0eff6f463908ada3a5882c61ed9a54513d9c4db`: **passed**. This session ran "seeker asks for a referral and the referrer accepts it" in 5.8 min, which includes the `jobs-filters-sheet` step.
- `jobs-filters.layout=inline`
- `jobs-filters.viewport_width=810`
- `jobs-filters.controls_visible=11`
- `jobs-filters.controls_under_44=0`
- `jobs-filters.page_errors=0`
- `jobs-filters.landing_status=200`, `landing_snapshot=jobs`
- The run recorded the sheet's behaviour as unverified, and gave the reason: "tablet renders the /jobs filters inline at 810px (the page uses the sheet only below 641px), so the sheet's focus trap, scroll lock and focus return have no reading on this device".
- The tablet's other session, `a49243215e9d2e86440b47adc3b02fa06bd63499`, failed only the separate "suspended account notice" test (see below). It does not include the filters step.

### Phones: the sheet readings are unchanged

| Leg | Device | Session | layout | width | controls | under 44 px | scroll lock | focus returned | page errors |
|---|---|---|---|---|---|---|---|---|---|
| ios-small | iPhone SE 2022 | `7f6bc5336be789e9331da9e3be94d60e1581b55d` | sheet | 375 | 13 | 0 | yes | yes | 0 |
| ios-large | iPhone 16 Pro Max | `d76bc42625cfde4addafe5756a0b073f09a27fb9` (passed) | sheet | 440 | 13 | 0 | yes | yes | 0 |
| android-large | Galaxy S23 Ultra | `30d35305c062d6573ae9256cd8171ed84deff25f` | sheet | 384 | 13 | 0 | yes | yes | 0 |
| android-small | Galaxy S23 | (SDK step killed at its 900 s limit after the reading) | sheet | 360 | 13 | 0 | yes | yes | 0 |

Each phone also read `aria-haspopup=dialog`, `aria-expanded` false then true then false, `dialog_closed=yes` and focus back on `button:Filters`.

## Result

The **#7816 check passes.** On a head containing PR #7818, the tablet's `jobs-filters-sheet` step passed with `jobs-filters.layout=inline` on session `e0eff6f463908ada3a5882c61ed9a54513d9c4db`. The sheet step on every phone is unchanged.

## Other failures in the same run (not #7816, recorded as found)

- **ios-small `referrer-queue`:**
  - On web build `1b2752361dda`, `/conversation/916?from=inbox` rendered "Something went wrong. Try again, or come back in a moment." instead of **Accept & connect**.
  - The captured failed requests were cancelled reads.
  - The same journey passed on iPhone 16 Pro Max, iPad 9th and Galaxy S23 Ultra, which were served build `3fb41a73a58c`.
- **`suspended account notice`** failed on iPhone 16 Pro Max, iPad 9th and Galaxy S23 Ultra:
  - each device showed the suspended demo account signed in, not the suspension notice;
  - this is the production seed the owner holds (row `SUSPENDED-signin-ios-form`, status `owner`).
- **Galaxy S23:** the Android SDK step ended with exit 124 (the 900 s limit).
- **iOS harness limits:** `setOffline` is unsupported on iOS. This is recorded as unverified, not failed.

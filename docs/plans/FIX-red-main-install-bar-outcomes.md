# FIX-red-main-install-bar-outcomes (red main d5799665)

This registers the picker's red-main lock branch `agent/queue/fix-main-d5799665` (PR #2837) in the queue. It follows the `FIX-red-main-test-races` and `FIX-pull-refresh-unmount` precedents: the D-166 queue gate refuses any branch no row names, so this docs-only row exists to let the fix land. Issue #2823 tracks the first failure; draft #2832 carries its proof.

## What failed

Main CI run 50030177517 (d5799665e) had two independent failures.

1. **`e2e journeys`: three `e2e/mobile-install-everyone.e2e.ts` cases at 320x568.** These have failed on every non-docs main run since #2725 landed.
   - `vite.typeahead-flag.ts` turns on the company typeahead, and its "City, country or Remote" place field, only when `GITHUB_REF_NAME` is `main`. `deploy-pages.yml` ships it on.
   - On main, that field moves "Find your company" into the install bar's place at the top of `/explore`. The bar correctly steps aside there (D-488), but `capture()` asserted the bar's controls at the top.
   - Pull-request builds never render the field, so these cases passed on every PR, #2725 included.
   - #2121 is not the cause: PRs #2817 and #2812 passed on merge commits whose main parents contain it.
2. **`unit tests (shard 3/3)`: all nine `client/src/pages/explore/companyOutcomes.test.tsx` cases.**
   - These have failed since #2827 (OUTCOME-ui) landed.
   - #2816 released `COMPANY_SEO_ENABLED` and pinned ten company-page suites to the pre-SEO directory door, the rollback. #2827 was tested before that release reached main.
   - Its fetch stub refused the SEO door's lookup, so the page showed its "couldn't confirm" state and never rendered the outcome line.

## Owning fix (PR #2837, tests and CI only)

- **`.github/workflows/ci.yml`:** the `e2e journeys` job sets `VITE_COMPANY_TYPEAHEAD: "true"`, so pull requests journey the build that main and production ship.
- **`e2e/mobile-install-everyone.e2e.ts`:**
  - The three bar captures check the controls where the person is, using `capture()`'s firstScreen mode at the person's scroll.
  - Each keeps an extra `-in-place` picture and returns the page to that position before the next tap.
  - No assertion is removed.
- **`client/src/pages/explore/companyOutcomes.test.tsx`:** pins `COMPANY_SEO_ENABLED: false`, as #2816 did for the suite's siblings. The outcome line sits in the company page that both doors render.

Evidence:
- Draft #2832 ran these e2e commits with the typeahead on: run 50028428800, 775 passed, 2 skipped, with the place field on screen in its `mobile-v2-captures` artifact.
- `companyOutcomes.test.tsx` fails 9/9 before the fix and passes 9/9 after.
- No product code changes.

## Status

- FIX-red-main-install-bar-outcomes: done — `45e94e29e` — Claude Code · db76 — 2026-12-24 — verification re-sync (D-986). [#2859](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2859) (the PR #2837 carrier) merged as `45e94e29e`.
  - **Its own main run** [50046612551](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50046612551) passed the unit shards but failed e2e prepare before any test ran: `0139_referral_drives.sql: ERROR 3141 ... json_extract`. That failure belongs to the migration, not to this row.
  - **The row's acceptance is tests and CI only, with no live leg.** Both named failures stay fixed on current main run [51490662853](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51490662853) (`6d79cfe71`), where all four e2e shards and the unit tests passed.
  - **Details:**
    - `.github/workflows/ci.yml` still sets `VITE_COMPANY_TYPEAHEAD: "true"` for `e2e journeys`.
    - The `mobile-install-everyone.e2e.ts` cases at 320x568 pass (Android Chrome :181 and :204, iPhone Safari :252).
    - `companyOutcomes.test.tsx` passes in the green unit shard. Its pre-SEO pin was later replaced by `f358533c8` (Refs #2844), which keeps the fix's intent.


# Stale fixed issues verification (#3464, #3465, #3466, #5029)

**Task:** `QA-close-stale-fixed-issues` (D-25000000) · branch `agent/queue/qa-close-stale-fixed-issues` · verified 31 Dec 2026 (UTC 30 Dec 22:13–22:22).

**Live release checked:** web and API `bbd7dace8ba04b45bb27784cc2d42e8b7bf0e2ce` (`/api/health/ready` state ready; `/build-info.json` targetSha the same, builtAt `2026-12-30T22:02:36.356Z`).
**Main tree checked:** `d847d0548d09216f5ce7eb3fed345488e5f381e5` (branch base; PR #7325).

| Issue | Check | Measured result | Live SHA / main commit | Date | Fixing PR / commit | Verdict |
|---|---|---|---|---|---|---|
| #3464 REGISTRATION-door | Hydrated `https://skipwait.me/` at 390x844 and 1280x800 (fresh context): link `New here? Create a free account` and its href; then 390x844 `/sign-in` → `I want a referral` for the compact account line | Both viewports: link count 1, href `/sign-in`, box y 679..723 (390) and 629..673 (1280) at scrollY 0; phone `/sign-in` shows `New here? This creates your free account.` | live `bbd7dace8b` | 31 Dec 2026 | 38c30b74ee (D-709) | Fixed — close |
| #3465 MONEY-check housekeeping | Main tree code + the five affected suites (daily money check, card validation, sandbox top-up, scheduled job runner, scheduled jobs contract) | `server/dailyMoneyCheck.ts:1296,1352` skip `DEMO_TEST_BILLING_EMAIL`; `:1509,1511` clean coverage line is informational (D-707); `:1542` returns it in `notes`; `:1554` prints "Coverage (informational, not counted as findings)"; `server/scheduledJobRunner.ts:22` has `notes?: string[]`; `vitest run dailyMoneyCheck sandboxTopUp scheduledJobRunner scheduledJobsContract flowBaseline` 15 files, 295 tests passed | main `d847d0548d` (fix also in live `bbd7dace8b`) | 31 Dec 2026 | cfc4f62a2d | Fixed — close |
| #3466 FLOW data quality no-transition | Main tree code + baseline tests | `server/flowBaseline.ts:280-287` counts `asksWithoutTransition` from the window's requests with hint "A request row in this window with no transition event at all; operator, admin, suspended and sandbox asks excluded; the next read of that ask should be audited."; `server/flowBaselineSource.ts:33-38` excludes the sandbox seeker; `server/flowBaselineNoTransition.test.ts` passed in the 295-test run above | main `d847d0548d` (fix also in live `bbd7dace8b`) | 31 Dec 2026 | 7148fb9f4c (PR #6699, merge cb6d217c4d; D-9000) | Fixed — close |
| #5029 Consent bar at 390 | Hydrated `https://skipwait.me/` at 390x844 and 1280x800 with no stored consent, scrollY 0: bounding boxes of `Essential only` / `Accept all` and the notice card | 390x844: both buttons y 788..836 inside the 844 viewport, notice card y 711..844; 1280x800: both buttons y 715..755 inside 800, notice card y 606..776 | live `bbd7dace8b` | 31 Dec 2026 | bbf85f0f52 (CONSENT-first-step-band) and 3b08313411 (CONSENT-visible, PR #5189) | Fixed — close |

## Detail

### #3464 — landing account door and phone free-account line
- Live hydrated `https://skipwait.me/` (fresh context, signed out) at 390x844 and 1280x800 (`meta[name=git-commit]` `bbd7dace8ba04b45bb27784cc2d42e8b7bf0e2ce`): accessible link `New here? Create a free account` count 1, `href="/sign-in"`, visible box y 679..723 at 390x844 and 629..673 at 1280x800, scrollY 0.
- Live 390x844 `https://skipwait.me/sign-in`: the chooser offers `I want a referral`; selecting it shows the phone layout with `Email address` and the line `New here? This creates your free account.` (the second finding of the issue).
- Main `d847d0548d`: `shared/landingContent.ts:312` (`createAccountLink`), `client/src/pages/goal/home/GlobalLandingHero.tsx:103`, `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:137` (`compact ? "New here? This creates your free account." : …`).
- Fix commit `38c30b74ee` (D-709) is an ancestor of both main `d847d0548d` and live `bbd7dace8b`.

### #3465 — daily money check housekeeping
- Main `d847d0548d`: `server/dailyMoneyCheck.ts:1296` and `:1352` `if (email === DEMO_TEST_BILLING_EMAIL) continue;`; `:1509` builds `provider_recon_coverage`, `:1511` notes a clean line is informational and never a finding (D-707); `:1542` puts clean `coverage` into `JobRunOutput.notes`; `:1554` appends `Coverage (informational, not counted as findings):`; `server/scheduledJobRunner.ts:22` declares `notes?: string[]`.
- `LANG=en_US.UTF-8 ./node_modules/.bin/vitest run dailyMoneyCheck sandboxTopUp scheduledJobRunner scheduledJobsContract flowBaseline --maxWorkers=1`: 15 test files, 295 tests passed, including `server/dailyMoneyCheck.test.ts`, `dailyMoneyCheck.cardValidation.test.ts`, `sandboxTopUp.test.ts`, `scheduledJobRunner.test.ts` and `scheduledJobsContract.test.ts` (the five suites the issue names).
- Fix commit `cfc4f62a2d` is an ancestor of main `d847d0548d` and live `bbd7dace8b`.

### #3466 — flow baseline no-transition window and sandbox exclusion
- Main `d847d0548d`: `server/flowBaseline.ts:280-287` computes `asksWithoutTransition` over the window's requests and its hint says "A request row in this window with no transition event at all; operator, admin, suspended and sandbox asks excluded; the next read of that ask should be audited."; `server/flowBaselineSource.ts:33-38` excludes the sandbox seeker from the request rows.
- `server/flowBaselineNoTransition.test.ts` (issue #3466) passed in the 15-file, 295-test run above.
- `ADMIN-baseline-no-transition-buckets` fix commit `7148fb9f4c` (PR #6699, merge `cb6d217c4d`, D-9000) is an ancestor of main `d847d0548d` and live `bbd7dace8b`.

### #5029 — consent notice visible on the first phone screen
- Live hydrated `https://skipwait.me/` at 390x844 (fresh context, no stored consent, scrollY 0, `meta[name=git-commit]` `bbd7dace8b`): `Essential only` and `Accept all` boxes y 788..836 inside the 844-high viewport; notice card box y 711..844. At 1280x800: both buttons y 715..755 inside 800; notice card y 606..776.
- Fix commits `bbf85f0f52` (CONSENT-first-step-band) and `3b08313411` (CONSENT-visible, PR #5189) are ancestors of live `bbd7dace8b`.

## Out of scope (named, untouched)

- #6790/#6791 (D-409 auto-close), #5774, #2935/#2914 (covered by their own rows), open PR #5196, and the three stale branches `landing-signup-door`, `money-check-housekeeping`, `baseline-no-transition-window` were not touched by this verification.

## Privacy and failure handling

- No personal data, account id, token or employer secret is recorded here or in the close comments.
- All four issues were verified fixed on the live release or main tree; none was closed on code reading alone where a live check was possible. No issue in this set remains open.

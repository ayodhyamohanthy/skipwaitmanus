# QA-close-fixed-8058: verification record for issue #8058

Verification record for row `QA-close-fixed-8058` (Tier 2 · ROADMAP · decision `D-202701029000…731562` · 2 Jan 2027), following [the packet](../plans/QA-close-fixed-8058.md). Verified by session `DeepSeek V4.1 Flash 1214 · 18f3` on branch `agent/queue/qa-close-fixed-8058`.

## The fix on main

- Issue #8058: Live QA devices — the redeploy guard samples the served sha only at job start, and the 10:26 UTC run's iPhone conversation page hit the app error boundary mid-run during Deploy Web rolls (run 53125523024).
- Merged PR #8094: merge commit `2357abec3d770c5f5384a01482569ea07d998921` (2027-01-01T22:27:58Z), an ancestor of origin/main `77a9df265f` and of the run's checkout `895bc7c5c8`. It records the served build before the device phase, compares it after the device runners, refuses a run whose served build changed mid-run, and names the error-boundary diagnostic in the break line (`.github/workflows/live-qa-devices-live.yml`, `e2e/devices/journeys.ts`, `scripts/deviceErrorBoundaryEvidence.test.ts`, `scripts/liveQaDevicesBuildWindow.test.ts`).
- Focused tests on the branch (merged with origin/main): `pnpm exec vitest run scripts/deviceErrorBoundaryEvidence.test.ts scripts/liveQaDevicesBuildWindow.test.ts` → 2 files, 6 tests passed.

## Matching real-device run

- Run: [53255820079](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53255820079) — `workflow_dispatch`, tier `full`, ref `main`, checked out `895bc7c5c8`, dispatched 2027-01-02T05:44:29Z; `decide` passed, demo-account lease acquired 05:59:14Z, devices job started 05:59:46Z, run completed 06:48:30Z with conclusion **failure**.
- Served build: before device phase `291263d7ac70de72e727ffea19f67186ce4f543d`, after device phase `291263d7ac70de72e727ffea19f67186ce4f543d` — the guard passed, production was not redeployed during the device phase. Live API and web both answered `291263d7ac70de72e727ffea19f67186ce4f543d` at verification time.
- Resolved devices: `ios-small: iPhone 15 Pro (OS 27) - safari`; `ios-large: iPhone 16 Pro Max (OS 27) - safari`; `android-small: Samsung Galaxy S23 (OS 13.0) - chrome`; `android-large: Samsung Galaxy S23 Ultra (OS 13.0) - chrome`; `tablet: iPad 9th (OS 18) - safari`.
- BrowserStack build: [skipwait-devices-53255820079](https://automate.browserstack.com/dashboard/v2/builds/755ef0b2a525a3b91544b8eea6d1b817f3f0a3de).

### The #8058 check — passed on the matching device

The iPhone `ios-small` referrer-queue / `/conversation/:id` journey (`ask-and-accept`) passed on iPhone 15 Pro in 5.7 minutes, BrowserStack session `e777c296c60402789c586372984fae6aa2f0b721`; the same journey passed on iPhone 16 Pro Max (`6c4c408a2a020510a86e69d3f1fa4d6f2fe449d5`) and iPad 9th (`e5f0f87d0f1ed95947bbc78e0eb2b041440eeaad`). No app error boundary appeared on `/conversation/:id`, and the served-build guard held the same build across the phase.

### Why the run failed (separate finding, not the #8058 check)

The `suspended account notice` journey failed on every device, and the Android step hit its 900-second limit after that failure:

- `ios-small` (iPhone 15 Pro): `suspended-sign-in: expect(locator).toBeVisible() failed`; the page showed `/reviewer-sign-in` with "We could not reach SkipWait. Check your connection and try again." — session `9de4bd3826c1d3d9b582d6c2b947eb32a072726d`.
- `ios-large` (iPhone 16 Pro Max): same locator failure; the page showed the signed-in home as job seeker — session `28f547a9210f53bcef3b1aecc53cd3ea65d73785`.
- `tablet` (iPad 9th): same locator failure; the page showed the signed-in home as job seeker — session `b98e7839075c4628db291dcc17ac3b9a103fb21a`.
- Android (`Samsung Galaxy S23`): `suspended account notice` marked failed, `android sdk step exit=124 (124 means the 900s limit killed it)` — session `54cdcb7f3b9c8ce77ff0ee4ea665778ba044fede` marked passed for `ask-and-accept` then failed for `suspended account notice`.

The no-show preflight had passed (`/api/no-show/state` expected on, `NO_SHOW_EXPECTED=on`), so this is a separate device failure to report and investigate, not evidence that #8058's conversation-page failure returned. It is recorded here and reported in the task's CEO report; no code change is made by this row.

## Outcome

- **#8058 remains OPEN.** The packet says a run that fails leaves the issue open naming the run id, head, failing step and missing evidence. This run proves the #8058 guard and the iPhone `ios-small` `ask-and-accept` conversation journey on a stable served build, but its overall conclusion is failure on the separate `suspended account notice` journey, so it is not used to close #8058.
- Remaining leg: a matching real-device run on a build containing `2357abec3d` whose `suspended account notice` journey also passes (or the separate finding is resolved), then close #8058 with one evidence comment naming the run, head sha, release sha and BrowserStack session id.
- No code, test, workflow, schema, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change; docs-only record.

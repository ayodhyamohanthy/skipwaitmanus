# QA-close-fixed-8056: device-lane cadence-gate fix verified in the decide job; #8056 reopened — no matching real-device pass yet

| Field | Value |
|---|---|
| Issue | #8056 — Live QA devices: the cadence gate counts its own deferred runs as the last device run, so after one deferral the lane starves (bug, automated; opened 2027-01-01T20:37:19Z; no `live-qa-key`) |
| Fix | PR #8074, merge `ab355a082e0545efa3b2a8a343c49b359d65a79e` (2027-01-02T04:19:12Z): the `decide` job of `.github/workflows/live-qa-devices-live.yml` calls `node scripts/liveQaDevicesLastRun.mjs`, whose `lastDeviceRun` walks completed runs newest first and returns the first whose `devices` job actually ran (not `skipped`) |
| Main read | origin/main `33bb5a9541`, 2 Jan 2027; `git merge-base --is-ancestor ab355a082e origin/main` true; `scripts/liveQaDevicesLastRun.mjs` present; workflow lines 100 and 145 call it |
| Focused tests | `pnpm vitest run scripts/liveQaDevicesLastRun.test.ts scripts/liveQaWorkflows.test.ts` → 2 files, 41 tests passed |
| Live served build under test | API `291263d7ac70de72e727ffea19f67186ce4f543d` |
| Outcome | **Cadence-gate fix verified in the decide job; issue stays open.** No matching real-device run has passed yet: every run on a build containing the fix that executed `devices` failed in the journey steps (provider 404 / step timeout). #8056 was closed at 2027-01-02T07:25:17Z by a closing keyword in registration PR #8178 before any device evidence and is reopened with the failing runs and missing evidence named. |

## 1. The fix is on main and its tests pass

- `git merge-base --is-ancestor ab355a082e origin/main` → true.
- `.github/workflows/live-qa-devices-live.yml:100` documents the count ("not the newest run - a deferral skips `devices` and concludes …"); `:145` runs `last=$(node scripts/liveQaDevicesLastRun.mjs || true)`.
- `scripts/liveQaDevicesLastRun.test.ts` + `scripts/liveQaWorkflows.test.ts`: **41/41 passed** on `33bb5a9541` (`pnpm vitest run … --maxWorkers=1`).

## 2. Decide-job readings on builds containing `ab355a082e` (served build `291263d7ac`)

Every run below has a head that contains `ab355a082e` (`git merge-base --is-ancestor ab355a082e <head>` true for each) and tested the live served build `291263d7ac70de72e727ffea19f67186ce4f543d`.

| Run | Event | Head | Created (UTC) | Decide reading | `devices` job |
|---|---|---|---|---|---|
| 53249207081 | workflow_run | `cf56a27785` | 04:37:58 | `last device run: run 53226053269 at 2027-01-02T00:56:01Z (conclusion failure)`; 224 minutes ago, cadence 120 → **proceed** | failure — both `Run both journeys on the iPhone and iPad devices` and `Run both journeys on the Android device` |
| 53253513830 | workflow_run | `44c581efcf` | 05:21:07 | `last device run: run 53249207081 at 2027-01-02T04:37:58Z`; 55 minutes ago → **defer** (devices skipped, run conclusion success) | skipped |
| 53254875277 | workflow_run | `f6b5800923` | 05:34:45 | `last device run: run 53249207081 at 2027-01-02T04:37:58Z`; 62 minutes ago → **defer** (devices skipped, run conclusion success) | skipped |
| 53255820079 | workflow_dispatch | `895bc7c5c8` | 05:44:29 | `workflow_dispatch run: always proceeds`; served build `291263d7ac` | failure — both journey steps (devices completed 06:44:04Z, run updated 06:47:54Z) |
| 53260721456 | workflow_run | `5819df7c2e` | 06:33:15 | `last device run: run 53249207081 at 2027-01-02T04:37:58Z`; 122 minutes ago (cadence 120) → **proceed** | failure — iPhone/iPad `browserType.connect: Timeout 240000ms exceeded [provider said: HTTP 404: Invalid Command]`; Android `android sdk step exit=124 (the 900s limit killed it)` |
| 53258197613 | workflow_dispatch | `0a97a69747` | 06:08:36 | decide success, demo-accounts lease success | in progress at 07:41Z — iPhone/iPad step failed, Android running |

**The starvation the issue records is gone.** At 06:40:43Z, when run 53260721456's decide step ran, the newest completed runs of the workflow were deferrals with `devices` skipped (e.g. 53254875277, 05:34:45Z, conclusion success) — under the pre-fix gate that would have been read as "last device run 62 minutes ago" and deferred again. The new script read the newest completed run whose `devices` job actually ran, 53249207081 at 04:37:58Z (122 minutes ago, conclusion failure), and proceeded; the `devices` job then ran.

## 3. No matching real-device run has passed yet

Every completed run on a build containing the fix that executed `devices` failed in the device journey steps, not in the cadence gate:

- **Run 53249207081** (workflow_run, head `cf56a27785`, 04:37:58Z): `devices` failure in both the iPhone/iPad and the Android steps.
- **Run 53255820079** (workflow_dispatch, head `895bc7c5c8`, 05:44:29Z): `devices` failure in both journey steps.
- **Run 53260721456** (workflow_run, head `5819df7c2e`, 06:33:15Z): iPhone/iPad step failed with `Error: browserType.connect: Timeout 240000ms exceeded [provider said: HTTP 404: {"value":{"message":"Invalid Command"}}]`; Android step was killed at the 900 s step limit (`exit 124`); the "Record this build's sessions" step reported `no build named skipwait-devices-53260721456 in the provider's recent builds`, so there is **no BrowserStack session id** for this run.
- **Run 53258197613** (workflow_dispatch, head `0a97a69747`, 06:08:36Z): still in progress at 07:41Z with the iPhone/iPad step failed.

No matching run passed, so the missing evidence is: **a passing `devices` job on a build containing `ab355a082e`, with its run id, head sha, served build sha and BrowserStack session id.**

## 4. Issue status

#8056 was closed at 2027-01-02T07:25:17Z when registration PR #8178 merged: its body carried a closing keyword for #8056 while the row was only a closure carrier. That closure has no device-run evidence behind it. The issue was reopened and an evidence comment posted naming the decide readings above, the failing device runs and the missing evidence.

## Sources

- Issue #8056; PR #8074 merge `ab355a082e0545efa3b2a8a343c49b359d65a79e`; PR #8178 merge `42c48b699c7e240ab11846124f26f42e0d841b6d`.
- Runs 53249207081, 53253513830, 53254875277, 53255820079, 53258197613, 53260721456 (decide and devices job logs read via `gh run view --job <id> --log`).
- Main `33bb5a9541`: `.github/workflows/live-qa-devices-live.yml:100,145`; `scripts/liveQaDevicesLastRun.mjs`; `scripts/liveQaDevicesLastRun.test.ts`; `scripts/liveQaWorkflows.test.ts`.
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515.

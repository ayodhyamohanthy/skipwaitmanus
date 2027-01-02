# QA-close-fixed-8058: verify the merged device-lane served-build guard (PR #8094) on a real-device run and close issue #8058

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zslrz8b65iui4r4n9rgut1u0jeoe92t30ukgahoyslrkheoln7d0rz7ww3ftpsu08szaic2bcs9rit26esfsp5a4remwhinew319o8hjev2syxerrk1roa9vykvyj7h9k24ecs1oxfyzk5cabo568a101ucrzopqiermt71xqc09rknmw9a03iee6434jn85y0shmonffhatevv8zedyl29mxcn229ozt1y28vlewhotnrulp44tgnu2.md) · row `docs/plans/rows/202701020346-QA-close-fixed-8058.json` · branch `agent/queue/qa-close-fixed-8058`.

Refs issue: #8058

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-8058` / Tier 2 |
| Lane / branch | `qa-close-fixed-8058` / `agent/queue/qa-close-fixed-8058` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8058 (`bug,automated`, opened 2027-01-01T20:37:32Z, no `live-qa-key`: Live QA devices — the redeploy guard samples the served sha only at job start, and the 10:26 UTC run's iPhone conversation page hit the app error boundary mid-run during Deploy Web rolls, run 53125523024) |
| Out of scope | #8057 and #8056 (open fix PRs #8078 and #8074), #8029 (`live-qa-key`, D-409 auto-close), #8113 (open PR #8132 `PICKER-landing-squash-text`), the device workflow's provider/plan settings, credentials or spending, any code, test, schema, switch, environment key, price, money, login, identity, privacy, legal text or ranking change |
| Checked | origin/main `61c62b9cc1be957ba190a6282581c6c421e9e6f0` (2 Jan 2027 03:43 UTC); issue #8058; merged PR #8094 (`2357abec3d`); `.github/workflows/live-qa-devices-live.yml`; `e2e/devices/journeys.ts`; `scripts/deviceErrorBoundaryEvidence.test.ts`; `scripts/liveQaDevicesBuildWindow.test.ts`; rows and open PRs |

## Why

Issue #8058 records that on real-device run 53125523024 (1 Jan 2027 10:26:53Z, head `b74ddd2765`), the iPhone `ios-small` `referrer-queue` step waited on `/conversation/916?from=inbox` and hit the app error boundary ("Something went wrong. Try again…") while Deploy Web runs were rolling; the redeploy guard sampled the served sha only at job start, so a deploy starting mid-run still moved the document, assets and data under the running device sessions.

Merged PR #8094 (`2357abec3d770c5f5384a01482569ea07d998921`, 2027-01-01T22:27:58Z) fixes the lane: `.github/workflows/live-qa-devices-live.yml` records the served build before the device phase and refuses/flags a run whose served build changes mid-run, and `e2e/devices/journeys.ts` names the error-boundary diagnostic in the break line; the new pins are `scripts/deviceErrorBoundaryEvidence.test.ts` and `scripts/liveQaDevicesBuildWindow.test.ts`. The fixer's report records the local `/conversation` repro at 384x692 passing twice and the issue staying open for a later matching real-device run.

**Not covered elsewhere** (2 Jan 2027, origin/main `61c62b9cc1`; rows, decisions and open PRs checked): #8058 has no `live-qa-key`, so `scripts/qa-file-bugs.mjs` (D-409) never auto-closes it; no row, packet, decision, branch or open pull request tracks the matching device-run verification or the issue's closure. #7996 was the same shape and stayed open after its fixer reported landed until a CEO-review closure check (closed 2 Jan 2027 after scheduled run 53225878908 succeeded).

## What to do (`owns`)

`docs/qa/qa-close-fixed-8058.md`, `docs/plans/QA-close-fixed-8058.md` and `docs/plans/rows/202701020346-QA-close-fixed-8058.json`.

1. **Verify the fix on main.** Confirm `git merge-base --is-ancestor 2357abec3d origin/main`; confirm `.github/workflows/live-qa-devices-live.yml` records the served build before the device phase and fails/flags a mid-run change, and `e2e/devices/journeys.ts` carries the error-boundary diagnostic; run `pnpm vitest run scripts/deviceErrorBoundaryEvidence.test.ts scripts/liveQaDevicesBuildWindow.test.ts` and record the test count.
2. **Read a matching real-device run on a commit containing `2357abec3d`.** Use `.github/workflows/live-qa-devices-live.yml` (`tier=quick` or `full`, a build containing the merge, e.g. main head at the time; dispatch if no matching run exists yet — real-device proof is the default, AGENTS.md) and read the run's job summary and artifacts: the served-build guard result, the iPhone `ios-small` `referrer-queue` / `/conversation/:id` step, and the BrowserStack session id (AGENTS.md: every UI report names the session id). If the run refuses because the served build changed mid-run, record that as the guard working, not a pass of the journey; read a later stable run for the journey pass.
3. **Record and close.** Write `docs/qa/qa-close-fixed-8058.md` with the issue, main sha, fixing merge `2357abec3d`, the exact run id, event, head sha, live API/web sha, device class, BrowserStack session id, the guard reading, the step result and the time. When a matching run passes the iPhone `ios-small` referrer-queue/conversation journey on a build containing `2357abec3d`, close #8058 with one evidence comment naming PR #8094 `2357abec3d`, the run id, head sha, release sha and session id. If the run fails or cannot be read, leave #8058 open naming the run id, head, failing step and missing evidence.
4. **Do not touch** #8057, #8056, #8029, #8113, the device workflow's provider/plan settings, credentials or spending, any code or the fix's own tests. This row is docs/QA only: no runtime change.
5. **Status and row** — update this packet's Status and the row state only.

**Not in scope:** any code or test change to the fix, `.github/workflows/live-qa-devices-live.yml`, `e2e/devices/journeys.ts`, provider/plan settings, credentials or spending, prices, money, login, identity, privacy, legal text or ranking.

## 10/10 precheck (D-437)

- **Real-device proof:** the close rests on a real-device run on a build containing the merged fix, with its run id, release sha and BrowserStack session id, never a resize or a local repro alone.
- **Truth (D-153):** a guard refusal is not reported as a journey pass; a failing or unreadable run leaves the issue open with the exact gap.
- **Privacy and security:** no personal data, account id, token or credential in the verification record or issue comment.
- **No runtime change:** docs/QA only; the fix's code and tests are untouched.

## Acceptance

- `docs/qa/qa-close-fixed-8058.md` records the merge, the focused test count, the matching real-device run (run id, head sha, release sha, device class, BrowserStack session id), the guard reading and the journey result; #8058 is closed with one evidence comment or left open naming the failing check.
- Required CI green on the exact head; docs-only change (verification record, packet Status, row), no code or runtime change.

## Sources

- Issue #8058 (open, `bug,automated`, opened 2027-01-01T20:37:32Z); PR #8094 (merge `2357abec3d770c5f5384a01482569ea07d998921`, 2027-01-01T22:27:58Z); run 53125523024; row `QA-close-fixed-script-fixes` (closed #7996 on scheduled run 53225878908).
- Code on origin/main `61c62b9cc1`: `.github/workflows/live-qa-devices-live.yml`; `e2e/devices/journeys.ts`; `scripts/deviceErrorBoundaryEvidence.test.ts`; `scripts/liveQaDevicesBuildWindow.test.ts`.
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- QA-close-fixed-8058: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `61c62b9cc1`, 2 Jan 2027; packet and row only, no runtime change.
- QA-close-fixed-8058: in progress — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-02 — branch agent/queue/qa-close-fixed-8058.
- QA-close-fixed-8058: takeover — DeepSeek · de6b — 2027-01-02 — continuing DeepSeek V4.1 Flash 1214 · 18f3's quiet branch (only the in-progress status so far): PR #8094 merge 2357abec3d is an ancestor of origin/main; guard and error-boundary code present; focused scripts/deviceErrorBoundaryEvidence.test.ts + scripts/liveQaDevicesBuildWindow.test.ts 2 files / 6 tests pass; reading a matching real-device run and recording docs/qa/qa-close-fixed-8058.md next.
- QA-close-fixed-8058: done — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-02 — verified PR #8094 merge `2357abec3d` on main `77a9df265f`; focused `deviceErrorBoundaryEvidence` + `liveQaDevicesBuildWindow` 2 files / 6 tests pass; full-tier real-device run [53255820079](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53255820079) on `895bc7c5c8` held served build `291263d7ac70de72e727ffea19f67186ce4f543d` before and after the device phase and passed the iPhone `ios-small` (iPhone 15 Pro) `ask-and-accept` / `/conversation/:id` journey (session `e777c296c60402789c586372984fae6aa2f0b721`), plus iPhone 16 Pro Max and iPad 9th. The run's overall conclusion was failure on the separate `suspended account notice` journey on all devices (iOS/tablet `suspended-sign-in` locator timeout, Android 900s limit; sessions `9de4bd3826c1d3d9b582d6c2b947eb32a072726d`, `28f547a9210f53bcef3b1aecc53cd3ea65d73785`, `b98e7839075c4628db291dcc17ac3b9a103fb21a`), so #8058 is left OPEN naming that failing check; a later matching device run whose suspended-notice journey passes closes it. Record: `docs/qa/qa-close-fixed-8058.md`. No runtime change.

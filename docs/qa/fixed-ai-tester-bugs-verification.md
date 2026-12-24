# Fixed ai-tester bug issues: live verification (QA-verify-fixed-ai-tester-bugs, D-953)

Four open `bug`/`ai-tester` issues were already fixed in code and tests on `main` but still open
because nobody verified the fix on the live canonical release. Each is checked below on current
`main` and on live skipwait.me; every issue is closed only where the check passes. No issue is
closed on code reading alone.

| Field | Value |
|---|---|
| Checked | 2026-12-21, 05:36–05:45 UTC |
| `main` at check | `6387222b9de34e59e45c998e9d50dcc3eee977bf` |
| Live API | `5285552060e207075ce07a63e2f0c5f803b18018` (`GET https://skipwait.me/api/health` → `{"ok":true,"service":"skipwait-api","commitSha":"5285552060e207075ce07a63e2f0c5f803b18018","schemaReconciled":true,"schemaReconcileState":"ready","containerStartingRetries":0}`) |
| Live web | `5285552060e207075ce07a63e2f0c5f803b18018` (`<meta name="git-commit" content="5285552060e207075ce07a63e2f0c5f803b18018">` on `/explore`) |
| Method | `git merge-base --is-ancestor` for the fixing commits, `pnpm vitest run` on current main, the GitHub Actions API for the e2e journeys, `curl` for the live API/HTML and the GitHub REST API for open pull requests |
| Release contents | Every fixing commit is an ancestor of both current main and the live release SHA: `2f33e417d`, `028794960`, `53298aa8e`, `7535842b5`; the fix and test files are identical between `528555206` and current main (`git diff --stat 528555206 HEAD -- <files>` is empty) |
| Closure state | All four issues were already CLOSED (completed) on 2026-12-19T03:51:45–58Z by the D-703 `QA-verify-newer-fixed-bug-issues` verification, each with one evidence comment linking `docs/qa/fixed-bug-issues-verification-2.md`; this check re-verifies them on the current main and live release and adds the current-release evidence comment |

## One row per issue

| Issue | Current-main check | Live check | Result | Live release SHA | Date | Fixing PR | Outcome |
|---|---|---|---|---|---|---|---|
| #3148 | `pnpm vitest run client/src/components/auth/deviceAutoPrompt.test.tsx` → 29/29 pass | CI run 50724350053 on main `29749e918` (ancestor of live `528555206`): all four `e2e/device-auto-prompt.e2e.ts` tests pass (shard 2/4 job 156523894491, 220 passed; 864 e2e passed across shards) | verified fixed | `528555206` | 2026-12-21 | #3149 `2f33e417d` | closed (already closed 2026-12-19; re-verified) |
| #3150 | `pnpm vitest run scripts/autoLand.test.ts` → 32/32 pass | fix commit in live release; file identical between live and current main | verified fixed | `528555206` | 2026-12-21 | #3165 `028794960` | closed (already closed 2026-12-19; re-verified) |
| #3152 | `pnpm vitest run client/src/components/push/webPushControls.test.tsx` → 18/18 pass in each of 4 consecutive runs | fix commit in live release; file identical between live and current main | verified fixed | `528555206` | 2026-12-21 | #3153 `53298aa8e` | closed (already closed 2026-12-19; re-verified) |
| #3164 | `pnpm vitest run scripts/nextTaskEmptyPull.test.ts` → 11/11 pass | `GET https://api.github.com/repos/ayodhyamohanthy/skipwaitmanus/pulls?state=open&per_page=100` → 98 open PRs read, 0 with `changed_files == 0` (`[]`); fix commit in live release | verified fixed | `528555206` | 2026-12-21 | #3212 `7535842b5` | closed (already closed 2026-12-19; re-verified) |

## Detail

### #3148 — device-auto-prompt races One Tap against the cookie notice and the passkey setup visit

- **Current main:** `pnpm vitest run client/src/components/auth/deviceAutoPrompt.test.tsx` → **29/29 passed** (2026-12-21). The issue's two tests are present: "waits for a sign-in email field that renders just after the prompt starts, and never starts Google (issue #3148)" (`deviceAutoPrompt.test.tsx:241`) and "leaves a sign-in form that runs its own passkey autofill alone: no second passkey request, no Google (issue #3148)" (`:255`).
- **Live:** CI run [50724350053](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50724350053) on main `29749e918` (an ancestor of the live release `528555206`) ran the e2e journeys; shard 2/4 job `156523894491` passed all four `e2e/device-auto-prompt.e2e.ts` tests (`:64`, `:100`, `:116`, `:142`) with 220 passed, and the other shards passed 210, 279 and 155 (864 e2e passed). The live release `528555206` contains the fix commit `2f33e417d`.
- **Fix:** `client/src/components/auth/DeviceAutoPrompt.tsx` (issue #3148 comments at lines 178, 194, 351 on current main), `client/src/components/goal/GoalPasskeySignIn.tsx`, `e2e/device-auto-prompt.e2e.ts`, PR #3149 (`2f33e417d`). **Outcome:** verified fixed.

### #3150 — auto-land never merges a green PR whose first mergeability read is 'unknown' (cloud REST path)

- **Current main:** `pnpm vitest run scripts/autoLand.test.ts` → **32/32 passed** (2026-12-21), including the `mergeability re-read (BUG-3150)` suite (`autoLand.test.ts:184`) and "re-reads an unknown first read and merges now when the PR is clean and not a draft".
- **Live:** the fix commit `028794960` is an ancestor of the live release `528555206`, and `scripts/autoLand.mjs` / `scripts/autoLand.test.ts` are identical between `528555206` and current main.
- **Fix:** `scripts/autoLand.mjs:173` (`BUG-3150`), `scripts/autoLand.test.ts:182-184`, PR #3165 (`028794960`). **Outcome:** verified fixed.

### #3152 — flaky unit test on main: push quiet-hours fields overwrite an early edit (webPushControls)

- **Current main:** `pnpm vitest run client/src/components/push/webPushControls.test.tsx` → **18/18 passed in each of 4 consecutive runs** (2026-12-21), including "shows the device's saved quiet hours in the same render that shows its controls, so an early edit is never overwritten" (`webPushControls.test.tsx:202`).
- **Live:** the fix commit `53298aa8e` is an ancestor of the live release `528555206`, and `client/src/components/push/WebPushControls.tsx` / `webPushControls.test.tsx` are identical between `528555206` and current main. The settings page `/goal/settings` needs sign-in, so the live browser journey is not reachable in this session; the defect was the component render race the shipped test drives.
- **Fix:** `client/src/components/push/WebPushControls.tsx:108-119` (`showReady` in one update), PR #3153 (`53298aa8e`). **Outcome:** verified fixed.

### #3164 — picker hands out LAND (and auto-land queues) an open pull request that changes no files

- **Current main:** `pnpm vitest run scripts/nextTaskEmptyPull.test.ts` → **11/11 passed** (2026-12-21), including the `issue #3164: an open pull request that changes no file is never landed` suite (`nextTaskEmptyPull.test.ts:49`).
- **Live:** `GET https://api.github.com/repos/ayodhyamohanthy/skipwaitmanus/pulls?state=open&per_page=100` read 98 open pull requests; **0** have `changed_files == 0` (`[]`), so no zero-file pull request can be handed out at this time. The fix commit `7535842b5` is an ancestor of the live release `528555206`.
- **Fix:** `scripts/nextTaskCore.mjs` (`PICKER-empty-landing`, issue #3164 comments at lines 1303, 1529, 1692, 1828 on current main), `scripts/autoLand.mjs`, `scripts/next-task.mjs`, `scripts/nextTaskText.mjs`, PR #3212 (`7535842b5`). **Outcome:** verified fixed.

## Outcome

- Verified fixed on current main and live: **#3148, #3150, #3152, #3164** (4).
- All four were already closed on 2026-12-19T03:51:45–58Z by the D-703 `QA-verify-newer-fixed-bug-issues` verification with an evidence comment linking `docs/qa/fixed-bug-issues-verification-2.md`; each got a current-release re-verification comment linking this document.
- No issue still reproduces; no issue was closed on code reading alone; no test, code or config changed.

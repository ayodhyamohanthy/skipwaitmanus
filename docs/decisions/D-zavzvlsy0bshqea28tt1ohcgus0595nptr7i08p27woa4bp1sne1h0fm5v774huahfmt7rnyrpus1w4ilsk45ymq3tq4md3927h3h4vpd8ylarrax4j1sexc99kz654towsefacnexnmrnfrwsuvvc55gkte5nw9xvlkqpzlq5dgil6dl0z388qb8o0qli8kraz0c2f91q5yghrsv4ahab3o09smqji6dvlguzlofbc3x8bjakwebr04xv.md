---
id: D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003
date: 2027-01-02
status: active
affects: QA-close-fixed-8056
---
**CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet): register Tier 2 row `QA-close-fixed-8056` (issue #8056: fixed by merged PR #8074 `ab355a082e`, open with no live-qa-key or closure carrier) (D-409, D-437, D-153, D-434, D-200, D-085, D-515; changeable; rated 8/10).**

CEO review under D-085 and D-515 (stand-in — open GitHub issues labelled bug or incident that no queue row covers yet), with D-409, D-437, D-153, D-434 and D-200. Registers `QA-close-fixed-8056` only; no runtime change.

## (1) Evidence, 2 Jan 2027 (origin/main `0761d5c62f82ad8e730daa0ea3abc671b6c645cf`, fetched 05:20 UTC; open issues, rows and open pull requests read)

- **The labelled set.** `gh issue list --state open --label bug` returns 11: #8113, #8058, #8057, #8056, #8029, #7876, #7875, #7847, #5774, #2935, #2914; `--label incident` returns none. #8113 is carried by row `PICKER-landing-squash-text`; #8058 by row `QA-close-fixed-8058`; #8057 by open PR #8078; #7876 and #7875 by open PRs #7911 and #7910; #7847 by open PR #7895; #8029 is fixed on main (PR #8062 `e07cb3f583`) and carries `live-qa-key: network-seeker:/requests` (D-409 auto-close); #5774 is carried by rows `DEPLOY-web-own-target` (done), `DEPLOY-web-cache-headers` and `DEPLOY-sw-cache-header-middleware`; #2935 and #2914 are the owner-held row 1113 `QA-verify-fixed-bug-issues`.
- **#8056 — open fixed bug with no closure carrier.** Issue #8056 (opened 2027-01-01T20:37:19Z, `bug,automated`, no `live-qa-key`) records that the device lane's cadence gate (`.github/workflows/live-qa-devices-live.yml`, decide job) computed the "last device run" from the newest completed run whether or not it executed the `devices` job: a deferral (`proceed=false`) skips `devices` and still completes `success`, so each deferral reset the 120-minute cadence clock and the lane starved — no device run since 53144373879 at 13:21:44Z on 1 Jan. Merged PR #8074 (`ab355a082e0545efa3b2a8a343c49b359d65a79e`, 2027-01-02T04:19:12Z) fixes the gate: the decide job checks out the repo and calls `node scripts/liveQaDevicesLastRun.mjs`, whose `lastDeviceRun` walks completed runs newest first and returns the first whose `devices` job actually ran (`scripts/liveQaDevicesLastRun.mjs`, `scripts/liveQaDevicesLastRun.test.ts`); the PR carried `Refs #8056` only, so the issue stays open for a later matching device run to prove the fix on live. **No row, packet, decision, branch or open PR tracks that verification or closure:** the only rows or open PRs that mention #8056 do so in passing (rows `PICKER-landing-squash-text` and `QA-close-fixed-8058` say "#8056 covered by open PR #8074", which has now merged). On main `0761d5c62f`, `git merge-base --is-ancestor ab355a082e origin/main` exits 0 and `scripts/liveQaDevicesLastRun.test.ts` + `scripts/liveQaWorkflows.test.ts` pass 41/41. A dispatched device run 53249154902 on head `cf56a27785` (created 04:37:25Z) passed its decide job and moved on to `demo-accounts-lease`, so the gate no longer starves; its device result has not been read.

## (2) Ruling

Register Tier 2 row **`QA-close-fixed-8056`** (8/10): verify on a matching real-device run on a commit containing `ab355a082e` that the decide job's last-device-run reading is the last run that actually ran `devices` (not a deferral) and the device journey runs, record run id, head sha, release sha, device class and BrowserStack session id in `docs/qa/qa-close-fixed-8056.md`, and close #8056 with one evidence comment; if the run fails or cannot be read, leave the issue open naming the failing check. Strongest counterargument: the device run already in progress (53249154902) may prove it without a row, but #8056 has no auto-close marker and nothing currently owns reading that run or closing the issue, as #7996 showed before `QA-close-fixed-script-fixes`.

## (3) Out of scope

#8113 (`PICKER-landing-squash-text`), #8058 (`QA-close-fixed-8058`), #8057 and #7876/#7875/#7847 (open PRs #8078, #7911, #7910, #7895), #8029 (D-409 auto-close), #5774, #2935/#2914 (row 1113, owner), the device workflow's provider/plan settings, product code, prices, money, login, identity, privacy, legal text or ranking.

## (4) Rating

`QA-close-fixed-8056` 8/10. Changeable under D-200; no owner-reserved matter is touched.

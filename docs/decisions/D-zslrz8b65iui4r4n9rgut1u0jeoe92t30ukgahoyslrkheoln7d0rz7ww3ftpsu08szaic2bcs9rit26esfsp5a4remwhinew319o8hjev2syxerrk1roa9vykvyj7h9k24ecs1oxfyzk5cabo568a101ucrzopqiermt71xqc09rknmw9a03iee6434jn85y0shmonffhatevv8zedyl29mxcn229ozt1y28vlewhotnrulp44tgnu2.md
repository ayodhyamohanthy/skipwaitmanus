---
id: D-2027010290000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000731562
date: 2027-01-02
status: active
affects: QA-close-fixed-8058
---
**CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet): register Tier 2 row `QA-close-fixed-8058` (issue #8058: fixed by merged PR #8094 `2357abec3d`, open with no live-qa-key or closure carrier) (D-409, D-437, D-153, D-434, D-200, D-085, D-515; changeable; rated 8/10).**

CEO review under D-085 and D-515 (stand-in — open GitHub issues labelled bug or incident that no queue row covers yet), with D-409, D-437, D-153, D-434 and D-200. Registers `QA-close-fixed-8058` only; no runtime change.

## (1) Evidence, 2 Jan 2027 (origin/main `61c62b9cc1be957ba190a6282581c6c421e9e6f0`, fetched 03:43 UTC; open issues, rows and open pull requests read)

- **The labelled set.** `gh issue list --state open --label bug` returns 12: #8113, #8058, #8057, #8056, #8029, #7996, #7876, #7875, #7847, #5774, #2935, #2914; `--label incident` returns none. #8113 is carried by open PR #8132 (`PICKER-landing-squash-text`, registered earlier on the same focus); #8057 and #8056 by open fix PRs #8078 and #8074; #7876, #7875 and #7847 by open PRs #7911, #7910 and #7895; #8029 is fixed on main (PR #8062 `e07cb3f583`) and carries `live-qa-key: network-seeker:/requests` (D-409 auto-close); #5774 is carried by rows `DEPLOY-web-own-target`, `DEPLOY-web-cache-headers` and `DEPLOY-sw-cache-header-middleware`; #2935 and #2914 are the owner-held row 1113 `QA-verify-fixed-bug-issues`. #7996's keep-open condition (a live scheduled `branch-cleanup.yml` run proving release light 3 green) is met: scheduled run 53225878908 on `6c2f9a37e0` succeeded at 00:57:35Z (`deleted 5 of 5`), light 3 is green, and the issue was closed with that evidence comment.
- **#8058 — open fixed bug with no closure carrier.** Issue #8058 (opened 2027-01-01T20:37:32Z, `bug,automated`, no `live-qa-key`) records that on device run 53125523024 (1 Jan 2027 10:26:53Z, head `b74ddd2765`) the iPhone `ios-small` `/conversation/:id` page hit the app error boundary during Deploy Web rolls because the redeploy guard sampled the served build only at job start. Merged PR #8094 (`2357abec3d770c5f5384a01482569ea07d998921`, 22:27:58Z) records the served build before the device phase, fails/flags a run whose served build changes mid-run, and names the error-boundary diagnostic in the break line (`.github/workflows/live-qa-devices-live.yml`, `e2e/devices/journeys.ts`, `scripts/deviceErrorBoundaryEvidence.test.ts`, `scripts/liveQaDevicesBuildWindow.test.ts`). The issue stays open for a later matching real-device run, and no row, packet, decision or open PR tracks that verification or its closure.

## (2) Ruling

Register Tier 2 row **`QA-close-fixed-8058`** (8/10): verify on a matching real-device run on a commit containing `2357abec3d` that the served-build guard holds and the iPhone `ios-small` referrer-queue/conversation journey passes without the error boundary, record the run id, head sha, release sha, device class and BrowserStack session id in `docs/qa/qa-close-fixed-8058.md`, and close #8058 with one evidence comment; if the run fails or cannot be read, leave the issue open naming the failing check. Strongest counterargument: the next scheduled device run may prove it without a row, but #8058 has no auto-close marker and nothing currently owns reading that run or closing the issue, as #7996 showed.

## (3) Out of scope

#8113 (open PR #8132 `PICKER-landing-squash-text`), PR #7470's docs wording (`PROCESS-squash-only-instructions`), `REL-light3`, the pick order, the landing slot and every other gate; #8057/#8056 (open PRs #8078/#8074), #8029 (D-409 auto-close), #7876/#7875/#7847 (open PRs #7911/#7910/#7895), #5774, #2935/#2914 (row 1113, owner), the device workflow's provider/plan settings, product code, prices, money, login, identity, privacy, legal text or ranking.

## (4) Rating

`QA-close-fixed-8058` 8/10. Changeable under D-200; no owner-reserved matter is touched.

# Live QA rollout fixes — verification (#7693)

Task `QA-close-fixed-live-qa-rollout` (decision `D-202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000`, packet `docs/plans/QA-close-fixed-live-qa-rollout.md`, branch `agent/queue/qa-close-fixed-live-qa-rollout`, session DeepSeek · df3c). Measured 1 Jan 2027 04:20–04:40 UTC. Docs-only record; no code or runtime change.

## State of the two halves

| Half | Fix | State | Result |
|---|---|---|---|
| 1 — Live QA signed-in walk retries only while another pass fits the run budget | PR #7694 merge `c64daa1d76ca4e06a0a725394185bd4d7d2779a3` (31 Dec 2026 19:31:56Z) | On main (`82ebecc231`, 04:49Z); the workflow script runs from main | **PASSED** (code, tests, scheduled and post-fix runs) |
| 2 — a transient account or session read answers the typed retryable 503 instead of signed out | Registered only as build work: branch `agent/queue/auth-session-read-transient-503` (`5074aedba8`, `66787823f2`), open PR #7831; `AUTH-session-transient-503` registered only | Not merged, not live | **PENDING — not verified** |

Issue #7693 was closed at 2026-12-31T22:48:06Z by the merge of PR #7759 (the registration pull request for this row: its body contains the phrase "then closes #7693…", matched as a GitHub closing keyword), not by a passing verification. It was reopened by this verification on 1 Jan 2027 and carries one comment recording the verified first half and the pending second half.

## Live release

- `GET https://skipwait.me/api/health/ready` at 04:38:34Z → `{"ok":true,"state":"ready","service":"skipwait-api","commitSha":"ec41f17565a3c97ee91ffb4383fe54da43b2a035"}`.
- `GET https://skipwait.me/build-info.json` at 04:38Z → `targetSha: ec41f17565a3c97ee91ffb4383fe54da43b2a035`, `runId: 53088085287`, `builtAt: 2027-01-01T04:27:27.963Z`.
- `<meta name="git-commit">` on `https://skipwait.me/` at 04:30Z → `ec41f17565a3c97ee91ffb4383fe54da43b2a035`.
- Earlier live read at 04:20Z: API `333b876f3f20eb437f97a5960aaf2dbe24e77f1d`; web `435729a0f7359e578100240e032d4d8182055d58` (built 04:01:30Z, run 53085369321).
- Latest live read at 04:50:58Z: API `3cbd0d767dd53d0f6474745dcc767aa15b1522ca`; web `3cbd0d767dd53d0f6474745dcc767aa15b1522ca` (built 04:48:23Z, run 53090080566); `<meta name="git-commit">` matches.
- `git merge-base --is-ancestor c64daa1d76 ec41f175` exits 0 and `git merge-base --is-ancestor c64daa1d76 3cbd0d767d` exits 0 (PR #7694 is in the live history).
- `git merge-base --is-ancestor 5074aedba8 ec41f175` exits 1 and `git merge-base --is-ancestor 5074aedba8 3cbd0d767d` exits 1 (the AUTH fix is not in live).

## Half 1 — PR #7694 (Live QA signed-in walk retry budget): PASSED

- **Ancestry on main.** `git merge-base --is-ancestor c64daa1d76 origin/main` exits 0 on main `82ebecc231` (04:49Z).
- **Code on main** (`scripts/live-qa-signed-in.mjs`):
  - `:170` `export const SIGNED_IN_RUN_BUDGET_MS = 24 * 60_000;`
  - `:174-176` `passFits(elapsedMs, lastAttemptMs)` returns `elapsedMs + lastAttemptMs <= SIGNED_IN_RUN_BUDGET_MS`
  - `:178-181` `shouldRetrySignedIn` retries only when the release is unstable, `attempt < SIGNED_IN_RELEASE_ATTEMPTS` and `passFits(...)`
  - `:414` logs "another full pass (<n> min) would not fit the run's time budget, so the new release is left to its own Live QA run"
  - `:422-424` records the D-848 inconclusive verdict (`roles: []`, `inconclusive: true`) and files no bugs
- **Tests on main `82ebecc231` at 04:49:57Z** (Node 22, `./node_modules/.bin/vitest run ... --maxWorkers=2`; the same counts passed earlier on main `c9a9d57fd4` at 04:24Z):
  - `scripts/liveQaSignedIn.test.ts` → 1 file, 68 tests passed.
  - `scripts/liveQaSignedIn.test.ts scripts/liveQa*.test.ts` → 37 files, 1,273 tests passed.
- **`live-qa.yml` runs on main commits containing `c64daa1d76` (checked 04:25–04:40Z):**
  - Scheduled: run 53029173914 (31 Dec 19:56:40Z, head `6028b1a84e`, completed success 20:35:50Z); `live-qa` job success; release stable during the run (deploy-settle log 20:19:27Z: API `9683ebdb8a`, web `9683ebdb8a`).
  - Mid-run release change, ended with the D-848 inconclusive verdict (the exact failure in #7693):

    | Run | Head | Created → completed | Conclusion | Logged verdict |
    |---|---|---|---|---|
    | 53053356181 | `e66c56d1f6` | 31 Dec 23:09:44Z → 23:49:18Z | success | 23:48:30Z: API `0287ce99`→`580f2b1d`, web `d31da0a2`→`0287ce99`; "another full pass (17 min) would not fit the run's time budget…"; "recording an inconclusive run and filing no bugs" |
    | 53057257373 | `f92428b5b2` | 31 Dec 23:44:13Z → 1 Jan 00:23:55Z | success | 00:23:21Z: API `8165617a`→`e2cde717`, web `580f2b1d`→`8165617a`; "another full pass (15 min) would not fit…"; inconclusive |
    | 53085791242 | `f1e86c1ba8` | 1 Jan 04:02:20Z → 04:20:26Z | success | 04:19:55Z: API `333b876f`→`333b876f`, web `435729a0`→`333b876f`; "another full pass (16 min) would not fit…"; inconclusive |

    None of the three was cancelled by the 30-minute job timeout; each completed and uploaded its summary.
  - Other post-fix `workflow_run` runs that completed success with a stable release: 53030322120 (`f08c89345b`), 53034964552 (`5392b914b5`), 53043047022 (`76d631d7cd`), 53045645213 (`5c9058cc95`), 53050545468 (`0287ce99d2`).
  - Post-fix `workflow_dispatch` runs on main heads containing `c64daa1d76`: 53032314935 (`0c09e93bd4`, success, mode `admin-jobs-readback`), 53043048909 (`76d631d7cd`, success, mode `admin-jobs-readback`), 53034596214 (`5392b914b5`, failure — `demo-accounts-lease` failed; `live-qa` job not run). None ran the signed-in walk.
  - Post-fix cancelled runs (53029243968, 53029274700, 53033277494, 53034009131, 53034495471, 53050982751, 53051513058, 53051857902, 53052273189, 53056881611) had no `live-qa` job and ended within 10 minutes — none was a 30-minute timeout cancellation.

## Half 2 — session-read transient 503: PENDING (not merged, not live)

- **Build state.** `AUTH-session-read-transient-503` (decision `D-900000000000000000000000000000000000000000000000`, PR #7742 merged `987a607bb059bc3d41576d208288ee4364189069` 31 Dec 22:48:37Z) has a build branch `agent/queue/auth-session-read-transient-503` with commits `5074aedba8` (1 Jan 04:05:33Z) and `66787823f2` (04:25:14Z) and open PR #7831 (created 04:25:50Z, head `66787823f2`, checks in progress at 04:38Z, not merged). `AUTH-session-transient-503` (decision `D-2027010102001700000000000000000000000000000000000000000000000000000000000000`, PR #7749 merged `0969796867398fe1e1a2c71174831f09953f6d23` 31 Dec 22:38:27Z) is registered only (row `todo`, no build branch or pull request).
- **Not on main, not live.** `git merge-base --is-ancestor 5074aedba8 origin/main` exits 1 (main `82ebecc231`); `git merge-base --is-ancestor 5074aedba8 ec41f175` exits 1 and `git merge-base --is-ancestor 5074aedba8 3cbd0d767d` exits 1 (live API/web `ec41f17565a3c97ee91ffb4383fe54da43b2a035` at 04:38Z and `3cbd0d767dd53d0f6474745dcc767aa15b1522ca` at 04:50Z).
- **Live check not run (unverifiable until the fix lands):** no request path on live can make the account read fail on demand, and live does not carry the fix, so "a transient account or session read failure answers the typed retryable 503; an invalid, expired or revoked session and a suspended or missing account still answer null/401" is not measured. The `live-qa.yml` `admin-flow-health` check at 1280, 390 and 320 on a live release carrying the fix is not run either.
- **What remains:** after the AUTH row merges (PR #7831 or `AUTH-session-transient-503`) and the live release carries its merge commit or a descendant (`/api/health/ready` `commitSha` and `/build-info.json` `targetSha`), measure the typed 503 on `auth.me` and a protected route (invalid, revoked or expired sessions still null/401), run or read `live-qa.yml` `admin-flow-health` at 1280/390/320, then close #7693 with one comment naming PR #7694 `c64daa1d76`, the AUTH merge commit and the measured checks, and mark this row done.

## Out of scope

#7490 (verified and closed 31 Dec 21:48:48Z), #5774, #2935/#2914, the AUTH build rows' files and any code change. This record changes only the verification doc, the packet Status and the row.

## Result

- Half 1: **PASSED** — PR #7694 `c64daa1d76` on main, `SIGNED_IN_RUN_BUDGET_MS`/`passFits` present, 68 tests in `liveQaSignedIn.test.ts` and 1,273 tests in `scripts/liveQa*.test.ts` passed on main `82ebecc231`, scheduled run 53029173914 success, and the three post-fix mid-run release-change runs (53053356181, 53057257373, 53085791242) recorded the D-848 inconclusive verdict within the 24-minute retry budget instead of a 30-minute timeout cancellation.
- Half 2: **PENDING** — the AUTH fix is on a build branch and open PR #7831 only, not in main or live; not verified.
- #7693: left open (reopened 1 Jan 2027 after the registration PR #7759's merge keyword closed it); one comment records the verified first half and the pending second half.

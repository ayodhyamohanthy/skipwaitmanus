# Live QA rollout fixes — verification (#7693)

Task `QA-close-fixed-live-qa-rollout` (decision `D-202701010215000000000000000000000000000000000000000000000000000000000000000000000000000000`, packet `docs/plans/QA-close-fixed-live-qa-rollout.md`, branch `agent/queue/qa-close-fixed-live-qa-rollout`, session DeepSeek · df3c). Measured 1 Jan 2027 04:20–06:10 UTC. Docs-only record; no code or runtime change.

## State of the two halves

| Half | Fix | State | Result |
|---|---|---|---|
| 1 — Live QA signed-in walk retries only while another pass fits the run budget | PR #7694 merge `c64daa1d76ca4e06a0a725394185bd4d7d2779a3` (31 Dec 2026 19:31:56Z) | On main (`82ebecc231`, 04:49Z); the workflow script runs from main | **PASSED** (code, tests, scheduled and post-fix runs) |
| 2 — a transient account or session read answers the typed retryable 503 instead of signed out | PR #7831 merge `f3b7114cd58b6e2eb778857055224f20ae5fb240` (1 Jan 2027 04:54:08Z); `AUTH-session-read-transient-503` | In main and live (API `036aede3d1` descendant, web `f3b7114cd5`, 05:35–06:05Z) | **PASSED** (code, 91 tests on main, live probes, `admin-flow-health` run 53095836059) |

Issue #7693 was closed at 2026-12-31T22:48:06Z by the merge of PR #7759 (the registration pull request for this row: its body contains the phrase "then closes #7693…", matched as a GitHub closing keyword), not by a passing verification. It was reopened on 1 Jan 2027 at 04:58Z with a comment recording the verified first half and the pending second half, and closed at 06:11Z with the evidence comment naming PR #7694 `c64daa1d76`, PR #7831 `f3b7114cd5` and the measured checks.

## Live release

- `GET https://skipwait.me/api/health/ready` at 05:35:42Z and 05:40:39Z → `{"ok":true,"state":"ready","service":"skipwait-api","commitSha":"f3b7114cd58b6e2eb778857055224f20ae5fb240"}` (the PR #7831 merge).
- `GET https://skipwait.me/build-info.json` at 05:40:39Z → `targetSha: f3b7114cd58b6e2eb778857055224f20ae5fb240`, `runId: 53095329481`, `builtAt: 2027-01-01T05:38:42.412Z`; `<meta name="git-commit">` on `https://skipwait.me/` matches.
- Deploy API run 53093983014 (dispatched 05:22:38Z) resolved target `f3b7114cd5` and completed success 05:36:03Z; Deploy Web run 53095329481 built `f3b7114cd5` at 05:38:42Z.
- `git merge-base --is-ancestor f3b7114cd5 f3b7114cd5` exits 0; at 06:05Z the live API answered `036aede3d173cf83c88b1f89489754bbcc603365`, of which `f3b7114cd5` is an ancestor (`git merge-base --is-ancestor f3b7114cd5 036aede3d1` exits 0), and the live web stayed `f3b7114cd5`.
- Earlier live reads during the first-half check: 04:20Z API `333b876f3f20eb437f97a5960aaf2dbe24e77f1d` / web `435729a0f7359e578100240e032d4d8182055d58` (built 04:01:30Z, run 53085369321); 04:38Z API `ec41f17565a3c97ee91ffb4383fe54da43b2a035`; 04:50:58Z API/web `3cbd0d767dd53d0f6474745dcc767aa15b1522ca` (built 04:48:23Z, run 53090080566). `git merge-base --is-ancestor c64daa1d76` exits 0 for all of them (PR #7694 is in the live history).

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

## Half 2 — AUTH session-read transient 503 (PR #7831): PASSED

- **Merged fix.** PR #7831, merge `f3b7114cd58b6e2eb778857055224f20ae5fb240` (1 Jan 2027 04:54:08Z), carries the product half registered as `AUTH-session-read-transient-503` (decision `D-900000000000000000000000000000000000000000000000`, registered by PR #7742 merged `987a607bb059bc3d41576d208288ee4364189069`). The duplicate row `AUTH-session-transient-503` (decision `D-2027010102001700000000000000000000000000000000000000000000000000000000000000`, PR #7749 merged `0969796867398fe1e1a2c71174831f09953f6d23`) was registered only and not built; PR #7831's body states it covers that row's acceptance. `git merge-base --is-ancestor f3b7114cd5 origin/main` exits 0 (main `3d3c96aad9` at 05:16Z; later `1a5de2ebf8`, `96a4c5f87f`).
- **Code on main** (`f3b7114cd5`): `server/_core/sdk.ts:38-39` `SessionReadUnavailableError`; `:127-135` `verifySessionStrict` keeps invalid/suspended/reset/revoked sessions `null` and throws the typed error when the account or revocation read fails; `:138-140` `verifySession` keeps its `null` contract for its 14 other callers; `server/_core/context.ts` sets `authUnavailable`; `server/_core/trpc.ts:21,71-72` `AUTH_TEMPORARILY_UNAVAILABLE_MSG` and `refuseUncheckedSession` throw `TRPCError` code `SERVICE_UNAVAILABLE` (HTTP 503); `server/routers.ts:33` `auth.me`; client `client/src/_core/auth.tsx` (`sessionCheckUnavailable` notice, retries/polls) and `client/src/components/AppShell.tsx` (no Sign in before auth answers).
- **Tests on main `3d3c96aad9` at 05:16Z** (Node 22, `./node_modules/.bin/vitest run server/_core/sessionReadTransient.test.ts server/_core/devAuth.session.test.ts client/src/_core/authCompat.test.ts client/src/components/appShell.test.tsx --maxWorkers=2`): 4 files, 91 tests passed. They pin: a failed account read throws the typed error from `verifySessionStrict` while `verifySession` fails closed; a failed revocation read is the same "could not check"; the cookie resolver keeps every REST route's 401 and marks the request; `auth.me` answers the retryable 503 with the neutral line when the session could not be checked and still answers `null` for a signed-out request; protected and admin procedures answer 503 on an unchecked session and keep 401/403 otherwise.
- **Live release carrying the fix:** API `f3b7114cd58b6e2eb778857055224f20ae5fb240` at 05:35:42Z and 05:40:39Z (Deploy API run 53093983014 success 05:36:03Z, target `f3b7114cd5`); web `targetSha` and `<meta name="git-commit">` `f3b7114cd58b6e2eb778857055224f20ae5fb240` (Deploy Web run 53095329481, built 05:38:42Z). `git merge-base --is-ancestor f3b7114cd5` exits 0 for the API sha, the web target and the later API sha `036aede3d1`.
- **Live probes at 05:39:09Z against the API carrying `f3b7114cd5`** (1 Jan 2027):
  - `GET https://skipwait.me/api/trpc/auth.me?batch=1&input=%7B%7D` (no cookie) → `200 [{"result":{"data":{"json":null}}}]`.
  - Same with `Cookie: app_session_id=not-a-real-token` → `200 [{"result":{"data":{"json":null}}}]` (an invalid session still answers signed out).
  - Protected tRPC `GET https://skipwait.me/api/trpc/profile.level?batch=1&input=...` with no cookie → `401 [{"error":{"json":{"message":"Please login (10001)","code":-32001,"data":{"code":"UNAUTHORIZED","httpStatus":401,"path":"profile.level"}}}}]`; with the garbage cookie → the same 401.
  - `GET https://skipwait.me/api/credits/summary` with no cookie → `401 {"error":"Sign in to view your referral credits"}`; with the garbage cookie → the same 401.
  - Live client bundle `/assets/goal-common-DKIzPvNH.js` (fetched from the live `index-Ck9P_r4d.js` entry at 05:44Z) carries `children:"We could not check your sign-in just now. Trying again."` — the new retry notice is served by the live web release.
  - The transient-read 503 itself cannot be triggered on live on demand: production has no fault-injection path that makes the account or revocation read fail. That path is pinned by `server/_core/sessionReadTransient.test.ts` on main and the live release carries the merged fix; the live leg below is the signed-in check that failed in #7693.
- **`admin-flow-health` live QA on the release carrying the fix:** run 53095836059 (`workflow_dispatch`, mode `admin-flow-health`, head `1a5de2ebf8`), created 05:40:46Z, completed 06:04:22Z, conclusion success (waited on the shared demo-account lease until 06:00:54Z). `admin-flow-health` job success 06:02:11–06:03:48Z; log 06:03:42Z: `admin-flow-health QA: PASS (signed-in panel sections at 1280, 390 and 320)`. Artifact `live-qa-admin-flow-health-f3b7114cd58b6e2eb778857055224f20ae5fb240` (`summary.json`): `origin https://skipwait.me`, `mode admin-flow-health`, `stableRelease: true`, `failureCode: null`, `failures: []`, `release {api: 036aede3d173cf83c88b1f89489754bbcc603365, web: f3b7114cd58b6e2eb778857055224f20ae5fb240}`, `signIn {ok: true, identityVerified: true, status: 200}`, checks at 1280, 390 and 320 all `status: verified`, `signedIn: true`, `horizontalScroll: false`, `pageErrors: []`, `problems: []` (sections `referralFunnel`, `baseline`, `unmatchedDomains` shown; `responseTime` empty; `reach` off).

## Out of scope

#7490 (verified and closed 31 Dec 21:48:48Z), #5774, #2935/#2914, the AUTH build rows' files and any code change. This record changes only the verification doc, the packet Status and the row.

## Result

- Half 1: **PASSED** — PR #7694 `c64daa1d76` on main, `SIGNED_IN_RUN_BUDGET_MS`/`passFits` present, 68 tests in `liveQaSignedIn.test.ts` and 1,273 tests in `scripts/liveQa*.test.ts` passed on main `82ebecc231`, scheduled run 53029173914 success, and the three post-fix mid-run release-change runs (53053356181, 53057257373, 53085791242) recorded the D-848 inconclusive verdict within the 24-minute retry budget instead of a 30-minute timeout cancellation.
- Half 2: **PASSED** — PR #7831 `f3b7114cd5` is in main and live (API `f3b7114cd5` at 05:35Z, web `f3b7114cd5` at 05:38Z, later API `036aede3d1`); 4 files / 91 tests passed on main `3d3c96aad9`; live probes keep `auth.me` null and protected routes 401 for absent/invalid sessions; the live client bundle carries the retry notice; `admin-flow-health` run 53095836059 passed at 1280, 390 and 320 on the release carrying the fix (artifact release web `f3b7114cd5`).
- #7693: reopened 04:58Z (it had been closed by PR #7759's body keyword, not by a verification) and closed at 06:11Z with the evidence comment naming PR #7694 `c64daa1d76`, PR #7831 `f3b7114cd5` and the measured checks.

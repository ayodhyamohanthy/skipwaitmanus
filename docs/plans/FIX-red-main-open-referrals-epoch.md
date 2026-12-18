# FIX-red-main-open-referrals-epoch (red main f48dc54d)

This registers the picker's red-main lock branch `agent/queue/fix-main-f48dc54d` ([PR #3185](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3185)) in the queue. It follows the `FIX-red-main-install-bar-escape`, `FIX-red-main-install-bar-outcomes` and `FIX-red-main-test-races` precedents: the D-166 queue gate refuses any branch that no row names, so this docs-only row exists only to let the fix land.

## What failed

Main CI run [50236480273](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50236480273) (`f48dc54d5`, merge of #3160) failed the `e2e journeys` job in `e2e/open-referrals-release.e2e.ts` at `grantViaApi`: `POST /api/open-referrals/seeker/preview` answered `401 {"code":"unauthenticated","error":"Sign in to continue."}`.

**Cause.** The failed run's trace shows the dev-auth login for Grace returned 200 and set a fresh `app_session_id` with `iat=1797573849` (06:04:09Z) and the preview request 303 ms later sent that exact cookie. The journey then raw-inserts a `canonicalPeople` row and links the user; the row's `sessionsValidAfter` TIMESTAMP default (`CURRENT_TIMESTAMP`) landed in the next second (06:04:10Z). `verifySession` rejects a session when `Math.floor(account.sessionsValidAfter/1000) > JWT iat`, so the fresh, valid session read as revoked. This is a second-boundary race in the test seed, not a regression from #3160 (the sharing flag flip does not touch auth or open-referrals).

Reproduced red-first against the built server and real local MySQL: a script mimicking login → raw `canonicalPeople` insert → authenticated read got `signedIn=false` 3 times in 12 timed attempts before the change and 0 times in 30 with the fixed seed shape.

## Owning fix (PR #3185)

- `e2e/open-referrals-release.e2e.ts`: the three raw `canonicalPeople` inserts (Ada, Grace/Linus, Rita) now set `sessionsValidAfter` to an explicit past epoch (`2000-01-01 00:00:00`), matching the `EARLIER` seed pattern other e2e suites use. Test-only change; no runtime, schema, flag, copy or dependency change.

Acceptance: required CI is green on the PR's exact commit, and main's CI is green after the merge.

## Status

- FIX-red-main-open-referrals-epoch: todo — fix pushed on `agent/queue/fix-main-f48dc54d` (commit `2a0481207`), PR #3185 awaiting required CI.

# PICKER-empty-landing

**Row:** D-212 · **Tier:** 2 · **Lane:** picker-empty-landing · **Synced to:** D-569

## Why

The picker counts a row as landed when a pull request from its branch merged into main: the newest-100 closed read
(`mergedHeads` in `scripts/next-task.mjs`), the verified older read (`verifyMergedPull` and `collectLandedEvidence`,
PICKER-landed-marker-continuity) and a surviving branch whose tip is in main (`info.merged`). None of them asked
whether the merged pull request changed anything.

PR #2418 merged on Dec 9 2026 at 17:03 UTC from `agent/queue/d057-continuity-routes-runtime-20261208`, the branch of
`D-057-referrer-continuity.routes`. It held ten picker markers (claims and takeovers) and a merge of main, and GitHub
reports `changed_files: 0`. Since then the board has read `.routes` as landed while the continuity routes were never
built, so rows that depend on it (`.google-callback`, `.revocation`) looked free to build and land. Auto-land
(D-371) also qualifies any green pull request, and a marker-only pull request passes CI trivially, which is how a
zero-file pull request reached main in the first place.

The same shape on an open pull request (issue #3164, Dec 18 2026 at 04:19 UTC): the picker handed `Claude Code ·
db76` the task LAND GROUP-send for pull request #1666, the board read `GREEN · pr-green`, and auto-land had already
queued it (`auto-land: GROUP-send #1666 already-queued`). The branch held 16 commits, every one a claim or takeover
marker, a merge of main or an empty status commit; GitHub read `changed_files: 0, additions: 0, deletions: 0`. Merging
it would have landed nothing, and `PICKER-empty-landing` would then have withheld the landing and handed the row out
again, a loop.

## Change

- `@scripts/nextTaskCore.mjs`: `emptyLandingOf({ mergeSha, headSha }, tryGit)` is true only when it is provable from
  local git that the landing carried nothing. The merge commit's tree must equal its first parent's (main just before
  the merge), and no non-merge commit the head adds beyond that parent may change a file. A file-changing commit
  whose change main already had stays a landing, because the work landed another way. Anything unreadable is not
  proven empty, so existing evidence stands. `verifyMergedPull` returns `none` for an empty landing. `buildView`
  does not count `info.merged` when the loader marks the tip as an empty landing.
- `@scripts/next-task.mjs`: the newest-100 closed read leaves out an empty landing from an unfinished row's branch.
  It checks only those branches, so the cost is a few git reads on the rare row that has one. It remembers the
  head, and a surviving branch still at that head is marked `emptyLanding`. Auto-land receives the branch facts.
- `@scripts/autoLand.mjs`: `autoLandCandidates` skips a pull request whose branch carries no file-changing commit
  beyond main (`work !== true`) when branch facts are given. Without them the rule is unchanged.
- `@scripts/nextTaskEmptyLanding.test.ts`: disposable-git proofs of the empty and non-empty shapes, the
  `verifyMergedPull` result, the surviving-branch board state and the auto-land filter, each with controls.

Nothing else changes: real landings, squash merges, unknown reads, done rows and every hold behave as before.

## Open pull requests (issue #3164)

- `@scripts/next-task.mjs`: each branch's facts also carry `noFileCommits`, true only when the commits the scan read
  change no file at all. A failed or empty read lists no commit, so it is never proof of emptiness.
- `@scripts/nextTaskCore.mjs`: `buildView` marks such an open pull request `emptyPull`, and it is treated exactly as
  `statusOnly` (D-412) is: never `pr-green`/`pr-red` on the board, never a review, make-green or landing hand-out, and
  a quiet one is handed out as a build takeover with the reason; its own builder continues the build. The board row
  also carries `emptyPull`. It also never continues a held review stage, and never counts as a dependency about to
  land for a draft refresh.
- `@scripts/autoLand.mjs`: `autoLandCandidates` skips a branch with `noFileCommits`.
- `@scripts/nextTaskText.mjs`: the takeover and continue prints `AN EMPTY PULL REQUEST IS NOT THE BUILD (issue #3164)`.

A merged empty landing keeps its own evidence rule below; this adds the open-pull-request half GitHub reported.

## Acceptance

- Red first: 7 of the 10 new tests fail before the change (the helper is missing, the surviving branch reads done and
  auto-land takes a marker-only pull request), and the 3 controls pass. All pass after the change.
- The existing picker, continuity and auto-land suites still pass (`nextTask`, `nextTaskLandedMarkerContinuity`,
  `autoLand`).
- On the real board from this branch, `.routes` reads `not started · todo` instead of done, and its dependants read
  waiting.
- Required CI green.

## Status

- Dec 10 2026: registered and built by Claude Code · db76 under the hourly supervision authorized in D-415 (1).
  The first pass ran red, then green: 7 of 10 failed before the change, and 243/243 picker, continuity and auto-land
  tests passed after it. Live board from this branch: `.routes` is no longer landed. While D-212 light 6 is red
  (job-catalog-sync overdue), this pull request waits like every non-fix landing.
- Dec 10 2026: the queue gate (D-166) refuses code on a branch whose row is not on main. The row is therefore
  registered docs-only in PR #2475, and this pull request (#2474) carries the fix and sets the row done. #2475
  lands first.
- Dec 18 2026, Claude Opus 5.5 · b967, issue #3164: reproduced the open-pull-request half twice on the reported shape
  (board `pr-green`, picker `land`, auto-land candidate); `scripts/nextTaskEmptyPull.test.ts` is red-first (5 of 10
  fail before the change, the 5 controls pass) and green after it, with 274/274 across the six picker, empty-landing,
  auto-land, speed-fix and continuity suites. Required CI, landing and a live board read remain UNVERIFIED here.
- Dec 18 2026, new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d436 (takeover): reproduced on main twice
  (`continue of=land`, board `pr-green/green`); added the `depAboutToLand` and held-review guards with an 11th test
  (red before the guard, green after); focused tests pass. Required CI, PR and landing remain pending.


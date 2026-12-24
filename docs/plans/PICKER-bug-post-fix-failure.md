# PICKER-bug-post-fix-failure

**Row:** ROADMAP · **Tier:** 2 · **Lane:** picker-bug-post-fix-failure · **Synced to:** D-512

## Why

`docs/plans/QA-automated-testers.md` (PICKER-bug-issues, D-409/D-412) says a merged fix leaves its issue open
until matching QA, and that "Matching post-fix QA fails → Correct the same issue through normal ownership and
gates". The picker does only the first half. It counts `BUG-<n>` as done as soon as a pull request from
`agent/bug/<n>-<slug>` merges, and never hands the issue out again while it stays open. That holds even when the QA
filer (`scripts/qa-file-bugs.mjs`) reports "Still failing" on a release that contains the merged fix. Nobody owns a
live failure like that.

Evidence:

- Issue #2178: PR #2479 merged as de49a69cf at 22:28 UTC on Dec 10.
- Referrer-journey run 48664359562 ran on web de49a69cf. At 22:47 UTC the filer commented "Still failing": `/inbox`
  LCP 4168 ms is over 4000 ms.
- `--status` shows `BUG-2178 … done`, and `--claim --task BUG-2178` exits 6 ("done").
- PERF-signed-in-route-preload had to be registered by hand to carry the fix.

## Change

- `@scripts/next-task.mjs`: for an open, eligible issue whose branch has landed evidence, read the issue's newest
  comment from the QA filer (`github-actions[bot]`, "Still failing in <run>", with
  ``Release: API `<a>` · web `<w>` ``). Read only those issues, using the complete-page and fail-closed rules the
  issue reads already follow.
- `@scripts/nextTaskCore.mjs`: re-offer the issue only when that failure ran on a release that contains the landed
  merge commit, proven by git ancestry. For each side the fix changed (client paths → web; server paths → API),
  that side's release must descend from the merge commit.
  - A failure from a release before the fix, an unreadable comment or SHA, or an ambiguous comment keeps the issue
    done and awaiting QA, as today.
  - A re-offered issue gets a fresh stable branch, `agent/bug/<n>-r<k>-<slug>`, where k counts the issue's earlier
    landed fix branches plus one. The issue number and the `Refs #<n>` rule stay the same.
  - It must never be handed out twice. Claims, takeovers and heartbeats follow the existing rules on the new branch.
- `@scripts/queue-gate.mjs`, `@scripts/review-gate.mjs`, `@scripts/scope-check.mjs`: accept the `-r<k>` branch for
  the same live issue, and nothing looser.
- `@scripts/nextTaskBugPostFix.test.ts`: red first. Cover:
  - the merged fix with QA still pending (stays done);
  - a pre-fix failure (stays done);
  - a post-fix failure on each side (re-offered once, on `-r1`, then `-r2` after a second landing);
  - unreadable and ambiguous comments (stay done);
  - a closed issue (no dispatch);
  - the gates accepting `-r<k>` only for the same issue.
- `docs/plans/QA-automated-testers.md`: the PICKER-bug-issues section names the rule.

## Acceptance

- The new tests are red before the change and green after. The existing `nextTask`, `autoLand` and queue-gate
  suites still pass.
- On the live board from the branch, BUG-2178 reads as re-offerable on `agent/bug/2178-r1-…`. If PERF-signed-in-
  route-preload has landed and #2178 has closed by then, use a disposable fixture.
- Required CI green.

## Status

- PICKER-bug-post-fix-failure: done — d77141327 — verified 2026-12-24 (D-986 verification re-sync) — [PR #3015](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3015) (head `a1c036257`) merged as `d77141327`, an ancestor of origin/main `4a90726b1`. On current main the post-fix re-offer is implemented in `scripts/nextTaskCore.mjs`, `scripts/next-task.mjs`, `scripts/nextTaskText.mjs` and `scripts/queue-gate.mjs`; `review-gate.mjs` and `scope-check.mjs` use the shared `bugIssueTaskFromBranch` parse. Focused `nextTaskBugPostFix` (18), `nextTaskBugIssues`, `queueGate` (16, 1 skipped) and `nextTask` + `autoLand` (247, 1 skipped) suites pass; the picker `--status` board read from the branch exits 0 with no error. Issue #2178 is closed, so the re-offer path is proven with the disposable fixtures in `nextTaskBugPostFix.test.ts` as the packet allows. No runtime change.
- Dec 22 2026: fresh round branch claims are visible to the picker — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · e40b — branch `agent/fix/picker-bug-round-branch-claim`. The picker state loaded its branch map before `augmentBugIssueTasks` moved a re-offered issue onto `agent/bug/<n>-r<k>-<slug>`, so an active claim on that round branch was invisible: the picker offered it as a build and every claim push failed non-fast-forward six times, jamming the queue on the first open fresh-round issue (live jam on BUG-4356, r1 claimed by DeepSeek V4.1 Flash · a41f). The state now reloads the branch facts when the augmented task list names a branch the map has not read. Red-first CLI test: `scripts/nextTaskBugIssues.test.ts` › PICKER-bug-round-branch-claim (six lost claims and exit 1 before the change, `NEXT: BUILD W` after); `nextTaskBugIssues` + `nextTaskBugPostFix` 49/49, `pnpm check` clean.
- done, landing held — ef4eb26ef — Claude Sonnet 4.5 · b607 — 2026-12-17 — branch agent/queue/picker-bug-post-fix-failure, [PR #3015](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3015). A bug issue whose landed fix still fails matching live QA on a release that contains the merge commit is handed out again on its next round branch `agent/bug/<n>-r<k>-<slug>` (`-r1` after the first fix lands, `-r2` after the second; the failure from a release before the fix, an unreadable or ambiguous QA comment or release SHA, a closed issue or a next round that already landed stays done awaiting QA). Comments are read only for open issues with landed fix evidence, in complete pages, fail closed; the queue gate accepts the base branch or a `-r<k>` branch for the same live issue and title slug and nothing looser; review-gate and scope-check recognize the round branch through the same parse. Evidence: `scripts/nextTaskBugPostFix.test.ts` (17 tests, red first); scripts suites 164 files / 3,866 passed plus the 3 pre-existing macOS `/private/var` failures (branchHygiene, syncClone, syncTidy, same on main); check 0 · token audit OK · migration lint OK · deploy triggers OK · scope-check inside owns. Live board read from the branch: no error; #2178 is closed and #2665's branch is unmerged, so the re-offer path is proven with disposable fixtures (the packet allows this once #2178 has closed). CI on ab559e804: typecheck, ten-gate, three unit shards, unit + component + route tests, e2e journeys, production build, queue gate, release captures all green; merge CLEAN. Landing held by the open live release incident #3011 (light 7 red, D-212/D-520); merge PR #3015 when the release recovers. Not done here: nothing outside owns.
- Dec 11 2026: registered by Claude Code · db76 under the hourly supervision (D-415 (1), D-200). This is a docs-only
  pull request.

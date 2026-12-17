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

- in progress — Claude Sonnet 4.5 · b607 — 2026-12-17 — branch agent/queue/picker-bug-post-fix-failure.
- Dec 11 2026: registered by Claude Code · db76 under the hourly supervision (D-415 (1), D-200). This is a docs-only
  pull request.

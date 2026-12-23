# PICKER-branch-order-batch: one ordered walk for every merge-holding range

Read `docs/BRIEF.md`, `AGENTS.md` and current decisions first.

## Why (measured, 2026-12-22, warm clone)

`branchFactsBatched` (`scripts/next-task.mjs`, D-324) answers most of a branch scan from two
batched reads, but a range that holds a merge commit keeps one `git log --reverse` of its own,
because that order is git's own date walk. On main (`73bd49ef6`) with the real register:

- `loadBranches` scan: **10.3 s warm**, of which **8.6 s in 76 per-branch `log --reverse` calls**
  (about 110 ms each), 0.6-1.5 s in the two `rev-list --parents` reads, 0.9 s in the two
  `log --no-merges` reads. 80 git processes.
- `for-each-ref`: 0.35 s warm, 45 s cold. The 71 s figure reported earlier was this cold page
  cache, not the scan: **the honest scan cost is 10.3 s warm, not 71 s**, and 8.4-8.6 s of it is
  the per-branch order reads.

## Change

One `git rev-list --reverse --no-merges <tips> --not origin/main` over all merge-holding tips,
then filter that order to each tip's own reach (`origin/main..<tip>`). A branch's commits keep
their relative order in the combined walk because the walk is the same date-ordered traversal,
restricted afterwards.

A range that **shares a commit with another range** keeps its own per-branch read: that is the
one case where a combined walk could interleave differently (a takeover branch built on another
branch's work), and it is the case that could change an order the picker already depends on.
Shared reach is detected from the `rev-list --parents` graph already read, so the check costs no
git process.

A failed or over-bound read still falls back to `branchFactsPerRef`, never to a guess.

## Measured after

Same clone, same register, same 400 scanned refs, second (warm) run of each:

| | main `73bd49ef6` | this change |
|---|---|---|
| `branchFactsBatched` | 10.3 s | **1.8 s** |
| git processes | 80 | **6** |
| per-branch `log --reverse` | 76 (8.6 s) | 0 |
| combined `rev-list --reverse` | 0 | 2 (0.46 s) |
| facts produced | 400 | 400, equal to the per-ref read |

`scripts/nextTask.test.ts` "equals the per-ref read for merged, marker-only, work, skewed,
merge-holding and deleted refs" stays green, so every fact (merged, commits, order, merges) still
matches `branchFactsPerRef`.

## Tests

- `reads N linear refs in two git processes, plus one ordered read for every merge-holding range
  together`: two disjoint merge-holding ranges now cost 2 batched + 1 ordered read (was 4), and
  both still equal the per-ref read.
- `keeps its own ordered read for a range that shares a commit with another merge-holding range`:
  a takeover built on the merge-holding branch costs 2 batched + 2 ordered reads (4), and its
  order is the branch's own order plus its claim last, never the combined walk's interleaving.

Red first: on unchanged main the shared-commit case has no combined read to disagree with, and
the disjoint case fails its call count (4 expected, 3 produced) before the change.

## Seen and deferred: the shared assignments file keeps costing rebases

`docs/plans/assignments.json` is one file every lane edits, so a branch whose copy predates
another lane's landing is refused by the shared-file-drift gate until it is rebased: this row
itself had to be rebased onto main for exactly that reason (its copy would have deleted three
lines another lane had landed). Owner ruling 2026-12-22: leave the gate as it is and note the
consequence rather than fix it now. A single shared file is the same shape the decision
register had, and the fix is a bigger change than this row; the cost today is a rebase, not a
broken repository.

## Not in scope

No change to pick order, claim scope, register reading or the queue gate. No decision id, no
`docs/DECISIONS.md` edit (the migration lane owns the rows).

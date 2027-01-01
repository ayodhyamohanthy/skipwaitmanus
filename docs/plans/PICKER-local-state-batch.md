# PICKER-local-state-batch: batch localState's ref reads and skip the merged-branch status spawns

Tier 2; lane `picker-local-state-batch`; branch `agent/queue/picker-local-state-batch`; packet
`docs/plans/PICKER-local-state-batch.md`; registered by D-1268, a CEO review (D-085, D-515 stand-in) on
main `17a887f1a`. Changeable; modifies no assignment or landing policy.

## Evidence, 25 Dec 2026

A live `node scripts/next-task.mjs --claim "DeepSeek v4.1 Flash"` on the shared clone
`/Users/ayodhya/Documents/GitHub/skipwaitmanus` started 14:32 IST and exited 15:40:42 IST (68 min 34 s;
CEO review stand-in output). Pausing the Node process through its inspector at 15:37 IST (elapsed
1:05:36) and again about a minute later both showed `localState` at `scripts/next-task.mjs:1384`,
`read("-C", path, "status", "--porcelain")`; it exited from that frame.

Layout then: `git worktree list --porcelain` = 535 worktrees; `git for-each-ref refs/heads` = 357 local
branches; 297 are checked out in a worktree; 222 of those 297 are merged into `origin/main`
(`git for-each-ref --merged refs/remotes/origin/main refs/heads`), 75 unmerged.

Timings just after the run (host load average ~150): `git -C <worktree> status --porcelain`
0.170-0.663 s over five sampled worktrees (mean 0.373 s; one sample during the run took 1.006 s);
`git rev-parse --verify -q refs/heads/<branch>` 0.019 s mean. At the post-run mean the 297 status
spawns are ~111 s before CPU contention; at 1.006 s each they are ~299 s.

What `localState()` does on main (`scripts/next-task.mjs:1370-1397`):
1. `worktree list --porcelain` (one read), `for-each-ref refs/heads` (one read), batched
   `localUnpushedCounts` (PICKER-claim-cost);
2. per local branch: `git -C <path> status --porcelain` when the branch is checked out in a worktree
   (297 spawns);
3. per local branch: `rev-parse --verify -q refs/heads/<branch>` (357 spawns);
4. per dirty/ahead row: `rev-parse --verify -q refs/remotes/origin/<branch>` and
   `merge-base --is-ancestor branch refs/remotes/origin/main` (two more spawns each).

The status spawns on merged branches are wasted: `localSyncIssues` (`scripts/nextTaskCore.mjs:2240-2243`)
returns at `if (l.merged || branches?.get(l.branch)?.merged) { notes.push(...merged but not deleted...); continue; }`
before `l.dirty` is read (`:2255`, `:2261`), and every `localState()` call site
(`scripts/next-task.mjs:1900,2079,2169`) passes `local` only to `localSyncIssues`.

`localState()` runs after every pick in the claim loop and in `--heartbeat` and `--report`; a claim that
loses races runs it once per attempt (up to six).

Existing coverage: PICKER-claim-cost (done) measured `localState` at 155.347 s on a smaller clone
(322 branches, 131 checked out; 131 dirty checks 68.471 s) and batched only the unpublished counts; it
kept every dirty check and the current-tip re-read deliberately. No open row on main mentions
`localState` or `status --porcelain`, and no open pull request covers these spawns.

## What to build

In `scripts/next-task.mjs` `localState()` only (no signature change):

- **Current tips in one read.** After `localUnpushedCounts`, read
  `for-each-ref --format=%(refname:strip=2)%09%(objectname) refs/heads` once; a branch whose current
  sha equals the scanned `sha` uses the batched unpushed count, and a moved or missing branch keeps
  today's per-branch `rev-list --count branch --not --remotes=origin` fallback. If the second read
  fails or is malformed, fall back to today's per-branch `rev-parse --verify -q refs/heads/<branch>`.
- **Remote sets in one read each.** One `for-each-ref --format=%(refname:strip=2) refs/remotes/origin`
  answers `onOrigin` (`origin/<branch>` present) for every candidate, and one
  `for-each-ref --merged refs/remotes/origin/main --format=%(refname:strip=2) refs/heads` answers
  `merged` for every candidate. An unreadable or malformed read falls back to today's per-candidate
  `rev-parse --verify -q refs/remotes/origin/<branch>` and
  `merge-base --is-ancestor branch refs/remotes/origin/main`; an unknown must never read as merged.
- **Skip status on merged branches.** Compute `merged` before the dirty check and make no
  `git -C <path> status --porcelain` call for a branch merged into `origin/main`. Every unmerged
  worktree-backed branch keeps its status read exactly as today. `local` rows keep the same fields and
  values (`branch`, `ahead`, `dirty`, `path`, `merged`), and `localSyncIssues` output (notes, blocking,
  unpushed) is unchanged.
- Keep the `worktree list --porcelain` parse, `path = worktrees.get(branch) ?? top`, `top`,
  `mainBehind` and every marker/merged-first note as today.

## Owns

- `scripts/next-task.mjs`
- `scripts/nextTaskLocalStateCost.test.ts`
- `docs/plans/PICKER-local-state-batch.md`
- `docs/plans/tasks/1471-PICKER-local-state-batch.json`
- `docs/plans/assignments.json`

## Verification and acceptance

Red-first in `scripts/nextTaskLocalStateCost.test.ts` on a real-git fixture (temp repo plus linked
worktrees, main and origin/main refs):

- a merged worktree-backed branch makes zero `status --porcelain` calls; an unmerged worktree-backed
  branch makes exactly one;
- current tips and the merged/origin sets are answered from the batched reads (spawn count pinned,
  not wall-clock);
- `localState()` returns identical `local` rows and `mainBehind`, and `localSyncIssues` returns
  identical notes/blocking/unpushed, compared with today's per-branch reads on the same fixture
  (merged clean, merged dirty, unmerged dirty, ahead, unpublished, moved during scan);
- a branch committed during the scan keeps the old count and its dirty result;
- an unreadable or malformed second read falls back to per-branch reads and never guesses merged;
- a missing `origin/main` keeps today's `merged: false` answers.

Also record spawn counts and wall time of `localState()` on the shared clone layout (357 local
branches, 297 checked out, 222 merged) and on the isolated fixture, before and after, plus the focused
`scripts/nextTaskLocalStateCost.test.ts` and existing picker suites on the composed candidate. No
claim/preview behaviour change: same assignment, same `localSyncIssues` output.

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy or legal-text change.

## Why 7/10

Measured in a live claim: minutes in hundreds of sequential Git spawns, 222 of 297 status reads
provably unused, and a bounded fix of three batched ref reads and one skip that keeps every result.
**Strongest counterargument:** it speeds the picker on the shared clone, not a seeker's journey, and a
clean clone with no worktrees pays almost nothing. **Answer:** D-520's build-speed recovery and the
queue's own PICKER-claim-cost, PICKER-branch-order-batch and PICKER-packet-lookup-batch rows treat
picker wall time as queue throughput, and the fleet's shared clone carries this layout today. Not 8
because the gain is bounded by the clone's worktree count.

## Status

- PICKER-local-state-batch: in progress — GPT-6 Codex · 2d5c — 2026-12-28 — branch agent/queue/picker-local-state-batch
- PICKER-local-state-batch: done — DeepSeek V4.1 Flash 1214 · 4490 — 2026-12-28 — branch agent/queue/picker-local-state-batch (merged main `5200f0350`): `localState()` batches the current-tip, merged and origin ref sets in four `for-each-ref` reads (falling back to per-ref reads on unreadable or malformed output, never guessing merged), skips `status --porcelain` on merged worktree-backed branches (diff/diff-index/ls-files prove dirtiness without walking untracked directories), and keeps `local` rows and `localSyncIssues` output identical. Red-first `scripts/nextTaskLocalStateCost.test.ts` 16/16; picker suites `nextTaskLocalStateCost`, `nextTaskClaimCost`, `nextTask`, `nextTaskClaimTask`, `nextTaskClaimTaskCli`, `autoLand` 345 passed / 1 skipped; full vitest 34,611 passed / 9 known environment flakes (3 macOS `/private/var` script flakes + 6 parallel-load tests that pass 342/342 alone); `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Shared clone layout (167 local branches, 234 worktrees, 97 merged): before 494-496 spawns / 91-122 s, after 267-269 spawns / 125-139 s (host load 36-150; spawn count pinned, wall-clock noisy); isolated fixture: before 30 spawns / 736 ms, after 20 spawns / 420 ms. Required CI and landing pending the red main/live-release hold.

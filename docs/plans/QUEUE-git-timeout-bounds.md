# QUEUE-git-timeout-bounds: a git command that never returns must not hold the lock

## Problem

`readGitOutput` (`scripts/provenanceGitOutput.mjs`) is called "bounded", but the bound is output size
(`maxBuffer`), not time: `spawnSync` is given no `timeout`. Every git read in the picker goes through it,
including `fetch` and `ls-remote`, which are network operations. The claim's own write,
`pushMarker` in `scripts/next-task.mjs`, calls `spawnSync("git", ["push", ...])` directly with no bound.

A claim that pushes while the connection is stalled blocks in `spawnSync` with the run lock held, and
nothing in the process can clear it: no timer, no signal handler. The only thing that ends it is the
15-minute hung-holder takeover. That is the shape the owner reported on 20 Dec 2026: lock held 08:23Z,
takeover ~08:38Z, the next session queued behind it.

The read allowance was not the cause. A rate-limited REST read sleeps at most 10 minutes and only when the
reset is within 10 minutes; at 08:23Z the reset was 19 minutes away, so that path throws immediately.

## Timings, measured 20 Dec 2026 on the machine the picker runs on

| operation | time |
|---|---|
| full-history clone (worst successful network operation) | 36.5 s |
| incremental `fetch` | 0.22 s |
| `ls-remote` | 0.23 s |
| push of a new branch (the claim's own operation) | 1.23 s |
| no-op push | 0.47 s |

## Change

- Reads and the claim push are killed at **120 s** with `SIGKILL` — 3.3x the worst measured success.
- A killed read throws with `timedOut: true`; the picker already renders an unreadable read as UNKNOWN,
  never as green.
- A killed push fails loudly: `STOP: git push to <branch> did not finish in 120s and was stopped; nothing
  was claimed. Rerun the picker and it will retry; no person is needed.`
- `SKIPWAIT_GIT_TIMEOUT_MS` overrides the bound for tests and diagnostics.

## Proof the bound fires

With `SKIPWAIT_GIT_TIMEOUT_MS=3000` against a blackholed host, `git ls-remote` was stopped at 3.02 s wall:
`git ls-remote did not finish in 3s and was stopped`, `timedOut: true`.

`scripts/gitTimeoutBounds.test.ts`: default 120 s, override honoured, nonsense override ignored, a normal
read still works.

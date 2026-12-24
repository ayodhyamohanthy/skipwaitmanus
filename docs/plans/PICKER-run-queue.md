# Packet PICKER-run-queue: a second picker run waits its turn instead of answering WAIT

Row `PICKER-run-queue` (Tier 2, picker only) · lane `picker-run-queue` · branch `agent/queue/picker-run-queue` · epic D-212. Ruling: D-470 (3)(b), (3)(c).

## Why

Owner, Dec 5 2026: "let agents pick taks dont make them wait . have no limits in giving agents their tasks".

Three sessions were turned away by the per-clone run lock within 27 hours (block reports on `agent/reports/log`, read Dec 5 on main `85e668496`):

| Session | Row | What it reported |
|---|---|---|
| `Cline` | `SHARE-impact-card-release` | "the clone picker lock stayed held by GPT-6.1 Sol for all six 25-second bounded retries; no task claim was returned" |
| `GPT-6.1 Sol · 6873` | `MOBILE-device-native-release` | "next claim returned live-picker-lock WAIT on initial attempt plus six 25-second retries; no next task claimed" |
| `Cline GPT-6 · 63e0` | `SEARCH-jobs-results-release` | "Initial claim plus six retries after 25-second sleeps all returned NEXT: WAIT; live common-dir picker pid 18888 remained active" |

Cause in `scripts/next-task.mjs` on that main:

- `acquireRunLock` returns `{ acquired: false }` when the lock names a live pid, and the entry point then prints `NEXT: WAIT` and exits 4. The refused session has to retry by hand and gives up after its own retry cap.
- "A live pid always holds the lock": a run that hangs (a stalled network read, a suspended process) holds every other session on that clone with no upper bound. A normal preview run measured 28 seconds on Dec 5.

The picker's rules are not the limit: seven previews in a row with a growing `--avoid` list each returned work on Dec 5 (D-470 (2)(a)).

## What stays

One picker run at a time per clone (D-324, `PICKER-single-flight`: 114 concurrent runs drove the owner's Mac to load 624-1006). The lock path, the legacy worktree-local lock check, the `--report` / `--heartbeat` exemption and the first-push-wins claim rule are unchanged. No claim, eligibility, review, landing, product, settings or money rule changes.

## Changes

1. **Queue, not refuse.** A run that finds the lock held by a live run waits inside the same command and then runs. While it waits it only sleeps and re-checks the lock file (no Git read, no GitHub read, no marker), so a line of waiting runs costs the machine nothing. It prints one line when it starts waiting (`another picker run is in progress on this clone (pid N, since T); waiting for my turn`) and nothing more until it runs.
2. **Fair order.** Waiting runs are served oldest first. Suggested mechanism (changeable): each waiter writes `<git common dir>/next-task-run.queue/<startedAtMs>-<pid>`, the lowest live entry takes the lock when it frees, and entries of dead pids are skipped and removed. Any mechanism passes if the tests below pass.
3. **A hung run stops holding the lock.** A live holder whose `startedAt` is more than `RUN_LOCK_HUNG_MS` (15 minutes) old is treated as hung: the first waiter takes the lock over and runs. This amends the `PICKER-single-flight` rule "a live pid is never taken over because of age" (D-470 (3)(c)). Two runs at once on one clone is a load cost, never a correctness risk: origin's first push decides a claim, exactly as between two clones.
4. **Release only your own lock.** `releaseRunLock` removes the file only when it still names this process's pid, so a hung run that wakes up later cannot delete its successor's lock.
5. **Bounded wait.** A waiter that has not been served after `RUN_QUEUE_MAX_MS` (30 minutes) exits 4 with a line naming the holder's pid and age and the queue length. With change 3 this cannot happen while runs finish or hang; it exists so no command sleeps forever.
6. **Legacy lock.** A live older picker's worktree-local lock is waited on the same way (changes 1 and 5). A malformed or unreadable legacy lock keeps today's immediate WAIT that names the file for a person to check: it is no evidence of a dead owner, and waiting on it would never end.
7. **Words.** `docs/BUILD_CONTINUITY.md` "One picker run per clone" and rule 11 say the run queues; the interim D-470 (3)(e) line in `AGENTS.md` (rerun on WAIT, no retry cap) is replaced by one sentence saying the command waits its own turn.

## Tests (red first, `scripts/nextTaskRunQueue.test.ts`, real CLI on fixture clones like `nextTaskSingleFlight.testkit.ts`)

- Two simultaneous runs on one clone: both reach `NEXT:`, the second after the first exits; neither exits 4; their work phases do not overlap.
- Five simultaneous runs: all five are served, in start order, one at a time.
- A waiter makes no Git or GitHub read before it holds the lock (the fixture's read counter stays at zero while it waits).
- A live holder older than 15 minutes is taken over by the first waiter; a live holder younger than that is not.
- A taken-over holder that exits afterwards leaves its successor's lock file in place.
- A dead waiter's queue entry never holds the line.
- A waiter past the 30-minute bound exits 4 with the holder's pid and age (clock injected).
- `--report` and `--heartbeat` still run at once beside a long run.
- Existing suites stay green with only the assertions D-470 changes edited: `nextTaskSingleFlight.test.ts` (the "second run exits 4" and "old live pid refuses" cases become "queues" and "taken over after 15 minutes") and `nextTaskCommonDirLock.test.ts` (root and linked worktree share one line).

## Verification

`pnpm check`, the new suite, every `scripts/nextTask*.test.ts` suite, `pnpm build`; exact-head required CI is the landing gate (D-370). Then, on a real clone, start four `node scripts/next-task.mjs` previews at once and paste the four `NEXT:` lines and timings in the pull request.

## Owns

`scripts/next-task.mjs` (the run-lock helpers and the entry point only), `scripts/nextTaskRunQueue.test.ts` (new), `scripts/nextTaskSingleFlight.test.ts`, `scripts/nextTaskSingleFlight.testkit.ts`, `scripts/nextTaskCommonDirLock.test.ts`, `docs/plans/PICKER-run-queue.md`, `docs/plans/PICKER-single-flight.md` (a pointer to this packet), `docs/BUILD_CONTINUITY.md`, `AGENTS.md` (the one D-470 interim sentence), `docs/plans/assignments.json` (this row).

Shares `scripts/next-task.mjs` with `PICKER-read-allowance`, which touches only the `github()` reader: different functions, so both build in parallel (D-309) and the second to land merges main first.

## Status

- PICKER-run-queue: done — Claude Code · bc3f — 2026-12-05 — branch `agent/queue/picker-run-queue`: FIFO common-dir run queue (`waitForRunTurn`), 15-minute hung-holder takeover (`RUN_LOCK_HUNG_MS`), pid-verified `releaseRunLock`, 30-minute bounded wait (`RUN_QUEUE_MAX_MS`), legacy worktree-local lock waiting, and 27/27 focused tests in `nextTaskRunQueue.test.ts`, `nextTaskSingleFlight.test.ts` and `nextTaskCommonDirLock.test.ts`.

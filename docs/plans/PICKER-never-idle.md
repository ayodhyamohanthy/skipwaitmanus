# PICKER-never-idle: no session is ever told to wait (D-515)

Owner, Dec 13 2026: "agents are waiting. i want every agent to get task instead of waiting", then "no matter what no
waiting. every agent should have work".

## Why

D-315, D-399 and D-470 removed most waits: build-ahead on held rows, parked and blocked rows built ahead, no cap on
sessions. One case was left. When every row is claimed, waiting on a dependency or held, the picker still answered
WAIT (the landing slot, red main, a block above the session, its own blocked task, external provenance) or NOTHING TO
PICK. A 400-session simulation against the live board on Dec 13 gave work to the first 158 sessions and WAIT to the
other 242.

## What

- `scripts/nextTaskStandIn.mjs` (`neverIdle`). The core picker (`pickNextTask`) is unchanged and still works out the
  honest answer. If that answer is `wait` or `none` and the session is named, the CLI hands out the CEO review (D-085)
  instead. The pick carries `standIn`:
  - `from`: the core answer it replaced.
  - `held`: the hold, in the core picker's words, plus what that means for landing.
  - `focus`: a starting point chosen from the session name.
- The focus list has eight entries, all steps the CEO review already names. A session keeps the same focus between
  runs, and many idle sessions spread across the list instead of writing the same rows.
- `scripts/next-task.mjs` applies `neverIdle` to every pick it prints. `scripts/nextTaskText.mjs` prints the hold and
  the focus at the top of the CEO REVIEW.

## What does not change

- Nothing is claimed, and no hold is lifted:
  - A landing held by red main or by the landing slot is still held.
  - A block still holds its lane (D-109).
  - Held work is handed out on the next run, as soon as it frees.
- These keep the core answer:
  - A STOP (exit 2: the picker cannot read its state).
  - A `--task` request (exit 6).
  - An unnamed preview (exit 4 or 5).
- Required CI, the reserved list, and the money, privacy and sign-in rules are unchanged.

## Acceptance

- `scripts/nextTaskNeverIdle.test.ts` checks these cases:
  - The landing slot is held and nothing else is eligible: the answer is the CEO review naming the slot holder, never WAIT.
  - Main's CI is running again after a red run: the answer is the CEO review, and the hold says nothing lands until main is green.
  - Every row is taken: the answer is the CEO review.
  - NOTHING TO PICK becomes the CEO review.
  - The session's own blocked task: push it, tell the owner, then the CEO review.
  - These pass through untouched: real work, STOP, `--task`, an unnamed preview, and a CEO review the core picker already gave.
  - The focus stays the same for one session name, and covers the whole list across names.
  - The CLI wraps `pickNextTask` in `neverIdle`.
- Every existing picker test passes unchanged: 51 files, 826 tests, run with `--pool=forks` and without the
  container's proxy variables.

## Status

Registered with D-515. The build (the four script files above and the AGENTS.md note) is on `agent/queue/picker-never-idle`.
- PICKER-never-idle: done — 54c765051 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `21e3717c3` — [PR #2549](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2549) (head `d0cd80ff6`, merged 2026-12-13T07:44:57Z) is merged as `54c765051`, an ancestor of main. On main `scripts/nextTaskStandIn.mjs` exports `neverIdle`, `scripts/next-task.mjs` wraps `pickNextTask` in `neverIdle` (line 2129), and `scripts/nextTaskText.mjs` prints the hold and focus at the top of the CEO REVIEW (lines 426–428). Focused `scripts/nextTaskNeverIdle.test.ts` passes 9/9 on main, covering the landing-slot hold, red-main hold, every-row-taken, NOTHING TO PICK, own blocked task, pass-through for real work/STOP/`--task`/unnamed preview, unchanged core CEO review, stable per-session focus spread, and the CLI wrapper. Live: the picker on main has been handing out rows continuously in this session (no WAIT or NOTHING TO PICK for a named session), matching D-515. Picker-only; no runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

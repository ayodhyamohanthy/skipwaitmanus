---
id: D-10000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000020270101
date: 2027-01-01
status: active
affects: PICKER-standin-focus-now
---
**CEO review (D-085, D-515 stand-in — the board's red, blocked and re-sync rows): the picker's CEO-review stand-in crashes at the claim with `TypeError: now.getTime is not a function`, because PICKER-stand-in-rotation passes `Date.now()` (a number) to `neverIdle` → `standInFocus`, which calls `now.getTime()`; the fix accepts a Date or epoch milliseconds, registered as P0 row `PICKER-standin-focus-now`.**

CEO review under D-085 and D-515 (stand-in — the board's red, blocked and re-sync rows), with D-324, D-470, D-509, D-085, D-200, D-515. Registers [PICKER-standin-focus-now](../plans/PICKER-standin-focus-now.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 1 Jan 2027 (origin/main `b210b26074`; picker run on the zd0101 clone with Node v22.21.1; code and tests read)

- **What happens.** `node scripts/next-task.mjs --claim "<name>"` (or `--as "<name>"`) on a named session whose core pick is a WAIT or NOTHING TO PICK — the stand-in path (D-515, `scripts/nextTaskStandIn.mjs` `neverIdle`) — exits with an uncaught `TypeError: now.getTime is not a function` from `standInFocus` (`scripts/nextTaskStandIn.mjs:30`), called by `neverIdle` (`:52`) from `runCommand` (`scripts/next-task.mjs:2306`). No work is handed out; the session gets a stack trace instead of the CEO review.
- **Reproduced twice on 1 Jan 2027.** `node scripts/next-task.mjs --claim "DeepSeek V4.1 Flash 1214 · 0a15"` at ~11:28Z and `node scripts/next-task.mjs --as "DeepSeek V4.1 Flash 1214 · 0a15"` at ~12:20Z both ended with the same stack trace (`scripts/nextTaskStandIn.mjs:30:31` → `:52:62` → `scripts/next-task.mjs:2306:18`).
- **Cause.** `runCommand` sets `const now = Date.now();` (`scripts/next-task.mjs:2250`, a number in epoch milliseconds used by `pickNextTask` / `statusBoard`) and passes it to `neverIdle(..., { claimant: who, only: args.task, now })` (`:2308`). `neverIdle` calls `standInFocus(claimant, now)` (`scripts/nextTaskStandIn.mjs:52`); `standInFocus(who, now = new Date())` expects a Date and calls `now.getTime()` (`:30`). `Date.now()` is a number → `TypeError`.
- **Introduced by** `f58cdb3ab0` (PICKER-stand-in-rotation, 1 Jan 2027 09:23:21 UTC), which added the `now` field to the `neverIdle` call; the unit tests call `standInFocus` with a `Date` (`scripts/nextTaskNeverIdle.test.ts:93-108`), and the CLI pin (`:115-119`) asserts the literal source text `{ claimant: who, only: args.task, now }` without executing it, so the number never met `getTime` in tests.
- **Who it hits.** Any named session whose claim reaches `neverIdle`: when main CI is running after red, the landing slot is held, every task is taken, the queue is empty (NOTHING TO PICK), or the session holds a blocked task. Before `f58cdb3ab0` that path printed `NEXT: CEO REVIEW (D-085)` (seen on this same clone at ~10:55Z); after it, the same claim throws.
- **The rule.** D-324/D-470: "If a session reports WAIT, an error at the claim, or the same task on every retry, treat it as a picker defect: reproduce it with `node scripts/next-task.mjs --as "<name>"` and fix it the same day." D-515: no session waits; a held queue hands the CEO review instead. D-085: the picker must always hand work.
- **Not covered.** No row, packet, decision or open pull request names this crash: `scripts/nextTaskStandIn.mjs` and the `neverIdle` call site are unchanged since `f58cdb3ab0`; the open pull requests touching the picker scripts were checked; `PICKER-stand-in-rotation` is done.

## (2) Ruling

Register Tier 2 row `PICKER-standin-focus-now`, **priority P0** (its title starts `P0:`; an error at the claim blocks every session), lane `picker-standin-focus-now`, branch `agent/queue/picker-standin-focus-now`, packet `docs/plans/PICKER-standin-focus-now.md`, this decision. Fix: in `standInFocus` accept a Date or epoch milliseconds (`const ms = now instanceof Date ? now.getTime() : Number(now)`; fall back to `Date.now()` when not finite) so the existing call site and every caller work; red-first pins in `scripts/nextTaskNeverIdle.test.ts` that pass a number and expect the same focus as the Date. Rating 9/10: removes a live crash that dead-ends every stand-in pick; strongest counterargument: the crash only hits the stand-in path (not builds handed out directly), so its blast radius is limited to queues with nothing eligible — which is exactly when sessions need the stand-in.

CEO review under D-085 and D-515 (stand-in), with D-324, D-470, D-509, D-200, D-153, D-437, D-434.

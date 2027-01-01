# PICKER-standin-focus-now: the picker's CEO-review stand-in crashes at the claim (`TypeError: now.getTime is not a function`)

**Registration only · 1 Jan 2027 · P0 · Tier 2 · ROADMAP.** [Decision](../decisions/D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999997.md) · `agent/queue/picker-standin-focus-now` · no dependencies. Implementation needs a separate assignment.

**Human:** a coding session that reaches `--claim` while the queue has nothing else eligible (main CI running after red, landing slot held, every task taken, queue empty, or its own task blocked) is supposed to be handed the CEO review (D-515). Since PICKER-stand-in-rotation (`f58cdb3ab0`), that claim dies with `TypeError: now.getTime is not a function` — the session cannot get its assignment, and an idle-capable queue is dead-ended by the picker itself.

## Evidence (1 Jan 2027; origin/main `b210b26074`; picker run on the zd0101 clone, Node v22.21.1; code and tests read)

- **The crash.** `node scripts/next-task.mjs --claim "DeepSeek V4.1 Flash 1214 · 0a15"` (~11:28Z) and `node scripts/next-task.mjs --as "DeepSeek V4.1 Flash 1214 · 0a15"` (~12:20Z) both fail with:

  ```
  next-task: TypeError: now.getTime is not a function
      at standInFocus (scripts/nextTaskStandIn.mjs:30:31)
      at neverIdle (scripts/nextTaskStandIn.mjs:52:62)
      at runCommand (scripts/next-task.mjs:2306:18)
  ```

  The same claim printed `NEXT: CEO REVIEW (D-085)` at ~10:55Z, before this code was in the clone.
- **Cause.** `runCommand` has `const now = Date.now();` (`scripts/next-task.mjs:2250`, number, used by `pickNextTask` and `statusBoard`) and passes it `{ claimant: who, only: args.task, now }` to `neverIdle` (`:2308`). `neverIdle` calls `standInFocus(claimant, now)` (`scripts/nextTaskStandIn.mjs:52`); `standInFocus(who, now = new Date())` calls `now.getTime()` (`:30`). A number throws.
- **Introduced by** `f58cdb3ab0` (PICKER-stand-in-rotation, 1 Jan 2027 09:23:21 UTC: "rotate the stand-in focus each UTC hour and tell a clean CEO review to land nothing").
- **Test gap.** `scripts/nextTaskNeverIdle.test.ts:93-108` calls `standInFocus` with `new Date(...)` only; `:115-119` pins the CLI's literal source text `{ claimant: who, only: args.task, now }` without running it.
- **Rule.** D-324/D-470: an error at the claim is a picker defect — reproduce with `node scripts/next-task.mjs --as "<name>"` and fix it the same day. D-515/D-085: no session waits; a held queue hands the CEO review.
- **Not covered** (1 Jan 2027, rows, decisions, open PR files and titles checked): no row, packet, decision or open pull request names this crash; `PICKER-stand-in-rotation` is done and its change is the cause.

## What to build (`owns`)

`scripts/nextTaskStandIn.mjs`, `scripts/nextTaskNeverIdle.test.ts`, this packet and its row file `docs/plans/rows/20270101000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001-PICKER-standin-focus-now.json`.

- **`scripts/nextTaskStandIn.mjs`** — in `standInFocus(who, now = new Date())` accept a `Date` or epoch milliseconds: `const ms = now instanceof Date ? now.getTime() : Number(now);` then `const hour = Math.floor((Number.isFinite(ms) ? ms : Date.now()) / 3_600_000);`. Keep the hash, the rotation order and the default unchanged. Do not change `neverIdle`'s signature or the number clock `pickNextTask`/`statusBoard` use; the `next-task.mjs:2308` call site may stay as `now` or pass `new Date(now)` — either way the numeric-clock pin must pass.
- **`scripts/nextTaskNeverIdle.test.ts`** (red first) — add a pin that `standInFocus(ME, NOW)` (epoch milliseconds, the picker CLI's clock) does not throw and equals `standInFocus(ME, new Date(NOW))`; it fails on current main with `TypeError: now.getTime is not a function`. Keep the existing Date, rotation and CLI-text pins green; if the call site text changes, update the `:115-119` pin in the same step.
- **This packet** and its row file.

**Not in scope:** `nextTaskCore.mjs`, `pickNextTask`, `pickGitOnly`, `statusBoard`, `neverIdle`'s signature, `STAND_IN_FOCUS` or its rotation, `--status`, `--report`, `--heartbeat`, or tests other than the pins added here. No change to priority, claims, landing, reports or any product behaviour.

## Red-first test (fails before the change)

`scripts/nextTaskNeverIdle.test.ts`: on origin/main `b210b26074`, `standInFocus("Hark · me1", Date.parse("2026-12-13T09:00:00Z"))` throws `TypeError: now.getTime is not a function` (and the end-to-end `--as` / `--claim` path does too); after the change the numeric and Date clocks agree.

## 10/10 precheck (D-437)

- **Any session, any time:** a named session whose pick reaches the stand-in path receives the CEO review with its focus and hold, never a crash.
- **Truth:** for a given session and UTC hour the focus is the same whether the clock is a Date or epoch milliseconds; the rotation is unchanged.
- **Empty, error, offline:** a non-Date, non-finite `now` falls back to `Date.now()` instead of throwing.

## Acceptance

- Red first: the numeric-clock pin fails on current main and passes after; the existing never-idle suite stays green.
- `node scripts/nextTaskNeverIdle.test.ts` (focused) and `pnpm check` pass; `node scripts/next-task.mjs --as "<name>"` with nothing else eligible prints `NEXT: CEO REVIEW (D-085)` with a focus and no stack trace.
- No product behaviour change.

## Sources

- Code on origin/main `b210b26074`: `scripts/next-task.mjs:2250,2306-2309`; `scripts/nextTaskStandIn.mjs:27-34,47-54`; `scripts/nextTaskNeverIdle.test.ts:93-119`.
- Commit: `f58cdb3ab0` (PICKER-stand-in-rotation, 1 Jan 2027 09:23:21 UTC).
- Decisions: D-085, D-515, D-324, D-470, D-509, D-200, D-153, D-437, D-434.

## Status

- PICKER-standin-focus-now: registered by CEO review (D-085, D-515 stand-in — the board's red, blocked and re-sync rows) — 1 Jan 2027.
- PICKER-standin-focus-now: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3890 — 2027-01-02 — branch agent/queue/picker-standin-focus-now
- PICKER-standin-focus-now: closed as already fixed — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 3890 — 2027-01-02 — PR #8004 (BUG-7998) merged `a1a1f103aa` at 2027-01-01T19:02:35Z, 52 minutes before this row's registration PR #8013 merged (`1df2aea7d1`, 19:54:33Z), and already carries every item in "What to build": `scripts/nextTaskStandIn.mjs` `epochMs(now)` accepts a Date or a finite epoch-ms number and falls back to `Date.now()`, and `scripts/nextTaskNeverIdle.test.ts` pins the numeric CLI clock (same-hour equality with a Date, next-hour rotation, and all 8 focuses over 8 UTC hours). Verified on `origin/main` `1df2aea7d1` merged with this branch: `npx vitest run scripts/nextTaskNeverIdle.test.ts` 15/15 passed; no source change is needed here. Row `status: done`, `syncedTo` unchanged (`D-999…9997`, the registering decision).

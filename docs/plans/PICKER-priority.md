# PICKER-priority: every open row gets P0, P1, P2 or P3 automatically, and agents pick by priority only (D-509)

**The owner, Dec 10 2026:** "i want all items to be automatically priotised as p0,p1,p2 priorities automatically and agents should always pick by priority only p0 then p1 then p2. etc ."

## Rules (computed by the picker on every run; nobody hand-sorts)

Each open row gets the highest level whose rule it meets:

- **P0: live breakage or a blocker on everyone.**
  - The red-main fix.
  - A row whose note carries `Fixes release:` or `Fixes incident:`.
  - A row whose title starts with `P0`.
  - A dependency of any P0 row.
- **P1: the owner's current direction.**
  - A row named in `Affects tasks:` by a decision dated within the last 14 days.
  - A release row whose build rows are all done.
  - A dependency of any P1 row.
- **P2: other base and v1 work.** Every open row not in P0, P1 or P3.
- **P3: later work.**
  - Rows listed under v1.1 or v2 in `docs/plans/ROADMAP-versions.md`.
  - `D-048-K-*` retirement rows.
  - Rows at `architect` or `owner` status.

**Override.** A row may carry `"priority": "P0"` (or P1 to P3) only together with `"priorityBy": "D-nnn"`, naming the decision that set it. The validator refuses an override without a decision. An override can raise a row, never lower a P0 computed from live breakage.

## Picking

1. Hand out the highest priority with eligible work first: P0, then P1, P2, P3.
2. Within one priority, keep today's order of work kinds: your own unfinished work, then pending stages (review, findings fix, make-green, land, takeover), then new builds.
3. Within each kind, keep `assignments.json` order (first in, first out).
4. A lower priority is handed out only when nothing at a higher priority is eligible: every row there is claimed, waiting on a dependency, out of sync or blocked. With D-315/D-399 build-ahead, a held P0 row's build-ahead counts as P0.
5. This replaces the D-426 version order and the October 31 FIFO-only rule as the pick order. FIFO stays the order within one priority.

## Board

`--status` shows `P0`/`P1`/`P2`/`P3` and the rule that set it on every open row, with a count per level at the top. `--claim` prints the level and rule of the task it hands out.

## Proof

- Unit tests for each rule, override validation, dependency inheritance and the hand-out order across levels.
- One test where a P2 row sits above a P0 row in the array and the P0 is still handed out first.
- `node scripts/next-task.mjs --status` output in the PR.
- Required CI.

## Status

- `PICKER-priority`: in progress — Claude Code · 21dd — 2026-12-10 — branch agent/queue/picker-priority

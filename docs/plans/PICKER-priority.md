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

## As built (Dec 10 2026)

`scripts/nextTaskPriority.mjs` computes the levels and `pickNextTask` in `scripts/nextTaskCore.mjs` hands work out by them. The points the rules above leave open are settled this way:

- **Open** means the board does not count the row as done. A merged pull request counts before the row's status says so, so a `todo` row that has landed gets no level and no longer raises its dependencies.
- **Within the last 14 days** counts whole UTC days: a decision dated 14 days ago counts and one dated 15 days ago does not. The register carries the owner's local date, which runs ahead of UTC, so tomorrow's date counts too; a date further ahead names nothing. A month-only date counts from the first of the month. When several decisions in the window name a row, the board shows the newest.
- **A release row** is one whose id ends in `-release` or `.release`, or whose title starts with "Release " or "Turn on ". Its build rows are the rows it depends on; a release row that depends on nothing counts as built.
- **Later rows** are read from the first cell of the `## v1.1` and `## v2` tables of `docs/plans/ROADMAP-versions.md`, at the same commit as the task list: chains (`A → B`), alternatives (`A / B`), lists and prefixes (`GROUP-*`). Text in brackets is a remark, never a row. A missing file names no row.
- **A dependency** takes the level of the P0 or P1 row that needs it, through every open link. A row is only ever raised.
- **An override** (`priority` with `priorityBy`) sets the row's level, up or down, except that a computed P0 stays P0, a P0 row's dependency included. A P1 row does not pull up a dependency that carries an override. The validator refuses `priority` without `priorityBy`, a level other than P0 to P3, and a `priorityBy` that is not an entry in the register.
- **Bug-issue rows** (`BUG-<n>`) get a level by the same rules. None of the rules names them, so they are P2 unless their title starts with "P0".

### Hand-out order

1. Rows are judged in hand-out order: P0 first, list order inside a level. A red or blocked row therefore holds only rows ranked below it (D-109); a red P2 row no longer holds a P0 row in its lane.
2. Each level in turn is asked for its ready work. Inside a level the order of work kinds is unchanged.
3. Work ahead of a hold (D-315, D-399, D-407) comes after every level's ready work, level by level. A held P0 row's build-ahead counts as P0.
4. A session handed a higher level while it holds unfinished lower-level work is told so ("You also hold ..."). That work stays its own for 2 hours (D-085) and comes back when nothing above it is eligible.
5. A session whose own landing waits for the landing slot still gets that wait, not lower-level work.
6. `--task <id>` hands only the named row, as before, and prints its level. It does not refuse a lower level while a higher one has work.
7. Auto-land (D-371) takes green pull requests in level order.

### Rows waiting for a packet

A row at `architect` is P3. Writing its packet, continuing it and landing its packet pull request now come after every ready P0, P1 and P2 row, unless a decision of the last 14 days names the row or a P0 or P1 row needs it. Ten older tests pinned the earlier order and were updated; each still checks what it did.

## Evidence

- **Tests first.** `scripts/nextTaskPriority.test.ts` failed with `Cannot find module './nextTaskPriority.mjs'`, then 18 of its 39 tests failed against the unchanged picker, for example `expected { kind: 'takeover', id: 'HALF' } to deeply equal { kind: 'build', id: 'BROKEN' }`. A 40th pins the landing-slot wait. All 40 pass now, among them a P2 row above a P0 row in the array and one run of the CLI in a temporary clone.
- **Suite.** `pnpm vitest run scripts/`: 137 files, 3,231 tests, all passing.
- **Live queue, read-only, Dec 10 2026.**
  - Before (the picker on main `839b69bc`, 19:40 UTC): a new session was handed `TAKE OVER ALERTS-migration` while `P0-referrer-prefs-prompt` and `AUDIT-domain-family-routing` had no holder.
  - With this change (20:10 UTC): `--status` reads `Priority (D-509): P0 4 · P1 180 · P2 28 · P3 3 open.` All four P0 rows had a holder by then, so both pickers handed the same P1 pending stage, and the pick now prints `Priority P1 (needed by P1 PREP-ui-release)`.
  - Side by side (20:40 UTC, preview only): with one unclaimed row titled "P0: ..." added at the very end of the list through `NEXT_TASK_LIST_REF`, the picker on main handed `MAKE GREEN PREP-contracts-backend` and this branch handed the P0 row.
  - On the real queue at landing (21:27 UTC, preview only): `P0-catalog-field-clamp`, the fix that keeps release light 6 red, had no holder. The picker on main handed a new session `TAKE OVER EXTENSION-mv3-package`. This branch handed `BUILD P0-catalog-field-clamp` with `Priority P0 (title starts with "P0").` under it.
- **What the counts say.** P0 is sharp: 4 rows, all live breakage. P1 holds 180 of the 215 open rows: 138 named by a decision of the last 14 days (101 decisions fall in that window), 41 needed by one of those and 1 release with its builds done. P1 against P2 therefore orders little today, and inside P1 the order is the list order. D-509 foresaw this ("the 14-day decision rule can crowd P1") and left it to the next decision review. This row changes no rule.
- **Measured for that review**, on the 273 rows whose status was not `done` (the board counts fewer, because a merged row still marked `todo` is done there):
  - A shorter window barely moves P1: 14 days 237, 7 days 219, 3 days 198, 1 day 193.
  - A few sweeping decisions fill it: D-497 names 45 open rows, D-475 27, D-481 20, D-501 20, D-490 17 and D-422 16.
  - Counting only decisions that name at most 5 rows gives P0 8, P1 112, P2 115, P3 38; at most 3 rows gives P1 71, P2 147, P3 47.
- **A row meant as P0 must say so.** `BILLING-checkout-host`, the checkout fix behind D-502, computes as P2: its title does not start with "P0" and no decision names it.

## Status

- `PICKER-priority`: done — Claude Code · 21dd — 2026-12-10 — branch `agent/queue/picker-priority`: levels computed on every run (`scripts/nextTaskPriority.mjs`), level-first hand-out in `pickNextTask`, the level and its rule on `--status`, the short board and every pick, `priority`/`priorityBy` validated, auto-land in level order. 40 tests in `scripts/nextTaskPriority.test.ts`; 3,231 under `scripts/` pass. No D-509 rule is changed. Landed on the owner's say-so ("land now", Dec 10 2026, to this session) while live release light 6 was still red (D-212): the change is picker scripts and docs, and no deploy workflow's path filter matches it.

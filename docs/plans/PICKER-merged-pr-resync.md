# PICKER-merged-pr-resync

**Task:** PICKER-merged-pr-resync (Tier 2, P1; D-986)
**Lane / branch:** picker-merged-pr-resync / agent/queue/picker-merged-pr-resync
**Packet:** docs/plans/PICKER-merged-pr-resync.md
**Checked:** 2026-12-21 (main `9bf2822d1`)
**Depends on:** PICKER-bug-fix-lookup (D-926), PICKER-landed-report-resync (D-972)

## Why

`SEARCH-api-paging` is still `status: "todo"` on main although its own branch's PR #3638
(`agent/queue/search-api-paging`) merged on 2026-12-19T14:10:00Z. The row's
`syncedTo` is D-748, its packet `docs/plans/SEARCH-api-paging.md` still owes its live
MCP and llms checks, and there is no landed report for it. The picker therefore still
offers the row as a build.

The two nearby repairs do not cover this case:

- D-926 (`PICKER-bug-fix-lookup`) looks the issue's own branch pull request up by head,
  but only for bug-issue rounds. Its packet is in progress by Claude Code · 8972.
- D-972 (`PICKER-landed-report-resync`, PR #4202 open) adds a re-sync pick for a
  latest-landed/todo row. It only sees a landed report; `SEARCH-api-paging` has none.

The D-986 bug/incident audit found every current open bug and incident covered, including
#3396, whose original "no way to see the rest" is fixed by merged #3398, #3469 and #3638.
The remaining dispatch defect is that the row's own merged branch PR is not consulted,
so a session can be handed already-merged work. This is a task-row extension of D-972,
using D-926's exact-branch lookup, not a duplicate of either.

## Ruling and what to build

Register Tier 2 row `PICKER-merged-pr-resync` (D-986) after both dependencies land.
Use D-926's exact-branch PR lookup for an open task row's `branch`, and D-972's
re-sync carrier for the pick.

When the picker would hand an open task row and that row's own branch PR has merged,
while the row is not done and there is no latest landed report (D-972's case), hand a
verification re-sync (never a build). The verification re-sync:

- checks the row's remaining live acceptance and records what passed and what did not;
- sets the row `done` only when that acceptance is verified;
- otherwise leaves the row open with the remaining leg recorded, and does not mark it
  done from the merged PR alone;
- fails closed on an unreadable lookup and keeps today's state;
- does not change bug-issue rounds, D-972's landed-report re-sync, or any product code.

The live case to prove is `SEARCH-api-paging`: branch `agent/queue/search-api-paging`,
PR #3638 merged, row `todo`, no landed report. The packet must first measure the
remaining acceptance (MCP `search_referrals` offset/total/nextOffset and the
`client/public/llms.txt` paging text) before any row update.

## Acceptance

- A task row whose own `branch` has a merged PR, is not done, and has no latest landed
  report is handed as a verification re-sync, not a build.
- A merged branch PR alone never sets the row `done`; the live acceptance is recorded.
- The `SEARCH-api-paging` case is covered by a red-first test in `scripts/nextTask.test.ts`.
- An unreadable lookup preserves today's state and does not invent a re-sync.
- Bug-issue behavior and D-972's landed-report re-sync are unchanged.
- `PICKER-bug-fix-lookup` and `PICKER-landed-report-resync` are done before this row is
  picked; when they land, merge current main and keep both.
- `pnpm check`, `node scripts/taskRows.mjs --check`, `validateAssignments` and the
  `scripts/` suites pass; no runtime, API, schema, migration, switch, environment key,
  dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Status

- PICKER-merged-pr-resync: in progress — DeepSeek V4.1 Flash · a9d5 — 2026-12-21 — branch agent/queue/picker-merged-pr-resync (ahead of dependencies PICKER-bug-fix-lookup and PICKER-landed-report-resync; draft only, never landed from here). Built on current main: `scripts/nextTaskCore.mjs` reads a non-bug task row's own-branch pull request fact (`prFacts.ownBranchPull`) as `mergedPrGap: "merged-pr-not-done"` when merged with the row not done and no latest landed report, hands a `resync` pick with `mergedBranchPr` (architect lock, verification re-sync, never a build), keeps it in the queue ordering and shows `verify (merged PR)` on the board; `scripts/nextTaskText.mjs` adds the verification re-sync steps (check remaining live acceptance, set done only when verified, otherwise leave the row open); `scripts/next-task.mjs` adds `augmentTaskBranchPulls` using the D-926 exact-branch PR lookup for todo task rows (open PR / known merged skipped, unreadable lookup recorded and ignored).
- Evidence: red-first tests in `scripts/nextTask.test.ts` (`D-986`): the real `SEARCH-api-paging` row with PR #3638 merged is handed `resync` with `mergedBranchPr` not `build`; a merged PR with live acceptance still open stays a verification re-sync and its steps never mark done from the PR alone; unreadable lookup keeps today's state; bug-issue rows unchanged; ahead-of-dependencies verification re-sync. 3 of 5 failed before the change and all 5 pass after; all 54 `scripts/nextTask*.test.ts` suites 888 passed / 1 skipped; `pnpm check` and `node scripts/taskRows.mjs --check` pass. Remaining after dependencies land: merge current main (PICKER-bug-fix-lookup and PICKER-landed-report-resync, D-926/D-972), reconcile the resync carrier and mark this row done only when the picker picks it in normal order.

# PICKER-claim-report-tolerance: claims are not starved by other tasks' reports

| Field | Value |
|---|---|
| Task / tier | `PICKER-claim-report-tolerance` / Tier 2 |
| Lane / branch | `picker-claim-report-tolerance` / `agent/queue/picker-claim-report-tolerance` |
| Packet | `docs/plans/PICKER-claim-report-tolerance.md` |
| Checked | main `782f40d68`, D-470 (D-324, D-372) |
| Depends on | none |

## Why

D-470 (owner, Dec 5 2026: "let agents pick taks dont make them wait . have no limits in giving agents their tasks")
and D-324 (zero dead ends) require `build` to work at the claim. On 22 Dec 2026 between 21:59Z and 22:45Z,
`node scripts/next-task.mjs --claim "DeepSeek V4.1 Flash 1214"` failed three snapshot rereads in a row with
`next-task: STOP: authoritative refs kept changing` on the shared clone, and a fresh full clone of the same
main (`782f40d68`, 1 worktree) failed three more attempts the same way (exit 2). The last claim or heartbeat
marker pushed to any `agent/*` ref on origin was about 99 minutes old at 22:45Z: no session on the clone could
claim a task.

Root cause, measured:

- `requireCurrentRefs` (`scripts/next-task.mjs:580-603`) compares every scoped input exactly, and the shared
  `agent/reports/log` ref is in every scoped write (`writeScopeOf`, `:532-543`). A report lands on that log
  roughly every 1-5 minutes (timestamps 22:44Z: 135 s, 437 s, 497 s, 793 s, 991 s before the read), while a
  claim's reads take 1.5-2 minutes on a clean clone and `localState()` measured **190,355 ms** on the shared
  clone (295 worktrees) against 735 ms in the fresh clone. Every other task's report appended during that
  window throws `RefSnapshotChanged` and all three rereads end in STOP.
- D-372 / `PICKER-report-append-snapshot` already fixed exactly this for the report command only:
  `reportParentFor` (`:1419-1445`) refreshes an existing report log and adopts a fast-forward of empty,
  recognized Report commits for other task ids before its final guard. Every other scoped write (claim,
  heartbeat, review/fix claim, claim marker) still fails on the same benign append.

## What to build (`owns`)

- **`scripts/next-task.mjs`**: add `adoptUnrelatedReportAppends(scope)` and call it in `requireCurrentRefs`
  when the only moved scoped ref is `agent/reports/log`: fetch the log, require the range from the snapshot to
  be append-only (fast-forward, no merges), every new commit changes no file, and every subject parses as a
  recognized Report marker with a non-empty `who` and a task id **outside** `scope.taskIds`; then adopt the
  new sha and continue the unchanged final guard (tracking refs, main-by-content). Creation, same-task,
  unknown/non-report, file-changing, merge, rewritten, deleted or unreadable history still throws
  `RefSnapshotChanged` exactly as before. Unscoped writes and the existing report path are unchanged.
- **`scripts/nextTaskAuthoritativeRefs.test.ts`**: red-first real-CLI cases: a claim proceeds while another
  task's reports keep arriving; a same-task report still stops the claim; a non-report commit on the report
  log still stops it.
- **This packet**, **`docs/plans/tasks/1364-PICKER-claim-report-tolerance.json`**,
  **`docs/plans/assignments.json`**, and the `D-PENDING` decision row in **`docs/DECISIONS.md`**.

No other files are owned. No product, route, API, schema, migration, switch, environment key, dependency,
price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any agent on any clone** can claim while other tasks are reporting; a same-task report still forces the
  fresh reread that eligibility needs.
- **Failure stays honest:** malformed, non-report, file-changing, merge, rewritten or unreadable report-log
  history stops the write with no marker pushed; the existing bounded three-reread STOP stays.
- **No new risk:** the write's own refs, the landing slot, fix-main locks, main-by-content and the non-force
  first-push-wins rule are unchanged; no new CLI flag, transport, retry loop or exception.

## Acceptance

- New cases fail before the fix (observed exit 2) and pass after; all cases in
  `scripts/nextTaskAuthoritativeRefs.test.ts` pass (33); `pnpm check` passes; required CI green on the exact
  head (D-082).
- Real claim on current main succeeds while the report log moves; evidence recorded in this packet and the
  session report.

## Sources

- `scripts/next-task.mjs:532-603` (`writeScopeOf`, `requireCurrentRefs`), `:1419-1445` (`reportParentFor`);
  `scripts/nextTaskAuthoritativeRefs.test.ts`; `docs/plans/PICKER-snapshot-scope.md`,
  `docs/plans/PICKER-report-append-snapshot.md` (D-372, D-372/PICKER-report-append-snapshot).
- D-470, D-324, D-372, D-085, D-200, D-202.

## Status

- PICKER-claim-report-tolerance: review — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch
  agent/queue/picker-claim-report-tolerance — red-first: the new "claims while another task's reports keep
  arriving" case exited 2 on main `782f40d68` and passes with `adoptUnrelatedReportAppends` in
  `requireCurrentRefs`; the same-task and non-report control cases still stop (2), full
  `scripts/nextTaskAuthoritativeRefs.test.ts` 33/33.

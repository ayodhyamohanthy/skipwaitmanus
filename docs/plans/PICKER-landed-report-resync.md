# PICKER-landed-report-resync: bug-issue tasks with a landed report stay stale forever, and a latest-landed todo row has no re-sync path

| Field | Value |
|---|---|
| Task / tier | `PICKER-landed-report-resync` / Tier 2 |
| Lane / branch | `picker-landed-report-resync` / `agent/queue/picker-landed-report-resync` |
| Packet | `docs/plans/PICKER-landed-report-resync.md` |
| Checked | main `d9d5eb90d`, D-972 |
| Depends on | none |

## Why

D-942 (`BOARD-landed-report-status`, PR #4122 merged `d9d5eb90d`, 21 Dec 2026) made the latest
`agent/reports/log` report and the assignment row agree in `scripts/nextTaskCore.mjs`. `buildView`
computes the gap:

```js
const newestReport = (byTask.get(id) ?? [])[0] ?? null;
const reportedLanded = newestReport?.status === "landed";
const reportGap = reportedLanded && task.status !== "done"
  ? "landed-report-not-done"
  : task.status === "done" && newestReport && !reportedLanded
  ? "done-row-without-landed-report"
  : null;
```

(`scripts/nextTaskCore.mjs:1240-1246`) and `statusBoard` maps a row with
`reportGap === "landed-report-not-done"` to `state = "stale (landed report)"` (`:2037-2038`). Two
defects follow.

### 1. Bug-issue tasks can never leave the stale state

Bug-issue tasks are synthesized by `bugIssueTask` and `bugIssueTaskFromBranch` with
`status: "todo"` hardcoded (`scripts/nextTaskCore.mjs:229, 251`) and have no
`docs/plans/assignments.json` row to mark `done`. When a bug issue's fix merges and its builder
reports `landed`, `reportedLanded` is true and `task.status !== "done"` is always true, so the
guard sets `reportGap: "landed-report-not-done"` and `statusBoard` shows
`stale (landed report)` forever even though `done` is true through `reportedLanded` and the merged
fix.

Concrete: `BUG-3632` — issue #3632 (`OPEN`, labels `bug`, `automated`, opened `2026-12-19T12:26:39Z`)
— fix PR #3643 merged `c0ab02432` at `2026-12-19T16:33:54Z`; latest report `d2cb694e2`
(`Report BUG-3632: landed — new-provider-19/deepseekv4.1-flash-1214 · 11ea`). On main
`d9d5eb90d`, `node scripts/next-task.mjs --status` prints `7. BUG-3632 — Live QA: network-public
/explore/wipro — Required network check did not run · CTO · Tier 2 · in progress · stale (landed
report)` and counts it in `Report/row mismatches: 4 latest-landed row(s) not done`. Before PR #4122
the board showed it `done · done`.

### 2. A latest-landed row still marked todo is shown stale but never handed for a re-sync

`done` is true for `reportedLanded` (`scripts/nextTaskCore.mjs:1273`), so `open` is false (`:1275`)
and every build/hand-off path skips the row; `outOfSyncOf` only checks decision stamps
(`syncedTo`), not report/row status. D-942's packet says such a row is "shown as stale and withheld
from the open-build hand-off (or re-synced)", but no picker path hands the re-sync. On main
`d9d5eb90d` the new `--status` line reads `Report/row mismatches: 4 latest-landed row(s) not done;
27 done row(s) whose latest report is not landed`, and three ordinary rows that landed after the
D-942 snapshot sit stale with no holder:

| Row | Merged PR | Landed report | Row |
|---|---|---|---|
| `REFER-setup-gate` | #4125 `baea85aeb` (`2026-12-20T21:13:42Z`) | `4d3d24312` | `todo`, `syncedTo` D-936 |
| `PERF-phone-budget-2500` | #4126 `5e753cf7c` (`2026-12-20T21:50:53Z`) | `3d05b3d45` | `todo`, `syncedTo` D-941 |
| `REFER-door-entries` | #4131 `0e26cfb76` (`2026-12-20T21:54:53Z`) | `ae9aba232` | `todo`, `syncedTo` D-948 |

All three PRs are ancestors of `d9d5eb90d`. The bug-issue defect is permanent until fixed (there is
no row to edit); the three ordinary rows are one status edit each, but nothing hands that edit to a
session, so the mismatch count can only grow.

No open row, packet or pull request covers either defect (board, open PRs and register checked
21 Dec 2026 on main `d9d5eb90d`). The 27 done rows whose latest report is not `landed` are a
separate D-942 hand-off: each needs its own holder's `landed` report and is not changed here.

## Ruling

Register Tier 2 row `PICKER-landed-report-resync` (lane `picker-landed-report-resync`, branch
`agent/queue/picker-landed-report-resync`, packet `docs/plans/PICKER-landed-report-resync.md`,
`syncedTo: D-972`, `dependsOn: []`): exempt bug-issue tasks from the landed-report-not-done gap,
give a non-bug latest-landed/todo row a re-sync hand-off instead of leaving it stale with no
holder, reconcile the three stuck rows to `done`, and cover both with red-first tests.

No live product code, switch, environment key, schema, migration, price, money, login, identity,
privacy, legal or ranking-order change. The live release hold D-520(5) remains; this is internal
picker and registry truth.

## What to build

1. **Bug-issue exemption.** In `scripts/nextTaskCore.mjs` `buildView`, make an `isBugIssueTask(task)`
   task never produce `landed-report-not-done`: a bug task whose latest report is `landed` shows
   `state: "done"`, `reportGap: null`, and drops out of the
   `Report/row mismatches: N latest-landed row(s) not done` list. Keep the
   `done-row-without-landed-report` audit flag unchanged for assignment rows (`BUG-3632` shows
   `done`, never `stale (landed report)`).
2. **Re-sync hand-off for non-bug rows.** For a non-bug assignment row where `reportedLanded &&
   task.status !== "done"`, let the picker hand it as a `resync`-style pick (same ordering lane as a
   D-202 out-of-sync row, holding no build lane) whose instruction is to set that row's `status` to
   `"done"` in `docs/plans/assignments.json`, preserving `syncedTo`, `owns`, `note` and every other
   field, and to emit `--report landed` with the PR/main reference if the row's builder can. It must
   still never be handed as build, takeover, review, fix or land, and the board state may keep the
   `stale (landed report)` wording or name the landed-report re-sync in the pick text.
3. **Reconcile the three stuck rows** in the landing PR: set `REFER-setup-gate`,
   `PERF-phone-budget-2500` and `REFER-door-entries` to `status: "done"` using the merged PRs and
   landed reports in the table above. Do not change any other row's status and do not rewrite the
   report stream.
4. **Red-first tests** in `scripts/nextTask.test.ts`: (a) a landed bug-issue task
   (`bugIssue: true`, `issueNumber: 3632`) is `done` with `reportGap: null` and is not counted as a
   latest-landed mismatch; (b) a non-bug todo row with a latest `landed` report is still withheld
   from build and is handed as a re-sync instead of sitting with no pick; (c) the D-942 cases stay
   covered — latest-landed/done clean, latest-review/todo open, done-without-landed flagged, old
   done row with no report clean — with the D-942 stale test updated only where the new re-sync
   hand-off now produces a pick for the row (its never-a-build guarantee stays). Run
   `pnpm vitest run scripts/nextTask.test.ts scripts/nextTaskNeverIdle.test.ts
   scripts/registerShape.test.ts scripts/taskRows.test.ts scripts/queueJsonCanonical.test.ts`
   (plus any `nextTask*` picker suites), `node scripts/queueJsonCanonical.mjs --check`,
   `node scripts/taskRows.mjs --check`, and the `validateAssignments` inline check printing `[]`.
5. **Own-row landing.** Set this row's own row to `status: "done"` in the landing PR and emit
   `--report landed` (D-942's own-row rule). Update this packet's Status line and its task file.

## Acceptance

- `BUG-3632` shows `done` (no `stale (landed report)`, not listed in `Report/row mismatches`).
- A non-bug row with a latest `landed` report and row status other than `done` is handed as a
  re-sync pick (never as a build) instead of resting stale with no holder.
- `REFER-setup-gate`, `PERF-phone-budget-2500` and `REFER-door-entries` are `status: "done"` with
  their merged PRs and landed reports preserved; no other row status changes.
- After the fix and reconciliation, `--status` prints `0 latest-landed row(s) not done`; the
  27 done rows without a landed report stay flagged.
- The new tests fail before the change; every D-942 picker case remains covered and passes, along
  with the other `scripts/` tests, canonical and assignment validation listed above.
- This row's own row is `done` in its landing PR and the PR carries `--report landed`.
- No product, live, switch, schema, migration, price, money, login, identity, privacy, legal or
  ranking-order change; the D-520(5) hold is untouched.

## Status

Registered by CEO review (D-972, 21 Dec 2026) on main `d9d5eb90d`; status `todo`, not built.
- PICKER-landed-report-resync: in progress — Kimi k3.1 pro · 4000 — 2026-12-21 — branch agent/queue/picker-landed-report-resync — takeover: bug-issue exemption, landed-report re-sync pick, reconcile the three rows, red-first tests.
- PICKER-landed-report-resync: done — Kimi k3.1 pro · 4000 — 2026-12-21 — branch agent/queue/picker-landed-report-resync — [PR #4202](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4202): bug-issue tasks are done through a landed report with reportGap null (BUG-3632 shows done · done), a non-bug latest-landed row that is not done is handed as a re-sync pick that sets the row done and never a build, and REFER-setup-gate, PERF-phone-budget-2500 and REFER-door-entries are reconciled to done; 7/7 D-942 tests and 57 picker suites / 918 tests pass, pnpm check, token audit, migration lint, deploy triggers, canonical, taskRows, validateAssignments [] and build pass; full vitest 28,582 pass with the 3 known environment-only script failures and 1 isolated-pass server flake.

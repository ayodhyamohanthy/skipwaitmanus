# PICKER-landed-report-build-check: a landed report for a docs-only registration or packet PR is not the row's build landing

| Field | Value |
|---|---|
| Task / tier | `PICKER-landed-report-build-check` / Tier 2 |
| Lane / branch | `picker-landed-report-build-check` / `agent/queue/picker-landed-report-build-check` |
| Packet | `docs/plans/PICKER-landed-report-build-check.md` |
| Checked | main `935c38b34`, D-PENDING (CEO review, 22 Dec 2026) |
| Depends on | none |

## Why

The picker's D-942 landed-report resync treats a row's latest `landed` report as proof the
row's build landed: `buildView` sets `reportGap: "landed-report-not-done"` whenever the newest
report is `landed` and the row is not `done` (`scripts/nextTaskCore.mjs:1269-1274`), and
`actionFor` hands `landedResync` (`:1515`), whose steps tell the session to set the row `done`
(`scripts/nextTaskText.mjs:285-289`).

But sessions emit `--report landed` when they land a row's **registration or packet PR**
(docs-only: `docs/DECISIONS.md`, the packet, `docs/plans/assignments.json`, the task row), not
only when they land the build. A row whose build has never landed therefore gets a
`RESYNC: mark done` pick, and sessions mark it done.

Measured on main `935c38b34` and the reports log, 22 Dec 2026:

| Row | Latest `landed` report names | Build on main? | Result |
|---|---|---|---|
| `REFER-queue-pass-sheet-radiogroup` | PR #4373 (`d5f61f383`), docs-only D-1023 registration | No: `client/src/pages/MyCompanyInbox.tsx:640` still `<ul role="radiogroup">` | Resync PR #4422 merged 01:12 IST, row `done`; blocked report `afe94fa50` |
| `REFER-pass-reason-stale-pick` | PR #4369 (`f53f70e31`), docs-only D-1021 registration | No: `client/src/components/goal/GoalPassReasons.tsx:27,38,65` never resets `picked` on close/reopen | Resync PR #4420 merged 01:01 IST, row `done`; blocked report `8a1b9abe2` |
| `SEARCH-see-all-same-list` | PR #4398 (`b9f90cf70`), architect packet PR | No: build PR #4443 open, not merged | PR #4413 closed as invalid; PR #4417 merged 00:20 IST, row `done` |
| `REFER-queue-phone-decision` | PR #4389 (`8aa1664f0`), docs-only D-1027 registration | No: `client/src/components/goal/GoalDetailPane.tsx:44-45` renders children before dock; `MyCompanyInbox.tsx:524` passes the decision block as `dock` | Blocked report `6e0279fde`; row stays `todo` |

The landed report's own note names the merged PR (for example "PR #4373 merged as
`d5f61f383`"), and the picker already reads each todo row's own branch pull request
(`augmentTaskBranchPulls`, D-986, `scripts/next-task.mjs`). A row whose own branch PR is not
merged and whose landed report names a docs-only PR has not landed its build.

## Ruling and what to build

Register Tier 2 row `PICKER-landed-report-build-check` (D-PENDING, CEO review, 22 Dec 2026):

- **`scripts/nextTaskCore.mjs`**: the D-942 `landed-report-not-done` gap and `landedResync`
  must require the row's build to have landed: the row's own branch PR merged (the D-986
  `ownBranchPull` fact) or the landed report's PR changed the row's owned code paths (not only
  `docs/plans/assignments.json`, the packet, `docs/DECISIONS.md` and the task row). A landed
  report whose merged PR is docs-only is a registration/packet landing, not the build: the row
  is not `done`, the board does not show `stale (landed report)`, and the picker hands the
  build (`build`), never a `resync` that marks the row done.
- **`scripts/nextTaskText.mjs`**: `landedReportResyncSteps` refuses to set `done` when the
  build is not on main: read the row's own branch PR and the landed report's PR; when the
  build has not landed, leave the row `todo` and record the remaining build in the packet
  Status.
- **`scripts/next-task.mjs`**: extend the D-986 own-branch lookup to the rows whose latest
  report is `landed` (not only `todo` rows), so the core has the fact; an unreadable lookup
  fails closed and keeps today's state.
- **`scripts/nextTask.test.ts`** (red first):
  - `REFER-queue-pass-sheet-radiogroup` case: latest landed report names a docs-only
    registration PR and the row's branch PR is not merged → pick is `build`, not `resync`;
    board state is `todo`, not `stale (landed report)`.
  - `REFER-pass-reason-stale-pick` case: same.
  - `SEARCH-see-all-same-list` case: landed report names the packet PR, build PR open → not
    done, build handed.
  - A real build landing (`REFER-verify-gate-copy`, PR #4401 merged on its own branch) →
    `landedResync` marks the row done as today.
  - An unreadable own-branch lookup keeps today's state and invents no resync.
- Keep bug-issue rows and D-972's landed-report resync for genuine build landings unchanged.
- No product, API, schema, migration, route, switch, environment key, dependency, price,
  money, login, identity, privacy, legal-text or ranking-order change.

## Acceptance

- Red-first tests in `scripts/nextTask.test.ts` fail before the change and pass after; the
  `scripts/nextTask*.test.ts` suites, `pnpm check`, `node scripts/taskRows.mjs --check` and
  `validateAssignments` pass.
- A row whose latest `landed` report names a docs-only registration or packet PR is handed as
  a build, never as a `RESYNC` that marks it done; a row whose build PR merged is still
  re-synced to `done` as D-942 requires.
- The wrongly-done rows were reopened by other CEO review PRs (`REFER-queue-pass-sheet-radiogroup`
  by PR #4450, `REFER-pass-reason-stale-pick` by PR #4464) and `SEARCH-see-all-same-list`'s build
  PR #4443 merged 22 Dec 2026; this fix keeps the picker from repeating the mislabel.

## Sources

- Reports log: `927ddc328` (REFER-queue-pass-sheet-radiogroup landed), `404f12627`
  (REFER-pass-reason-stale-pick landed), `3d6ce7fa9` (SEARCH-see-all-same-list landed),
  `013f84efc` (REFER-queue-phone-decision landed), `afe94fa50`, `8a1b9abe2`, `6e0279fde`
  (blocked reports).
- Code read 22 Dec 2026 (main `935c38b34`): `scripts/nextTaskCore.mjs:1269-1274,1435-1436,1515`;
  `scripts/nextTaskText.mjs:285-289`; `scripts/next-task.mjs` `augmentTaskBranchPulls`;
  `client/src/pages/MyCompanyInbox.tsx:524,640`;
  `client/src/components/goal/GoalDetailPane.tsx:44-45`;
  `client/src/components/goal/GoalPassReasons.tsx:27,38,65`.
- PRs: #4373, #4369, #4398, #4389 (docs-only); #4422, #4420, #4417 (resyncs); #4443 (build
  PR open); #4401 (real build landing).
- D-942, D-972, D-986, D-1021, D-1023, D-1027, D-1029, D-1037, D-200, D-085.

## Status

- PICKER-landed-report-build-check: todo — registered by CEO review (D-PENDING), 2026-12-22.

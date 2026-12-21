# BOARD-reopen-unbuilt-done: reopen the rows marked done from a docs-only landed report while their builds are not on main

| Field | Value |
|---|---|
| Task / tier | `BOARD-reopen-unbuilt-done` / Tier 2 |
| Lane / branch | `board-reopen-unbuilt-done` / `agent/queue/board-reopen-unbuilt-done` |
| Packet | `docs/plans/BOARD-reopen-unbuilt-done.md` |
| Checked | main `2f9ee5dc4`, D-PENDING (CEO review, 22 Dec 2026) |
| Depends on | `PICKER-landed-report-build-check` |

## Why

The D-942 landed-report resync marked rows `done` from a latest `landed` report that named a
docs-only registration or packet PR, not the row's build (see
`docs/plans/PICKER-landed-report-build-check.md`). `REFER-queue-pass-sheet-radiogroup` was
reopened to `todo` by PR #4450 (D-PENDING, merged 22 Dec 2026). Two rows remain `done` on
main `2f9ee5dc4`:

| Row | Status on main | Build on main? | Evidence |
|---|---|---|---|
| `REFER-pass-reason-stale-pick` | `done` (resync PR #4420) | No | `client/src/components/goal/GoalPassReasons.tsx:27,38,65` never resets `picked` on close/reopen; blocked report `8a1b9abe2` |
| `SEARCH-see-all-same-list` | `done` (resync PR #4417) | No | build PR #4443 open, not merged |

While they read `done`, the picker skips them and the builds are never handed.

## Ruling and what to build

Register Tier 2 row `BOARD-reopen-unbuilt-done` (D-PENDING, CEO review, 22 Dec 2026) after
`PICKER-landed-report-build-check` lands:

- In `docs/plans/assignments.json`, set `REFER-pass-reason-stale-pick` and
  `SEARCH-see-all-same-list` back to `"status": "todo"`, preserving each row's `syncedTo`,
  `owns`, `note` and every other field; change no other row. Add one line to each packet's
  Status section recording the reopen and the evidence above.
- For `REFER-pass-reason-stale-pick`, whose standing report is `landed` (`5147edc97`), the
  picker fix must be live first so the row is handed as a build, not as another resync.
- Land the docs change through a pull request with every check green (D-082).
- No product, API, schema, migration, route, switch, environment key, dependency, price,
  money, login, identity, privacy, legal-text or ranking-order change.

## Acceptance

- The two rows read `"status": "todo"` on main with their `syncedTo`, `owns` and `note`
  preserved; `node scripts/taskRows.mjs --check` and `validateAssignments` pass.
- The picker hands the builds (not a resync that marks them done) once
  `PICKER-landed-report-build-check` is live; `SEARCH-see-all-same-list` hands the land or
  continue for open PR #4443.
- No other row's status changes.

## Sources

- Reports log: `404f12627`, `3d6ce7fa9`, `8a1b9abe2`, `5147edc97`.
- Code read 22 Dec 2026 (main `2f9ee5dc4`): `client/src/components/goal/GoalPassReasons.tsx:27,38,65`;
  PRs #4420, #4417, #4443, #4450.
- D-942, D-972, D-1021, D-1029, D-200, D-309, D-085.

## Status

- BOARD-reopen-unbuilt-done: todo — registered by CEO review (D-PENDING), 2026-12-22.

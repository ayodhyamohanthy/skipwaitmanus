# PROCESS-assignments-per-row

## State and scope boundary

Tier 1, lane `assignments-per-row`, branch `agent/queue/assignments-per-row`. Changes the shape of the row register and the code that reads it: `docs/plans/assignments.json` is split and removed, `docs/plans/rows/**` is added, and the readers (`scripts/nextTaskCore.mjs`, `scripts/validateAssignments` callers, the picker) read a directory. No product code, no deploy, no database, no copy. Highest-value process row behind today's fires, per main, 25 Dec 2026.

## The defect

Every lane that registers a row appends to one file. Main took 33 commits in eighteen minutes on 25 Dec 2026. A docs-only registration is therefore green and unmergeable at the same moment: #5602 went fully green on `4b7083d42` and was `mergeable: false` four minutes later at main `1f6cc031b`, three times over, once as a combined two-row pull request.

The drift gate that was meant to protect the file has not been a gate since 22 Dec 2026 (D-1265): #5605, #5571 and #5600 all merged with `queue checks (shared files keep main's lines, D-868)` already failed.

Decisions had the same defect and fixed it on 22 Dec 2026 by making each decision a file (`docs/decisions/README.md`). Rows never got the same treatment, and `docs/decisions/README.md` names `docs/plans/assignments.json` as one of the shared files that still exist.

## The change

1. `docs/plans/rows/<row-id>.json` - one row, one file, the row's current object verbatim.
2. A migration script that splits the register into those files, plus an equivalence test: the same set of row ids, every field byte-identical, stable order, and a count check against the pre-split file.
3. Readers take the directory: `scripts/nextTaskCore.mjs` and everything that calls it, the picker's `validateAssignments`, and `scripts/sharedFileDrift.mjs` (whose assignments entry is deleted, because a per-row file cannot drift).
4. The generated index (id, title, lane, status, tier) is printed on demand and never committed, exactly as `scripts/decisions-index.mjs` does for decisions.

## Acceptance

- Two branches that each add a row touch different files and merge in either order with no conflict, proven by opening two such pull requests and merging both.
- The migration's equivalence test passes against the pre-split file: same ids, same fields, same values.
- The picker lists every row it listed before, and `validateAssignments` reports the same result on the split tree as on the old one.
- `docs/plans/assignments.json` is gone and nothing reads it.
- The shared-files drift check no longer names assignments.json, and a pull request that adds a row passes it without touching any other row's bytes.

## Status

- PROCESS-assignments-per-row: in progress — new-provider-18/deepseekv4.1-flash-1214 · 06fd — 2026-12-25 — branch agent/queue/assignments-per-row @ c528cf7d5, merged with origin/main 1f09e6fe4; 1570 rows split into docs/plans/rows/ (one file per row + _meta.json), splitAssignments.mjs + equivalence test, readers read the directory, shared-file drift names docs/DECISIONS.md only, living docs updated; gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1793 files / 33045 tests passed (52 failed: 45 goalPagesBoundary fixed by main 1f09e6fe4, 2 packet-path rows fixed in c528cf7d5, 2 load timeouts pass alone, 3 environmental hook/symlink tests fail on main too) · build 0; PR #5665.
- PROCESS-assignments-per-row: takeover — new-provider-19/deepseekv4.1-flash-1214 · 2b2e — 2026-12-26 — branch agent/queue/assignments-per-row @ adf3b2152; fixed the red unit test scripts/splitAssignments.test.ts (rowRegister.mjs header comment quoted the old assignments.json path, matching the no-old-path assertion); focused test 9/9; PR #5665 CI re-running on the new head.
- PROCESS-assignments-per-row: takeover — DeepSeek V4.1 Flash · 1e95 — 2026-12-27 — branch agent/queue/assignments-per-row, merged with `origin/main` `a09230ccc`; fixed the red `scripts/taskRows.test.ts > accepts the repository's current queue` (it failed with 6 rows in `docs/plans/tasks/` missing from `docs/plans/rows/`: FIX-unit-focusscope-teardown-timer, EDGE-app-shell-status, PROCESS-decision-id-assign-at-land, PROCESS-decision-id-pending-block, SEARCH-remote-in-redos-sink, PROCESS-deploy-lag-structural) by regenerating `docs/plans/rows/` from main's untouched `docs/plans/assignments.json` (`node scripts/splitAssignments.mjs --from docs/plans/assignments.json --write`, 1585 rows canonical, 26 status-sync edits + 6 new row files); `splitAssignments.mjs --check` and `--from … --check` and `taskRows.mjs --check` pass; focused `scripts/taskRows.test.ts` + `scripts/splitAssignments.test.ts` 21/21 pass; no runtime change.
- PROCESS-assignments-per-row: continue — DeepSeek V4.1 Flash · 1e95 — 2026-12-27 — merged `origin/main` `2ea5fca44` into agent/queue/assignments-per-row @ `4f7b1b6ee` (resolved the one conflict in `scripts/nextTaskText.mjs` keeping the `docs/plans/rows/` wording and main's `PENDING_DECISION` line), regenerated `docs/plans/rows/` from main's `docs/plans/assignments.json` (`splitAssignments.mjs --from … --write`, 1612 rows canonical; `--check`, `--from … --check` and `taskRows.mjs --check` pass); focused `splitAssignments`/`taskRows`/`sharedFileDrift`/`queueJsonCanonical`/`scopeCheck`/`nextTaskDecisionFiles` tests 81 passed, 9 skipped; PR #5665 MERGEABLE, CI re-running; no runtime change.

# PICKER-decisions-files-register: the picker reads the table rows and the moved decision files as one register

| Field | Value |
|---|---|
| Task / tier | `PICKER-decisions-files-register` / Tier 2 |
| Lane / branch | `picker-decisions-files-register` / `agent/queue/picker-decisions-files-register` |
| Packet | `docs/plans/PICKER-decisions-files-register.md` |
| Checked | main `c346b387f`, D-1093 |
| Depends on | none |

## Why

PR #4601 (`144565341`, merged `c346b387f`) moved the first 149 decision rows (D-001 to D-156) out of the
shared table in `docs/DECISIONS.md` into `docs/decisions/D-<id>.md` files (`docs/decisions/README.md`). The
picker still reads only `docs/DECISIONS.md`: `scripts/next-task.mjs` `state()` and `mainInputsUnchanged()`
call `parseDecisionRegister(registerRaw)`, so the moved ids are missing from its register and
`validateAssignments` refuses the task list:

    next-task: docs/plans/assignments.json is invalid; tell Claude Code:
    - task P0-ci-branch-touched-paths: syncedTo D-082 is not an entry in docs/DECISIONS.md

Every `--claim`, `--status` and preview stops there, so no session can pick work (D-324, D-470).

## What to build (`owns`)

- **`scripts/nextTaskCore.mjs`**: add `parseDecisionFile(text)` (front matter id/date/affects and the bold
  title on the first body line, the same entry shape `parseDecisionRegister` returns), `parseAffectsField`
  (a clean comma list of task ids, else `[]`) and `mergeDecisionRegister(entries)` (id order; a duplicate id
  throws).
- **`scripts/next-task.mjs`**: add `readDecisionRegister(commit)` that reads `docs/DECISIONS.md` and every
  `docs/decisions/D-<id>.md` at the pinned commit and merges them; use it in `state()`,
  `mainInputsUnchanged()` and the historical block-evidence read.
- **`scripts/nextTask.test.ts`**: the real register is the merged table plus files.
- **`scripts/nextTaskDecisionFiles.test.ts`**: red-first tests for `parseDecisionFile`,
  `mergeDecisionRegister`, the real merged register (D-082 present, D-1093 affects) and `validateAssignments`
  on the real task list.
- **This packet**, **`docs/plans/tasks/1376-PICKER-decisions-files-register.json`** and
  **`docs/plans/assignments.json`**: row and status.

No change to the register contents, the decision ids, the pick order, the queue gate or any product surface.

## Acceptance

- `node scripts/next-task.mjs --status` and a claim run read the merged register and validate the task list
  (0 errors).
- `pnpm vitest run scripts/nextTask.test.ts scripts/nextTaskDecisionFiles.test.ts` passes; `pnpm check`
  passes.
- Required CI green on the exact head (D-082).

## Status

- PICKER-decisions-files-register: in progress — new-provider-19/deepseekv4.1-flash-1214 · fef8 — 2026-12-22 — branch agent/queue/picker-decisions-files-register

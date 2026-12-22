# PICKER-register-files: the register readers read the decision files too

**Row:** `PICKER-register-files` (Tier 2). Registered 22 Dec 2026 after the first batch of the register split
(`docs/decisions/README.md`, PR #4601) moved D-082 out of `docs/DECISIONS.md` and the picker refused the task list.

## 1. Why

`docs/decisions/README.md` makes a decision a file `docs/decisions/D-<id>.md` and moves rows out of the shared table
in batches. Batch one (22 Dec 2026, commit `144565341`) moved D-001 to D-156 into files. The picker's register reader
(`parseDecisionRegister` in `scripts/nextTaskCore.mjs`, called from `scripts/next-task.mjs`) still read only the table,
so `validateAssignments` refused the whole task list:

```
next-task: docs/plans/assignments.json is invalid; tell Claude Code:
- task P0-ci-branch-touched-paths: syncedTo D-082 is not an entry in docs/DECISIONS.md
```

Every picker command (`--claim`, `--report`, `--status`) failed on main from the split until this fix. The same gap
left `scripts/decision-id-assign.mjs` and `scripts/decision-id-check.mjs` blind to file ids (a pending row could take
an id a file already holds).

## 2. Build

1. **`scripts/nextTaskCore.mjs`:** add `parseDecisionFile(text)` (front-matter `id`, `date`, `affects`; the bold
   first body line as the title; a clean comma-separated `affects` list becomes task ids, prose becomes `null`), and
   `parseDecisionRegister(markdown, files = [])` merges the table rows with the file entries, sorted by decision
   number, refusing a duplicate id across both.
2. **`scripts/next-task.mjs`:** add `readRegisterAt(commit)` that reads `docs/DECISIONS.md` and every
   `docs/decisions/D-<id>.md` at that commit (one `git cat-file --batch`, parsed as bytes so UTF-8 sizes do not
   drift), and use it in `state()`, `mainInputsUnchanged()` and the block-evidence restore.
3. **`scripts/decision-id-assign.mjs`:** `decisionFileIds()` reads `docs/decisions/D-<id>.md`; `registerIds` and
   `assignPendingIds` count those ids so the next free id is above both the table and the files.
4. **`scripts/decision-id-check.mjs`:** the head, main and base registers include the decision files as synthetic
   rows, so a new file id colliding with main is caught like a table row.
5. **Tests:** `scripts/decisionRegisterFiles.test.ts` (file parsing, merge order, duplicate refusal, a moved
   `syncedTo` validating, file ids in the next free id, `readRegisterAt` at HEAD); `scripts/nextTask.test.ts` reads
   the real register from the table plus the files.

## 3. Proof

- `npx vitest run scripts/decisionRegisterFiles.test.ts scripts/nextTask.test.ts scripts/decisionIdAssign.test.ts scripts/decisionIdCheck.test.ts scripts/decisionsTable.test.ts scripts/decisionFileShape.test.ts`
- `node scripts/next-task.mjs --status` on main after the fix (the validation error is gone).
- `pnpm check`.

## 4. Never

- Change a decision's id, date, title or text.
- Read a partial register: an unreadable decision file fails the read instead of silently dropping entries.
- Change any product, route, schema, migration, switch, price, money, login, identity, privacy or legal text.

## Status

`PICKER-register-files`: in progress — new-provider-19/deepseekv4.1-flash-1214 · 81ec — 2026-12-22 — branch
`agent/queue/picker-register-files`; fix and tests on the branch, required CI pending.

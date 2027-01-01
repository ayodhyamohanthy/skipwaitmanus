# Decisions: one file per decision

A decision is a **new file**. It is never an append to a shared table.

## Why

`docs/DECISIONS.md` is one table that every lane edits. Two lanes that both add a row touch the same bytes, so every
branch that carries a row conflicts with `main` the moment another lane merges, and resolving it means rebasing, which
means a full CI cycle. On 22 Dec 2026 one integration branch went green three times and merged zero times, and main
took five register commits while it waited. The merge was never the problem; the shared table was.

## The rule

1. A decision is `docs/decisions/D-<id>.md`, one file, four front-matter fields and a body:

```
---
id: D-1234
date: 2026-12-22
status: active          # active | superseded | retired
affects: TASK-KEY, TASK-KEY
---
**<one-line title, the decision itself in bold>**

Body: the evidence, the rule, the rating, the strongest counterargument. Same standard as the table row had, in prose
rather than a pipe-delimited cell.
```

2. **The ID is assigned where the decision lands, not when the branch opens (D-1275).** A branch that adds a decision
   opens it as `docs/decisions/D-PENDING-<slug>.md` - the slug is the branch's own, so two lanes never add the same
   path - with `id: D-PENDING` in its front matter. At merge time run `node scripts/decision-id-assign.mjs`: it gives
   each pending file the next free id above the highest in the register (the table and the numbered files), renames
   the file to `D-<id>.md` and rewrites `id:`. Two branches that land in sequence cannot take the same number because
   the second is assigned against a main that already carries the first's file. `--check` exits non-zero while any
   placeholder remains, and `scripts/decision-id-check.mjs` refuses a placeholder on `origin/main`; a pull request may
   carry a placeholder and stay green. The same assigner still numbers `| D-PENDING |` rows in `docs/DECISIONS.md`.
   A landing branch's new decision id is the next free id above `origin/main`'s highest (the next few, one per
   decision the branch adds); `scripts/decision-id-check.mjs` refuses an added id below that highest or chosen far
   above it, so an id always comes from the register, never by hand.
2a. **The file name always fits one path component (BUG-7994, 1 Jan 2027).** Linux and macOS cap a file name at 255
   bytes, and `D-` + 250 digits + `.md` is already 255. Hand-picked ids had pushed the register to 250 digits, so the
   next assigned id had no decimal name the file system would accept (`ENAMETOOLONG` at land). A decision file is
   `D-<id>.md` while that name fits. Past that, the same id is spelled in base 36 as `D-z<base36>.md`, which leaves
   room for about 387 decimal digits. `decisionFileName(id)` and `decisionIdFromFileName(name)` in
   `scripts/nextTaskCore.mjs` are the one definition, and every reader (the picker, the assigner, the id check, the
   collision check and the index) goes through them. Each id has exactly one name: a base-36 spelling of an id that
   fits in decimal, or one with a leading zero, is not a decision file, and `scripts/decisionFileShape.test.ts` fails
   on it. Leave the id to the assigner. A hand-picked id can land below the register's max, where the picker never
   counts it as newer than a task's `syncedTo` (D-202).
3. **Two lanes never touch the same bytes.** A lane that adds `docs/decisions/D-1240.md` cannot conflict with a lane
   that adds `docs/decisions/D-1241.md`, whatever order they merge in. A placeholder carries its branch's slug for the
   same reason: two lanes adding `D-PENDING-<slug>.md` with different slugs never conflict, and the assigner renames
   each to its own `D-<id>.md`.
4. **The index is generated on demand, never committed and never hand-edited.** `scripts/decisions-index.mjs`
   prints an index of id, date, title, status and affects from the files (`--print`), and `--check` fails only
   when a copy has been committed that no longer matches them. It is not in the repository because it is derived
   from files that are: committing it gave every lane a shared artifact to collide on without adding a fact
   (D-1096, 22 Dec 2026).
5. **The drift gate covers the shared file that still exists** - `docs/DECISIONS.md`: `scripts/sharedFileDrift.mjs`
   fails a pull request that silently drops lines main added after its fork point. `docs/plans/assignments.json`
   was removed by D-1267 (the rules moved to one file per row under `docs/plans/rows/`, which cannot drift), so it
   is no longer a shared file. A generated file that is not committed has nothing to drift.

## Migration

Rows move from the table to files in batches, oldest first, with the table keeping only the rows not yet moved and a
note saying how many are left. A row's move is one commit that adds the file and removes the row; the ID never changes.
Nothing is renumbered and no row is dropped: a pending row from another lane is carried over exactly as it is.

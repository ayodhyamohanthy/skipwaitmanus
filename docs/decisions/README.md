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

2. **The ID is still assigned the same way**: fetch `main` and every open branch, take the highest existing ID across
   them plus one, and re-check after a rebase. `scripts/decision-id-assign.mjs` keeps doing this; it reads the files
   now instead of the table.
3. **Two lanes never touch the same bytes.** A lane that adds `docs/decisions/D-1240.md` cannot conflict with a lane
   that adds `docs/decisions/D-1241.md`, whatever order they merge in.
4. **The index is generated on demand, never committed and never hand-edited.** `scripts/decisions-index.mjs`
   prints an index of id, date, title, status and affects from the files (`--print`), and `--check` fails only
   when a copy has been committed that no longer matches them. It is not in the repository because it is derived
   from files that are: committing it gave every lane a shared artifact to collide on without adding a fact
   (D-1096, 22 Dec 2026).
5. **The drift gate covers the shared files that still exist** - `docs/DECISIONS.md` and
   `docs/plans/assignments.json`: `scripts/sharedFileDrift.mjs` fails a pull request that silently drops lines
   main added after its fork point. A generated file that is not committed has nothing to drift.

## Migration

Rows move from the table to files in batches, oldest first, with the table keeping only the rows not yet moved and a
note saying how many are left. A row's move is one commit that adds the file and removes the row; the ID never changes.
Nothing is renumbered and no row is dropped: a pending row from another lane is carried over exactly as it is.

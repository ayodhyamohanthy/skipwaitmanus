# PROCESS-decision-ids-read-files: the id assigner and the id check read docs/decisions/*.md too

| Field | Value |
|---|---|
| Task / tier | `PROCESS-decision-ids-read-files` / Tier 2 |
| Lane / branch | `decision-ids-read-files` / `agent/queue/process-decision-ids-read-files` |
| Packet | `docs/plans/PROCESS-decision-ids-read-files.md` |
| Checked | main `0ccc156f8`, D-1056 |
| Depends on | none |

## Why

A decision is a file now (`docs/decisions/README.md`), and the picker reads the table and the files as one
register (`readDecisionRegister`, merged 22 Dec). The two scripts that decide which id is next still read the table
alone, so the next batch of rows moved into files can take an id a file already holds, and a branch that adds
`docs/decisions/D-nnn.md` with an id `origin/main` already uses passes the id check.

Measured on main `0ccc156f8`, where D-1090, D-1091 and D-1093 are files and the table ends at D-1092:
`registerIds(docs/DECISIONS.md)` says the next free id is **D-1093**, which is a file. With the files it says
**D-1094**, which is right.

## What to build (`owns`)

- **`scripts/nextTaskCore.mjs`**: `decisionFilesIn(dir)` — the working-tree reader next to the commit reader the
  picker uses, so what a decision file is has one definition.
- **`scripts/decision-id-assign.mjs`**: `registerIds(text, files)` and `assignPendingIds(text, files)` count the ids
  in the table and the files; a malformed row still leaves the ids countable.
- **`scripts/decision-id-check.mjs`**: `decisionRows(text, files)` and `decisionIdViolations({..., headFiles,
  mainFiles, baseFiles})` judge a decision file like a row, with its bold title as the identity the collision rule
  compares; `runDecisionIdCheck` reads the files at the head, `origin/main` and the merge base.
- **`scripts/decisionIdFiles.test.ts`** (new): the next id is above a file's id; a malformed row still leaves ids
  countable; a branch adding a file with an id `origin/main` uses is a collision; a branch whose file repeats an id
  its own table has is a duplicate.
- **`scripts/nextTaskDecisionFiles.test.ts`**: two cases read `docs/decisions/D-082.md`, which the revert of batch one
  removed, so they were red on main; they now read files that exist (D-1090, D-1091, D-1093) and one case spells
  out prose affects inline, and a new case pins the reason the reader exists: a row whose syncedTo is a file
  validates.
- **This packet**, **`docs/plans/assignments.json`**.

No other files are owned. No decision, product, route, API, schema, migration, switch, environment key,
dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Acceptance

- The four new cases fail before the change and pass after; `scripts/decisionIdAssign.test.ts`,
  `scripts/decisionIdCheck.test.ts` and the new file pass; required CI green on the exact head (D-082).

## Status

- PROCESS-decision-ids-read-files: review — Instinct register lane — 2026-12-22 — branch
  `agent/queue/process-decision-ids-read-files` — measured before/after on main `0ccc156f8`: next id D-1093 without
  the files, D-1094 with them.

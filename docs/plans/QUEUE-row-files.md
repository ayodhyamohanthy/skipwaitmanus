# QUEUE-row-files: one file per new queue row

Owner direction, 20 Dec 2026: "Remove the deploy throttle... Do not wait for one change to merge before
starting the next." The merge path was still generating waits, not from CI but from the queue itself.

## Problem, measured

Every lane that picks up work appends one row to `docs/plans/assignments.json`, a single JSON array of
1,245 rows. Any merge to main invalidated every open branch that had also appended, and Git conflicted on
adjacent lines even when the two rows had nothing to do with each other. On 20 Dec 2026 one pull request
took three collisions in twenty-five minutes; each one cost a full CI cycle before it could land again.

`docs/DECISIONS.md` has the same shape and the same cost.

## Change

- `scripts/taskRows.mjs`: `--check` fails naming every row file the list is missing and the one-line fix;
  `--write` appends the missing rows to `assignments.json` in filename order, in the canonical form, and
  leaves every existing row and the header byte-identical.
- `docs/plans/tasks/<number>-<id>.json`: one row per file for new work. Two lanes choosing the same number
  still never conflict, because their filenames differ.
- `.gitattributes`: `docs/DECISIONS.md merge=union`, so two lanes appending different rows merge with both
  rows kept. It does not allocate D-numbers; that stays a validator's job.
- `AGENTS.md`: one line telling a lane where a new row goes.
- `scripts/taskRows.test.ts`: 12 tests covering the missing-row failure, the append, byte-identical
  existing rows, idempotency, filename order, a duplicate id across two files, a row with no id, broken
  JSON, invalid arguments, an unreadable list, and the repository's current queue.

## What deliberately does not change

`assignments.json` stays a committed file at the same path in the same canonical form. The picker's read
path, `scripts/modelProvenance.mjs`'s rule that a landing may commit only status lines of that file, and
every instruction that says "set this task's status to done in docs/plans/assignments.json" are untouched.
Status edits and reordering stay in the list.

## Proof

Run on 20 Dec 2026 against main:

```
node scripts/taskRows.mjs --check          # passes: the list carries every row file
node scripts/queueJsonCanonical.mjs --check # canonical
npx vitest run scripts/taskRows.test.ts    # 12 passed
```

A planted row file absent from the list failed `--check` naming the row and the fix; `--write` appended it,
kept all 1,245 existing rows and the header byte-identical, and left the file canonical; a second write
added nothing; two files declaring one id were refused naming both.

Register: two branches each appending a different row to `docs/DECISIONS.md` merged with zero conflicts and
both rows present.

## Decision numbers

A union merge keeps both lanes' rows but does not allocate the number, so two lanes can still choose the
same one. A real allocator would have to rewrite the register after the merge, and that means a write to
main outside a pull request, which D-082/D-200 forbid. So the rule is the one that fits: the lane takes
the next free number from `origin/main` when it pushes, and if main took it meanwhile, the lane renumbers
its own row in one line. That is one edit in one file, with no merge of main and no re-append, instead of
the commit-merge-full-CI loop this change removes.

## After

Honest measurement: the collisions this removes are the ones caused by two lanes *adding* work. A status
edit to a row that already exists still happens in `assignments.json` and can still conflict if two lanes
edit adjacent rows in the same window; that is the next piece, not this one.

## Why this change carries no queue row and no register entry

Both live in the two files this change exists to stop conflicting on. Carrying them here meant rebasing against
every other lane's row, and GitHub resolves a pull request's merge with main's `.gitattributes`, not the head's, so
the branch's own `merge=union` could not help it land. On 20 Dec 2026 that loop cost three rebases and two merge
windows and still never reached a mergeable head.

So the mechanism lands alone: `.gitattributes`, `scripts/taskRows.mjs`, its tests, the AGENTS.md rule and this
packet. The D-849 register entry and the row for this lane follow as a separate docs-only change once main is
quiet, which is the same split that landed D-851.

## Status
- QUEUE-row-files: done — 3c2b3941c — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `77c0cc304` — [PR #3920](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3920) (head `2f58a8dc2`, merged 2026-12-20T15:07:44Z) is merged as `3c2b3941c`, an ancestor of main. On main `scripts/taskRows.mjs`, `scripts/taskRows.test.ts` and `docs/plans/tasks/` (131 row files) are present, `.gitattributes` carries `docs/DECISIONS.md merge=union`, and `AGENTS.md` carries the one-file-per-new-row rule. `node scripts/taskRows.mjs --check` passes ("already carries every row in docs/plans/tasks"), `node scripts/queueJsonCanonical.mjs --check` reports the list canonical, and `scripts/taskRows.test.ts` passes 12/12 on main. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

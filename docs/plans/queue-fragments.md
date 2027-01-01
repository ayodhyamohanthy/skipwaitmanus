# The queue is one file with twenty writers: fragments instead

Status: proposal, not yet built. Owner decision recorded 25 Dec 2026 ("propose that as its own change; it will
retire the whole class").

## What is measured

On 25 Dec 2026, of 30 open pull requests:

- 5 were mergeable against main, 24 conflicted with it, 1 was mergeable and red.
- 24 of the 25 conflicted-or-red ones were queue work, and almost all of them were the `docs/ceo-review-*`
  packet pull requests.

Every one of those pull requests adds or edits rows in `docs/plans/assignments.json`. That file is 37,584 lines
and holds 1,529 task rows. A row is a JSON object in one array, so two pull requests that each add a row both
rewrite the same region of the same file, and the second one conflicts the moment the first merges. Nothing in
the process asks a lane to rebase, so the conflicted set grows by roughly one pull request per merge.

The arithmetic is the problem: the file has as many writers as the queue has lanes, and a merge serialises them.

## This is already the repo's convention

`docs/plans/tasks/` holds 170 one-row files today - `0001-agent-act-credits.json`, `0002-JOBS-company-filter-row-click.json`
and so on - each carrying the same object that sits in the `assignments.json` array, with a numeric prefix that fixes
its order. So the fragment shape is not a new invention: it is extending a pattern the repo already uses for a tenth
of its rows to the other 1,359, and then generating the array from all of them instead of maintaining both.

That also answers the order question without inventing anything: the prefix is already how order is expressed.

## What the change is

Each row lives in its own file. Nothing shared is edited, so nothing conflicts.

```
docs/plans/tasks/<ordinal>-<task-id>.json   one row, exactly the object that is in the array today
docs/plans/assignments.json                 generated: { version, repo, decidedBy, updated, rules, tasks: [...] }
```

- `scripts/queue-index.mjs build` reads every fragment, refuses duplicate ids and duplicate order values, sorts
  by `order` then `id`, and writes `assignments.json` deterministically. A generated file that changes when
  nothing changed is worse than no generated file, so the writer is stable and the check is a byte comparison.
- `scripts/queue-index.mjs check` fails when the committed `assignments.json` is not what the fragments build.
- A post-merge workflow on `main` runs `build` and commits the result with `[skip ci]`. Pull requests never edit
  `assignments.json`, so a pull request never conflicts on it.
- Order: the picker's rule today is "list order decides inside a level". The ordinal prefix every fragment already
  carries is that order, and the generator sorts by it, so order stops being an accident of array position and
  starts being a value a row owns. Migration keeps each row's current position as its ordinal, so the picker's
  answer does not change on the day this lands.

## What has to change with it

The readers keep working because `assignments.json` still exists and still has the same shape - it is simply
generated. What changes is who writes it:

| Reader | Today | After |
| --- | --- | --- |
| `scripts/queue-gate.mjs` | reads `HEAD:docs/plans/assignments.json` | reads the fragments at HEAD, so a branch carries its own row without touching the shared file |
| `scripts/next-task.mjs`, `scripts/nextTaskCore.mjs` | reads the array | unchanged (reads the generated file) |
| `scripts/modelProvenance.mjs` | diffs `status` lines in the array | diffs the fragment that carries the row |
| `scripts/classifyCiChange.mjs` | treats the array as the queue file | treats `docs/plans/queue/**` as the queue path, so the classifier still recognises queue-only changes |
| `scripts/branch-cleanup.mjs` | reads the array | unchanged |

The migration is one mechanical commit: a script writes a fragment for each of the 1,359 rows that do not have one
yet (the 170 in `docs/plans/tasks/` are already fragments and only need to agree with the array), the generator
rebuilds a byte-identical `assignments.json`, and the check proves the round trip before anything else moves. That commit is reviewable as a script plus "no semantic change" -
the diff of the generated file must be empty.

## Sequencing, because it interacts with the open set

1. Land the generator, the check, the migration and the reader changes in one pull request, with the round-trip
   proof. This is the only pull request that has to touch `assignments.json`.
2. The 24 conflicted queue pull requests then convert their row edit into a fragment file. That is the drain
   lane's work, and it is mechanical: the row is already written, it only moves from an array edit to a file.
3. Until step 1 lands, the drain lane rebases the conflicted set the ordinary way; nothing here blocks it.

## What this does not fix

- Two rows that claim the same task id or the same order value are refused by the generator, but a semantic
  duplicate - two rows describing the same work under different ids - is still a review question.
- The picker's priority computation is untouched.
- A lane that edits its fragment while another lane's pull request already moved the shared snapshot is still
  a rebase; it is just a rebase of a file nobody else touches, which git resolves without help.

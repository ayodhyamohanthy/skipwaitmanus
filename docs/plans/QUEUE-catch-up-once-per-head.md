# QUEUE-catch-up-once-per-head: one decision per head, not one per CI completion

## Problem, measured 20 Dec 2026

The three catch-up workflows fire on `workflow_run: CI completed` for main. CI for one commit can complete
more than once: a re-run, a cancellation and a retry, a cancelled shard. Each completion started another
catch-up for a head that had already been decided.

From the last 100 runs on main: head `a063d1696` carried **7 Release verify catch-up runs, 3 Deploy API
catch-up runs and 3 Deploy Web catch-up runs**; head `4e1fa6f2f`, the merge of the picker fix, already had 2
Release verify catch-up runs. At the same moment 7 runs were queued and 14 in progress, oldest queued 4.6
minutes, and the deploy for `4e1fa6f2f` was waiting behind them. The waste is not cosmetic: it is why a
merged fix waits.

## Change

- `scripts/catchUpOncePerHead.mjs`: lists the runs of the same workflow for the event's head sha and prints
  `skip=true` when an earlier run for that head has completed. Fail-open: any error prints `skip=false`,
  because a catch-up that cannot read its history must still run.
- Each of the three workflows gets one `Decide this head once` step after checkout, every later step guarded
  on `steps.once.outputs.skip != 'true'`, and a concurrency group keyed by the head sha so two catch-ups for
  one head cannot overlap.

## What does not change

The catch-up exists for a real reason (D-541, D-388) and keeps its decision script, its gates and its
dispatch. `deploy-api.yml` and everything it calls are untouched, and no gate is added to the deploy path.

## After

The same query - runs per head across the last 100, and the oldest queued age - once this has been live for
an hour.

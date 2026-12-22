# CI-deploy-head-move — docs-only run proof

This file exists so one real, documentation-only commit can be pushed on its own branch and run through
CI, and the run's job behaviour recorded against it. Every path this branch changes is documentation, so
the classifier's documentation allow-list covers the whole diff.

What the run must show:

- `queue gate` and every required job start and classify their own pinned diff.
- `typecheck` runs in full, as `scripts/ciMarkerSkip.test.ts` pins.
- `unit tests (shard 2/3)` and `unit tests (shard 3/3)` skip their heavy Vitest step and report the
  docs-light answer.
- `unit tests (shard 1/3)` runs the script tests plus every test that reads a doc.
- `production build` skips its build steps.

The run id and each job's own answer are recorded in the row's board note and in the coordinator report.

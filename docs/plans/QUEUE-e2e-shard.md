# QUEUE-e2e-shard

**Row:** QUEUE-e2e-shard · **Branch:** `agent/queue/e2e-shard` · opened 20 Dec 2026.

## Why

`e2e/playwright.config.ts` runs `workers: 1, fullyParallel: false` because every journey shares one MySQL
database and one seeded referrer. That is correct, and it means the suite is serial: 864 journeys, 598
seconds of test time, 10.7 to 11 minutes of wall clock, on every push. It is the largest wait in the
pipeline and it dwarfs the paperwork. The founder's instruction on 20 Dec 2026: speed is what we want.

## What this changes

- `e2e/shard-times.json`: per-file seconds measured from a real CI run (864 journeys, run `50513603764`).
- `scripts/e2eShardPlan.mjs`: balances those files longest-first into six shards and writes
  `e2e/shard-plan.json`. `--check` fails if a spec is unmeasured, unassigned, in two shards, missing from
  disk, or if a shard exceeds the ideal share plus one file. `--files N` prints one shard's specs.
- `.github/workflows/ci.yml`: the journey job becomes a six-way matrix, each running only its own files.
  A final job named exactly **`e2e journeys`** depends on the matrix and fails if any shard failed, naming
  the shards that did. That name is what branch protection and the release path look for, so the required
  check keeps meaning the whole suite rather than one shard of it.

Measured loads: 100/100/100/100/100/100 seconds. With the 2 min 35 s of setup each job pays, the suite
should land near 4.5 minutes instead of 11.

## Proof

`scripts/e2eShardPlan.test.ts` pins that every spec lands in exactly one shard, that the plan is
deterministic, that a shard stays within the ideal share plus one file, that a lopsided plan is refused,
and that an unmeasured spec is refused rather than silently never run. The real plan was generated and
re-checked with `node scripts/e2eShardPlan.mjs --check`.

## Not in scope

Path-based journey selection: a wrong selection silently skips the journey that would have caught a
regression, and almost any real change selects most of the suite. Running journeys concurrently inside one
job: the shared database and seeded referrer make them order-dependent, which is why the config is serial.

# CI-install-cache: the required checks reinstall dependencies on every run, and the shards' install is deliberately uncached

| Field | Value |
|---|---|
| Task / tier | `CI-install-cache` / Tier 2 |
| Lane / branch | `ci-install-cache` / `agent/queue/ci-install-cache` |
| Packet | `docs/plans/CI-install-cache.md` |
| Checked | main `a4f3ebfaa`, D-1128 |
| Depends on | none |

## Why

`.github/workflows/ci.yml` runs four required checks: `queue gate (branch naming, D-166)`,
`typecheck`, `unit + component + route tests` (an aggregate over three shards) and
`production build`. Three of them already cache the pnpm store: the typecheck job (line 128),
the production build (331) and both e2e jobs (464, 650). The three unit-test shards do not,
so each shard runs `pnpm install --frozen-lockfile` against a cold store on every run. The
queue gate installs nothing; it runs `node scripts/queue-gate.mjs`.

The absence is deliberate and the owner made it. Commit `70e8c6d53` (13 Dec 2026, "fix(ci):
isolate frozen dependency installs for the careers audit and unit shards") removed the shard's
`cache: pnpm` and added the pin in `scripts/ciMarkerSkip.test.ts`: "keeps each shard's frozen
install isolated from the shared pnpm cache". Adding `cache: pnpm` back to the shard job fails
that test, so the first thing this row needs is the owner's reason for the isolation, not a
patch that reverses it.

No job waits on another job's install: `check`, `test-shard`, `build` and `e2e-shard` all
start together. The only `needs:` in the file are the two aggregates (`unit + component +
route tests`, `e2e journeys`) and the non-required capture matrix waiting on its planner, and
the test above pins that list. "Start the journeys before the install finishes" is therefore
already the shape; what a run pays is the install inside each job.

## What to build

- Measure first: one full pull-request run, per required check, with the install step's own
  wall time read from the run's job steps. No estimate.
- With that number, ask the owner whether the shard isolation still holds; if it does, the
  remaining levers are inside the job (what the install does, not where its store comes from)
  and the measurement says which is worth taking.
- If the owner lifts the pin, add the cache and delete the pin in the same change, with the
  measured before and after.

## Done when

The measurement exists, the owner's answer on the isolation is recorded, and any change keeps
every required check's name, trigger and steps.

# CI-clock-forecast: find tests that will fail on a future date before that date arrives

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000000000000.md) · `agent/queue/ci-clock-forecast` · no dependencies.

**Human:** every session that lands work waits when main goes red. A test with a fixed date compared against the real clock is invisible until that date passes, and then it is red on main and on every pull request at once. On 31 Dec 2026 one such test turned main red at about 12:00 UTC (three sessions fixed it separately) and a second would have done so at 00:00 UTC. A daily forecast turns that surprise into an issue one to three days ahead.

## Evidence

See [D-100000000000000000000000](../decisions/D-100000000000000000000000.md) §1: the +14-day run on `585d91f0c8` (1 failed of 30,205; the one failure a real time bomb, fixed in #7641), and today's three referrerSearch fixes.

## What to do (`owns`)

`scripts/clockForecast.cjs`, `scripts/clockForecast.test.ts`, `.github/workflows/clock-forecast.yml`, this packet and its row file.

1. **Preload, `scripts/clockForecast.cjs`.** Read `CLOCK_FORECAST_SHIFT_MS` (an integer; absent, zero or not a finite number leaves `Date` untouched). When set, replace `globalThis.Date` with a subclass-compatible wrapper: `Date.now()` and `new Date()` with no arguments return the real time plus the shift; calling `Date()` without `new` returns the shifted time's string; explicit arguments, `Date.UTC`, `Date.parse` and `instanceof Date` behave exactly as before. No other global changes.
2. **Its test, `scripts/clockForecast.test.ts`.** Spawn `node --require scripts/clockForecast.cjs -e ...` with the variable unset, set to `86400000` and set to a non-number, and assert: unset and invalid leave `Date.now()` within a second of the real clock; `86400000` moves `Date.now()` and `new Date()` by one day (within a second); `new Date(0).getTime()` is `0`; `Date.UTC(2027, 0, 1)` is unchanged; `new Date() instanceof Date` is true. Add one case that runs `npx vitest run` on a throwaway test file under the preload with a +1-day shift and asserts the shifted clock reaches the vitest worker (the forks pool inherits `NODE_OPTIONS`).
3. **Workflow, `.github/workflows/clock-forecast.yml`.** Triggers `schedule` (once a day, at a time outside the main CI rush) and `workflow_dispatch` only; never `push` or `pull_request`. A matrix of shifts `[86400000, 259200000]` × the existing three unit shards runs `vitest run` with `NODE_OPTIONS="--require ./scripts/clockForecast.cjs"` and the shift in `CLOCK_FORECAST_SHIFT_MS`, using the same Node, pnpm install and locale setup as the unit job in the main CI workflow. A final job reads the JSON reports and, for each failing test file, opens or updates one issue titled `Clock forecast: <file> fails within <n> days` with labels `bug` and `automated`. The body names the file, the failing test names, the shift, the run link and the commit, and says to pin the test's dates to its own clock. The job comments and closes an open issue of that title when its file passes at every shift. Permissions: `contents: read`, `issues: write`. It is not a required check and holds no landing.
4. **Contract.** If a repo test enumerates workflows or their triggers, extend it so this workflow is pinned to `schedule` and `workflow_dispatch` only.
5. **Validate.** `scripts/clockForecast.test.ts` green; `pnpm check`; the workflow linted by the repo's existing workflow checks; one `workflow_dispatch` run from the branch's merge into main (or from main after landing) that completes with zero failures and opens no issue, linked in the report. Reverting the #7641 fixture locally and running the preload at +1 day must reproduce the failure, as proof the check catches a real time bomb (record the output; do not commit the revert).

## Acceptance

- The preload test passes and proves the shift reaches vitest workers; an unset or invalid variable changes nothing.
- The workflow runs only on schedule and dispatch; a dispatched run on current main finishes green with no issue opened, and the run link is in the report.
- A deliberately reintroduced fixed-date fixture fails under the +1-day shift (output recorded, change not committed).
- No change to product code, required checks, the main CI workflow, deploy workflows, dependencies, environment keys, prices, legal text, login or identity.

## Follow-up: false forecasts from the harness (#7988, 1 Jan 2027)

The first scheduled run (53143454869 on `cb79de308c`) filed 42 forecast issues. Each one came from the harness, not from a dated test:

- **Relative preload path.** `NODE_OPTIONS` named `./scripts/clockForecast.cjs`, so every child `node` process started outside the repo root crashed ("Cannot find module", 31 times in one shard). The fixtures start picker, sync, scope-check and deploy scripts inside temporary repositories. The workflow now names `${{ github.workspace }}/scripts/clockForecast.cjs`.
- **Pinned clock shifted twice.** `vi.spyOn(Date, "now").mockReturnValue(T)` replaces `now` on the real `Date`, and the proxy added the shift on top. The preload now returns a replaced `Date.now` unchanged. It keeps one stable shifted reader, so assigning a saved `Date.now` back restores the shifted clock. `new Date()` with no arguments keeps the shifted clock, as a real `Date` ignores a `Date.now` spy.
- **git on the real clock.** The shifted step installs `scripts/clockForecastGit.sh --install` as a `git` wrapper at the front of `PATH`. The real git's path is baked in rather than looked up, because fixtures pass only `PATH` or put their own git wrapper in front. The shim dates a new commit on the shifted clock and keeps any date the caller chose.
- **Two tests read a second clock.**
  - `scripts/nextTaskRunQueue.test.ts` compared kernel file mtimes with its own clock. It now stamps each fresh lock with its own clock.
  - `scripts/deployReconcile.test.ts` spawned its script with a minimal environment, which dropped the preload. It now passes the forecast variables through when they are set.

Proof:
- All 42 flagged files pass at +1 day and +3 days under the workflow's exact conditions: absolute preload, shim on `PATH`, 1,169 tests.
- They also pass unshifted.
- The preload test gains red-first checks for the relative path, the pinned clock and the shim.

## Status

- CI-clock-forecast: in progress — DeepSeek V4.1 Flash 1214 · 40fd — 2026-12-31 — branch agent/queue/ci-clock-forecast
- Evidence — CI-clock-forecast — DeepSeek V4.1 Flash 1214 · 40fd — 2026-12-31 — branch agent/queue/ci-clock-forecast @ 1fd6be8e0d, merged with origin/main 4b597b8d1e. Red first: scripts/clockForecast.test.ts red with the workflow absent; reverted #7641 fixture under the +1-day preload fails 1/16, restored fixture passes 16/16. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · build 0 · full vitest 37,822 passed, 14 unrelated failures (11 server files pass 292/292 serially; 3 macOS /private/var script-test env failures). Workflow dispatch run on main after landing: pending.

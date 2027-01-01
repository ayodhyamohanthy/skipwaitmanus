# PERF-phone-budget-2500-owns: the new row for open bug issue #2239 declares only docs files in `owns`, so its build cannot touch the performance code it must change

| Field | Value |
|---|---|
| Task / tier | `PERF-phone-budget-2500-owns` / Tier 2 |
| Lane / branch | `perf-phone-budget-2500-owns` / `agent/queue/perf-phone-budget-2500-owns` |
| Packet | `docs/plans/PERF-phone-budget-2500-owns.md` |
| Checked | main `46bd87961` (read 2026-12-21), D-943 |
| Depends on | none |

## Why

D-941 registered `PERF-phone-budget-2500` for open bug issue #2239 (six routes over the
2500 ms phone speed budget; `/explore` 7859.6 ms worst). Its row on main `46bd87961` declares
only three documentation paths in `owns`:

- `docs/plans/PERF-phone-budget-2500.md`
- `docs/plans/tasks/1293-PERF-phone-budget-2500.json`
- `docs/plans/assignments.json`

The packet asks the build to reproduce the 2500 ms baseline with a focused trace and fix the
worst route `/explore` first, then the remaining routes. That work needs the performance
harness and page code the neighbouring rows own:

- `GROWTH-perf-budget` owns `e2e/perfBudget.e2e.ts`, `scripts/perf-budget.mjs`,
  `scripts/perfBudget.test.ts`, `docs/plans/GROWTH-playbook.md`;
- `PERF-explore-lcp` owns `scripts/routePreload.ts`, `scripts/routePreload.test.ts`,
  `scripts/prerender-public-pages.tsx`, `scripts/prerenderOutput.test.ts`,
  `client/src/pages/Explore.tsx`, `client/src/pages/Explore.test.tsx`,
  `client/src/pages/explore.test.tsx`, `docs/plans/PERF-explore-lcp.md`,
  `docs/qa/perf-explore-lcp.md`, `design/goal-ui/captures/perf-explore-lcp/**`.

With docs-only `owns`, the build agent cannot edit the harness or the page under the row's
declared scope, so the row cannot fix #2239 as written. No open row or pull request covers
widening the owns (board, open PRs and register checked 21 Dec 2026).

## Ruling

Register Tier 2 row `PERF-phone-budget-2500-owns` (lane `perf-phone-budget-2500-owns`,
branch `agent/queue/perf-phone-budget-2500-owns`, packet
`docs/plans/PERF-phone-budget-2500-owns.md`, `syncedTo: D-943`, dependsOn none): in
`docs/plans/assignments.json`, widen `PERF-phone-budget-2500`'s `owns` to add
`scripts/perf-budget.mjs`, `scripts/perfBudget.test.ts`, `e2e/perfBudget.e2e.ts`,
`scripts/routePreload.ts`, `scripts/routePreload.test.ts`,
`scripts/prerender-public-pages.tsx`, `scripts/prerenderOutput.test.ts`,
`client/src/pages/Explore.tsx`, `client/src/pages/Explore.test.tsx`,
`client/src/pages/explore.test.tsx`, `docs/qa/perf-phone-budget-2500.md` and
`design/goal-ui/captures/perf-phone-budget-2500/**`, keeping the three existing paths and
every other row unchanged; run `node scripts/queueJsonCanonical.mjs --write` and
`validateAssignments` (must return `[]`). No code, test, schema, migration, switch,
environment key, dependency, price, money, login, identity, privacy, legal or ranking-order
change.

## Why 7/10

The row for open bug issue #2239 cannot edit the performance harness or `/explore` under its
declared `owns`, so the build would stop or drift outside its scope. **Strongest
counterargument:** ownership enforcement was removed on 20 Dec 2026 (founder: speed, not
gates), so the build can edit the files anyway; but the row's `owns` is still the declared
scope every reviewer and the packet read, and the neighbouring rows list the exact files.
Rated 7 not 8 because no runtime behaviour changes.

## Unchanged

No application runtime, schema, migration, switch, environment key, dependency, provider
call, price, money, login, identity, privacy or legal-text change.

## Status

- PERF-phone-budget-2500-owns: in progress — DeepSeek V4.1 Flash 1214 · 575e — 2026-12-21 — branch agent/queue/perf-phone-budget-2500-owns. Widened `PERF-phone-budget-2500`'s `owns` from 3 to 15 paths (the three existing docs paths plus the performance harness and `/explore` files); `queueJsonCanonical --check`, `taskRows --check` and `validateAssignments` return clean; PR opened.

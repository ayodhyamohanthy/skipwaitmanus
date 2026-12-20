# PERF-phone-budget-2500: open bug issue #2239 (six routes over the 2500 ms phone speed budget) has no open queue row — its covering row GROWTH-perf-budget is done (the benchmark) and the PERF-*-lcp rows target the 4000 ms LCP budget

| Field | Value |
|---|---|
| Task / tier | `PERF-phone-budget-2500` / Tier 2 |
| Lane / branch | `perf-phone-budget-2500` / `agent/queue/perf-phone-budget-2500` |
| Packet | `docs/plans/PERF-phone-budget-2500.md` |
| Checked | main `b22d4e2a8` (live API/web `bee08b7d4`, read 2026-12-21), D-941 |
| Depends on | none |

## Why

Open GitHub issue #2239 (labelled `bug`, opened 2026-12-06) reports the phone speed baseline
from PR #2216: all six routes exceed the 2500 ms budget at 390 px on throttled 4G
(`/` 6284.8 ms, `/explore` 7859.6 ms, `/requests` 7172.8 ms, `/referrer-home` 7002.5 ms,
`/queue` 7285.0 ms, `/inbox` 6972.7 ms; CI run 47663209357). The issue asks for a focused
trace/micro-measurement of the cold-load boundary and a fix carrier for the worst route
(`/explore`), keeping the 2500 ms target and leaving enforcement off until all six valid CI
samples meet it.

On main `b22d4e2a8`:

- `GROWTH-perf-budget` (the benchmark row, D-478) is marked done by the picker via merged
  PR #2216 (`2026-12-07`), so it no longer carries the fix.
- The open `PERF-*-lcp` rows target the 4000 ms live-QA LCP budget, not the 2500 ms phone
  speed budget: `PERF-explore-lcp` (D-521, Refs #2566), `PERF-jobs-lcp` (D-751),
  `PERF-signin-lcp` (D-543); `PERF-requests-usable` and `PERF-inbox-usable` are done.
- No open row mentions #2239 or the 2500 ms budget (assignments.json searched 21 Dec 2026).

No open row or pull request covers issue #2239 (board, open PRs and the register checked
21 Dec 2026).

## Ruling

Register Tier 2 row `PERF-phone-budget-2500` (lane `perf-phone-budget-2500`, branch
`agent/queue/perf-phone-budget-2500`, packet `docs/plans/PERF-phone-budget-2500.md`,
`syncedTo: D-941`, dependsOn none): reproduce the 2500 ms phone speed baseline on current
main with a focused trace/micro-measurement of the cold-load boundary (no assumption about
the cause, no rerun of the same slow baseline merely to seek green), fix the worst route
(`/explore`) first and then the remaining routes, keep real data readiness,
authentication/privacy and the 2500 ms target unchanged, and close issue #2239 only when a
matching valid CI sample meets the target on all six routes. Keep the `PERF-*-lcp` rows
(4000 ms LCP) and `GROWTH-perf-budget` unchanged. No schema, migration, switch, environment
key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Why 7/10

Issue #2239 is an open labelled bug with no open queue row: its covering row is the done
benchmark and the open performance rows use a looser 4000 ms LCP budget, so the 2500 ms
phone speed target has no fix carrier. **Strongest counterargument:** the 4000 ms LCP rows
already improve the same pages and the 2500 ms budget is a growth-checklist target rather
than a live-QA gate; but the issue stays open and labelled bug, and the benchmark's own
scope asks for a fix carrier for the worst route. Rated 7 not 8 because the 4000 ms rows
overlap the work and no user sees a wrong page.

## Unchanged

No application runtime, schema, migration, switch, environment key, dependency, provider
call, price, money, login, identity, privacy or legal-text change.

## Status

- PERF-phone-budget-2500: in progress — new-provider-18/deepseekv4.1-flash-1214 · 2e48 — 2026-12-21 — branch agent/queue/perf-phone-budget-2500
- Evidence (21 Dec 2026, local production build, 390×844, Slow 4G 150 ms/200 KB/s/93.75 KB/s, 4× CPU, cache disabled): baseline `/explore` 9581 ms and `/` 9044 ms (entry bundle 1,059,910 B uncompressed; index.html 83,657 B served for every route); after this branch `/explore` 3460 ms and `/` 4254 ms (entry bundle 549,158 B raw / 151 KB compressed; explore.html 21,350 B served for `/explore`). Cold-load boundary: the 1.06 MB entry bundle (7.5 s) and uncompressed transfer dominated; the local server served index.html for every route and no compression. Changes: clean URLs + brotli/gzip static serving; entry bundle cut to 549 KB raw (lazy signed-in shell/toaster/device prompt/install-push-badge UI/company SEO fallback/job-path redirect; deferred non-critical chrome; route flags and cookie-consent helpers split; zod jitless via zod/v4/core; /explore prefetch); landing font preloads removed from explore.html. Remaining gap: all six routes are still above the 2500 ms budget (the signed-in routes need the CI perf-budget sample); issue #2239 stays open until a matching valid CI sample meets 2500 ms on all six routes.

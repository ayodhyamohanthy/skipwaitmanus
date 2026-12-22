# PERF-first-api-cold-start

**Row:** `PERF-first-api-cold-start` · **Tier:** 2 · **Lane:** `perf-first-api-cold-start` · **Branch:**
`agent/perf/first-api-cold-start` · **Registered by:** D-1024 · **Status:** in progress — new-provider-19/deepseekv4.1-flash-1214 · 8455 — 2026-12-22 — branch agent/perf/first-api-cold-start

## The finding

The first `/api` request after a quiet spell pays a Cloudflare Container start of several seconds, and every page
whose first useful data comes from the API pays it.

Measured 21 Dec 2026 (web `433200ca9`, API `f53f70e31`), cold `/ask` at 360, iPhone Safari user agent, three runs:

| run | navigation to ask screen | the one `auth.me` request | share |
|---|---|---|---|
| 1 | 9176 ms | 8672 ms | 95% |
| 2 | 3728 ms | 3002 ms | 81% |
| 3 | 2710 ms | 1948 ms | 72% |

Warm, the same call is 947-1035 ms from inside the page and 120-213 ms from outside the browser over six `curl`
runs. So the endpoint's own work is a `ctx.user` read that answers in about a tenth of a second; the seconds are the
cold path.

## Cause, read from the code

- `src/worker.ts:129` — every `/api` request goes to one Cloudflare Container:
  `getContainer(env.SkipwaitApi, \`skipwaitmanus-api-${release}\`)`, wrapped in
  `fetchContainerWithStoppedRecovery` (`server/containerRecovery.ts`). Static assets do not: they are served by the
  Pages origin.
- `wrangler.jsonc:48-59` — the container is `basic` (1/4 vCPU, 1 GiB) in `WNAM` with `max_instances: 3` and **no
  `sleepAfter`**, so it stops on the platform default after idling and the next request starts it again.
- The page that notices it worst is the one that gates its first paint on an API answer. `/ask` did; the ask change
  (`ASK-usable-while-signin`) stops it from waiting, which hides the delay without shortening it.

## Options, with cost and what each buys

**The owner chose two and three together (21 Dec 2026), both free, sequenced three first** because it survives a
warm ping that is missed or blocked, then two on top. The same three cold runs at 360 are measured after each step
and the numbers reported, not the design. **The honest expectation to hold:** neither makes a cold start free; they
make it not the first thing a person waits on. If the real answer is that the container sleeps too aggressively for
a site with this traffic, that is a paid conversation and it is the owner's.

1. **A static shell that paints without the API.** The first paint stops depending on any API answer, so a cold
   start delays data rather than the page. Cost: client work on each surface that currently blocks on an API call
   before rendering, plus a rule for what a page shows while its data is in flight. Buys: the delay stops being a
   blank screen everywhere it is fixed; does not shorten the delay for anyone.
2. **A client-side warm ping on page load.** The shell fires a cheap `GET /api/health` as soon as it parses, so the
   container starts while the visitor is still reading rather than when they first need data. Cost: one extra
   request per visit, a small amount of container running time for visits that would never have called the API
   (bounded by `max_instances`), and a rule that the ping must be a request with no session and no writes. Buys:
   most of the start overlaps with page load, so the second request lands warm; does not help the first visitor
   after a long quiet spell, who pays the start in parallel rather than in series.
3. **Move the first paint's data off the container.** Serve the session-independent first data (directory, company
   page, job list) from a Worker-side read, a D1 snapshot, or the prerender that already runs at build time, leaving
   the container for what needs a session. Cost: the largest of the three, a real architectural change with a
   staleness question for each dataset. Buys: the only one that removes the delay from first paint rather than
   overlapping or hiding it.

**Not an option:** keeping the container warm. That is paid container hours and the owner's rule is no spend, so it
is not proposed by anyone on this work.

## Where "three" actually bites

On `/ask` the first paint already stops waiting on the API once `ASK-usable-while-signin` lands: the form renders and
only the commit waits, so the measured wait is the bundle rather than the container. The surfaces where option three
still has work are the ones whose first result *is* the API answer - `/explore` and `/jobs` - which the scorecard
already names ("Explore and Jobs first result under 2s"). Option two (the warm ping) is one small change in the
shell and helps every surface at once.

## Done means

A cold first `/api` request after an idle period answers inside the warm band, proven by the same three-run
measurement at 360 that produced the numbers above, with the run that shows it named.

## Status

- PERF-first-api-cold-start: in progress — new-provider-19/deepseekv4.1-flash-1214 · 8455 — 2026-12-22 — branch agent/perf/first-api-cold-start — option two (the warm ping) is already on main (`cffd3b34d`, PR #4379) and option three on `/ask` is `ASK-usable-while-signin`; `/jobs`' default first page is already edge-cached and D1-snapshotted (`PERF-jobs-cold`, `PERF-jobs-cold-snapshot`). This change adds the directory copy for `/explore`'s first paint: `shared/pageSnapshots.ts` gains `DIRECTORY_PATH`, `directorySnapshotKey`, `isDirectorySnapshotRequest` and `directoryEdgeCacheKey`; `src/pageSnapshots.ts` serves a fresh `GET /api/companies` copy from the edge cache then D1 (validated against `companyDirectoryResponseSchema`, age headers, 90-minute window), stores the first visitor's real answer in the background, and `warmDirectorySnapshot` refreshes it on the hourly cron (`src/worker.ts` `scheduled()`, after the jobs tick, even when `SNAPSHOT_COUNTRIES` is empty). Red-first `shared/pageSnapshots.test.ts` 23/23 and the worker suites 38/38 pass. The three cold runs at 360 after this change and the live readback remain unverified.

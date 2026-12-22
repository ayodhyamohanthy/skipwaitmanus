# WARM-jobs-page

**Row:** WARM-jobs-page · **Branch:** `agent/queue/warm-jobs-page` · opened 19 Dec 2026.

## Status

- WARM-jobs-page: done — 22ca2d322 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `e31868770` — [PR #3688](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3688) (head `0e3aea0bc`, merged 2026-12-19T17:52:56Z) is merged as `22ca2d322`, both ancestors of main and of the live web `a4f3ebfaa` and live API `c5538972f`; exact-head required CI passed on `0e3aea0bc` (typecheck, three unit shards, unit+component+route aggregate, e2e journeys, production build, queue gate, release captures plan, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). The workflow stays manual-only (`workflow_dispatch`; the 12-minute schedule was removed because GitHub dropped almost every scheduled run). After Pages recovered, the manual check passed on live web `a4f3ebfaa` and API `c5538972f`: `/jobs` answers 200 (42,831 bytes, TTFB 0.82 s) and the five country API queries answer 200 with usable content (India 6,000 jobs, United States 16,358, United Kingdom 1,476, Germany 1,459, Canada 1,407); fresh Chromium sessions at 1280x840 and 390x844 show the first visible job at 4.10 s and 4.43 s with the count line "6,000 jobs match this search" and no Cloudflare 1101 error. The first-visitor wait is still about 4-5 s (the container start is not removed; the free snapshot fix is named in the workflow comment as future work). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## First-visit baseline (19 Dec 2026)

The edge cache (`PERF-jobs-cold`, #3668) sped up repeat requests in the same region.
Signed-out measurements on `b4454422`:

| request | TTFB | cache |
| --- | --- | --- |
| `location=India&offset=0`, first | 3.02 s | `x-edge-cache: miss` |
| second and third | 0.085 s / 0.073 s | `cf-cache-status: HIT` |

The first job row appeared after 5 to 7 seconds in the Mumbai and Bengaluru probes. A seeker
opening the page needs that row to choose a job. API time to first byte (TTFB) measures only
part of that wait.

## Manual measurement

[#3688](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3688) removed the 12-minute schedule
after it produced zero runs in 38 minutes. Keeping a container running incurs charges (D-031,
D-1024). Leave the [workflow](../../.github/workflows/warm-jobs-page.yml) on `workflow_dispatch` only.
The separate [page snapshot code](../../src/pageSnapshots.ts) handles cached country results.

The workflow requests `https://skipwait.me/jobs`, then `/api/jobs/results?location=<country>&offset=0`
for each country below. It records TTFB, cache headers, bytes and status for every request before
failing if any response is non-200. Each country is a query filter. The timings describe the
runner's network location only.

## Live check (22 Dec 2026, 21:48–21:51 UTC)

GitHub listed zero workflow runs. Running the unchanged Bash step locally from `c5538972f`
against `skipwait.me` produced this summary at 21:50:45–21:51:16 UTC and exited 1:

| Request | TTFB (s) | `cf-cache-status` / `x-edge-cache` | Bytes | HTTP |
| --- | ---: | --- | ---: | ---: |
| `/jobs` | 0.770915 | dynamic/none | 17 | 500 |
| India | 4.620599 | none/miss | 101014 | 200 |
| United States | 5.045586 | none/miss | 123448 | 200 |
| United Kingdom | 5.309543 | none/miss | 111428 | 200 |
| Germany | 4.886268 | none/miss | 110745 | 200 |
| Canada | 4.641856 | none/miss | 110567 | 200 |

Separate body checks at 21:49 returned 50 jobs per country. API health and readiness passed
(`7eee15126`). Clean Chromium sessions at 1280×840 and 390×844 both showed Cloudflare error 1101
at `/jobs` with no web commit marker or job list. The HTML timing above measures the error response.

After Pages recovers, rerun the manual check, confirm six HTTP 200s with usable content, record
the web and API commits, and measure time to the first visible job in fresh desktop and phone
sessions. The removed schedule provides no day of runs to compare with the baseline.

## Not in scope

No paid service, no third-party uptime vendor, no change to the app, the cache, or any endpoint.

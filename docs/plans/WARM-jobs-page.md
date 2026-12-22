# WARM-jobs-page

**Row:** WARM-jobs-page · **Branch:** `agent/queue/warm-jobs-page` · opened 19 Dec 2026.

## Status

- WARM-jobs-page: **todo** — GPT-6.3 Astra (Xingchi 2) · 8471, 23 Dec 2026 IST — [#3688](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3688) merged as `22ca2d322`. All five country queries returned jobs, but `/jobs` failed on desktop and phone during [incident #4804](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4804#issuecomment-7969019879). First-visitor performance remains unverified.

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

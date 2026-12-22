# PERF-directory-first-paint: what /explore's first paint pays for (Refs #2566, D-521)

## Method

Headless Chrome (system `/opt/google/chrome`, driven by the repo's Playwright), 390 × 844 at deviceScaleFactor 2,
fresh context per run, cache disabled, and the live-QA throttle from `scripts/liveQaNetwork.mjs`
(`throttleSlow4G`): 150 ms latency, 200,000 B/s down, 93,750 B/s up, CPU 4×. `largest-contentful-paint` is
observed from an init script; transfer bytes are the sum of `transferSize` for same-origin resources.

Live `https://skipwait.me/explore`, 23 Dec 2026 01:20–01:28 IST.

## Results

| Condition | LCP (ms) | LCP element | Transfer | Resources |
| --- | --- | --- | --- | --- |
| app, cold (4 runs) | 2,752 / 2,728 / 2,772 / 2,724 | directory `LI` | 548,618 B | 125 |
| app, first visit in a fresh context (cache on) | 2,908 | directory `LI` | 548,214 B | — |
| app, repeat visits, same context | 1,424 then 860 | directory `LI` | 642 B | — |
| prerendered snapshot only, scripts blocked (3 runs) | 1,152 / 1,124 / 1,148 | `LI` from `explore.html` | 112,387 B | 77 |
| JavaScript disabled | not measurable (no observer) | snapshot, 7 `li` | 112,387 B | 145 |

`/api/companies` on its own: 138,594 B of JSON, 18,727 B Brotli on the wire (`content-encoding: br`),
`etag: W/"21d62-…"`, `cache-control: public, max-age=60`, and `If-None-Match` answers `304` (all checked live).

## What this says

`explore.html` already carries a directory snapshot that paints in about 1.13 s with 112 KB. The app then
downloads 436 KB more, replaces that snapshot, and paints the same kind of list at about 2.7 s. The JSON is
not the cost (18.7 KB Brotli, about 0.09 s at 200 KB/s) and the validator already works, so repeat visits are
already 0.86–1.42 s.

The first visit's LCP is therefore the app's own first-paint graph, not the directory read's payload: keeping
the snapshot as the first paint until the app's data is ready, or cutting the 436 KB the app loads before its
first list, is what moves the number.

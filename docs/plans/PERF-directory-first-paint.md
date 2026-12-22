# PERF-directory-first-paint: the /explore first paint waits on the directory read behind 548 KB of first-visit assets

| Field | Value |
|---|---|
| Task / tier | `PERF-directory-first-paint` / Tier 2 |
| Lane / branch | `perf-directory-first-paint` / `agent/queue/perf-directory-first-paint` |
| Packet | `docs/plans/PERF-directory-first-paint.md` |
| Checked | main `537140ec4`, Refs #2566, D-521 |
| Depends on | none |
| Priority | P1 by D-521 |

## Why

`/explore` is the first step of the request journey and D-438 puts its LCP at or below 4.0 s on slow 4G at
390. Measured 23 Dec 2026 01:20–01:23 IST at 390 × 844 with the live-QA throttle (150 ms latency,
200,000 B/s down, 93,750 B/s up, CPU 4×):

| Condition | LCP | `/api/companies` | Transfer, all same-origin |
| --- | --- | --- | --- |
| cold visit, cache disabled (4 runs) | 2,752 / 2,728 / 2,772 / 2,724 ms | starts 443 ms, answers 2,459 ms, 18,727 B br | 548 KB |
| first visit in a fresh context, browser cache on | 2,908 ms | starts 615 ms, answers 2,628 ms | 548 KB |
| repeat visit, same context | 1,424 ms then 860 ms | not requested (browser cache) | 642 B |

So the page is inside budget on a warm phone and near the edge cold. Two facts decide where the work is:

- **The validator already ships.** `GET /api/companies` answers `etag: W/"21d62-…"` with
  `cache-control: public, max-age=60`, and an `If-None-Match` request answers `304` (checked live
  23 Dec 2026). Repeat visits already pay nothing. There is no ETag leg left to build.
- **The payload is not the cost.** The same read is 138,594 B as JSON and 18,727 B on the wire
  (Brotli), about 0.09 s at 200 KB/s. It answers at 2.4–2.6 s in the throttled page because it
  competes with the 548 KB the first visit downloads beside it, and because the browser cannot even
  start it until the entry and the page chunk have executed under 4× CPU throttling.

The LCP element is a directory list item, so the first paint cannot happen until that read answers.
Getting the first screen of the directory out of the client fetch path is the change that moves LCP;
shrinking the JSON is not.

## What to build

1. **Server-render the first screen of the directory** into `explore.html` (the prerender path already
   writes that shell, and the route-preload graph already exists): the first N listed companies with
   the same markup the app renders for them, so the largest paint happens with the HTML and the
   client hydrates or replaces it. Keep the count line honest and keep the app's own read.
2. **Only if (1) is not enough**, trim what the first visit downloads beside it (the fonts and the
   shared chunks that end after 2.3 s in the same capture), following the measurement rather than
   this list.
3. No dependency, paid service, switch, environment key, price or schema change. No copy or visual
   change: the same companies, the same order, the same card markup.

## Acceptance

- Local slow-4G A/B at 390 on a production build, several paired runs of `/explore`, with the method
  and both numbers in `docs/qa/perf-directory-first-paint.md`: LCP before (2,724–2,908 ms cold today)
  and after, plus the transfer bytes and the moment `/api/companies` answers.
- The rendered first screen matches what the app shows (same companies, order and card content);
  search, location, Try: chips and the Ask drawer unchanged at 1280 and 390; keyboard and screen-reader
  behaviour unchanged.
- Required CI green, merged with current main. After deploy, a signed-in live QA network-public run at
  390 on a release containing the merge shows `/explore` LCP at or below 4,000 ms (D-438); the QA
  filer closes #2566 on that pass (D-409).

## Status

- PERF-directory-first-paint: measured 23 Dec 2026 01:20–01:28 IST — `explore.html`'s prerendered directory snapshot paints LCP 1,124–1,152 ms with 112,387 B; the app then downloads 436 KB more, replaces it, and paints the same kind of list at 2,676–2,908 ms cold, while repeat visits are 860–1,424 ms with nothing re-fetched. `GET /api/companies` is 18,727 B Brotli on the wire with a working ETag/304, so neither the payload nor the validator is the cost. The first visit's LCP is the app's own first-paint graph: keep the snapshot as the first paint until the app's data is ready, or cut what the app loads before its first list. Method and numbers in `docs/qa/perf-directory-first-paint.md`.
- 23 Dec 2026: registered from the live measurement above (Instinct task lane, main `537140ec4`).

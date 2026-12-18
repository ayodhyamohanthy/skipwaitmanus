# PERF-signed-in-route-preload: local slow-4G A/B (Refs #2178)

## What changed

Cloudflare Pages had no file for `/inbox` or `/referrer-home`, so it served both the landing page's `index.html`. That
file holds a hidden landing snapshot and does not preload either page's code. Prerender now writes `inbox.html` and
`referrer-home.html`: the app shell with an empty `#root` and the same head and boot scripts, plus module preloads for
the route's lazy page levels (`scripts/routePreload.ts`, `SIGNED_IN_ROUTE_MODULES`):

- `/inbox`: `UnifiedInbox` and `GoalInbox`, 10 modules (about 17.7 KB);
- `/referrer-home`: `ReferrerHome`, 10 modules (about 32.7 KB).

## How it was measured

`design/goal-ui/captures/perf-signed-in-route-preload/capture.mjs` is the BUG-2178 harness, unchanged in what it
measures:

- the same synthetic verified referrer, 700 ms API answers and Brotli-5 assets;
- the same `throttleSlow4G` from `scripts/liveQaNetwork.mjs`: 150 ms latency, 200,000 B/s down, 4× CPU;
- the same budgets, primary-action selector, privacy canaries, write blocking and overflow checks.

It runs one production build (`VITE_APP_ID=skipwait vite build` and the prerender step, source `6039439ab` plus this
change, manifest `22ed4160a537…`) and serves it two ways in alternating fresh browsers:

- **landing**: `/inbox` answered with `index.html`, as Pages serves it today;
- **shell**: `/inbox` answered with `inbox.html`, as Pages serves a route's own file.

The device holds the `sw-signed-in` mark, as live QA's signed-in phone does. Only the HTML differs.

## Results (390 × 844, four pairs per route, every sample GREEN)

| Route | Measure | landing | shell | Change |
| --- | --- | --- | --- | --- |
| `/inbox` | LCP (ms) | 3792, 3540, 3516, 3528 (mean 3594) | 3156, 3088, 3144, 3028 (mean 3104) | −490 |
| `/inbox` | Review usable (ms) | 4304, 4063, 4055, 4044 (mean 4117) | 3799, 3713, 3773, 3658 (mean 3736) | −381 |
| `/referrer-home` | LCP (ms) | 3400, 3396, 3384, 3404 (mean 3396) | 3168, 3092, 3112, 3152 (mean 3131) | −265 |

- Every pair improved.
- In the waterfall, the shell starts `UnifiedInbox` and `GoalInbox` at 179 ms, while the landing HTML starts them only
  at 3108 ms and 3300 ms, after the entry has run.
- No page errors, no writes and no overflow in any sample.
- The rendered inbox is the same in both versions: [landing](../../design/goal-ui/captures/perf-signed-in-route-preload/inbox-landing-390.png)
  and [shell](../../design/goal-ui/captures/perf-signed-in-route-preload/inbox-shell-390.png).
- Raw summaries: `results-inbox.json` and `results-referrer-home.json` in the same folder.

## What this does not prove

This is a local synthetic measurement, not live speed. Live referrer-journey runs 48664359562 and 48665561920 measured
`/inbox` LCP at 4168 ms and 4100 ms, about 550 ms above this harness's landing figure, because of real network, CDN
and third-party conditions.

Live acceptance is a referrer-journey Live QA run on a web release that contains this change and shows:

- `/inbox` LCP under 4000 ms and usable under 5000 ms;
- `/referrer-home` within its limits.

The QA filer then closes #2178 (D-409). Until then the live improvement is unverified.

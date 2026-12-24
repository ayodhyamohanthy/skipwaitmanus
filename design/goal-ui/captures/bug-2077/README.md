# #2077: `/inbox` on slow 4G

The live referrer-journey run 47284719130 measured `/inbox` at 390 px on the slow-4G profile (150 ms latency, 200 kB/s down, 4× CPU) at LCP 4,060 ms and a usable main action at 5,529 ms. The budgets are 4,000 and 5,000 ms (`NETWORK_BUDGET`).

## Two causes

1. **A three-step chain of requests.** The inbox asked for the sign-in check, then the access check, then the two request lists, each one waiting for the one before. `GET /api/referrer/home-bundle?parts=inbox` now returns the server's verified-referrer verdict and both lists in one call. The inbox sends it alongside the access check. For an account that isn't verified, the server reads no inbox and records no inbox view. The rows appear only once the shared access verdict says verified. If the bundle is missing a list, the page falls back to the two separate reads.
2. **A 113 kB landing photo on every page.** Every route is served the same HTML shell, and that shell carries the landing page's prerendered snapshot. On a phone the desktop half of the snapshot is hidden, but the browser still downloaded its banner photo, competing with the app's own code. The photo now loads lazily in both the page and the snapshot, with its size reserved. On a phone it is never downloaded. On desktop it loads as the visitor nears it.

## Local measurement

Built app served over HTTP with brotli, and the slow-4G profile as the live run. API answers are mocked with a 700 ms delay to match the live round trip. Each figure is the median of 5 runs; the first run of each set is a cold outlier.

| `/inbox` at 390, verified referrer | LCP | usable |
|---|---|---|
| before | 3,620 ms | 5,415 ms |
| one call for the referring side | 3,676 ms | 4,678 ms |
| plus the lazy landing photo | **3,036 ms** | **4,114 ms** |

The landing page at 390 px, signed out, on slow 4G: the banner was downloaded before (1 request) and isn't now (0). LCP was 4,592 ms before and 3,740 ms after (median of the last three runs).

Downloading the inbox's code in parallel with the page code was also tried. It moved neither number, so it was dropped.

## Captures

- `inbox-referrer-1280.png` and `inbox-referrer-390.png`: the built inbox as a verified referrer with one new request. They are pixel-identical to the same capture of the build before the change. No overflow, no alert and no page error at either width.
- `landing-band-1280.png`: the desktop landing band. The photo still loads and renders at 508 × 339, the same size as before.
- `landing-390.png`: the phone landing, unchanged (the photo was never shown there).

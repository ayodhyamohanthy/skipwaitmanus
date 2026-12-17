# PERF-signin-lcp: local slow-4G A/B (Refs #2664)

## What changed

Cloudflare Pages had no file for `/sign-in`, so it served the landing page's `index.html`: a hidden
landing snapshot with no preload for `src/pages/SignIn.tsx`, so the lazy SignIn chunk was requested
only after the app entry finished. Prerender now writes `sign-in.html` as a bare shell (the same
head and boot scripts, an empty `#root`, no landing snapshot) with the SignIn static graph
preloaded (`scripts/routePreload.ts`, `ROUTE_SHELL_MODULES`; the shared list also holds `/inbox`
and `/referrer-home`).

The `/sign-in` graph is 22 module preloads and 1 stylesheet: at Brotli-5 about 86.2 KB of modules
and 57.0 KB of CSS, the largest row being the `SignIn` chunk itself at 15.7 KB.

## How it was measured

`design/goal-ui/captures/perf-signin-lcp/measure.mjs` runs one production build (`pnpm build` on
branch `agent/queue/perf-signin-lcp`, commit `2dd567c5c`) and serves it two ways in alternating
fresh browsers, with Brotli-5 assets like the CDN:

- **before**: `/sign-in` answered with `index.html`, as Pages served it;
- **after**: `/sign-in` answered with `sign-in.html`, as Pages serves a route's own file.

Both arms use the live-QA throttle (`scripts/liveQaNetwork.mjs`): 150 ms latency, 200,000 B/s
down, 93,750 B/s up, 4× CPU, cache disabled. Only the HTML differs between the two arms.

## Results (390 × 844, four pairs)

| Measure | before | after | Change |
| --- | --- | --- | --- |
| LCP (ms) | 3512, 3476, 3512, 3468 (mean 3492) | 2960, 2952, 2956, 2960 (mean 2957) | −535 ms (−15%) |
| SignIn chunk starts (ms) | 2572–2603, after the entry finished | 7–9, with the HTML | about 2.6 s earlier |

- Every pair improved.
- The LCP element in both arms is the legal paragraph at the bottom of the sign-in card.
- No landing snapshot reaches the sign-in shell (`snapshot: false` in both arms; title
  `Sign in · skipwait.me`).
- The visible page is the same: 390 shows "What brings you here?" and 1280 shows "Sign in to find
  or give a referral." with the email field. Captures:
  [390](../../design/goal-ui/captures/perf-signin-lcp/sign-in-after-390.png) and
  [1280](../../design/goal-ui/captures/perf-signin-lcp/sign-in-after-1280.png).
- Raw summaries: `design/goal-ui/captures/perf-signin-lcp/results.json`.

## What this does not prove

This is a local synthetic measurement, not live speed. Signed-in Live QA `network-public` measured
`/sign-in` LCP at 4004–4236 ms on 16–17 Dec (#2664); the local harness runs about 500 ms lower
than live because of real network, CDN and third-party conditions. Live acceptance is a signed-in
Live QA `network-public` run at 390 on a web release that contains this change and shows `/sign-in`
LCP at or below 4000 ms. The QA filer then closes #2664 (D-409). Until then the live improvement
is unverified.

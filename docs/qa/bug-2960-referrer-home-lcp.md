# BUG #2960: `/referrer-home` slow-4G LCP (Refs #2960)

## Reported

Referrer-journey Live QA run
[50095792632](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50095792632)
on release API `ad248de4` / web `49cf6451` measured `/referrer-home#slow-4g` at 390 (signed in
through the app, no referrer data loaded yet) at **LCP 4076 ms** (primary action usable
4071 ms) against the 4000 ms budget.

## Reproduction (live, before fix)

Two fresh 390 × 844 contexts on live `https://skipwait.me/referrer-home` with the live-QA
slow-4G throttle (`scripts/liveQaNetwork.mjs`: 150 ms latency, 200,000 B/s down, 93,750 B/s up,
4× CPU, cache off, service workers blocked) on live web `68417eebc`:

| Run | LCP (ms) | Document response (ms) | Entry `index-*.js` end (ms) | Reveal fonts start → end (ms) |
| --- | --- | --- | --- | --- |
| 1 | 4192 | 763 | 3400 (320,238 B) | 3537 → 4159–4175 |
| 2 | 4468 | 947 | 3619 (320,238 B) | 3794 → 4375–4450 |

The LCP element in both runs was `H1.text-g-display.text-g-ink` "Help people get referred at
your company." Both runs also requested the two landing-only font preloads
(`/brand/landing/fonts/sw-instrument-sans-500.woff2` and `-400.woff2`, 36,080 B total) at
749–943 ms, before the entry script finished.

This probe used a signed-out fresh context because the demo credentials live only in Actions
secrets (D-373); the shell HTML, entry script, route preloads and reveal fonts are identical
to the signed-in first visit, and the measured LCP element is the same `H1` the signed-in
fixture measures below. The signed-in failure is the artifact above; the cause it exposed is
shared by every private route shell.

## Cause

`referrer-home.html` is a private route shell built from the landing's `index.html` template
(Refs #2178, #2664), so it still carried the landing's two `SW Instrument Sans` font preloads.
No private route renders `.sw-landing`: goal pages use `Instrument Sans` from
`@fontsource`, and `client/src/main.tsx` keeps the app hidden until its four reveal weights
load, starting only after the entry script executes. On a slow phone the 34 KB of unused
landing-font preloads shared the 200 KB/s pipe with the 296–320 KB entry script, blocking CSS
and 22 route-preload chunks; once the entry finished, the four reveal fonts took the last
~0.5 s before LCP. The same unused preloads were on `inbox.html`, `sign-in.html` and
`requests.html`.

## Fix

- `scripts/prerender-public-pages.tsx`: the private route shells (`/inbox`, `/referrer-home`,
  `/sign-in`, `/requests`) are written from the landing-font-free template
  (`withoutLandingFontPreloads`), the same template the company shell already uses
  (Refs #2344) and `/jobs` uses (Refs #2880). The page modules, route preloads, DOM and JS are
  unchanged; only the two unused font preload tags leave the shell head.
- Tests: `scripts/prerenderOutput.test.ts` pins that the landing font preloads stay out of
  `app-shell.html` and every private route shell while remaining on public routes, both
  without a manifest and with the full route-graph manifest.

## Local paired A/B (production build, 390 × 844)

One production build (`pnpm build` with the Pages workflow env flags) served with Brotli-5:
baseline re-inserts the two landing font preloads into `referrer-home.html`, candidate is
the built fixed shell; the bundle, fixtures and throttle are identical. Each sample is a
fresh Chromium context with the signed-in referrer fixture (empty queue, 700 ms API answers),
service workers blocked. Four alternating pairs:

| Sample | baseline LCP (ms) | candidate LCP (ms) |
| --- | --- | --- |
| 1 | 3308 | 3068 |
| 2 | 3264 | 3072 |
| 3 | 3248 | 3076 |
| 4 | 3244 | 3072 |
| Mean | 3266 | 3072 |

**−194 ms (−5.9%)** on mean LCP; 4/4 GREEN in both phases (heading unchanged, document width
390, no blocked writes or page errors). One 1280 × 900 pair: baseline 3416 ms → candidate
3156 ms (GREEN, heading unchanged, no overflow).

An earlier separate experiment that additionally preloaded the four `Instrument Sans` reveal
fonts was worse (3205 ms vs 3063 ms without it) and was discarded.

## Unverified

This is a local synthetic measurement plus a live read-only probe. Live acceptance is a
dispatched referrer-journey Live QA run at 390 on a web release containing this change
showing `/referrer-home` LCP at or below 4000 ms; the QA filer closes #2960 on that passing
run (D-409).

## Outcome

While this branch was being measured, a later referrer-journey Live QA run
[50106717521](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50106717521) on web
`e819e5570` / API `8054e337a` measured `/referrer-home#slow-4g` LCP **3660 ms** (primary
action usable 3666 ms) and the QA filer closed #2960 at 2026-12-17T16:56:52Z (D-409). No pull
request was opened for this closed issue; the verified fix on this branch remains available
for the parallel `PERF-referrer-home-lcp` row (D-549).

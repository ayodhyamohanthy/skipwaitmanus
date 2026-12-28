# BUG #5089: `/referrer-home` slow-4G LCP over 4000 ms from the larger React H1 repaint (Refs #5089)

## Reported

Signed-in Live QA `referrer-journey` measured `/referrer-home#slow-4g` at 390px with **LCP 4036 ms**
(budget 4000 ms) on release API/web `45c596f6c` ([run 51399751248](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51399751248)).
The same run's `/inbox#slow-4g` passed (LCP 1980 ms, primary action usable 4337 ms).

## Reproduction (live, before fix)

Three fresh 390 × 844 contexts on live `https://skipwait.me/referrer-home` with the live-QA slow-4G
throttle (`scripts/liveQaNetwork.mjs`: 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache
off, service workers blocked):

| Run | First LCP | Second LCP | LCP element |
| --- | --- | --- | --- |
| 1 | 2816 ms (snapshot P, 390×72) | **4488 ms** | React H1 `text-balance text-g-display text-g-ink` (358×108) |
| 2 | 2472 ms (snapshot P, 390×72) | **4452 ms** | React H1 (358×108) |
| 3 | 2404 ms (snapshot P, 390×72) | **4408 ms** | React H1 (358×108) |

The `/inbox` control measured a single LCP at 2388–3480 ms (the snapshot P is larger than the React P).

## Cause

The `/referrer-home` snapshot H1 in `scripts/prerender-public-pages.tsx` was a plain `<h1>` (600 weight,
default size), while the React H1 uses `text-balance text-g-display text-g-ink` (28px, 700 weight). The
snapshot P painted at ~2.4–2.8 s, but the larger React H1 painted at ~4.4 s and became the new LCP,
over the 4000 ms budget. The earlier `PERF-referrer-home-lcp` A/B measured the React H1 as the LCP at
~3.05 s when the shell had an empty `#root`; the snapshot added later made the first paint earlier but
left the React H1 larger.

## Fix

- `scripts/prerender-public-pages.tsx`: the `/referrer-home` snapshot H1 now carries the same
  `text-balance text-g-display text-g-ink` classes as the React H1, so the snapshot H1 is the largest
  element and the later React H1 is not a larger repaint. No copy, layout, URL, privacy or action change.
- `scripts/prerenderOutput.test.ts`: red-first assertion that `referrer-home.html` carries the display
  classes on the snapshot H1.

## Local production build (390 × 844, slow-4G)

Three fresh contexts on the built `dist/public/referrer-home.html` with Brotli-5 assets:

| Run | LCP | LCP element | LCP entries |
| --- | --- | --- | --- |
| 1 | 3260 ms | snapshot H1 (108px) | 1 |
| 2 | 3108 ms | snapshot H1 (108px) | 1 |
| 3 | 3168 ms | snapshot H1 (108px) | 1 |

No second React H1 LCP entry appears.

## Tests

- Red first: `scripts/prerenderOutput.test.ts` failed before the change (`referrer-home.html` had a plain
  `<h1>`), then passed after it.
- Focused: `scripts/prerenderOutput.test.ts`, `scripts/routePreload.test.ts`,
  `client/src/pages/referrerHome.test.tsx`, `client/src/pages/referrerHomeGoal.test.tsx`,
  `client/src/pages/referrerHomeThankYous.test.tsx`, `client/src/pages/referrerHomeCapacityTruth.test.tsx`
  — 6 files, 184 tests passed.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass.

## Unverified

Required CI, merge, deploy and a matching signed-in Live QA `referrer-journey` run at 390 on a release
containing this change showing `/referrer-home` LCP at or below 4000 ms. The QA filer closes #5089 on
that passing run (D-409).

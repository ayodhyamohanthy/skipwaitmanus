# PERF-referrer-routes-lcp: signed-in referrer routes slow-4G A/B (390 and 1280)

## What was reported

The clean slow-4G probe [run 50131142658](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50131142658)
on release `f7f552a7` measured LCP over the 4000 ms budget on four signed-in referrer routes: `/queue` 4028 ms
(390), `/settings` 4120 ms (390), `/verify` 4328 ms (390) and `/referrer/impact` 4244 ms (390) and 5476 ms (1280).
None had its own shell or page preload in `scripts/routePreload.ts`. Evidence:
[`referrer-timing-run1.json`](../../design/goal-ui/captures/quality-referrer/a11y-20261217/referrer-timing-run1.json)
and [`PROOF.md`](../../design/goal-ui/captures/quality-referrer/PROOF.md).

## Method

- **Build:** production bundle at commit `553ba274e` (`VITE_APP_ID=skipwait pnpm build`; Vite, the prerender step,
  and the server bundle). Vite manifest SHA-256 `138e7bfe9cd44a5e93f1ca0710c443f2415ca5be509ee18e20beecf4bed14b5f`.
  Same build for every sample.
- **Harness:** [`design/goal-ui/captures/perf-referrer-routes-lcp/capture.mjs`](../../design/goal-ui/captures/perf-referrer-routes-lcp/capture.mjs),
  adapted from `design/goal-ui/captures/perf-signed-in-route-preload/capture.mjs` with the same throttle, budgets,
  fixtures and privacy checks. Raw per-sample results were written outside the workspace; the committed summaries
  are `design/goal-ui/captures/perf-referrer-routes-lcp/results-<route>.json`.
- **Fixture:** one synthetic signed-in verified referrer (`auth.me`, verified access for `example.com`), 700 ms API
  answers, Brotli-5 assets served from the local production build, `sw-signed-in=1`, no writes and no external
  origins. Per route: `/queue` empty inbox; `/settings` account preferences; `/verify` the existing entry page and
  referrer reads; `/referrer/impact` a zero-count impact summary.
- **Network:** `throttleSlow4G` from `scripts/liveQaNetwork.mjs` (150 ms latency, 200,000 B/s down, 4× CPU); fresh
  browser and context per sample; service workers blocked; every non-GET request and every external origin blocked.
- **A/B:** each pair serves the route from **landing** (what Cloudflare Pages serves today: the landing fallback
  `index.html` for `/queue`, `/settings` and `/referrer/impact`; its own entry HTML `verify.html` for `/verify`)
  and then **shell** (the same HTML with the route page's Vite manifest preloads added exactly as
  `scripts/routePreload.ts` adds them). The bundle, fixtures and network are identical; only the HTML differs.
  Three pairs at 390 × 844 and two pairs at 1280 × 900 per route; the shell response is measured before any code
  change, so no route ships a shell unless the A/B reproduces the over-budget LCP.

## Results (budgets: LCP ≤ 4000 ms, heading usable ≤ 5000 ms)

### /queue — not reproduced, no code change

| Width | Landing LCP (ms) | Landing mean | Shell LCP (ms) | Shell mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 3948, 3932, 3792 | 3891 | 3572, 3560, 3508 | 3547 |
| 1280 × 900 (2 pairs) | 3856, 3932 | 3894 | 3412, 3424 | 3418 |

Every sample was GREEN: the landing LCP stays under 4000 ms (worst 3948 ms), so the over-budget live sample did
not reproduce. The shell is ~344 ms faster at 390 and ~476 ms faster at 1280; recorded only, no change.

### /settings — not reproduced, no code change

| Width | Landing LCP (ms) | Landing mean | Shell LCP (ms) | Shell mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 3880, 3936, 3896 | 3904 | 3576, 3576, 3596 | 3583 |
| 1280 × 900 (2 pairs) | 3760, 3844 | 3802 | 3496, 3656 | 3576 |

Every sample was GREEN: the landing LCP stays under 4000 ms (worst 3936 ms), so the over-budget live sample did
not reproduce. Recorded only, no change.

### /verify — not reproduced, no code change

`/verify` already has its own HTML entry page (`verify.html`, QUALITY-public-agent-read), so its landing phase
measures that page. Its LCP is a static paint at ~1.1 s, well under budget; the Verify page chunk starts ~270 ms
earlier with preloads (heading usable mean 3301 → 3033 ms at 390, 3318 → 3015 ms at 1280) but the LCP overrun
does not reproduce.

| Width | Current-page LCP (ms) | Mean | With Verify preloads LCP (ms) | Mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 1100, 1100, 1120 | 1107 | 1272, 1272, 1284 | 1276 |
| 1280 × 900 (2 pairs) | 1116, 1108 | 1112 | 1260, 1280 | 1270 |

Every sample was GREEN (heading usable 3289–3332 ms current, 3006–3066 ms with preloads). Recorded only, no change.

### /referrer/impact — reproduced at both widths, shell added

Every landing sample is RED (LCP over 4000 ms) at both widths; every shell sample is GREEN (LCP ≤ 4000 ms and
heading within 5000 ms):

| Width | Landing LCP (ms) | Landing mean | Shell LCP (ms) | Shell mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 4700, 4440, 4724 | **4621** (0/3 GREEN) | 3804, 3884, 3924 | **3871** (3/3 GREEN) |
| 1280 × 900 (2 pairs) | 4572, 4452 | **4512** (0/2 GREEN) | 3712, 3964 | **3838** (2/2 GREEN) |

The shell is 750 ms faster at 390 and 674 ms faster at 1280; heading usable follows LCP closely. No writes, page
errors or horizontal overflow in any sample, and document width equals the viewport at both widths. Shell captures:
[`referrer-impact-shell-390.png`](../../design/goal-ui/captures/perf-referrer-routes-lcp/referrer-impact-shell-390.png),
[`referrer-impact-shell-1280.png`](../../design/goal-ui/captures/perf-referrer-routes-lcp/referrer-impact-shell-1280.png).

## Change

- `scripts/routePreload.ts`: `ROUTE_SHELL_MODULES["/referrer/impact"]` lists both lazy levels in load order
  (`src/pages/ReferrerImpact.tsx`, `src/pages/goal/referrer/GoalReferrerImpact.tsx`).
- `scripts/prerender-public-pages.tsx`: creates the route shell's parent directory before writing, so the nested
  shell land at `dist/public/referrer/impact.html`.
- `scripts/routePreload.test.ts` and `scripts/prerenderOutput.test.ts`: red-first expectations (3 failures before
  the change; 72 tests pass after) pin the shell entry, the router/lazy imports, the emitted file and its preload
  graph (`ReferrerImpact`, `GoalReferrerImpact`, their static imports and CSS, not the later admin chunk).
- Production build on this branch emits `dist/public/referrer/impact.html` with the preload links; the rest of the
  HTML, page content, API flow, access rules and copy are unchanged. No route without a reproduced A/B changed.

## Still unverified here

Exact-head required CI, merge, deploy, the post-deploy live evidence for `/referrer/impact` (1280 and 390), and a
fresh live QA probe reading of the four routes. No login, money, price, legal-text, service, secret or dependency
change.

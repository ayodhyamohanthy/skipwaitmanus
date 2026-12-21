# PERF-jobs-lcp: /jobs slow-4G measurement at 390 (Refs #3528, D-738)

## What was reported

Signed-in Live QA `network-public` measured `/jobs` at 390px with **LCP 4232 ms** (budget 4000 ms) and
**commit usable 6480 ms** (budget 5000 ms) on release API/web `cf8a4695`
([run 50448562678](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50448562678), issue #3528).

## Method

- **Build:** production build at `425debbb7` (`pnpm build` with the Pages build's public env:
  `VITE_WORKOS_CLIENT_ID`, `VITE_GOOGLE_ONE_TAP_CLIENT_ID`, `VITE_WORKOS_ENABLED=true`,
  `VITE_COMPANY_TYPEAHEAD=true`, `VITE_BYOR_LINK=true`, `VITE_SHARE_IMPACT_CARD=true`,
  `VITE_COMPANY_CLAIM=true`, `VITE_BONUS_PAGES=true`). `dist/public/jobs-shell.html` carries the `/jobs`
  lazy page graph (29 modulepreloads including `JobExplorer` and `JobsResultsPage`).
- **Harness:** [`design/goal-ui/captures/perf-jobs-lcp/capture.mjs`](../../design/goal-ui/captures/perf-jobs-lcp/capture.mjs)
  serves `dist/public` with Brotli-5 assets, serves `/jobs` from `jobs-shell.html`, and proxies public GET
  `/api/*` reads to `https://skipwait.me`. Same throttle and selector as `scripts/live-qa-network.mjs`:
  390 × 844 (and 1280 × 900), 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache off, service
  workers blocked, fresh context per sample; LCP via `PerformanceObserver`; commit usable via
  `form[role="search"] button[type="submit"], [data-g-primary="true"]`; 4 s settle after commit.
- **Live comparison:** the same throttle and selector against `https://skipwait.me/jobs` (web `86ae8c465`,
  API `f13d1ede8`) with a request waterfall.

## Local production build (static `jobs-shell.html`, TTFB ~0.2 s)

| Width | Sample | LCP (ms) | Commit usable (ms) | LCP element |
|---|---|---:|---:|---|
| 390 × 844 | 1 | 3180 | 3176 | H1 "Browse roles worth a referral." |
| 390 × 844 | 2 | 3168 | 3165 | H1 "Browse roles worth a referral." |
| 390 × 844 | 3 | 3144 | 3143 | H1 "Browse roles worth a referral." |
| 1280 × 900 | 1 | 3140 | 3137 | P "Counts show matches with the other filters applied…" |
| 1280 × 900 | 2 | 3124 | 3121 | P "Counts show matches with the other filters applied…" |
| 1280 × 900 | 3 | 3164 | 3160 | P "Counts show matches with the other filters applied…" |

Every sample is GREEN (LCP ≤ 4000 ms, commit ≤ 5000 ms). The listing renders (2,935 jobs match; job rows
and "Details"), the job drawer opens with the full description at 1280 and 390, no horizontal overflow, and
no page errors. The local server rejects POSTs (405 `/api/auth/one-tap/ceremony`), which is a harness
artifact, not a page failure.

## Live page (web `86ae8c465`, 390 × 844, same throttle)

The live `/jobs` HTML is served by the Pages Function `functions/jobs/index.ts`, which waits for
`/api/jobs/results` before sending the HTML (server-rendered list for no-JS readers, D-612/D-443).

| Live read | Value |
|---|---|
| `GET https://skipwait.me/jobs` TTFB | 1.45–1.55 s (one cold 3.17 s) |
| `GET https://skipwait.me/api/jobs/results?location=India&offset=0` | 1.52–1.78 s (108,584 B) |
| Live entry `index-CH1U9K7m.js` | 364,720 B Brotli on the wire (1,168,539 B raw), 1516–4781 ms in the waterfall |
| Live `/jobs` commit usable | 4956–7608 ms across samples (baseline 5514/6622, 7608/4956, 5374/7081) |
| Live `/jobs` LCP | 2628–5252 ms across samples (noisy; some samples over 4000 ms) |

Waterfall (one 390 sample): HTML 16–1551 ms; entry + 29 modulepreloads + CSS start at 1516 ms; entry ends
4781 ms; commit 5374 ms; `/api/jobs/results` starts 5792 ms (after commit) and ends 7035 ms.

Live A/B variants (route-intercepted HTML, two samples each):

| Variant | Commit usable (ms) |
|---|---|
| baseline | 5514, 6622 |
| no modulepreloads | 5373, 5292 |
| five main page chunks only | 5346, 5068 |
| entry `fetchpriority="high"` | 5293, 4941 |
| entry high + preloads low | 5143, 5191 |
| preload the entry script | 6983, 6863 |

No variant is reliably under 5000 ms: the HTML TTFB (~1.5 s, the Pages Function waiting for the API) and
the 364 KB Brotli entry are outside this row's `owns`.

## Cause and scope question

The local production build with the `/jobs` shell (PR #3531) is GREEN at both widths. The live page's
remaining overrun is the Pages Function's server-side wait for `/api/jobs/results` before sending the HTML
(1.5 s TTFB) plus the live entry size (364 KB Brotli with the Pages env). The fix is to stream the shell
immediately and inject the server-rendered list when the API answers (keeping the no-JS list and the same
visible page), which needs `functions/jobs/index.ts` and `shared/jobsListPageHtml.ts` — neither is in this
row's `owns` (`scripts/routePreload.ts`, `scripts/prerender-public-pages.tsx`, `client/src/pages/JobExplorer.tsx`,
`client/src/pages/jobs/**`, docs and captures). `P0-jobs-page-fallback` (PR #3571) also touches
`functions/jobs/index.ts`.

The row is reported blocked asking the CEO to widen its `owns` to include `functions/jobs/index.ts` and
`shared/jobsListPageHtml.ts` (and `docs/plans/assignments.json` for the row state), or to route the
streaming change through `P0-jobs-page-fallback`.

## Streamed Pages Function (D-744)

`functions/jobs/index.ts` now streams the `/jobs` shell before `/api/jobs/results` answers: the first chunk
is the rewritten shell head through the opening `#root` (title, description, canonical, social tags and the
`/jobs` modulepreload graph), and the second chunk injects the server-rendered list, the closing root, the
ItemList JSON-LD and the shell tail when the API answers. Page 1 GET streams; pages past the end and HEAD
keep the full render because the clamped canonical needs the API total. A failed API after the shell is sent
closes the shell without the list (the app renders its own fallback); an unreadable shell or an API failure
before the shell is ready keeps the existing `context.next()` fallback.

The capture harness now runs the real `onRequest` with the built `dist/public/jobs-shell.html` and proxies
`/api/*` to the live API, so the measurement includes the streamed response and the injected list. Same
throttle, selectors and 4 s settle as above; `PERF_SAMPLES=3 pnpm exec tsx design/goal-ui/captures/perf-jobs-lcp/capture.mjs`.

| Width | Sample | TTFB (ms) | LCP (ms) | Commit usable (ms) | LCP element |
|---|---|---:|---:|---:|---|
| 390 × 844 | 1 | 168 | 2188 | 3475 | LI job row |
| 390 × 844 | 2 | 160 | 1780 | 3477 | LI job row |
| 390 × 844 | 3 | 161 | 1772 | 3478 | LI job row |
| 1280 × 900 | 1 | 163 | 1784 | 3480 | P "Search published roles…" |
| 1280 × 900 | 2 | 160 | 3784 | 4420 | P "Search published roles…" |
| 1280 × 900 | 3 | 162 | 1740 | 3493 | P "Search published roles…" |

Every sample is GREEN (LCP ≤ 4000 ms, commit usable ≤ 5000 ms). The streamed TTFB is 160–168 ms instead of
the live 1.45–1.55 s, and the browser starts the entry and modulepreload downloads while the API is still
pending. The listing renders, the job drawer opens and the screenshots are in this folder; the only failed
request is the harness's 405 `/api/auth/one-tap/ceremony` artifact. The 1280 sample 2 is the slowest
(3784/4420 ms) and still inside both budgets.

## PERF-jobs-lcp-live: the remaining live cause and fix (D-925, Refs #3633)

Measured 21 Dec 2026 on live web `1bec87b3` (API `d9d5eb90d`) at 390 × 844 with the live QA throttle,
selectors and GET-only network guard (`design/goal-ui/captures/perf-jobs-lcp/live.mjs`,
`live-waterfall-390.json`):

| Live sample | TTFB | Document response end | DOMContentLoaded | LCP | Commit usable |
|---|---:|---:|---:|---:|---:|
| 1 (cold `/api/jobs/results`) | 776 ms | 8,462 ms | 9,070 ms | 9,200 ms | 9,199 ms |
| 2 (warm API) | 885 ms | 942 ms | 4,364 ms | 2,916 ms | 4,834 ms |
| 3 (warm API) | 831 ms | 971 ms | 4,325 ms | 2,724 ms | 4,791 ms |

`GET /api/jobs/results?offset=0` took 5–8 s on its first (cold) request and ~0.7 s after. The streamed
document stays open until the function's `readPublicPageJson` read answers; with a cold API that is the
first 2.5 s attempt timing out plus a retry bounded at 6 s, so the document closed at 8.4 s. Module
scripts run only after the document is parsed, so React could not mount until then, and the live QA
harness reads commit usable after `domcontentloaded` (`scripts/live-qa-network.mjs`). Even a warm API
left only ~170 ms of commit budget on this capture (4,791–4,834 ms); the deployed web `1bec87b3`
predates the entry split (#4126), so its entry is still `/assets/index-C5wxhIhz.js` at 367,361 B Brotli
(raw 1,182,084 B) and its `/jobs` shell loads 29 asset files totalling 461,997 B Brotli.

The local production build on current main has entry `index-DpJgyIB2.js` at 153,259 B Brotli (raw
550,104 B) and the `/jobs` shell preloads 61 assets totalling 333,623 B Brotli.

### Fix

- `shared/jobsListPageHtml.ts`: the streamed head now carries an inline classic
  `<script>import("/assets/index-<hash>.js");</script>` immediately before `<div id="root">`
  (`streamEntryStartScript` / `streamedEntryModule`). A classic inline script runs during parsing, so
  the app entry's module graph evaluates as soon as it is ready instead of waiting for the document to
  close; the deferred `<script type="module">` tag later resolves to the already-evaluated module and
  runs it once. Shells without exactly one same-origin module entry are unchanged.
- `functions/jobs/index.ts`: `STREAMED_LIST_WAIT_MS = 2000` bounds how long the streamed page holds
  the document open for the server-rendered list. An answer within 2 s (warm API ~0.7 s) still injects
  the whole no-JS list, page links, JSON-LD and the same headers; after the bound the shell closes
  and the app loads its own results. Pages past the end and HEAD keep the full render.
- No visible content, copy, URL, layout, dependency, switch or schema changed.

### Local slow-4G A/B (production build, current main, live API proxy)

Capture: `design/goal-ui/captures/perf-jobs-lcp/capture.mjs`; same throttle (390/1280, 150 ms latency,
200,000 B/s down, 93,750 B/s up, 4× CPU, cache off, service workers blocked), 4 s settle and selectors
as `scripts/live-qa-network.mjs`. `PERF_API_DELAY_MS=5000` delays the `/api/jobs/results` answer
(honouring the read's abort signal), reproducing the measured cold API deterministically.

| Build | Width | LCP (ms) | Commit usable (ms) | Artifacts |
|---|---|---:|---:|---|
| before (`PERF_LABEL=before`, cold 5000 ms) | 390 | 9,016; 8,952 | 9,012; 8,949 | `results-cold5000-before.json` |
| before (`PERF_LABEL=before`, cold 5000 ms) | 1280 | 8,960; 7,648 | 8,949; 8,151 | `results-cold5000-before.json` |
| fixed (cold 5000 ms) | 390 | 3,332; 3,304 | 3,338; 3,318 | `results-cold5000.json` |
| fixed (cold 5000 ms) | 1280 | 3,348; 3,336 | 3,357; 3,343 | `results-cold5000.json` |
| fixed (live API, 3 samples) | 390 | 1,960; 1,908; 1,920 | 3,392; 3,278; 3,297 | `results.json` |
| fixed (live API, 3 samples) | 1280 | 3,300; 2,220; 1,912 | 3,308; 3,459; 3,303 | `results.json` |

All fixed samples are GREEN (LCP ≤ 4000 ms, commit ≤ 5000 ms). In the cold run the page shows the H1,
search, filters and skeleton rows at ~3.3 s and fills in when `/api/jobs/results` answers; in the warm
run the server-rendered list ("2,985 jobs match this search") is in the injected chunk and the page is
complete. Screenshots: `jobs-390-cold5000-sample1.png`, `jobs-1280-cold5000-sample1.png`,
`jobs-390-sample1.png`, `jobs-1280-sample1.png` (and the before pair).

Post-merge spot check on the merged head build (`PERF_LABEL=merged`, one sample each): warm 390 LCP
3,356 / commit 3,360 ms, 1280 LCP 3,328 / commit 3,350 ms; cold 5000 ms 390 LCP 3,332 / commit 3,348 ms,
1280 LCP 3,336 / commit 3,349 ms (`results-merged.json`, `results-cold5000-merged.json`). The warm 390
sample this time hit a >2 s `/api/jobs/results` answer, so it exercised the bounded-wait path too and
still met both budgets.

### Tests

- `shared/jobsListPageHtml.test.ts`: red first — streamed head starts the single same-origin entry module
  before `#root`, keeps the whole no-JS list in the body; shells with no entry, a foreign URL or two
  module scripts get no starter.
- `scripts/jobsListPageFunction.test.ts`: red first — the first chunk carries the entry starter while the
  API is pending; the page closes at `STREAMED_LIST_WAIT_MS` when the API stays pending, still holding the
  no-JS list injection for an answer inside the bound.
- Focused: `shared/jobsListPageHtml.test.ts`, `scripts/jobsListPageFunction.test.ts`,
  `scripts/routePreload.test.ts`, `scripts/prerenderOutput.test.ts`, `client/src/pages/jobs` — 13 files,
  289 tests pass; `pnpm check` passes.

## Unverified

Live acceptance is a signed-in Live QA `network-public` run at 390 on a web release containing the fix
showing `/jobs` LCP at or below 4000 ms and commit usable at or below 5000 ms; the QA filer closes #3528 on
that pass (D-409).

PERF-jobs-lcp-live: the post-deploy signed-in Live QA `network-public` 390 run on a web release containing
this merge has not run yet; the QA filer closes #3633 on that pass (D-409). Everything above is the live
baseline measurement and a local production-build A/B.

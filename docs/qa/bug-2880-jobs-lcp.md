# BUG #2880: `/jobs` slow-4G LCP (Refs #2880)

## Reported

Signed-in Live QA `network-public` measured `/jobs` at 390px with **LCP 4044 ms** against the
4000 ms budget (release API `1f69e189`, web `2c84dc36`,
[run 50062405100](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50062405100)).

## Reproduction (live, before fix)

Two fresh 390 × 844 contexts on live `https://skipwait.me/jobs` with the live-QA slow-4G throttle
(`scripts/liveQaNetwork.mjs`: 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache off,
service workers blocked):

| Run | LCP (ms) | Hero primary usable (ms) |
| --- | --- | --- |
| 1 | 4996 | 4996 |
| 2 | 4588 | 4587 |

A detailed run recorded the LCP element as the React `<h1 class="text-g-display text-g-ink">`
"Browse roles worth a referral.", the entry script finishing around 3.8 s, the lazily imported
`JobExplorer` chunk starting only after that, then `JobsResultsPage` loading after it, and the
entry HTML carrying two unused `/brand/landing/fonts/sw-instrument-sans-*` preloads.

## Cause

`/jobs` is a public snapshot page (`jobs.html`), but it had no preload hints for its two lazy
page levels (`JobExplorer.tsx` → `JobsResultsPage.tsx`), so a slow phone fetched the 355 KB entry
script, then `JobExplorer`, then `JobsResultsPage` one round trip after another before React
could paint the heading. The landing-only headline-font preloads also competed for bandwidth on
this page, which never uses `.sw-landing` fonts. Vite emitted the `JobExplorer` facade under a
chunk key (`_JobExplorer-*.js`) with `name: "JobExplorer"` and no `src`, so the preload walker
also needed to resolve that emitted name unambiguously.

## Fix

- `scripts/routePreload.ts`: `ROUTE_PAGE_LEVELS` names `/jobs`'s lazy levels
  (`src/pages/JobExplorer.tsx`, `src/pages/jobs/JobsResultsPage.tsx`), and `pagePreloadFiles`
  resolves a facade dynamic entry by its unique emitted `name` when no `src` key exists (still
  rejecting missing, ambiguous or non-lazy entries).
- `scripts/prerender-public-pages.tsx`: `jobs.html` is written from the landing-font-free
  template with both levels' static graph preloaded (`withPagePreloads` + `routePreloadFiles`);
  `/explore` and the bare-shell routes are unchanged.
- Tests: `scripts/routePreload.test.ts` (route/module pin, facade resolution, ambiguity refusal)
  and `scripts/prerenderOutput.test.ts` (`jobs.html` preload graph, landing font omitted only on
  `jobs.html`/`app-shell.html`).

## Local paired A/B (production build, 390 × 844)

One production build served with Brotli-5, two alternating fresh-browser pairs; only `jobs.html`
differs (baseline strips the added `modulepreload` links). Throttle as above.

| Sample | baseline LCP (ms) | candidate LCP (ms) |
| --- | --- | --- |
| 1 | 3812 | 3068 |
| 2 | 3572 | 3096 |
| Mean | 3692 | 3082 |

−610 ms (−16.5%) on mean LCP. A variant that also preloaded the four reveal fonts measured
3292/3288 ms (worse), so it was discarded.

## Unverified

This is a local synthetic measurement. Live acceptance is a signed-in Live QA `network-public`
run at 390 on a web release containing this change showing `/jobs` LCP at or below 4000 ms; the
QA filer closes #2880 on that passing run (D-409).

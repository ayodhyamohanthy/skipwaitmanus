# PERF-jobs-lcp

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-jobs-lcp · **Synced to:** D-738 · **Refs:** #3528 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

Signed-in live QA as the demo network-public account found `/jobs` at 390px outside the slow-4G budgets (issue #3528, release API `cf8a4695`, web `cf8a4695`, run 50448562678):

| Measure | Live | Budget |
|---|---|---|
| LCP | 4232 ms | 4000 ms |
| commit usable | 6480 ms | 5000 ms |

The seeker's jobs page is the first step of the request journey. A slow first paint delays the
one next step on phones; D-438 sets LCP at or below 4.0 s and the primary action usable at or
below 5.0 s on slow 4G (`QA-slow-network`, done).

No queue row measures `/jobs` itself today: `PERF-explore-lcp` covers `/explore`,
`PERF-requests-usable` covers `/requests`, `PERF-signin-lcp` covers `/sign-in`, and
`PERF-jobs-results-latency` (done) measured only `/api/jobs/results` and `/api/jobs/:id`.

Facts on `3089ebd43`:

- `client/src/App.tsx:140` lazy-loads `JobExplorer` and `:364` routes `/jobs` to it.
  `scripts/routePreload.ts:22` preloads `src/pages/JobExplorer.tsx` and
  `src/pages/jobs/JobsResultsPage.tsx` for `/jobs`; its comment (:18-21) records #2880:
  "without hints the heading waited two sequential slow-4G round trips after the entry".
- `scripts/prerender-public-pages.tsx:299-300` serves `jobs.html` with the static snapshot
  `Browse roles worth a referral.`, and `:472` notes the `/jobs` snapshot never renders the
  landing's SW Instrument Sans headline.
- `client/src/pages/jobs/JobsResultsPage.tsx` loads its one page with
  `useQuery({ queryKey: ["jobs-results", nav.filters, nav.page], enabled: !nav.error && online && !awaitingDefault })`,
  where `awaitingDefault = defaultApplies && (settling || Boolean(preferred))`: D-514 has the first
  list wait for the defaulted preferred location answer (at most the lookup's timeout). The same
  render mounts `useWallJobMarkers(...)` for the listed posting links, `BestBets`,
  `JobsResultsFilters` (its facets from that first page) and, while `results.isPending`, a
  `GoalSkeletonRows` loading state.
- This is the hypothesis to prove or replace with a local slow-4G A/B capture before changing code:
  the cause of 4232 ms and 6480 ms is not yet measured here.

## What

- Reproduce locally at 390 on a production build with slow-4G throttling, recording the LCP
  element, its start time, the usable primary action and the request waterfall (including
  `/api/jobs/results`, the D-514 location lookup, and every marker, facet, font and script
  request). Keep the capture in `docs/qa/perf-jobs-lcp.md`.
- Then make the smallest change that brings `/jobs` LCP inside 4000 ms and its primary action
  usable inside 5000 ms without changing any visible content, layout, copy, URL or
  keyboard/screen-reader behavior:
  - if the measured bottleneck is a lazy page level or a module graph, change only the `/jobs`
    preload graph in `scripts/routePreload.ts` (keep every other route's graph and its schema
    checks unchanged);
  - if it is the shared stylesheet or the entry, split only the first-paint rules for existing
    `/jobs` without changing tokens or component appearance;
  - if the first list waits on a request it does not need for the first paint (for example the D-514
    defaulted-location answer or the wall job markers), load only that part after the first paint
    without changing what a seeker sees once it answers;
  - if it needs a new dependency or a paid service, stop and report.
- No new dependency, environment key, service, price, schema or switch. No copy or visual change.
- Cover the changed modules with the existing focused route-preload, prerender-output and `/jobs`
  tests; add a regression where the graph or first paint changes (red first).

## Owns

`scripts/routePreload.ts`, `scripts/routePreload.test.ts`, `scripts/prerender-public-pages.tsx`,
`scripts/prerenderOutput.test.ts`, `client/src/pages/JobExplorer.tsx`, `client/src/pages/jobs/**`,
`docs/plans/PERF-jobs-lcp.md`, `docs/qa/perf-jobs-lcp.md`,
`design/goal-ui/captures/perf-jobs-lcp/**`

## Acceptance

- Local slow-4G A/B at 390 on a production build, several paired runs of `/jobs`: LCP under
  4000 ms and the primary action usable under 5000 ms, with no regression on the listing, filters,
  pagination, the job drawer or the wall markers at 1280 and 390; keyboard and screen-reader
  behavior unchanged; method and numbers in `docs/qa/perf-jobs-lcp.md`.
- Required CI green on the pull request head, merged with the latest main.
- After deploy, a signed-in live QA network-public run at 390 on a web release containing the merge
  shows `/jobs` LCP at or below 4000 ms and the primary action usable at or below 5000 ms; the QA
  filer closes #3528 on that pass (D-409). Only that closure counts as live proof.

## Status

- 19 Dec 2026: registered by CEO review D-738 (Kimi k3.1 pro · 6381) under D-200; docs-only carrier.
- PERF-jobs-lcp: in progress — DeepSeek V4.1 Flash 1214 · d5e6 — 2026-12-19 — branch agent/queue/perf-jobs-lcp — measured (docs/qa/perf-jobs-lcp.md): the local production build with the `/jobs` shell (PR #3531) is GREEN at 390 (LCP 3144–3180 ms, commit 3143–3176 ms) and 1280 (LCP 3124–3164 ms, commit 3121–3160 ms); the live `/jobs` page is still over (TTFB 1.45–1.55 s because the Pages Function waits for `/api/jobs/results` before sending the HTML; live entry 364 KB Brotli; commit 4956–7608 ms across samples; no preload/priority variant reliably under 5000 ms). Scope question: the fix is to stream the shell immediately and inject the server-rendered list when the API answers, which needs `functions/jobs/index.ts` and `shared/jobsListPageHtml.ts` — outside this row's owns; asking the CEO to widen owns (and `docs/plans/assignments.json`) or route the streaming change through `P0-jobs-page-fallback` (PR #3571, which also touches `functions/jobs/index.ts`).

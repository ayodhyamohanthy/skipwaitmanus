# PERF-explore-lcp

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-explore-lcp · **Synced to:** D-521 · **Refs:** #2566 (D-409; use references only)

## Why

Live QA measured the public `/explore` route (`network-public`) at 390px with LCP 4192 ms
against the 4000 ms slow-4G budget (issue #2566, release `73fa955a`, run 49308310189). The same
check failed earlier as #2326 (4224 ms, release `628ede1f`); #2326 was closed after the Explore
page received its own `explore.html` static graph, and #2566 is the recurrence.

The seeker's search page is the first step of the request journey. A slow first paint delays the
one next step on phones; D-438 sets LCP at or below 4.0 s on slow 4G at 390.

Built `explore.html` on `7b13d803d` already preloads Explore's static graph and its first-paint
assets, but the graph is large: 33 module-preloads (116,456 bytes, including the Ask drawer and
composer machinery: `useAskComposer`, `AskDrawer` and their imports), the render-blocking
stylesheet is 272,158 bytes and the entry is 910,984 bytes. On slow 4G those downloads compete
for the same link before the LCP element paints. This is the hypothesis to prove or replace with
a local slow-4G A/B capture before changing code: the cause of the 4192 ms is not yet proven.

## What

- Reproduce locally at 390 on a production build with slow-4G throttling, recording the LCP
  element, its start time and the request waterfall (including `/explore` API and font requests).
  Keep the capture in `docs/qa/perf-explore-lcp.md`.
- Then make the smallest change that brings `/explore` LCP inside 4000 ms without changing any
  visible content, layout, copy, URL or keyboard/screen-reader behavior:
  - keep only the modules and assets the first paint needs in `explore.html`'s preload graph and
    load the Ask drawer/composer code on first interaction (a lazy drawer keeps the same DOM and
    behavior once opened);
  - if the measured bottleneck is the shared stylesheet rather than the module graph, split only
    the first-paint rules for the existing `explore.html` without changing tokens or component
    appearance; if it needs a new dependency or a paid service, stop and report.
- Existing `scripts/routePreload.ts` schema checks and the route graphs for `/inbox`,
  `/referrer-home` and every other public page stay unchanged.
- No new dependency, environment key, service, price, schema or switch. No copy or visual change.
- Cover the changed modules with the existing focused route-preload, prerender-output and
  Explore/AskDrawer tests; add a regression where the graph changes (red first).

## Owns

`scripts/routePreload.ts`, `scripts/routePreload.test.ts`, `scripts/prerender-public-pages.tsx`,
`scripts/prerenderOutput.test.ts`, `client/src/pages/Explore.tsx`,
`client/src/pages/Explore.test.tsx`, `client/src/pages/explore.test.tsx`,
`docs/plans/PERF-explore-lcp.md`, `docs/qa/perf-explore-lcp.md`,
`design/goal-ui/captures/perf-explore-lcp/**`

## Acceptance

- Local slow-4G A/B at 390 on a production build, several paired runs of `/explore`: LCP under
  4000 ms and no regression on directory content, search, location, Try: chips or the Ask drawer
  at 1280 and 390; keyboard and screen-reader behavior unchanged; method and numbers in
  `docs/qa/perf-explore-lcp.md`.
- Required CI green on the pull request head, merged with the latest main.
- After deploy, the `Live QA (signed in)` workflow measures public `/explore` before seeker sign-in
  (`network-public`). On a web release containing the merge, LCP at 390 must be at or below 4000 ms
  on slow 4G. Only the QA filer's closure of #2566 on that pass counts as live proof (D-409).

## Status

- PERF-explore-lcp: done — c3254be37 (#2877) · GPT-6.3 Astra (Xingchi 6) · 82c6 · 23 Dec 2026. The QA filer [closed #2566](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2566#issuecomment-7980470386) on web `ae88c1517` (390 px slow 4G, LCP 2800 ms). #4889 changes QA only.

## History

- 23 Dec 2026: Claude Code · db76 took over PR #4889 (make green; quiet since 13:21 UTC, D-085). Merged 449 commits of main; the one conflict, `scripts/live-qa-a11y.mjs` `SEARCH`, keeps the shared `EXPLORE_SEARCH_INPUT` (main's new label plus the editable-state check). The four live-QA suites pass: 239 tests, including BUG-4915's label pin.
- 23 Dec 2026: GPT-6.3 Astra (Xingchi 5) · 4af0 · PR #4889 head `47ad624a3` — [public `/explore` network and signed-in keyboard checks passed](../qa/perf-explore-lcp.md). Those runs did not verify real-device journeys or PR #4889 landing.
- 23 Dec 2026, 01:20 IST: four public 390 × 844 runs measured 2724–2772 ms LCP on a directory list item.
- 17 Dec 2026: Claude Opus 5.5 · 6381 · `agent/queue/perf-explore-lcp` — lazy-loaded `explore/ExploreAskDrawer` on first interaction. Module preloads fell from 39 to 20 (151,182 to 47,546 B); local 390 slow-4G LCP went from 3.48–3.58 s to 3.26–3.32 s on the same element. 13 suites (335 tests) passed; the routePreload regression failed without the change.
- 16 Dec 2026: registered by CEO review D-521 (Claude Code · 226f) under D-200; docs-only carrier.

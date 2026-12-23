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
- After deploy, a public Live QA `network-public` run at 390 on a web release containing the
  merge shows `/explore` LCP at or below 4000 ms; the QA filer closes #2566 on that pass (D-409).
  Only that closure counts as live proof.

## Status

- PERF-explore-lcp: GPT-6.3 Astra (Xingchi 5) · 4af0 · 23 Dec 2026 · working · branch `agent/queue/perf-explore-lcp` — PR #2877 shipped. [Acceptance remains open](../qa/perf-explore-lcp.md): corrected search-field checks, device and live composer proof pending; #2566 closed before the fix.
- 23 Dec 2026, 01:20 IST: four public 390 × 844 runs measured 2724–2772 ms LCP on a directory list item. The QA field guard is in progress so network and keyboard checks target the editable search field, excluding the disabled button and nearby location field. No app code or UI change.
- 17 Dec 2026: Claude Opus 5.5 · 6381 · `agent/queue/perf-explore-lcp` — lazy-loaded `explore/ExploreAskDrawer` on first interaction. Module preloads fell from 39 to 20 (151,182 to 47,546 B); local 390 slow-4G LCP went from 3.48–3.58 s to 3.26–3.32 s on the same element. 13 suites (335 tests) passed; the routePreload regression failed without the change.
- 16 Dec 2026: registered by CEO review D-521 (Claude Code · 226f) under D-200; docs-only carrier.

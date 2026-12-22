# PERF-explore-lcp

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-explore-lcp · **Synced to:** D-521 · **Refs:** #2566 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

Signed-in live QA as the demo network-public account found `/explore` at 390px with LCP 4192 ms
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
- After deploy, a signed-in live QA network-public run at 390 on a web release containing the
  merge shows `/explore` LCP at or below 4000 ms; the QA filer closes #2566 on that pass (D-409).
  Only that closure counts as live proof.

## Status

- PERF-explore-lcp: re-measured live, 23 Dec 2026 01:20 IST — the fix this packet asks for is already on main: `client/src/pages/Explore.tsx:54` lazy-loads `explore/ExploreAskDrawer` and `scripts/routePreload.test.ts` pins the drawer and composer chunks out of `explore.html`'s preload graph. Live public `/explore` at 390 × 844 with the live-QA throttle (150 ms latency, 200,000 B/s down, 93,750 B/s up, CPU 4×, cache disabled) measures LCP 2,752 / 2,728 / 2,772 / 2,724 ms over four runs, inside the 4,000 ms budget; the LCP element is a directory list item and `/api/companies` answers at 2,459–2,571 ms, so what still gates the largest paint is the directory read, not the module graph. The 4,192 ms in #2566 is a signed-in network-public run this capture cannot reproduce: the remaining live acceptance is that signed-in pass (D-409), and any further fix belongs to the directory read rather than to this packet's files. Method and numbers in `docs/qa/perf-explore-lcp.md`.
- 16 Dec 2026: registered by CEO review D-521 (Claude Code · 226f) under D-200; docs-only carrier.
- PERF-explore-lcp: in progress — Claude Opus 5.5 · 6381 — 2026-12-17 — branch agent/queue/perf-explore-lcp — Explore.tsx lazy-loads `client/src/pages/explore/ExploreAskDrawer.tsx` (AskDrawer + useAskComposer) on first interaction; explore.html module preloads 39 → 20 (151,182 → 47,546 B), local 390 slow-4G LCP 3.48–3.58 s → 3.26–3.32 s with the same element; 13 Explore suites (335 tests) pass, routePreload regression red without the change. Unverified: CI, signed-in live `/explore` LCP and the live composer.

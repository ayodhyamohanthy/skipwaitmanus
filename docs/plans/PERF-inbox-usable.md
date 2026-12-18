# PERF-inbox-usable

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-inbox-usable · **Synced to:** D-543 · **Refs:** #2739 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

The demo referrer's `/inbox` is the first screen of the referrer journey, which `JOURNEY-referrer-10`
gates before warm referrer outreach. `PERF-signed-in-route-preload` (landed 11 Dec 2026, merge
`701706321`) gave `/inbox` its own shell with `UnifiedInbox` and `GoalInbox` preloaded; `/inbox`
LCP fell and #2178 closed after a pass. On 16 Dec a dispatched referrer-journey run 49876813328
(release API/web `c9daf3d2`) reported `/inbox#slow-4g` at 390 failing again: Commit usable 6814 ms
against the 5000 ms budget (open issue #2739, created 16 Dec; no later referrer-journey run
exists). The LCP half was not reported; the primary-action-usable measurement is the failure. No
queue row and no open pull request cover it.

The cause is not yet measured. Hypotheses to settle with a signed-in local slow-4G A/B:
(a) the preloaded route still waits on API data before any `[data-g-primary="true"]` becomes
usable; (b) another asset or the landing snapshot competes on the route; (c) the 6814 ms sample is
noise (earlier post-fix runs measured usable at 4436 ms and 4491 ms before the preload).
Do not change code until the A/B identifies a reproducible cause; if it cannot be reproduced,
record the paired evidence and report that with no code change.

## What

- Reproduce at 390 on a production build with a signed-in referrer fixture and slow-4G throttling,
  recording LCP, commit usable, the primary element and the await chain (API, fonts, chunks). Keep
  the method and numbers in `docs/qa/perf-inbox-usable.md`.
- If reproducible, make the smallest change that keeps `/inbox` LCP at or below 4000 ms and
  commit usable at or below 5000 ms without changing what a referrer sees. For example: render or
  enable the page's primary action from the static shell without waiting on data where that
  preserves current behavior, start the critical data fetch sooner, or trim the preload graph.
  Use the existing `scripts/routePreload.ts` schema and `scripts/prerender-public-pages.tsx`.
- Keep every `/inbox` behavior, private-data gating (D-019(e)), privacy rule, other route graph and
  prerender output unchanged. No copy, layout, URL, keyboard or visual change; no new dependency,
  paid service, environment key, schema or switch; no auth or identity change.
- Cover any change with red-first tests in the owning test files.

## Owns

`client/src/pages/UnifiedInbox.tsx`, `client/src/pages/goal/inbox/GoalInbox.tsx`,
`client/src/pages/goal/inbox/GoalInboxChunkLoading.tsx`, `client/src/pages/goal/inbox/chunkLoading.test.tsx`,
`scripts/routePreload.ts`, `scripts/routePreload.test.ts`,
`scripts/prerender-public-pages.tsx`, `scripts/prerenderOutput.test.ts`,
`docs/plans/PERF-inbox-usable.md`, `docs/qa/perf-inbox-usable.md`,
`design/goal-ui/captures/perf-inbox-usable/**`

## Acceptance

- Signed-in local slow-4G A/B at 390 on a production build, several paired runs: commit usable at
  or below 5000 ms and LCP at or below 4000 ms, or a recorded non-reproduction with paired
  evidence; `/inbox` content, privacy and actions unchanged at 1280 and 390; method and numbers in
  `docs/qa/perf-inbox-usable.md`.
- Required CI green on the pull request head, merged with latest main.
- After deploy, a dispatched referrer-journey Live QA run on a release containing the merge shows
  `/inbox` within both budgets; the QA filer closes #2739 on that pass (D-409). Only that closure
  counts as live proof.

## Status

- PERF-inbox-usable: done — 9c1c14924 — ZCode · 58db, 2026-12-17 — paired local slow-4G A/B (4 pairs at 390 on production build `3f0d62b42`) did not reproduce the 6814 ms live sample: shell LCP mean 3007 ms, primary usable mean 3602 ms (landing control 3482/3952), 4/4 GREEN; 1280/390 content, privacy and actions pass; no runtime code change; live referrer-journey run 50061931385 measured `/inbox` LCP 3664 ms / usable 4089 ms and the QA filer closed #2739 (D-409); method and numbers in `docs/qa/perf-inbox-usable.md`.
- 17 Dec 2026: registered by CEO review D-543 under D-200 as a docs-only carrier. Runtime, A/B
  and live QA closure remain unverified.

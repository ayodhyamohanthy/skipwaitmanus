# PERF-referrer-home-lcp

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-referrer-home-lcp · **Synced to:** D-549 · **Refs:** #2960 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

The demo referrer's `/referrer-home` is the first signed-in screen of the referrer journey that `JOURNEY-referrer-10` gates before warm referrer outreach — a journey that now passes live end to end. The dispatched referrer-journey Live QA run [50095792632](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50095792632) on release API `ad248de4` / web `49cf6451` (17 Dec 2026) passed sign-in, accept and step back, pass with a reason, pause/resume, own link and `/inbox`, but reported `/referrer-home#slow-4g` at 390 at **LCP 4076 ms** against the 4000 ms budget (open issue #2960). The previous run 50093526714 stopped on a 30 s API request timeout (#2957), which closed itself when this run passed.

`PERF-signed-in-route-preload` landed the `referrer-home.html` shell with `ReferrerHome` preloaded on 11 Dec 2026; earlier runs measured `/referrer-home` LCP at 3756 ms and 3968 ms, inside the budget by only 32 ms in the second run. This sample is 76 ms over, so the cause is not yet measured and may be noise. Hypotheses to settle with a signed-in local slow-4G A/B:

(a) the route shell still waits on auth or the home-bundle fetch before the heading paints;
(b) an asset, font or the landing snapshot competes on the route;
(c) the 4076 ms sample is noise.

Do not change code until the A/B identifies a reproducible cause; if it cannot be reproduced, record the paired evidence and report that with no code change.

## What

- Reproduce at 390 on a production build with a signed-in referrer fixture and slow-4G throttling, recording LCP, the LCP element and the await chain (entry, shell preload, home-bundle/API, fonts). Keep the method and numbers in `docs/qa/perf-referrer-home-lcp.md`.
- If reproducible, make the smallest change that keeps `/referrer-home` LCP at or below 4000 ms without changing what a referrer sees. Use the existing `scripts/routePreload.ts` schema, `scripts/prerender-public-pages.tsx` shell/preload output and `client/index.html` home-bundle prefetch; start critical data sooner or trim the preload graph where behaviour is unchanged.
- Keep every `/referrer-home` behaviour, private-data gating (D-019(e)), privacy rule, other route graph and prerender output unchanged. No copy, layout, URL, keyboard or visual change; no new dependency, paid service, environment key, schema or switch; no auth or identity change.
- Cover any change with red-first tests in the owning test files.

## Owns

`scripts/routePreload.ts`, `scripts/routePreload.test.ts`, `scripts/prerender-public-pages.tsx`, `scripts/prerenderOutput.test.ts`, `client/index.html`, `client/src/pages/ReferrerHome.tsx`, `client/src/pages/referrerHome.test.tsx`, `client/src/pages/referrerHomeGoal.test.tsx`, `client/src/pages/referrerHomeThankYous.test.tsx`, `client/src/pages/referrerHomeCapacityTruth.test.tsx`, `client/src/pages/goal/referrer-home/**`, `client/src/components/referrer-home/**`, `docs/plans/PERF-referrer-home-lcp.md`, `docs/qa/perf-referrer-home-lcp.md`, `design/goal-ui/captures/perf-referrer-home-lcp/**`

## Acceptance

- Signed-in local slow-4G A/B at 390 on a production build, several paired runs: `/referrer-home` LCP at or below 4000 ms, or a recorded non-reproduction with paired evidence; content, privacy and actions unchanged at 1280 and 390; method and numbers in `docs/qa/perf-referrer-home-lcp.md`.
- Required CI green on the pull request head, merged with latest main.
- After deploy, a dispatched referrer-journey Live QA run on a release containing the merge shows `/referrer-home` within the 4000 ms budget; the QA filer closes #2960 on that pass (D-409). Only that closure counts as live proof.

## Status

- 17 Dec 2026: registered by CEO review D-549 under D-200 as a docs-only carrier. A/B, runtime and live QA closure remain unverified.
- PERF-referrer-home-lcp: done — b2fa2f4f8 — ZCode DeepSeek V4.1 Flash · fe0d, 2026-12-17 — paired local slow-4G A/B (4 pairs at 390 on production build `c932fbff9`) did not reproduce the 4076 ms live sample: shell LCP mean 3045 ms, primary usable mean 3406 ms (landing control 3590/4031), 4/4 GREEN; LCP element `h1`; 1280/390 content, privacy and actions pass; no runtime code change; dispatched referrer-journey Live QA run 50106717521 measured `/referrer-home` LCP 3660 ms / usable 3666 ms and the QA filer closed #2960 (D-409); method and numbers in `docs/qa/perf-referrer-home-lcp.md`.

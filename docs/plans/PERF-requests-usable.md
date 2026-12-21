# PERF-requests-usable

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-requests-usable · **Synced to:** D-543 · **Refs:** #2665 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

`/requests` is the seeker's My Requests screen. The signed-in live QA network-seeker account at
390 has reported it over budget seven times since 3 Dec 2026: #1993 (LCP 4212 ms), #2161, #2345,
#2372, #2540, #2568 and the open #2665. Each earlier issue closed only when a later run happened
to pass; no code fix landed. #2665's latest comment (17 Dec, run 49988414559, release API
`8289e4bd` / web `16d865fc`) reports Commit usable 9531 ms against the 5000 ms budget; the 16 Dec
run 49905795995 reported LCP 4220 ms and Commit usable 5132 ms. No queue row and no open pull
request cover it.

`/requests` is not in `SIGNED_IN_ROUTE_MODULES` (`scripts/routePreload.ts` only lists `/inbox` and
`/referrer-home`). Cloudflare Pages therefore serves it the landing `index.html`
(`data-skipwait-snapshot="landing"`), with no shell or preload for the lazy
`src/pages/MyRequests.tsx` chunk (`const MyRequests = lazy(() => import("./pages/MyRequests"))`,
`client/src/App.tsx:96`). The measured primary action
(`[aria-labelledby="requests-next-step"] [data-g-primary="true"]`) cannot become usable until the
entry, the lazy MyRequests chunk and its data arrive one after another. This is the same
first-paint waterfall `PERF-signed-in-route-preload` fixed for `/inbox` and `/referrer-home` and
`PERF-explore-lcp` targets for `/explore`.

## What

- Reproduce locally at 390 on a production build with slow-4G throttling and a signed-in seeker
  fixture, recording LCP, commit usable and the request waterfall (entry, MyRequests chunk, API
  calls). Keep the method and numbers in `docs/qa/perf-requests-usable.md`.
- Then make the smallest change that brings both budgets inside: `/requests` gets its own route
  shell with `src/pages/MyRequests.tsx` preloaded, using the existing `scripts/routePreload.ts`
  schema and `scripts/prerender-public-pages.tsx` signed-in-shell pattern (no landing snapshot or
  landing-only preloads); or fix the measured cause if the A/B shows it is the data waterfall or a
  render cost instead. If it needs a new dependency or a paid service, stop and report.
- Every other route graph stays unchanged. No copy, layout, URL, keyboard or visual change; no
  change to request states, withdrawal, pricing or money paths.
- Cover the new shell/preload with red-first tests in `scripts/routePreload.test.ts` and
  `scripts/prerenderOutput.test.ts`.
- No new dependency, environment key, service, price, schema or switch.

## Owns

`scripts/routePreload.ts`, `scripts/routePreload.test.ts`, `scripts/prerender-public-pages.tsx`,
`scripts/prerenderOutput.test.ts`, `client/src/pages/MyRequests.tsx`,
`client/src/pages/myRequests.*.test.tsx`, `docs/plans/PERF-requests-usable.md`,
`docs/qa/perf-requests-usable.md`, `design/goal-ui/captures/perf-requests-usable/**`

## Acceptance

- Local slow-4G A/B at 390 on a production build, signed-in seeker, several paired runs: LCP at or
  below 4000 ms and commit usable at or below 5000 ms; My Requests content and actions unchanged at
  1280 and 390; method and numbers in `docs/qa/perf-requests-usable.md`.
- Red-first route-preload/prerender tests pass; required CI green on the pull request head,
  merged with latest main.
- After deploy, a signed-in live QA network-seeker run at 390 on a release containing the merge
  shows `/requests` within both budgets; the QA filer closes #2665 on that pass (D-409). Only that
  closure counts as live proof.

## Status

- 17 Dec 2026: registered by CEO review D-543 under D-200 as a docs-only carrier. Runtime, A/B
  and live QA closure remain unverified.
- PERF-requests-usable: done — de807b2b0c4ccf3c2bdf1b999f8a1668602829be
- 17 Dec 2026: `/requests` now gets a bare shell with the MyRequests graph preloaded
  (`ROUTE_SHELL_MODULES` in `scripts/routePreload.ts`); red-first tests in
  `scripts/routePreload.test.ts` and `scripts/prerenderOutput.test.ts` pass. Local slow-4G A/B (390,
  four pairs, Brotli-5): LCP 4110 → 3565 ms mean, commit usable 3897 → 3357 ms mean, shell 4/4
  GREEN, content parity at 390 and 1280; `docs/qa/perf-requests-usable.md`, harness and raw results
  in `design/goal-ui/captures/perf-requests-usable/`. Required CI, deploy and live QA closure
  (#2665, D-409) remain unverified.
- 18 Dec 2026: matching post-fix live QA still fails `/requests` at 390 on releases containing the
  merged fix (`4461798d`, `127a2977`, API `d5e4f71d` · web `53298aa8`, run 50233007217; D-576), so
  issue #2665 returns to normal bug ownership on `agent/bug/2665-…`; this row stays done and its live
  acceptance remains open through #2665.

- 20 Dec 2026: follow-up row `PERF-requests-usable-live` registered by CEO review D-925 — the matching post-fix live QA still fails `/requests` at 390: run 50625460050 (API `47fb0d20` / web `cb156940`, which contains #3271 and #2891) reports LCP 7,748 ms > 4,000 and commit usable 6,960 ms > 5,000 on issue #2665 (open), and run 50448562678 (web `cf8a4695`) reported 5,924 / 5,522 ms. Its fresh branch `agent/queue/perf-requests-usable-live`: measure the live 390 waterfall (document, 1,173,685-byte entry, CSS, 25 preload chunks, the `/requests` reads) on a production build and live, fix the remaining measured cause, and close only when the QA filer closes #2665 on a matching live pass (D-409).
- PERF-requests-usable-live: done — c58d953e5 — DeepSeek V4.1 Flash 1214 · be3f — 2026-12-21 — branch agent/queue/perf-requests-usable-live. `/requests` shell preloads now skip seven measured shared chunks (50 modules / 56,201 B Brotli vs 58 / 135,274 B); local slow-4G A/B 4/4 green, mean LCP 3,877 ms, commit usable 3,866 ms; tests and docs/qa/perf-requests-usable.md updated. Live signed-in QA closure remains.

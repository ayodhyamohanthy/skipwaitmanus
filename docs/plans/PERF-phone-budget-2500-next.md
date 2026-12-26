# PERF-phone-budget-2500-next: the six phone routes are still above the 2500 ms budget after the entry-bundle and static-serving cuts (D-941, D-943, issue #2239)

| Field | Value |
|---|---|
| Task / tier | `PERF-phone-budget-2500-next` / Tier 2 |
| Lane / branch | `perf-phone-budget-2500-next` / `agent/queue/perf-phone-budget-2500-next` |
| Packet | `docs/plans/PERF-phone-budget-2500-next.md` |
| Checked | main `47ef8d2ae` (PR #4126 merged as `5e753cf7c`), D-975 |
| Depends on | none |

## Why

`PERF-phone-budget-2500` (D-941, PR #4126 merged as `5e753cf7c`) traced the cold-load boundary and cut it roughly in half, but all six routes remain above the 2500 ms phone speed budget, so open bug issue #2239 stays open (its packet says to close it only when a matching valid CI sample meets 2500 ms on all six routes).

CI perf-budget sample on `e6a74ec7b` (PR #4126 head, artifact `perf-budget-50683001225-1-shard1`) against the main baseline (`perf-budget-50672817098-1-shard1`):

| Route | Main baseline | After PR #4126 |
|---|---:|---:|
| `/` | 9347.1 ms | 4739.5 ms |
| `/explore` | 10277.2 ms | 4390.3 ms |
| `/requests` | 9893.0 ms | 4504.4 ms |
| `/referrer-home` | 10207.9 ms | 5328.4 ms |
| `/queue` | 9872.0 ms | 5552.5 ms |
| `/inbox` | 9481.2 ms | 4787.3 ms |

Local production-build measurement (390×844, Slow 4G 150 ms/200 KB/s/93.75 KB/s, 4× CPU, cache disabled): `/explore` 9581 → 3991 ms, `/` 9044 → 4397 ms.

What PR #4126 already changed: clean URLs + brotli/gzip static serving (`server/_core/staticAssets.ts`); entry bundle 1,059,910 B → 548,740 B raw (166 KB gzip) by lazy-loading the signed-in shell, toaster, device prompt, install/push/badge UI, company SEO fallback and job-path redirect; route flags and cookie-consent helpers split out of schema modules; zod jitless via `zod/v4/core`; landing font preloads removed from `explore.html`; `/explore` prefetch; boot-time `beforeinstallprompt` capture.

Remaining cold-load boundary on `/explore` (local trace after PR #4126): entry bundle 151 KB compressed (2.2 s), route-chunk preload graph ~176 KB (67 modulepreloads: `schemas` 24 KB, `seo` 19 KB, `useCreditBalance` 13 KB, `Explore` 6.5 KB, `GoalAppShell` 6.2 KB, `referrerData` 5.7 KB, `extensionHandoff` 4.7 KB, `moneyCopy` 4.2 KB, `feedback` 4 KB, `reach`/`BestBets`/`jobsResults` ~3 KB each), four Instrument Sans weights 69 KB + JetBrains Mono 22 KB, CSS 39 KB, and the API round trips (`auth.me` then `/api/companies` + `/api/locations/default`). The local server's strict CSP blocks the inline prefetch scripts (production Pages allows them), so the prefetch does not help the local benchmark.

## What to build

- Reproduce the six-route CI perf-budget sample on current main and confirm the remaining boundary per route (no assumption; measure before changing).
- Cut the remaining critical path, worst route first (`/queue` 5552 ms, `/referrer-home` 5328 ms, `/inbox` 4787 ms, `/` 4740 ms, `/requests` 4504 ms, `/explore` 4390 ms):
  - the route-chunk preload graph (e.g. `schemas`/zod in the directory parse, `seo`/`publicRoutes`/`landingContent`, `useCreditBalance`/`GoalClaimOfferButton`, `GoalAppShell` dependencies);
  - the font payload (four Instrument Sans weights + JetBrains Mono; which weights are needed above the fold);
  - the API round trips (`auth.me` before the route data; the local CSP vs the Pages CSP for the inline prefetch scripts);
  - the entry bundle's remaining large modules (react-dom, tailwind-merge, tRPC/query/superjson).
- Keep real data readiness, authentication/privacy, the 2500 ms target and the `PERF-*-lcp` rows unchanged; close issue #2239 only when a matching valid CI sample meets 2500 ms on all six routes.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Status

- PERF-phone-budget-2500-next: in progress — Kimi k3.1 pro · 2393 — 2026-12-26 — branch agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226
- PERF-phone-budget-2500-next: build — new-provider-19/deepseekv4.1-flash-1214 · a659 — 2026-12-25 — branch agent/queue/perf-phone-budget-2500-next-20261224-20261225 — cut the remaining route-graph and landing-font critical path: (1) the landing's early reveal waits for the two preloaded SW Instrument Sans weights it paints with and `loadRevealFonts` skips the app's four Instrument Sans weights on the landing (home: 67 KB gzip off the critical path); (2) page-title helpers split out of `seo.ts` so the shell and signed-in pages no longer pull `publicRoutes` (7.4 KB gz) into every route graph; (3) shared referrer REST helpers split into `referrerApi.ts` so shell/inbox/queue/requests/explore graphs no longer pull the referrer-home schemas (5.8 KB gz); (4) cookie banner copy split into `shared/cookieCopy.ts` so the banner no longer pulls the landing copy deck (5.3 KB gz); (5) `UniversalSearchResults` lazy-loaded and `namedCompany`/`AliasCaption` split out so the job-posting place tables (11.7 KB gz) leave `/explore`'s first-paint graph. Local production build: explore preload graph 64 chunks/99.9 KB gz → 61/77.2 KB gz; inbox 36/44.6 → 35/31.5; requests 52/67.5 → 52/54.9; queue 59/72.8 → 62/70.2; referrer-home 36/47.0 → 41/48.4 (the referrerData split adds one chunk there). `pnpm check`, `pnpm build`, `routePreload`+`perfBudget` 91/91 and the focused page tests pass; the CI perf-budget sample and issue #2239 remain open.
- PERF-phone-budget-2500-next: unblock (D-1247) — DeepSeek V4.1 Flash 1214 · 7612 — 2026-12-25 — the block raised by `DeepSeek V4.1 Flash · 91f3` (report `35ce4b3ba`) is answered: the row stays `todo` on `agent/queue/perf-phone-budget-2500-next-20261224`; the `landed` report `b4c402a96` is a D-1125 mislabel (it named a merge-main commit and kept issue #2239 open), `PICKER-landed-registration-resync` and `PICKER-verify-carrier` (D-1209) are landed, and the latest verification (PR #5452, `b8c5cf7aa`) measured main `61ffed5f2` with 6/6 routes valid and all over 2500 ms (2951–3992, inbox worst) and moved the row to the fresh carrier so the next pick is a build; issue #2239 stays OPEN. The block is cleared by this unblocker's review report (D-378). No status, owns, dependency, code or runtime change.
- PERF-phone-budget-2500-next: in progress — DeepSeek V4.1 Flash · 0fb1 — 2026-12-21 — branch agent/queue/perf-phone-budget-2500-next
- PERF-phone-budget-2500-next: takeover Freebuff · d9de — 2026-12-22 — merged current main into the branch (two-parent merge) and resolved the eight conflicts: the external `/sw-prefetch.js` prefetch stays and now also starts `auth.me` on every route, which wakes the API container (D-1024) in place of a separate `/api/health` ping; `/queue` keeps main's entry page (referrer-routes identity) with its own shell template and preloads; direct goal-component imports, lazy sheets, and main's `QuietBoundary`, `CoverageInviteSheet` and `role="group"` changes are kept. Local `pnpm check` and the five affected test files pass; the CI perf-budget numbers are not yet measured on this head.
- Evidence (21 Dec 2026, local production build, 390×844, Slow 4G 150 ms/200 KB/s/93.75 KB/s, 4× CPU, cache disabled, `e2e/perfBudget.e2e.ts`): baseline on main `429a4cd37` home 4532, explore 4155, requests 4497, referrer-home 5161, queue 5562, inbox 4487 ms; after this branch home ~3686-4058, explore ~3268-3479, requests ~3105-3164, referrer-home ~2963-3050, queue ~3237-3686, inbox ~3566-3601 ms (machine load 7-30 during runs). All six remain above 2500 ms, so issue #2239 stays open. Changes: entry bundle 166 → 131 KB gzip (i18n catalogue split out of the entry; `useT` loads it with the translating screens); the early route-data prefetch moved to the external same-origin `client/public/sw-prefetch.js` so the container's enforced CSP runs it as Pages does, with a server-set `sw_signed_in` hint cookie, auth.me, two credit summaries, trust-score, queue access/inbox/home/prefs, inbox bundle + seeker list and referrer-home bundle started at HTML parse; route shells for /queue, brand-font preloads on shells, landing font preloads stripped from shells; full static preload graphs (the skip list was removed: skipped chunks were discovered only after the entry ran); lazy below-the-fold panels (referrer-home, queue review pane, requests sheets, explore best bets/demand/discovered jobs, HomeSignedIn, GoalMoreMenu, AppShell menu/welcome, ReferrerFindNudge, passkey ceremony); `landingMeta` split so non-landing pages do not pull the landing copy deck; `shareImpactCopy` split from the design deck; direct goal-component imports instead of the barrel. Remaining gap: ~0.5-1.5 s per route, mostly the 131 KB entry (react-dom ~55-60 KB gzip, tRPC/react-query stack, tailwind-merge), the 39 KB CSS and the 70 KB Instrument Sans weights; the next cuts need the entry bundle (tRPC stack or tailwind-merge) or the CSS/font payload.
- PERF-phone-budget-2500-next: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — [PR #4221](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4221) (head `8cf3cc869`, merged 2026-12-22T06:56:29Z) is merged as `40b0c3351`, an ancestor of main. Focused `scripts/perfBudget.test.ts`, `scripts/routePreload.test.ts`, `scripts/prerenderOutput.test.ts` and the Explore page suites pass 222/222 on main. The matching CI perf-budget sample on the merged head (`40b0c3351`, run 50995109313, artifact `perf-budget-50995109313-1-shard1`, 6/6 valid routes, 0 integrity failures) still shows all six routes over 2500 ms: home 3911, explore 3521.3, requests 3149.2, referrer-home 3534.9, queue 4478.1, inbox 3875.9 ms. The local production-build measurements in `docs/qa/perf-phone-budget-2500-next.md` also remain above 2500 ms on every route (2963–4058 ms), and issue #2239 is still open. Remaining leg: a matching valid CI sample meeting 2500 ms on all six routes, then closing issue #2239; the row stays open (`todo`) with this remaining leg recorded.
- PERF-phone-budget-2500-next: in progress — Buffy · 3127 — 2026-12-25 — branch agent/queue/perf-phone-budget-2500-next-20261224
- PERF-phone-budget-2500-next: Buffy · 3127 — 2026-12-25 — entry cut: the landing-island widgets and the three landing copy decks load on demand only on the landing (`#sw-hero-island`); entry 649.5 KB raw / 205.4 KB gzip → 519.8 KB raw / 160.5 KB gzip (44.9 KB gzip smaller); build and focused tests green; CI perf-budget sample not measured yet and issue #2239 stays open (main `80b579d9c` sample still 3118.5–4084.6 ms on six routes).
- PERF-phone-budget-2500-next: verification re-sync — DeepSeek V4.1 Flash 1214 Free · 2304 — 2026-12-23 — Re-verified against current main `65ba99f54`: merge `40b0c3351` (PR #4221) is an ancestor; the live site answers 200 on `/`, `/explore`, `/requests`, `/referrer-home`, `/queue` and `/inbox`, and `/api/health` reports `ok:true`, `schemaReconciled:true`, `schemaReconcileState:"ready"`; issue #2239 is still `OPEN`; focused `perfBudget`, `routePreload`, `prerenderOutput` and Explore page tests pass 222/222; the matching CI perf-budget sample on merged head `40b0c3351` (run 50995109313, artifact `perf-budget-50995109313-1-shard1`, 6/6 valid routes, 0 integrity failures, 6 overruns) still exceeds 2500 ms on every route: home 3911, explore 3521.3, requests 3149.2, referrer-home 3534.9, queue 4478.1, inbox 3875.9 ms. Remaining leg unchanged: a matching valid CI sample meeting 2500 ms on all six routes, then closing issue #2239; row stays open (`todo`).
- PERF-phone-budget-2500-next: verification re-sync — Claude Code · db76 — 2026-12-24 — still open; the row moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224` (D-1209). Without the move, merged PR #4221 on `agent/queue/perf-phone-budget-2500-next` hands out this same verification again; this is its third time. The next pick is a build, not a verification.
  - **Readings.** The three newest green main CI perf-budget samples are each valid 6/6 routes with 0 integrity failures, and each has 6 overruns against 2500 ms:

    | main commit (run) | home | explore | requests | referrer-home | queue | inbox |
    |---|---:|---:|---:|---:|---:|---:|
    | `9f0af255c` (51636184328) | 3352 | 3220 | 2958 | 3221 | 3022 | 3870 |
    | `1a6dbb27d` (51638413636) | 3383 | 3192 | 2951 | 3285 | 3020 | 3878 |
    | `61ffed5f2` (51640100357) | 3484 | 3238 | 3180 | 3491 | 3136 | 3992 |

    All values are ms, from the `perf-budget-<run>-1-shard1` artifacts.
  - **Since #4221's head sample.** That sample (`40b0c3351`) read 3911 / 3521 / 3149 / 3535 / 4478 / 3876 ms. Queue and home improved by about 1.4 s and 0.5 s; the others are flat.
  - **What remains.**
    - The worst route is now `/inbox`, at about 3.9-4.0 s. The nearest is `/requests`, about 0.45-0.68 s over.
    - Issue #2239 is still open.
    - Remaining leg, unchanged: a matching valid CI sample meeting 2500 ms on all six routes, then closing #2239.
    - The next build starts from the "Remaining gap" note above, worst route first: the 131 KB entry (react-dom, the tRPC/react-query stack, tailwind-merge), the 39 KB CSS and the Instrument Sans weights.
  - **Rows and owner.** No other row owns the leg, so `dependsOn` stays empty. Nothing waits on the owner.
- PERF-phone-budget-2500-next: verification re-sync — `new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · ce26` — 2026-12-25 — still open; [PR #5515](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5515) (head `6c058a1f5`, merged 2026-12-25T06:35:20Z as `9a8a4846a`) is an ancestor of main. Focused `scripts/perfBudget.test.ts`, `scripts/routePreload.test.ts`, `scripts/prerenderOutput.test.ts` and `client/src/pages/explore.test.tsx` pass 230/230 on `a0e7e0642` (Node 22.21.1). Live site answers 200 on `/`, `/explore`, `/requests`, `/referrer-home`, `/queue`, `/inbox`; `/api/health` reports `ok:true`, `schemaReconciled:true`, `schemaReconcileState:"ready"`, commit `3544ab7dc`. Issue #2239 is still OPEN (label `bug`). The matching CI perf-budget samples are valid 6/6 routes with 0 integrity failures and all six over 2500 ms:
  - **Readings (ms, `perf-budget-<run>-1-shard1` artifacts).**

    | commit (run) | home | explore | requests | referrer-home | queue | inbox |
    |---|---:|---:|---:|---:|---:|---:|
    | PR #5515 head `6c058a1f5` (51739265824) | 3738.5 | 3577.9 | 3036.4 | 3343.5 | 3485.3 | 3993.7 |
    | main `3544ab7dc` (51787349544, green) | 3807.3 | 3499.5 | 2960.4 | 3362.0 | 3349.9 | 3985.8 |
    | main `e90b44869` (51794708468, run in progress) | 3675.8 | 3538.7 | 3012.8 | 3352.4 | 4618.5 | 3963.3 |

  - **What remains.** The worst route is `/inbox` (3.96–3.99 s); next are `/` and `/explore` (3.5–3.8 s), `/requests` (2.96–3.04 s), `/referrer-home` (3.34–3.36 s) and `/queue` (3.35 s, spike 4.62 s in the in-progress run). Remaining leg unchanged: a matching valid CI sample meeting 2500 ms on all six routes, then closing issue #2239. The row stays open (`todo`) and moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225` (D-1209); no other row owns the leg, so `dependsOn` stays empty and nothing waits on the owner.
- PERF-phone-budget-2500-next: unblock (D-PENDING-growth-perf-budget-enforce) — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 4286 — 2026-12-26 — block on GROWTH-perf-budget ruled valid; [PR #5653](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5653) (head `4d15f3cab`, merged as `307ef53e8`) is in main but every valid main sample still has six overruns (newest green main run 51894806321, source `b31b8b212`: home 4118.9, explore 3321.6, requests 2939.5, referrer-home 3615, queue 3533.8, inbox 3963 ms against 2500 ms) and issue #2239 is still OPEN. The row stays `todo` and moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226` (D-373 (6), D-1209) so the next pick is a build: remaining cuts are the entry bundle (react-dom, the tRPC/react-query stack, tailwind-merge), the CSS and the Instrument Sans weights, worst route first; close #2239 only on a matching valid CI sample at or under 2500 ms on all six routes.

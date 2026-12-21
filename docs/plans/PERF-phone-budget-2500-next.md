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

- PERF-phone-budget-2500-next: in progress — DeepSeek V4.1 Flash · 0fb1 — 2026-12-21 — branch agent/queue/perf-phone-budget-2500-next

# PERF-jobs-lighthouse: /jobs is the slowest first paint on the site — mobile Lighthouse performance 46 and LCP 11.23 s

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P0.** [D-1234](../decisions/D-1234.md) · `agent/queue/perf-jobs-lighthouse` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opening `/jobs` on a phone waits 11 seconds for the first job list while the page loads signed-in panels and fetches the list twice. Search is the product's core surface; the first job row must paint within the 2.5 s LCP bar and the page must reach the 90 performance bar, above the best measured 73 (Naukri) / 3.71 s (LinkedIn).

## Evidence (23-24 Dec 2026)

Issue [#5051](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5051): measured on production sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`, mobile Lighthouse 12.8.2, simulated 4G (150 ms RTT, 1.64 Mbps), 4x CPU slowdown, fresh profile, cache-busted:

- Performance **39** (single run, indicative), **LCP 11.04 s**, FCP 9.95 s, TBT 681 ms, CLS 0.0419 on `https://skipwait.me/jobs`; the issue title records the three-run figure **performance 46 and LCP 11.23 s** against the **90** performance bar and the **2.5 s** LCP bar, with **73** (Naukri) and **3.71 s** (LinkedIn) best in class.
- Desktop is 60 with LCP 4.16 s, so it is not mobile-only.
- CLS 0.0419 is the highest on the site, still inside the 0.1 bar.
- Related: #4987 (live QA, /jobs LCP 4204 ms), #4818 (the list is fetched twice on first load), #3661 (country in the edge cache key).

The live-QA budget rows `PERF-jobs-lcp` and `PERF-jobs-lcp-live` are done (LCP 2824 ms, usable 4568 ms on the official 390 pass); this row is the Lighthouse benchmark (90 performance bar, 2.5 s LCP bar, best in class 73 / 3.71 s), a different instrument and a different number.

Code read main `d1a2bdb0f`:

- `client/src/pages/jobs/JobsResultsPage.tsx`, `JobsResultsList.tsx`, `JobsResultsDetail.tsx` — the /jobs page and list.
- `functions/jobs/index.ts`, `functions/jobs/[id].ts` — the job routes; `functions/api/[[path]].ts` — the edge cache.
- `client/index.html` — the streamed /jobs snapshot.
- PR #4909 (draft, conflicting) carries the signed-in-panel split for #4817 ("Start public job search without downloading signed-in panels"); it is the existing carrier to land or supersede.

No row or open PR covers the score or the measured LCP in #5051 (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- Land or supersede PR #4909 so the public job search does not wait for the signed-in panels (work-email form, referrer continuity panel, personalized recommendations, landing content).
- Stop the first list being fetched twice (#4818); keep the country in the edge cache key (#3661).
- Measure with the same instrument (Lighthouse 12.8.2 mobile, simulated 4G, 4x CPU, cache-busted, three runs, worst of three) before and after and record both numbers; target the 90 performance bar and 2.5 s LCP, above the best measured 73 / 3.71 s.

Not in scope: the landing score (#5047), the job-page score (#5049), the hero island, any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** `/jobs` paints its first job row within the 2.5 s LCP bar and reaches the 90 mobile performance bar; desktop stays 60 or better.
- **Truth (D-153):** the page shows the same jobs and the same signed-in choices; nothing is removed to win a score.
- **Failures stay honest:** a failed panel or list read shows the existing error and retry states.

## Acceptance

- Red-first tests fail before the change and pass after; affected jobs suites pass.
- Local built server + mobile Lighthouse at 390: performance at or above 90 and LCP at or under 2.5 s (worst of three), the list fetched once, before and after numbers recorded.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Result (25 Dec 2026, branch `agent/queue/perf-jobs-lighthouse`)

Instrument: Lighthouse 12.8.2 mobile, simulated throttling (150 ms RTT, 1.64 Mbps, 4x CPU), cache-busted, three runs. Local runs use a production build of each commit, served over HTTP/2 + Brotli with live-like latency (document 300 ms, each asset 110 ms; `/api` proxied to skipwait.me). The `/jobs` document for each build was rendered by that build's own `functions/jobs/index.ts`, for a first visit from the US, with the same live API answers. The first run on a fresh server warms its cache and is discarded.

| Build | Runs | Worst | FCP | LCP | TBT |
|---|---|---|---|---|---|
| main `35a1f3edd` (before) | 62 / 61 / 63 | **61** | 2.82-2.83 s | 5.23-5.35 s | 457-553 ms |
| this branch | 64 / 66 / 75 | **64** | 2.82 s | 4.02-4.92 s | 335-624 ms |
| live production `72f050400` (25 Dec) | 67 / 67 / 67 | **67** | 3.33-4.52 s | 3.78-4.94 s | 231-563 ms |

Live is already above the 46 / 11.23 s in #5051: the ranked edge cache (`PERF-jobs-cold`, landed 24 Dec) removed the slow streamed read.

What changed:

1. **The first list is the one the edge sent** (`shared/jobsListPageHtml.ts`, `functions/jobs/index.ts`, `client/src/pages/jobs/edgeLocationDefault.ts`). A country visit's document now names the country it was ranked by (`<meta name="skipwait-location-default">`, only on the `private, no-store` country responses). The app adopts it before its first render, exactly as the `/api/locations/default` answer would: same saved place and source, same address. So a first visit makes no `/api/locations/default` call and no `/api/jobs/results` call (#4818: fetched once, from the document). It never overrides a typed, saved, cleared or linked place. Before: the app asked `/api/locations/default` (1.1 s into the load), then switched lists.
2. **The server-rendered list never stays above the page** (`JobsResultsPage.tsx`). In 1 of 6 live loads at 390 the streamed snapshot arrived after React mounted and stayed above the app. The page now removes any leftover snapshot when it mounts.
3. **Signed-in panels load only for a signed-in person** (supersedes #4909, Refs #4817). The referrer find nudge, best bets and the work-email step-up load after sign-in, behind a quiet boundary, and the two consent readers import the light helper instead of the banner. `/jobs` modulepreloads: 69 to 56; scripts 92 to 81. The seed-read part of #4909 is dropped: main already reads each seed once.
4. **Country in the edge cache key** (#3661): already true on main (`PERF-jobs-cold`); unchanged.

Parity: the visitor's page at 390 and 1280 is pixel-identical to main (0 differing pixels), with the same address (`/jobs?loc=United+States`), 50 rows, default line and page height, and no page errors.

Why the 90 bar is not reached: the first paint and React's commit both happen after every preloaded script has downloaded (observed: parse ends 496 ms, React clears the streamed snapshot at 578 ms, first paint 586 ms). Lighthouse therefore counts all 250 KiB of script as render-blocking for FCP (2.82 s) and LCP. The LCP element is React's "Showing jobs in United States first..." line, which the plain snapshot does not carry. Getting under 2.5 s needs the landing's approach for `/jobs`: a styled first screen in the document, painted from inlined CSS before the scripts, which React takes over without a larger repaint. That is design-parity and hydration work beyond this row. The row stays open on a fresh carrier for it.

Tried and dropped: sharing one copy of the facets between the two seeds (each 122 KB raw). Brotli already removes the repeat (44.6 KB either way).

Pre-existing, not changed here: `goalReferralLinkPanel.test.tsx` ("keeps /referrer-home to one black commit") fails in this container on main `35a1f3edd` too, and passes in CI.

## Sources

- Issue [#5051](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5051) (measured 23 Dec 2026, sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`); related #4987, #4818, #3661.
- `docs/DESIGN-BENCHMARK-AUDIT.md` §13 gap 1; `docs/DESIGN-BENCHMARKS.md`.
- D-1234, D-437, D-153, D-434, D-200, D-085.

## Status

- PERF-jobs-lighthouse: todo — registered by the D-1234 CEO review (docs only); no build yet.
- PERF-jobs-lighthouse: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/perf-jobs-lighthouse
- PERF-jobs-lighthouse: open on a fresh carrier — Claude Code · db76 — 2026-12-25 — #4909's split, the edge-country first list (fetched once) and the leftover-snapshot fix are in review; the 90 / 2.5 s bar needs a styled first screen painted before the scripts (see Result). Next work: branch `agent/queue/perf-jobs-lighthouse-20261225`.
- PERF-jobs-lighthouse: in progress — GPT-6 Astra · 7a29 — 2026-12-25 — branch agent/queue/perf-jobs-lighthouse-20261225

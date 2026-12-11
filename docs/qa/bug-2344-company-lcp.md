# BUG2344 company page load evidence — Refs #2344

Status: Claude Code · db76 — 2026-12-10 — reproduced twice on live, root cause attributed, fix built with red-first tests and a paired local A/B. Required CI, the canonical release and a passing live QA run for `network-public` on `/explore/wipro` remain pending; the issue stays open until that QA run passes (D-409).

## Person and 10/10 precheck

Human: a job seeker taps a company link (Wipro) on a slow phone. They want to see straight away whether they can ask for a referral there. They fear a blank or broken page and wasted data, and expect the company's real facts. Principle: the Fogg Behavior Model, "effort is the enemy" ([PSYCHOLOGY](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here)). Every hidden second is effort and doubt. They would thank us for a page that shows up sooner and downloads nothing it does not use.

10/10 means the same page, copy, layout and actions on every device, language and entry path (direct link, search, in-app navigation), with keyboard and screen-reader access unchanged. The no-JavaScript company facts and the loading, empty, error and offline states stay as they are. On the live slow-4G profile (150 ms, 200 kB/s, 4× CPU, 390 px), LCP must be ≤ 4,000 ms and the first usable action ≤ 5,000 ms. Sign-in, privacy, prices, money and paid sends are untouched. These are acceptance criteria, not a score.

## Reproduction on live (twice, before editing)

Probe: [capture.mjs](../../design/goal-ui/captures/bug-2344/capture.mjs). It runs signed out, read-only, refuses every POST, blocks service workers and disables the cache. Web `893127bf6`, API `359da08d`.

| Run | LCP ms | Usable action ms | LCP element |
| --- | --- | --- | --- |
| [live-repro-01](../../design/goal-ui/captures/bug-2344/live-repro-01/summary.json) | 4,280 | 5,436 | static company snapshot paragraph (2.5 s fallback reveal) |
| [live-repro-02](../../design/goal-ui/captures/bug-2344/live-repro-02/summary.json) | 4,796 | 4,790 | React "Send your request now…" paragraph |

Live QA reported 4,144 / 4,184 / 4,336 / 4,100 ms on this page between 2026-12-07 and 2026-12-10.

## Attribution

Boot markers sampled every 10 ms on live (same throttle):

- The inline boot script runs only after the 56 kB stylesheet arrives (1.55–2.35 s), because a stylesheet blocks it.
- The app script (303 kB br) finishes at 4.2–4.3 s. About 500 kB is downloaded before then.
- Two of those files were `/brand/landing/fonts/sw-instrument-sans-{400,500}.woff2` (35 kB). Only the landing's `.sw-landing` headline uses them, yet `index.html` preloads them on every page, including the company shell.
- The reveal (`client/src/main.tsx`) keeps the page hidden until Instrument Sans 400–700 load. It asked for them only after React's first commit, so 500 and 700 started at 4.85 s, arrived at 5.23 s, and the reveal and LCP followed at 5.33 s.
- When the app script is later than CSS + 2.5 s, the fallback reveals the static snapshot instead (live-repro-01: LCP 4,064–4,280 ms).

Both paths therefore depend on how fast the stylesheet and the app script arrive, and the React path also waited on a font request made too late.

## Fix

- `scripts/routePreload.ts` `withoutLandingFontPreloads` and `scripts/prerender-public-pages.tsx`: `app-shell.html` (served only for `/explore/<slug>`) drops the landing-only font preloads. Every other page keeps them, so the landing's own LCP protection is unchanged.
- `client/src/lib/revealFonts.ts` `loadRevealFonts` and `client/src/main.tsx`: the reveal's four weights are requested as soon as the bundle runs, and the reveal waits on that same load with the existing 1.8 s cap. No font, weight, copy, layout or reveal rule changed; only when the request starts.

Tests (red on the unfixed source: 5 failures; green after): `client/src/lib/revealFonts.test.ts`, `scripts/routePreload.test.ts`, `scripts/prerenderOutput.test.ts`.

## Paired local A/B

Both builds come from the same main (`9abd82c33`, plus the fix for C). They are served over HTTP/2 from loopback with brotli quality 4, which matches the live stylesheet size. Public GET answers are frozen once from live and shared by both servers, under the same throttle, with alternating runs. The local bundle is 837 kB raw against live's 951 kB because production builds set VITE flags the local build lacks, so absolute times run lower than live; the comparison holds.

| Pair | A (main) LCP | C (fix) LCP | Δ ms | CSS end ms | App script end ms | Font wait after first commit ms |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 3,824 | 3,484 | −340 | 1,598 → 1,438 | 2,806 → 2,645 | 315 → 217 |
| 2 | 3,804 | 3,384 | −420 | 1,979 → 1,394 | 2,983 → 2,601 | 440 → 252 |
| 3 | 3,804 | 3,608 | −196 | 1,602 → 1,505 | 2,809 → 2,713 | 480 → 211 |
| 4 | 3,572 | 3,408 | −164 | 1,587 → 1,426 | 2,794 → 2,633 | 387 → 251 |
| 5 | 3,548 | 3,408 | −140 | 1,599 → 1,437 | 2,807 → 2,638 | 380 → 222 |
| 6 | 3,584 | 3,420 | −164 | 1,564 → 1,412 | 2,772 → 2,617 | 431 → 222 |

Means: LCP 3,689 → 3,452 ms (−237 ms, every pair faster), CSS end 1,655 → 1,435 ms, app script end 2,828 → 2,641 ms. A first attempt that swapped the landing preloads for preloads of all four brand weights moved no bytes out of the critical window and showed no gain (3,526 vs 3,541 ms over five pairs), so it was dropped.

## What remains

- Live LCP is about 240 ms better on this evidence. That puts the reported 4,100–4,336 ms runs near or under 4,000 ms, but it does not guarantee every slow-phone run passes. The larger lever is the 303 kB main bundle, which every page pays for. A follow-up should code-split what the first paint does not need.
- Required CI, the canonical release and a passing live QA run are the acceptance; this document is not that proof.

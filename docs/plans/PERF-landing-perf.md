# PERF-landing-perf: the landing page's mobile Lighthouse performance is 52 against the 90 bar

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P0.** [D-1233](../decisions/D-1233.md) · `agent/queue/perf-landing-perf` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opening skipwait.me on a phone waits on 63 scripts and a render-blocking stylesheet before the page responds; the landing is the front door and the audit's first gap. The page must reach the 90 mobile performance bar, above the best measured 57 (LinkedIn).

## Evidence (23-24 Dec 2026)

Issues [#5047](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5047), [#5052](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5052) and [#5053](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5053): measured on production sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`, mobile Lighthouse 12.8.2, simulated 4G (150 ms RTT, 1.64 Mbps), 4x CPU slowdown, fresh profile, cache-busted, three runs, worst of three:

- Performance **52** (runs 53 / 54 / 52) against the **90** bar and **57** best in class (LinkedIn); FCP 3.75 s, TBT **933 ms**, CLS 0.0011, bootup 2138 ms, total main-thread work 5299 ms (2839 ms script evaluation), **63 script requests / 515 KiB** transfer, **170 KiB unused**.
- Desktop landing on the same commit is 96 with TBT 80 ms, so this is a mobile-CPU problem, not a page-wide one.
- Unused JavaScript: the main bundle `/assets/index-*.js` at 195 KiB with 93 KiB unused; Google's GSI client at 105 KiB with 77 KiB unused. The landing bundle pulls `jobFunctions` and `InstalledAppBadge` on first paint.
- `/assets/index-CIyLGrPb.css` is render-blocking for an estimated 450 ms; `accounts.google.com` is used early with no preconnect (estimated 324 ms); `uses-long-cache-ttl` scores 0.5 with two resources.

Code read main `d1a2bdb0f`:

- `client/index.html` — preloads, inline boot, stylesheet link.
- `client/src/main.tsx:38` — lazy-imports `InstalledAppBadge`.
- `client/src/components/auth/DeviceAutoPrompt.tsx:18` — `GOOGLE_ONE_TAP_SCRIPT_SRC = "https://accounts.google.com/gsi/client"`.
- `client/src/pages/Home.tsx`, `client/src/pages/GoalLandingV9.tsx`, `client/src/pages/goal/home/GlobalLandingHero.tsx`, `client/src/pages/goal/home/heroIslandWidgets.tsx`, `client/src/pages/goal/home/GoalMobileLanding.tsx` — the landing.
- `scripts/prerender-public-pages.tsx` — the served HTML; `functions/_middleware.ts` — headers and CSP.

The static hero island (PR #5272, merge `fc2b667b0`) landed 24 Dec, so #5048's LCP fix is in main; this row is the score (main-thread work, script weight, render-blocking CSS), not LCP.

No row or open PR covers it (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- Route-split the landing bundle so `jobFunctions` and `InstalledAppBadge` are not on first paint.
- Take the GSI client off the critical path or defer it until an auth action; keep the sign-in flow's behaviour unchanged.
- Inline the critical hero CSS into the document head and load the rest asynchronously; add `<link rel="preconnect" href="https://accounts.google.com">` only while GSI stays on the critical path; fix the two long-cache-TTL headers.
- Red-first tests for the bundle split, the deferred GSI load and the preconnect.
- Measure with the same instrument (Lighthouse 12.8.2 mobile, simulated 4G, 4x CPU, cache-busted, three runs, worst of three) before and after and record both numbers; target the 90 bar and above the best measured 57.

Not in scope: the static hero island (landed), the landing LCP (#5048), the /jobs and job-page scores (#5051, #5049), any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** the landing paints and responds within the 90 mobile performance bar; desktop stays 96 or better.
- **Truth (D-153):** the page shows the same content and the same sign-in choices; nothing is removed to win a score.
- **Failures stay honest:** a deferred GSI script that fails to load leaves the other sign-in choices working.

## Acceptance

- Red-first tests fail before the change and pass after; affected landing and auth suites pass.
- Local built server + mobile Lighthouse at 390: performance at or above 90 (worst of three), TBT near or under 200 ms, no render-blocking stylesheet on the landing, preconnect present only while GSI is on the critical path; before and after numbers recorded.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Result (25 Dec 2026, branch `agent/queue/perf-landing-perf`)

Instrument: Lighthouse 12.8.2 mobile, simulated throttling (150 ms RTT, 1.64 Mbps, 4x CPU), cache-busted, three runs, worst of three, against a local production build (`deploy-pages.yml` `VITE_*` values, secrets replaced) served over HTTP/2 + Brotli with live-like latency (document 300 ms, each asset 110 ms; `/api` proxied to skipwait.me).

| Build | Runs | Worst | FCP | LCP | TBT |
|---|---|---|---|---|---|
| main (before) | 90 / 91 / 92 | **90** | 2.36 s | 2.51 s | 183-235 ms |
| this branch | 96 / 94 / 97 | **94** | 1.08-1.09 s | 1.08-1.16 s | 179-276 ms |

Live production on `cc9f115a0` (same instrument, 25 Dec): 78 / 92 / 84, worst 78. The score swings with whether the app bundle finishes downloading before the first paint (Lighthouse then counts it as render-blocking). This branch removes the stylesheet from that path. A run where the bundle still finishes first scored 92 locally (FCP 2.11 s), against 84-85 on main.

What changed:

1. **No render-blocking stylesheet** (`scripts/criticalCss.ts`, `scripts/prerender-public-pages.tsx`). The build inlines into the head of `/`, `/es` and `/pt-br` only the rules the skip link and hero island use, 38 KiB raw, 7 KiB brotli (postcss + jsdom, both existing dependencies). It moves the entry stylesheet to just before `#root`. The hero paints at once. `#root` and the app still wait for the stylesheet, because a stylesheet link in the body holds back the content and scripts after it. Every other page keeps its stylesheet in the head.
   - Parity: with only the inlined rules (stylesheet held back), the island's 104 elements match the full stylesheet on 31 computed properties each, and the island's pixels are identical at 390, 1280 and 320.
   - Full-JS captures of all three landings at 390 and 1280 have the same page heights as main. The only pixel differences are the globe's drift phase.
2. **The reveal waits for that stylesheet** (`client/index.html`). `__swReveal` returns early while `style[data-sw-critical]` is present and the stylesheet has not arrived. The script after the stylesheet link sets `__swCssReady` and reveals. So the 2.5 s, 8 s and 12 s failsafes can never show `#root` unstyled.
   - Checked with the stylesheet held 3.5 s: the hero is styled at 1 s, `#root` is still waiting at 3 s, and the page reveals and mounts after the stylesheet arrives.
   - A route served the landing document as a fallback (no island) mounts normally. A signed-in visitor never sees the hero.
3. **The cost answer builds its prices on first read** (`shared/landingContent*.ts`). Importing the three languages' landing content built six `Intl.NumberFormat` currency formatters for an answer the landing never prints: about 0.1 s of main thread at 4x CPU. The text is byte-identical.

The packet's other items:

- **`jobFunctions`, `InstalledAppBadge`:** already after first paint (requested at 1.33 s against a 0.63 s observed first paint, from the deferred chrome).
- **GSI:** D-510 offers the device's saved Google account from the first visit, so GSI cannot wait for an auth action. It already loads after mount at Low priority (1.56 s), off the critical path.
- **Preconnect:** `uses-rel-preconnect` scores 1, so none is added.
- **Long cache TTL:** one resource remains, Cloudflare's own `static.cloudflareinsights.com/beacon.min.js` (1-day TTL), whose headers we do not set.

Tried and dropped: loading `heroIslandWidgets` as its own chunk cut the entry by 130 KB raw but raised the script count from 46 to 68. The smaller entry then finished before the first paint, so worst of three was 92 with FCP 1.47-1.96 s.

Follow-up observation (fixed on the fresh carrier, see "Fresh-carrier result" below): the hero's fallback face (`SW Instrument Sans Fallback`, `local("Arial")` with `size-adjust`) wraps the "Search open roles..." line onto two lines at 1280 before the brand font arrives (20 px). On a device without Arial (Android, Linux) the fallback is unadjusted, and the headline gains a line at 390 when the brand font swaps in (45 px). The hero now paints earlier, so a slow brand font can show that swap. Fonts are preloaded at High and now compete with 7 KiB of inlined rules instead of a 36 KiB stylesheet.

## Live result (25 Dec 2026, production `80b579d9c`, which contains #5504)

Same instrument against https://skipwait.me/ (cache-busted, three runs): **83 / 78 / 78, worst 78**. Simulated FCP is 2.50-3.02 s and LCP is 2.96-3.46 s; the LCP element is the headline's `span.sw-heading-line`. The inlined rules are live (`style[data-sw-critical]` present), and no render-blocking resource is reported. Before #5504, live was 78 / 92 / 84, worst 78, so the worst run did not move.

What the run showed: the hero is on screen early on a phone (observed first paint 428 / 552 / 538 ms), but in every run the 239 KB app bundle finished before that paint, so Lighthouse's simulation charged the whole bundle to FCP and LCP:

| Run | Stylesheet ends | App bundle (239 KB) ends | Fonts end | Observed FCP | Simulated FCP |
|---|---|---|---|---|---|
| 1 | 335 ms | 373 ms | 323-463 ms | 428 ms | 2.50 s |
| 2 | 475 ms | 533 ms | 492-584 ms | 552 ms | 2.97 s |
| 3 | 446 ms | 505 ms | 484-575 ms | 538 ms | 3.02 s |

The first reading of this table (the early-reveal script waiting for stylesheet-only `"Instrument Sans"` faces) was wrong: traced on the fresh carrier, the island paints before that script runs, so the reveal never held the first paint. The two real causes are below.

## Fresh-carrier result (25 Dec 2026, branch `agent/queue/perf-landing-perf-20261225`)

**Cause, measured with Chrome traces of the built landing:**

1. **Font preloads in `<head>` hold the first paint.** Chrome does not paint while a font preload declared in `<head>` is still loading (up to about 100 ms). The two `SW Instrument Sans` preloads sat there, so the island's first frame waited for both fonts, and on a fast host the app bundle finished first. The same preloads at the top of `<body>` are fetched just as early by the preload scanner and no longer hold the paint.
2. **The island's mirror script forced a layout while parsing.** `LANDING_HERO_MIRROR_SCRIPT` read `window.scrollY` while the parser was still inside the island. That forced a style and layout pass of the half-built page in the first parse task. A fresh page has not scrolled, and a reload or Back/Forward restore arrives as a scroll event, so the script now records scroll from scroll events only (`useKeepLandingPosition` still reads `__swLandingScrollY ?? 0`).

**What changed:**

1. `client/index.html`: the two `SW Instrument Sans` preloads (400, 500) open `<body>` instead of sitting in `<head>`.
2. `scripts/prerender-public-pages.tsx`: the mirror script listens for `scroll` (passive) and no longer reads scroll position at parse time.
3. `client/src/index.css`: the fallback faces match the brand font's line breaks. The island now paints before the brand font arrives, so its first frame is in a fallback face on most loads, and every line the fallback breaks differently becomes a reflow at the swap.
   - The `SW Instrument Sans Fallback` 500 face goes from 103.3% to 102.9%. At 103.3%, "Search open roles at these companies..." wrapped to two lines at 1280 and dropped the company slot 20 px at the swap.
   - Android has no Arial, so the stack fell through to unadjusted Roboto. That fitted the headline in 3 lines where the brand font needs 4, a 45 px reflow at 384-430 px. A new `SW Instrument Sans Roboto Fallback` face (Roboto at 102% for 400 and 102.6% for 500, with the same ascent, descent and line-gap overrides) sits ahead of Arial in both landing stacks.
   - Pinned by `client/src/pages/goal/home/landingFallbackFaces.test.ts` (red first: 3 failed, 1 passed).

**Evidence:**

- **Line breaks (built CSS, every island text box, fallback face against the brand font):** 22 widths from 320 to 1440 (320, 340, 360, 375, 384, 390, 393, 412, 414, 428, 430, 480, 600, 768, 820, 834, 900, 1024, 1150, 1280, 1366, 1440). 0 mismatched boxes with Arial metrics (Liberation Sans) and 0 with Roboto, the `local()` faces emulated by the same files loaded up front. A dense sweep (320-1440 in 10 px steps) still mis-wraps the headline at 490-530 px (Arial face) and 530 px (Roboto face), where no phone or common tablet width sits. Not checked on a real Android device: if an older Android does not match `local("Roboto Medium")`, it falls back to the old behaviour, which is no worse than before.
- **Island parity:** 104 elements, 0 style differences on 31 computed properties, identical pixels at 390, 1280 and 320 with only the inlined rules.
- **Takeover:** captures before and after the change at 390, 1280 and 320. Each load records one LCP entry, the headline span, at 68-76 ms after this change against 132-316 ms before. React takes over with no page errors and the brand fonts loaded.
- **Slow 4G (Playwright, throttled):** a single LCP entry at 696-704 ms, against 772-784 ms with the preloads back in `<head>`. The brand font now arrives about 0.3 s after the first paint, which is why item 3 matters.
- **Design-token audit:** OK (757 files).

**Scores** (Lighthouse 12.8.2 mobile, simulated 4G, 4x CPU, cache-busted, local production build):

| Harness | Build | Runs | Scores | Median | Worst |
|---|---|---|---|---|---|
| Delayed assets (document 60 ms, CSS 60 ms, JS 110 ms, fonts 100 ms; uncompressed) | #5504 (before) | 3 | 64 / 64 / 63 | 64 | 63 |
| same | preloads in body + scroll-event mirror | 3 | 96 / 96 / 97 | 96 | 96 |
| same | this branch (head `edf009e72`) | 12 | 76-96 | 93 | 76 |
| same | this branch with the fallback-face change reverted in the output | 12 | 72-97 | 94 | 72 |
| same, traced runs | this branch | 12 | 94-99 | - | 94 |
| HTTP/2 + Brotli, no added delay, `/api` proxied to skipwait.me | this branch | 6 | 95 / 88 / 90 / 95 / 96 / 97 | 95 | 88 |

The low tail is bimodal LCP (1.73 s against 2.78-2.93 s). The full body stylesheet (`index-*.css`, 184 KB uncompressed, 36 KB brotli) races the first paint. When it finishes first, Lantern adds its download to LCP. Main-thread work before LCP is small in both modes (first layout 18-22 ms). The reverted control shows the same tail, so it comes from the #5504 body-stylesheet arrangement, not from the fallback faces. Live serves that stylesheet compressed, so the race is narrower there. If live worst of three stays under 90, the next lever is to keep that stylesheet from finishing ahead of the island's paint without letting `#root` reveal unstyled.

**Intermittent CLS (not caused here, not yet explained):** 3 of the 48 saved Lighthouse runs scored CLS 0.32-0.37, from one shift of `div.sw-copy` (the hero's copy column, 522 px tall at 412 px) with no source node reported, plus the usual 0.024 headline font swap. It appears in the reverted control too, so the fallback-face change does not cause it. Whether it predates #5504 or comes from this branch's earlier paint is open. The PERF-hero-static-island notes record a 0.35 CLS seen once before.

**Still open (this row):** after the web deploy, three live Lighthouse runs against https://skipwait.me/ with the same instrument. The bar is worst of three at or above 90. If it holds, the row is done. If not, the low-tail lever above is the next build.

## Verification re-sync (26 Dec 2026, live)

Verification re-sync (D-986) of PR #5544 (merge `1e8581c9f`, head `ab7d98860`), which is live in web `e6b826bc5` (the live page's `<meta name="git-commit">`; `1e8581c9f` is an ancestor of it). The live HTML carries `style[data-sw-critical]` in the head and the two `SW Instrument Sans` preloads at the top of `<body>`.

Instrument: Lighthouse 12.8.2 mobile, simulated throttling (150 ms RTT, 1.64 Mbps, 4x CPU), fresh profile, cache-busted (`?lh=verify-1..3`), three runs against `https://skipwait.me/`, 26 Dec 2026:

| Run | Performance | FCP | LCP | TBT | CLS |
|---|---|---|---|---|---|
| 1 | 98 | 1.9 s | 1.9 s | 0 ms | 0 |
| 2 | 92 | 2.3 s | 2.3 s | 0 ms | 0 |
| 3 | 96 | 1.2 s | 1.2 s | 0 ms | 0 |

Worst of three: **92**, at or above the 90 bar and above the 57 best-in-class (LinkedIn). No render-blocking resource is reported; the LCP element is `span.sw-heading-line`; run 2: 95 requests, 782 KiB total byte weight, 171 KiB unused JS, bootup 0.2 s, main-thread 0.9 s. The remaining live acceptance leg is met; the row is done.

## Sources

- Issues [#5047](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5047), [#5052](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5052), [#5053](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5053) (measured 23 Dec 2026, sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`).
- `docs/DESIGN-BENCHMARK-AUDIT.md` §13 gap 1; `docs/DESIGN-BENCHMARKS.md`.
- D-1233, D-437, D-153, D-434, D-200, D-085.

## Status

- PERF-landing-perf: todo — registered by the D-1233 CEO review (docs only); no build yet.
- PERF-landing-perf: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/perf-landing-perf
- PERF-landing-perf: open on a fresh carrier — Claude Code · db76 — 2026-12-25 — #5504 merged as `72f050400` and is live in `80b579d9c`. Local worst of three is 94, but live worst stays 78: the app bundle finishes before the first paint (see "Live result"; the cause first recorded here, the reveal waiting on stylesheet-only fonts, was corrected on the fresh carrier). Next work: branch `agent/queue/perf-landing-perf-20261225`.
- PERF-landing-perf: D-942 resync readback — Claude Code · 7b00 — 2026-12-25 — row stays `todo` on the fresh carrier `agent/queue/perf-landing-perf-20261225`: the landed report `d454079f1` covered #5504's first slice only, as db76's `green` report `ccf27c05b` corrects (live worst 78 against the 90 bar), so no status change (D-1129 (2), D-1125).
- PERF-landing-perf: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/perf-landing-perf-20261225
- PERF-landing-perf: review — Claude Code · db76 — 2026-12-25 — head font preloads moved to `<body>`, parse-time scroll read removed, fallback faces matched to the brand font (0 line-break differences at 22 widths). Delayed-asset harness 64 → median 93; live leg after the web deploy decides the 90 bar.
- PERF-landing-perf: done — 1e8581c9f — new-provider-20/deepseekv4.1-flash-1214 · ad50 — 2026-12-26 — verification re-sync (D-986): PR #5544 merged as `1e8581c9f` and is live in web `e6b826bc5`; three live Lighthouse 12.8.2 mobile runs against https://skipwait.me/ scored 98 / 92 / 96, worst 92 ≥ 90 bar (TBT 0 ms, CLS 0, no render-blocking resource).

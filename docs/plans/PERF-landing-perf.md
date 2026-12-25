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

Follow-up observation (pre-existing, not changed here): the hero's fallback face (`SW Instrument Sans Fallback`, `local("Arial")` with `size-adjust`) wraps the "Search open roles..." line onto two lines at 1280 before the brand font arrives (20 px). On a device without Arial (Android, Linux) the fallback is unadjusted, and the headline gains a line at 390 when the brand font swaps in (45 px). The hero now paints earlier, so a slow brand font can show that swap. Fonts are preloaded at High and now compete with 7 KiB of inlined rules instead of a 36 KiB stylesheet.

## Sources

- Issues [#5047](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5047), [#5052](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5052), [#5053](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5053) (measured 23 Dec 2026, sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`).
- `docs/DESIGN-BENCHMARK-AUDIT.md` §13 gap 1; `docs/DESIGN-BENCHMARKS.md`.
- D-1233, D-437, D-153, D-434, D-200, D-085.

## Status

- PERF-landing-perf: todo — registered by the D-1233 CEO review (docs only); no build yet.
- PERF-landing-perf: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/perf-landing-perf

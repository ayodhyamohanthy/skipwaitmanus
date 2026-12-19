# PERF-prerender-remount-lcp: prerendered public pages keep their first paint as LCP (18 Dec 2026)

Row: `PERF-prerender-remount-lcp` (Tier 2, P2), packet [`docs/plans/QUALITY-ten.md`](../plans/QUALITY-ten.md). Builder: DeepSeek V4.1 Flash 1214 · e63c, branch `agent/queue/perf-prerender-remount-lcp`.

## What was reported

The packet (registered by `QUALITY-public-10-evidence`) measured live web release `ab353dd8` at 390×844 on the `scripts/liveQaNetwork.mjs` slow-4G profile: `/how-to-ask-for-a-referral` painted its prerendered paragraph at 1460–1596 ms, the web font reflowed it at about 2.2 s, `createRoot` replaced `#root` at 3576–3953 ms, and Chrome recorded the rebuilt, larger paragraph as a new LCP at 4080–4476 ms. Seven more prerendered pages read 4028–4596 ms.

**Reproduced on live** (`https://skipwait.me`, read-only GET, production release `8ab29738a`, 390×844 and 1280×900, one sample per route/width, [`live-before-20261218.json`](../../design/goal-ui/captures/perf-prerender-remount-lcp/live-before-20261218.json), script [`live-probe.mjs`](../../design/goal-ui/captures/perf-prerender-remount-lcp/live-probe.mjs)):

| Route | 390 first FCP → LCP | 1280 first FCP → LCP |
|---|---|---|
| `/how-to-ask-for-a-referral` | 2016 → **4468 ms** | 1688 → **4204 ms** |
| `/cancellations` | 1744 → **4648 ms** | 2228 → **4216 ms** |
| `/contact` | 2436 → **4584 ms** | 1872 → **4172 ms** |
| `/skipwait-vs-job-boards` | 2292 → **4332 ms** | 1868 → **4172 ms** |
| `/for-employees` | 2300 → **4536 ms** | 2124 → **4388 ms** |
| `/how-to-get-a-referral-without-knowing-anyone` | 1956 → **4292 ms** | 2008 → **4204 ms** |
| `/hi/job-referral-kaise-maange` | 2540 → **4564 ms** | 2208 → **4512 ms** |
| `/pt-br/como-escolher-plataforma-de-indicacoes` | 2544 (single LCP; GREEN) | 1932 → **4224 ms** |
| `/referral-request-message-template` (control) | 1892 → **4208 ms** | 2032 → **4348 ms** |

17 of 18 samples were RED (LCP > 4000 ms). Every RED sample has two LCP entries: the first paint, then a larger entry after React mounts.

## Cause

`client/index.html`'s early reveal for a page's own prerendered snapshot called `window.__swReveal()` on the next animation frame without waiting for the brand font (the comment said "as soon as its fonts are ready", but the code did not wait). On slow 4G the page paints with the fallback sans-serif; when Instrument Sans arrives the largest paragraph is reflowed slightly larger (the 390 `/how-to-ask-for-a-referral` paragraph grows from 42,084 to 42,545). `createRoot` then replaces the prerendered DOM when the lazy page chunk commits, so Chrome sees that rebuilt, larger paragraph as a new largest paint and records LCP at the later time (4.2–4.6 s live).

## Change

- `client/index.html`: the early reveal for a prerendered non-landing page now waits for the four Instrument Sans weights (400/500/600/700, sample `Abc 123 skipwait.me`, the same load `landingEarlyRevealScript` and `main.tsx` use) before revealing, with the landing's 1.8 s failsafe. A failed font load or a browser without `document.fonts.load` reveals at once. The head's 2.5 s boot failsafe skips its reveal while that early font wait owns the reveal (`window.__swSnapshotEarly`), so a blocking stylesheet or slow font cannot paint fallback text first; the early script's own 1.8 s cap still guarantees the page shows. The first paint therefore uses the final font metrics, and the rebuilt paragraph is no larger than the first paint.
- `scripts/prerenderOutput.test.ts`: red-first JSDOM boot tests pin the font wait (all four weights), the reveal after the promises settle, the reveal on rejection, the 1.8 s failsafe, the immediate reveal without `document.fonts`, and that the 2.5 s boot failsafe does not preempt the font wait (fails without the `__swSnapshotEarly` guard).
- No change to page markup, copy, headings, links, JSON-LD, routes, API, money, login, price, legal text, CSS or the JS bundle. Pre-fix and fixed builds have the **same Vite manifest** (`5995495f90251bab1404c851a327d2e408dd753cc3ad84332a2fb94c201d2e06`): only the inline boot script inside the emitted HTML differs.

## Paired slow-4G A/B

- **A** = the pre-fix production build (`VITE_APP_ID=skipwait pnpm build`, branch commit `16c83d2ec`); **B** = the fixed build (same command, commit `3581dfa1b`). Same JS/CSS assets and manifest hash; same fixtures, server and throttle.
- Harness: [`capture.mjs`](../../design/goal-ui/captures/perf-prerender-remount-lcp/capture.mjs); local production build served as Cloudflare Pages does (`dist/public/<route>.html`), Brotli-5 assets, `scripts/liveQaNetwork.mjs` `throttleSlow4G` (150 ms latency, 200,000 B/s down, 4× CPU), fresh browser/context per sample, service workers blocked, every external origin and non-GET request blocked, API fixtures 200 ms. Two pairs per route at 390×844 and two at 1280×900 (72 samples). Raw summaries: [`ab-summary-20261218.json`](../../design/goal-ui/captures/perf-prerender-remount-lcp/ab-summary-20261218.json).

Mean LCP in ms (individual runs in parentheses), every B sample GREEN:

| Route | 390 A → B | 1280 A → B | Result |
|---|---|---|---|
| `/how-to-ask-for-a-referral` | 3008 (3028, 2988) → **1800** (1788, 1812) | 3060 (3060, 3060) → **1842** (1840, 1844) | second LCP removed |
| `/cancellations` | 3006 (2948, 3064) → **1750** (1740, 1760) | 3064 (3060, 3068) → **1746** (1744, 1748) | second LCP removed |
| `/contact` | 3110 (3116, 3104) → **1758** (1756, 1760) | 3102 (3104, 3100) → **1742** (1740, 1744) | second LCP removed |
| `/skipwait-vs-job-boards` | 3058 (3052, 3064) → **1750** (1756, 1744) | 3060 (3056, 3064) → **1768** (1784, 1752) | second LCP removed |
| `/for-employees` | 3050 (3052, 3048) → **1746** (1748, 1744) | 3102 (3068, 3136) → **1776** (1760, 1792) | second LCP removed |
| `/how-to-get-a-referral-without-knowing-anyone` | 3048 (3052, 3044) → **1754** (1756, 1752) | 3104 (3180, 3028) → **1752** (1768, 1736) | second LCP removed |
| `/hi/job-referral-kaise-maange` | 3070 (3056, 3084) → **1820** (1824, 1816) | 2996 (3012, 2980) → **1782** (1780, 1784) | second LCP removed |
| `/pt-br/como-escolher-plataforma-de-indicacoes` | 1194 (1196, 1192) → **1830** (1836, 1824) | 2996 (3012, 2980) → **1812** (1820, 1804) | under 4000 at both widths |
| `/referral-request-message-template` (control) | 3064 (3072, 3056) → **1748** (1740, 1756) | 3038 (2988, 3088) → **1746** (1744, 1748) | second LCP removed |

- **A:** every listed page except `/pt-br` at 390 had two LCP entries — the first paint, then the rebuilt paragraph ~1.9 s later; the rebuilt paragraph was always larger (e.g. 42,084 → 42,545 at 390, 46,728 → 48,076 at 1280 on `/how-to-ask-for-a-referral`). Local absolute times are lower than live because no CDN/proxy latency is added; the live pre-fix probe above shows the same two-paint sequence at 4.2–4.6 s.
- **B:** every sample has exactly one LCP entry, at first paint (about 1.74–1.84 s local), with the final paragraph size. No second LCP entry appears after `createRoot`.
- The first paint moves from about 1.2 s (fallback font) to about 1.8 s (final font), the same font wait the landing and `main.tsx` reveal already use; the LCP that field Core Web Vitals records drops below the 4000 ms budget at both widths.
- **No visible change:** full-page A/B captures at 1280 and 390 are byte-identical for all 18 route/width pairs (`cmp`); same `h1` and `title` in every sample. Example captures: [`how-to-ask-for-a-referral-390.png`](../../design/goal-ui/captures/perf-prerender-remount-lcp/how-to-ask-for-a-referral-390.png), [`how-to-ask-for-a-referral-1280.png`](../../design/goal-ui/captures/perf-prerender-remount-lcp/how-to-ask-for-a-referral-1280.png).

## Tests

Red-first on the pre-fix `client/index.html`: the two font-wait tests failed (no font load, page revealed before fonts); without the `__swSnapshotEarly` guard the 2.5 s boot-failsafe test failed too. With both changes all 5 new JSDOM boot tests pass and `scripts/prerenderOutput.test.ts` is 33/33 after merging `origin/main`. Existing `client/src/components/goal/firstVisitBoot.test.ts`, `client/src/bootLandingEarlyReveal.test.ts` and `client/src/bootSnapshotReveal.test.ts` keep their contracts (JSDOM has no `document.fonts`, so those reveal at once; empty-root pages still use the 2.5 s failsafe).

A re-smoke of the guarded build at 390 and 1280 on `/how-to-ask-for-a-referral`, `/cancellations`, `/contact` and `/pt-br/como-escolher-plataforma-de-indicacoes` kept a single LCP entry per B sample (1712–1848 ms). Live font timing measured at 390/1280 ended the three used weights at 2.30–2.63 s and the unused 700 weight at 3.93–4.07 s; the guard keeps the 2.5 s timer from painting fallback text while that wait finishes, and the 1.8 s cap bounds a hanging font.

## Post-deploy check and follow-up: brand fonts preloaded with the HTML

`PR #3195` merged as `bb2f708ec`; main CI passed and Deploy Web (Cloudflare Pages) completed success. Two read-only live probes on `https://skipwait.me` at 390×844 and 1280×900 (all 9 routes, `scripts/liveQaNetwork.mjs` slow-4G):

- On release `bb2f708ec`: 17/18 GREEN, every sample a single LCP entry. The one outlier was `/pt-br/como-escolher-plataforma-de-indicacoes` at 1280: first paint 4224 ms (slow font tail), still one LCP entry.
- On the next main release `14c09a99`: 15/18 GREEN; three 1280 samples (`/how-to-ask-for-a-referral`, `/contact`, `/hi/job-referral-kaise-maange`) painted fallback text at 2780–3660 ms and then the rebuilt paragraph at 4940–5680 ms. Cause: the 1.8 s cap starts when the boot script runs, and when the font files take longer than that the cap reveals fallback text before they arrive, so the remount is larger again.

Follow-up under the same row: `scripts/routePreload.ts` adds `brandFontPreloadLinks` and `withBrandFontPreloads`, which read the four Instrument Sans latin woff2 files from the Vite manifest's `index.html` assets and put `<link rel="preload" as="font" type="font/woff2" crossorigin>` in the `<head>` of every prerendered public/entry page (guides, policies, snapshots, entry pages; the landing pages keep their own SW font preloads and are unchanged). `scripts/prerender-public-pages.tsx` applies them to the public page, public snapshot and entry snapshot templates; `scripts/routePreload.test.ts` and `scripts/prerenderOutput.test.ts` pin the four links in weight order, no `.woff`/ext/other-family files, no duplicate links, and that the landing file is unchanged. The font files start downloading with the HTML instead of after the render-blocking CSS; the live head resources previously started them at 1.6–2.1 s.

Focused tests `scripts/routePreload.test.ts` + `scripts/prerenderOutput.test.ts`: 82 pass; `pnpm check` passes; production build emits the four preload links on `how-to-ask-for-a-referral.html` and none on `index.html`. Local smoke at 390 and 1280 on `/how-to-ask-for-a-referral`, `/contact` and `/pt-br/como-escolher-plataforma-de-indicacoes`: fixed build single LCP entry 1508–1632 ms (was 1740–1848 ms before the preloads).

## Still unverified here

Exact-head required CI, merge and deploy for the preload follow-up, and a post-deploy live probe of the listed pages at 1280 and 390. No login, money, price, legal-text, service, secret, dependency, migration or API change.

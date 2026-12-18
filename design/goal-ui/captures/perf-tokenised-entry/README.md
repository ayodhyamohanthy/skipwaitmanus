# PERF-tokenised-entry: slow-4G A/B for the five tokenised entry routes

Packet: `docs/plans/QUALITY-ten.md` §PERF-tokenised-entry (Tier 2).

## Method

- Production build (`pnpm build`) served locally with production-comparable Brotli quality 5 for HTML/JS/CSS/JSON/SVG.
- Fresh fictional links (synthetic fixtures only; 700 ms JSON responses; no writes and no external origins):
  `/fast/demo1code`, `/refer/acme/jordan`, `/r/<43-char token>`, `/appeal/<43-char token>`, `/share-card/<43-char token>`.
- Cold browser + context per sample, service workers blocked, `throttleSlow4G` from `scripts/liveQaNetwork.mjs`
  (150 ms latency, 200,000 B/s down, 4× CPU).
- Each pair serves the route from the landing fallback (`dist/public/index.html`, what Pages serves for these
  parameterised paths today) and then from the same template with the route's lazy page preloads added and the
  landing headline fonts stripped (the bare-shell treatment). Only the HTML differs; bundle, fixtures and network are identical.
- Budgets from `scripts/liveQaNetwork.mjs`: LCP ≤ 4000 ms and first usable real control in `main` ≤ 5000 ms.
- `capture.mjs` is the harness; `results.json` holds the per-sample summaries. Screenshots are the shell state at 390.

## Results

| Route | Width | Landing LCP mean (GREEN) | Shell LCP mean (GREEN) | Landing control mean | Shell control mean | Outcome |
|---|---|---|---|---|---|---|
| `/fast/:linkCode` | 390 | 4092 ms (0/3) | 3893 ms (3/3) | 3480 ms | 3275 ms | reproduced → shell |
| `/fast/:linkCode` | 1280 | 4010 ms (1/2) | 3820 ms (2/2) | 3384 ms | 3211 ms | reproduced → shell |
| `/refer/:companySlug/:vanityAlias` | 390 | 4080 ms (0/3) | 3899 ms (3/3) | 4099 ms | 3915 ms | reproduced → shell |
| `/refer/:companySlug/:vanityAlias` | 1280 | 4032 ms (0/2) | 3832 ms (2/2) | 4029 ms | 3842 ms | reproduced → shell |
| `/share-card/:token` | 390 | 4083 ms (0/3) | 3869 ms (3/3) | 4101 ms | 3883 ms | reproduced → shell |
| `/share-card/:token` | 1280 | 4004 ms (1/2) | 3788 ms (2/2) | 4013 ms | 3801 ms | reproduced → shell |
| `/r/:token` | 390 / 1280 | 3172 / 3220 ms (GREEN) | 3184 / 3092 ms | 3167 / 3240 ms | 3218 / 3117 ms | no reproduce — no code change |
| `/appeal/:token` | 390 / 1280 | 3820 / 3724 ms (GREEN) | 3852 / 3764 ms | 3108 / 3069 ms | 3144 / 3060 ms | no reproduce — no code change |

The first usable real control was already inside the 5000 ms budget everywhere; only LCP missed on the three
routes above (all at 1280 and 390, by 4–92 ms on the means). `/r` and `/appeal` were GREEN in the 1-pair survey
(`results.json`) and changed no code.

## Fix

- `scripts/routePreload.ts`: `TOKEN_ROUTE_SHELLS` lists the three confirmed routes, each with both lazy page
  levels and its own bare shell file (`token-fast.html`, `token-refer.html`, `token-share-card.html`).
- `scripts/prerender-public-pages.tsx`: writes those three bare shells with the same `withPagePreloads` path as
  other route shells and strips the landing headline fonts (these pages never use them). No token, link or
  private fact is written into any shell.
- `shared/inviteUnfurlPage.ts`: `/fast` and `/refer` serve `/token-fast` / `/token-refer` as their HTML shell
  (the `/r` invite route keeps `/app-shell`); the metadata-rendering and fallback paths are unchanged.
- `functions/share-card/[token].ts`: a well-formed token serves `/token-share-card` when the ASSETS binding is
  present, falling back to the existing app response; malformed tokens still answer the noindex 404.
- Tests: `scripts/routePreload.test.ts` (map + router/lazy-import pins), `scripts/prerenderOutput.test.ts`
  (graph fixture, token shell files and landing-font absence), `scripts/inviteUnfurlEdge.test.ts` (shell path per
  kind), `scripts/shareCardFunction.test.ts` (shell + fallback); 103 tests pass with `pnpm check` clean.
- Built output check: `dist/public/token-fast.html`, `token-refer.html` and `token-share-card.html` exist, each
  preloads both lazy page levels and contains zero `/brand/landing/fonts` references.

No switch, price, money, login, identity or legal-text change. `r` and `appeal` were not touched.

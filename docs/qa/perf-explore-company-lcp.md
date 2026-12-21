# PERF-explore-company-lcp: `/explore/<slug>` slow-4G at 390 (Refs #3632, D-925)

## What was reported

Signed-in Live QA `network-public` on run
[50625460050](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50625460050) (20 Dec 2026, API
`47fb0d20` / web `cb156940`) measured `/explore/wipro` at 390px slow-4G: document 200, **LCP 2,752 ms**
(inside 4,000 ms), **commit usable 5,613 ms** (budget 5,000 ms), issue #3632. The 19 Dec run
[50448562678](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50448562678) (web `cf8a4695`) had
measured 2,524 / 4,409 ms.

## Live reproduction and waterfall (21 Dec 2026, 00:19–00:20 UTC)

Live release: web `1bec87b3a29da86596e3085d0322b3ff0c1e2241` (the red-lights-4/7 release), API
`d9d5eb90da9d8a0d5356e5fbb7339b7af5721f92`. The 390 throttle and selector are the same as
`scripts/live-qa-network.mjs` (`design/goal-ui/captures/perf-explore-company-lcp/live-probe.mjs`).

| Live measure | Value |
| --- | --- |
| `GET /explore/wipro` HTML | 9,008 B over the wire; starts 6 ms, ends 2,550 ms (TTFB 2.18–2.68 s on repeat curl) |
| Entry `index-C5wxhIhz.js` | 368,673 B; 2,545 → 5,715 ms |
| Modulepreload chunk count on the live HTML | 30 |
| Live `commit` (`[data-g-primary="true"]` usable) | **6,366 ms** |
| Live LCP | 3,764 ms (P: "A referral is used only when a verified employee can see you") |
| `GET /api/company-seo/directory/wipro` (repeat curl) | TTFB 1.45–1.52 s |
| `GET /api/companies/wipro` (repeat curl) | TTFB 1.30–2.98 s |

Cause: `handleCompanySeoEdge` (`src/companySeoEdge.ts`) first reads the company-seo document from the
container, then `fetchTemplate` reads `https://skipwait.me/explore/<slug>` from the Pages origin. That origin
request runs `functions/explore/[slug].ts`, which awaits `/api/companies/<slug>`, `/api/companies/<slug>/jobs`
and `/api/companies/<slug>/opportunities` (3 public API reads) before answering — even though the edge
discards that render: `rewriteTemplate` removes `title`, `description`, `canonical`, `robots`, `og:*`,
`twitter:*`, the prerender JSON-LD and replaces `div#root` with `renderCompanySeoHtml` output. The template wait
is a second serial API round trip on the slow-4G critical path before the HTML (and therefore the entry script)
can start.

## Change

The edge asks the Pages Function for the pristine shell only: its template read carries
`x-skipwait-company-shell: 1` (`src/companySeoEdge.ts`), and `functions/explore/[slug].ts` answers that GET
for a valid slug from the `/app-shell` asset alone, with no company/jobs/opportunities API reads, keeping
`content-type: text/html; charset=utf-8`, `cache-control: public, max-age=300` and
`x-skipwait-snapshot: company`. A missing or non-pristine shell falls back to the existing render. No new
dependency, environment key, service, price, schema or switch; `COMPANY_SEO_ENABLED` stays on.

## Local slow-4G A/B (production build)

- **Build:** `pnpm build` on branch `agent/queue/perf-explore-company-lcp` merged with main `9110c138a`, using
  the Pages build's public env (`VITE_WORKOS_ENABLED`, `VITE_COMPANY_TYPEAHEAD`, `VITE_BYOR_LINK`,
  `VITE_SHARE_IMPACT_CARD`, `VITE_COMPANY_CLAIM`, `VITE_BONUS_PAGES`, `VITE_ONE_TAP_PAY_SIGNIN`,
  `VITE_SHARE_WIN_CARD`, `VITE_COMPANY_RESPONSE_SIGNAL`, `VITE_GROUP_PLAN=false`). This main includes
  `PERF-phone-budget-2500`'s entry split (entry `index-CeXdoHuc.js` 159,988 B Brotli-5), so `/app-shell`
  carries 74 modulepreload links.
- **Harness:** [`design/goal-ui/captures/perf-explore-company-lcp/capture.mjs`](../../design/goal-ui/captures/perf-explore-company-lcp/capture.mjs)
  serves `dist/public` with Brotli-5 assets, runs the real `handleCompanySeoEdge` against the live public
  company-seo document, and answers the edge's Pages origin request with the real
  `functions/explore/[slug].ts` (its API binding proxied to the live public API, as the Pages binding is).
  The before variant strips `x-skipwait-company-shell` from that origin request (`PERF_LEGACY_TEMPLATE=1`) so
  both arms run the same build and the same edge/function code; only the template read differs. Same throttle
  as live QA: 390 × 844 (and 1280 × 900), 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache off,
  service workers blocked, fresh context per sample; LCP via `PerformanceObserver`; commit usable via
  `[data-g-primary="true"]`; 4 s settle. Raw numbers: `results-before.json` and `results-after.json` in the
  capture directory.

| Width | Sample | TTFB before → after (ms) | LCP before → after (ms) | Commit usable before → after (ms) |
|---|---|---:|---:|---:|
| 390 × 844 | 1 | 1,464 → 909 | 3,168 → 2,624 | 5,077 → 4,475 |
| 390 × 844 | 2 | 521 → 162 | 2,228 → 1,868 | 4,081 → 3,742 |
| 390 × 844 | 3 | 566 → 162 | 2,272 → 1,860 | 4,135 → 3,746 |
| 1280 × 900 | 1 | 573 → 161 | 2,276 → 1,876 | 4,161 → 3,772 |
| 1280 × 900 | 2 | 544 → 160 | 2,244 → 1,860 | 4,105 → 3,751 |
| 1280 × 900 | 3 | 549 → 160 | 2,264 → 1,860 | 4,142 → 3,755 |

Sample 1 is the cold document read (the harness fetches the live company-seo document inside that request);
samples 2–3 read the cached document. The before first sample was over the 5,000 ms commit budget (5,077 ms);
all after samples are inside both budgets at 390 and 1280.

Waterfall (390, sample 1, before): HTML 2–1,605 ms (TTFB 1,464 ms); entry `index-CeXdoHuc.js` 159,988 B
starts 1,522 ms and ends 3,796 ms; 84 pre-commit requests, 460,521 B; commit 5,077 ms. After the change the
HTML answers in 1,041 ms on that cold document read (TTFB 909 ms) and 161 ms on the warm reads; the entry
starts 966 ms and ends 3,240 ms; same 84 requests and 460 KB; commit 4,475 ms (3,742–3,755 ms warm). The
html body size before/after on the cold sample: 27,030 B → 26,673 B.

## Unchanged facts, layout and behavior

- **Screenshots byte-identical:** `before-390.png` and `after-390.png` share MD5
  `bcf25e739f29af02da2af887ae7ddd31`; `before-1280.png` and `after-1280.png` share MD5
  `773f88fd8810733c36f0c835684da8fc`.
- **Head and JSON-LD identical:** compared against live `/explore/wipro` HTML (`1bec87b3`), `title`,
  `meta[name=description]`, `link[rel=canonical]`, `meta[name=robots]`, `og:title`, `og:url`, the
  `data-skipwait-jsonld="company-seo"` graph and the `<main data-company-seo-state="empty">` markup are
  identical; only the live document's `checkedAt`/`generatedAt`/`validUntil` timestamps and the time element
  inside `Careers check:` differ, because the two reads hit different generated documents.
- The duplicate `<script id="skipwait-company-data">` snapshot that the Pages Function used to embed is no
  longer sent by the edge path; `useCompany` still fetches `/api/companies/<slug>` on mount and the
  reserved-height functions row fills from that same response with no layout shift. The LCP element is
  unchanged (P: "A referral is used only when a verified employee can see you").
- Every visible string, link, canonical URL, title, meta, JSON-LD, `cache-control`
  (`public, max-age=60, s-maxage=60` on a ready/empty document), layout, door entry and accessible name is
  unchanged.

## Tests

- Red first: `scripts/companyPageFunction.test.ts` (shell-only read performs no API calls; falls back when
  the asset is not a pristine shell) and `server/companySeoEdge.test.ts` (template request carries
  `x-skipwait-company-shell: 1`) failed before the change (`2 failed | 67 passed`), then passed:
  `scripts/companyPageFunction.test.ts`, `server/companySeoEdge.test.ts`,
  `scripts/companyPagePreloads.test.ts` — 3 files, 80 tests passed.

## Unverified

Required CI on the pull request head; landing is held by D-212 while live release `1bec87b3` has red lights
4 and 7. After deploy, the signed-in live QA `network-public` run at 390 on a web release containing the
merge must show `/explore/wipro` inside both budgets; only the QA filer closes #3632 on that pass (D-409).

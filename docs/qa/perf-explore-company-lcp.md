# PERF-explore-company-lcp: `/explore/<slug>` slow-4G at 390 (Refs #3632, D-925)

## What was reported

The public, signed-out `network-public` check on run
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

## D-986 verification (23 Dec 2026)

**D-925 acceptance: todo.** The QA filer closed
[#3632](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3632#issuecomment-7913263402) on 21 Dec at
13:16:11 UTC after Wipro passed in a failed workflow, **6 h 26 min before**
[#4195](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4195) merged as `0e4930cdc` at 19:42:32 UTC.
The 22 Dec HTTP 503 opened [#4772](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4772#issuecomment-7964506052)
under the same D-409 key, `network-public:/explore/wipro`. The filer closed that successor at 19:23:36 UTC
after run 51146971236 passed in full. The [packet](../plans/PERF-explore-company-lcp.md#acceptance) requires
a post-merge closure of #3632. The [filer](../../scripts/qa-file-bugs.mjs#L94) reads only open issues, so
another pass cannot close #3632 again. The [request for a ruling](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7994976294)
remains open. No manual issue changes were made.

**Wipro passed 9/10 saved post-merge samples.** All ten web and API pairs contained `0e4930cdc`.
The nine HTTP 200 responses met both budgets: median LCP/action **2,964/4,270 ms**, slowest **3,552/4,992 ms**.
The 503 had no usable action. These releases differ; only the [archived A/B](../../design/goal-ui/captures/perf-explore-company-lcp/)
isolates the template change. The 21 Dec row below is excluded from those figures.

`Live QA (signed in)` measures `/explore/wipro` in a signed-out `network-public` context at 390px on slow 4G.
The [probe](../../scripts/live-qa-network.mjs#L125-L131) records LCP (≤ 4,000 ms) and when a visible, enabled,
non-busy `[data-g-primary="true"]` appears (≤ 5,000 ms). It never clicks that control.

| Start (UTC, 2026) | Run | Served web / API | HTTP | LCP (ms) | Action ready (ms) | Wipro result |
|---|---|---|---:|---:|---:|---|
| 21 Dec 13:14 | [50808584121](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50808584121) | `8892c4d56` / `8892c4d56` | 200 | 3,096 | 4,660 | Pre-merge pass; #3632 closed |
| 22 Dec 00:44 | [50938027625](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50938027625) | `916713cd3` / `2685f9e7d` | 200 | 3,052 | 4,623 | Pass |
| 22 Dec 14:15 | [51079569114](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51079569114) | `a1ab409da` / `e623838a9` | 200 | 2,856 | 4,438 | Pass |
| 22 Dec 18:12 | [51132911619](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51132911619) | `8856a1167` / `8856a1167` | 503 | 5,672 | Unusable | Failed load; #4772 opened |
| 22 Dec 19:17 | [51146971236](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51146971236) | `470d1f09c` / `a4f3ebfaa` | 200 | 2,964 | 3,883 | Pass; #4772 closed |
| 22 Dec 23:14 | [51195332064](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51195332064) | `a4f3ebfaa` / `c5538972f` | 200 | 3,304 | 4,779 | Pass |
| 23 Dec 05:13 | [51254138394](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51254138394) | `ae88c1517` / `b0c1d9476` | 200 | 2,632 | 4,241 | Pass |
| 23 Dec 06:11 | [51263246067](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51263246067) | `ae88c1517` / `88fd0fc24` | 200 | 3,552 | 4,992 | Pass |
| 23 Dec 09:14 | [51295301206](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51295301206) | `9419cc7d6` / `597bd3963` | 200 | 2,636 | 4,213 | Pass |
| 23 Dec 13:57 | [51349820955](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51349820955) | `61738f170` / `61738f170` | 200 | 3,108 | 4,086 | Pass |
| 23 Dec 15:44 | [51372572765](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51372572765) | `21e3717c3` / `c81901947` | 200 | 2,604 | 4,270 | Pass |

**Latest run** (main `882ab4fe5`, [artifact 17680381139](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51372572765/artifacts/17680381139)):
the only failure was [**`/jobs` LCP, 4,260 ms**](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4987#issuecomment-7998911797).

**Live page, 23 Dec UTC.** At 15:48:39–43, 3/3 no-cache GETs (curl + JSDOM) returned HTTP 200, title and H1
“How to get a referral at Wipro”, canonical [https://skipwait.me/explore/wipro](https://skipwait.me/explore/wipro),
`public, max-age=60, s-maxage=60` and two valid JSON-LD blocks. Web `21e3717c3` matched `release/web-target`
for [Pages 51360567433](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51360567433);
[API](https://skipwait.me/api/health/ready) `c81901947` was ready and matched `api-runtime`. At 15:50–15:51,
clean local Playwright Chromium 151.0.7922.34 (non-read requests and service workers blocked) showed 0 px
overflow at 1280×900 and 390×844. A 15:55–15:56 repeat confirmed both findings at both widths.
**Focus** ([ExploreCompany](../../client/src/pages/ExploreCompany.tsx), [GoalDrawer](../../client/src/components/goal/GoalDrawer.tsx)):
Tab reached “Ask for a referral” and Enter opened “Request a referral” with focus inside. Escape closed it;
focus fell to `BODY` and stayed there for 2 s. The next Tab reached “Skip to main content”.
**[JSON-LD](../../client/src/lib/seo.ts#L160-L175):** after React mounted and before the drawer opened, the
`Organization` and `WebSite` graph (including nested `SearchAction` and `EntryPoint`) remained, but the
company `WebPage` and `BreadcrumbList` graph disappeared. These client paths
existed in parent `eb78e99ee`. Without a browser rerun on that revision, attribution to #4195 remains unproven.

**Real devices: unverified.** On the same web build, [skipwait-devices-51365692959](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51365692959)
stopped before the company audit: iPhone lacked `no-show-consequence-seeker` at `send-ask`; Android timed out
clicking “Sign in to review”. The device audit omits slow-4G throttling and action timing. Earlier build
[skipwait-devices-51342456677](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51342456677)
stopped at the iOS invite link and Android demo sign-in.

**Checks.** [CI 50755714661](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50755714661) passed on
`6d86ec236`, including all four Journeys shards. GPT-6.3 Astra (Xingchi 8) · 5803 verified 96/96 tests on
`8ab7ed717` (includes `1fee9edc5`) and inspected [17584649560](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51146971236/artifacts/17584649560)
and [17648296874](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51295301206/artifacts/17648296874).
On `452e89516` + `882ab4fe5`, 147/147 Vitest checks passed across the three suites above and
`scripts/liveQaNetwork.test.ts`. Token audit, migration lint and deploy triggers passed. All 36 archived A/B
timings matched the table above and both PNG pairs were byte-identical.

**Second verification re-sync, 23 Dec 18:25 UTC.** Live web/API `ddf5480ba` (both contain `0e4930cdc`)
answered `/explore/wipro` HTTP 200 with title/H1 “How to get a referral at Wipro”, canonical
`https://skipwait.me/explore/wipro`, `cache-control: public, max-age=60, s-maxage=60`,
`x-skipwait-snapshot: company` and two valid JSON-LD blocks. Workflow runs 51379806032 through 51395366310
(16:18–17:32 UTC) completed `success` with the `network` job skipped; the latest run with the network job
remains 51372572765 (Wipro 2,604/4,270 ms; only `/jobs` failed). #3632 remains closed from before the merge
and #4772 from after it, so the D-925 filer-closure condition stays unmet and the row stays `todo`.

**Third verification re-sync, 23 Dec 19:59 UTC.** Live web/API `9ca2af276` (both contain `0e4930cdc`; API matches the `api-runtime` tag) answered `/explore/wipro` HTTP 200 with title/H1 “How to get a referral at Wipro”, canonical `https://skipwait.me/explore/wipro`, `cache-control: public, max-age=60, s-maxage=60`, `x-skipwait-snapshot: company` and two valid JSON-LD blocks (`Organization`/`WebSite`, `WebPage`/`BreadcrumbList`). The latest valid post-merge `network-public` sample remains run 51372572765 (web `21e3717c3` / API `c81901947`, both contain `0e4930cdc`; artifact 17680381139): `/explore/wipro` at 390 HTTP 200, LCP 2,604 ms, action ready 4,270 ms, no fails; only `/jobs` failed (LCP 4,260 ms, #4987). Newer workflow runs 51408285701 (18:34 UTC, `9ca2af276`) and 51411784414 (18:52 UTC, `cc5aa0d16`) skipped the `network` job, which runs only on schedule or `workflow_dispatch` with `mode=network`. #3632 remains closed from before the merge and #4772 from after it under the same D-409 key; the filer reads only open issues, so the D-925 filer-closure condition stays unmet and the row stays `todo`.

# QUALITY-public-10-evidence — 10/10 evidence for the live public routes (D-528)

Collected 17 Dec 2026 (UTC) by `Claude Code · db76` for row `QUALITY-public-10-evidence` (Tier 3, P2; packet [`docs/plans/QUALITY-ten.md`](../../../../docs/plans/QUALITY-ten.md)). The row was taken over through the picker after the previous claim (`Claude Code · 7b00`, 18:17 UTC) went quiet for two hours with no work pushed. This file is the evidence link behind the 53 public rows of the Platform scorecard. Every score below links to a capture in this folder, a data file, a CI run or a plain HTTP read.

## 0. D-437 precheck (written before the checks)

- **Any user:**
  - a signed-out first-time visitor (all 53 routes are public);
  - keyboard users (first Tab stop, skip link);
  - screen-reader users (axe WCAG 2.2 AA through the repository's own `scripts/liveQaA11y.mjs` helpers, primary accessible names, unnamed-control count, `<main>` landmarks);
  - English, Hindi, Spanish and Brazilian Portuguese pages.
- **Any device or entry path:**
  - direct URL with no JavaScript (the plain read an agent or crawler gets);
  - desktop at 1280 and phone at 390;
  - a slow-4G phone.
- **Any location or network:** the slow-4G profile from `scripts/liveQaNetwork.mjs` (150 ms latency, 200 kbps down, 93.75 kbps up, 4× CPU, 390×844). It ran locally through the sandbox proxy (pessimistic) and is backed by clean Live QA runs where they exist.
- **Empty, error and offline states:**
  - `/offline` (cold start in CI);
  - the `/p/:handle` not-found state;
  - the `/reset-password` expired-link state;
  - `/status` unknown and degraded states;
  - the `/app-states` reference.
- **Trust and tell-a-friend:** a true-today scan of every route's visible text for prices, retired terms, money promises, "guarantee" and "pay for a referral" wording. Money statements are checked against the code.
- **Not covered here:**
  - signed-in states (their own rows);
  - real devices;
  - 320 px;
  - translation quality beyond the term scan.

## 1. Evidence sources

| ID | Source | Release web / API | What it proves |
| --- | --- | --- | --- |
| **V1** | Local Playwright visit probe [`data-20261217/probe.mjs`](./data-20261217/probe.mjs), 20:49–20:57 UTC; results in [`visits.json`](./data-20261217/visits.json) | `ab353dd8` at start and end / not read | For all 53 routes at 1280 and 390: status, final path, h1, primary control names, unnamed controls, sideways scroll, console and page errors, failed requests, first Tab stop, and axe WCAG 2.2 AA (repo `summarizeScan`, phone bottom-bar remeasure, primary-name check). 106 viewport captures in [`captures-20261217/`](./captures-20261217/). The probe is read-only: only GET, HEAD and OPTIONS leave the browser. Blocked writes (CSP reports, Sentry, Cloudflare RUM, the one-tap ceremony) are listed per visit as `blockedWrites`. The "Failed to fetch" in `guardPageErrors` is the blocked one-tap POST, not a site error. |
| **H1** | Plain fetch with no JavaScript, same probe (`plain` in `visits.json`) | `ab353dd8` (`git-commit` meta) | Status, title, canonical, robots and JSON-LD types: what an agent or crawler reads. |
| **S1** | Local slow-4G at 390, [`slow4g.json`](./data-20261217/slow4g.json) | `ab353dd8` | LCP and usable-commit time per route. These are pessimistic: against clean CI on the same routes, `/` reads LCP 2352 vs 2184 ms and commit 5297 vs 4412 ms, and `/sign-in` reads 4344 vs 3888 ms. |
| **L1** | LCP mechanism, [`lcp-entries.mjs`](./data-20261217/lcp-entries.mjs) → [`lcp-entries.txt`](./data-20261217/lcp-entries.txt) and [`shift.mjs`](./data-20261217/shift.mjs) → [`shift.txt`](./data-20261217/shift.txt), 3 runs each | `ab353dd8` | On `/how-to-ask-for-a-referral` the prerendered paragraph paints at 1460–1596 ms. `createRoot` replaces `#root` at 3576–3953 ms, and Chrome records the rebuilt paragraph as a new LCP at 4080–4476 ms. `/referral-request-message-template` keeps LCP at about 1.5 s. Final layouts with and without JavaScript match, except the protected email address on `/contact`. |
| **K1** | Links and landmarks, [`links.mjs`](./data-20261217/links.mjs) → [`links.json`](./data-20261217/links.json) and [`landmarks.mjs`](./data-20261217/landmarks.mjs) → [`landmarks.txt`](./data-20261217/landmarks.txt) | `ab353dd8` | Each route's in-content links and next steps, its skip-link target, and its `<main>` count. |
| **X1** | Visible main text of every route, [`text.mjs`](./data-20261217/text.mjs) → [`text.json`](./data-20261217/text.json) | `ab353dd8` | The true-today scan in section 6. |
| **N1** | Live QA network [run 50150118050](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050), summary [`live-qa-network-50150118050-summary.json`](./data-20261217/live-qa-network-50150118050-summary.json) | `4461798d` / `4461798d` | Clean slow-4G at 390, LCP / commit in ms: `/` 2184/4412, `/explore` 2092/4296, `/jobs` 1472/3757 and `/sign-in` 3888/4109 pass. `/explore/wipro` 3876/6147 fails on commit. `/offline` cold start passes. |
| **A1** | Live QA a11y [run 50125857206](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206), summary [`live-qa-a11y-50125857206-summary.json`](./data-20261217/live-qa-a11y-50125857206-summary.json) | `fca32c3e` / `d21657ac` | `/`, `/explore`, `/explore/wipro`, `/jobs`, `/sign-in`, `/pricing` and `/help` at 1280 and 390: 0 axe or primary-name failures. V1 repeats these checks on `ab353dd8`. |

## 2. Scoring rules used here

Gauge follows [`docs/MAGIC_GAUGE.md`](../../../../docs/MAGIC_GAUGE.md); Agent follows [`docs/AGENT_READY.md`](../../../../docs/AGENT_READY.md). Each check scores 0, 1 or 2.

- **Intent 2:** the page opens on its URL's purpose (its h1 and first block, visible in the captures).
- **Win:**
  - 2 when the slow-4G budget is met (LCP ≤ 4000 ms, usable commit ≤ 5000 ms): on clean CI where N1 measured the route, otherwise locally (S1);
  - 1 when only the pessimistic local run is over budget, with the cause or suspected cause named;
  - 0 when clean CI fails.
- **Trust:** 2 unless an open truth defect is on the page, named by its row.
- **Return:**
  - 2 when the page is one step from something that stays pending: a waiting request, a referrer verification, an account, a demo request or a filed report;
  - 1 when it offers navigation only;
  - 0 for a dead end.
- **Agent read:**
  - 2 when the plain HTML carries the page's own title, canonical and JSON-LD;
  - 1 when it is partly there;
  - 0 when the URL serves the home shell.
- **Agent act:**
  - 2 when V1 finds 0 axe violations, 0 unnamed controls, a named primary control and a working skip link at both widths;
  - 1 when one of these fails.
- **Journeys 1280/390:** the signed-out entry journey. The URL opens, the page renders its purpose, and its controls are reachable by role and name with no page error and no sideways scroll.
- **True today:** the X1 scan. It looks for "credit", the noun "ask" and retired plan names (D-173, D-180, `docs/PRICING.md` "Unit and words"); compares prices with D-219; checks "guarantee" and "pay for a referral" wording; and verifies money sentences against the code.

## 3. Summary

- **Gauge:**
  - **8/8 on 6 routes:** `/`, `/explore`, `/sign-in`, `/jobs`, `/how-it-works`, `/offline`.
  - **7/8 on 25 routes and 6/8 on 19.**
  - **5/8 on 3:** `/help`, `/how-to-ask-for-a-referral`, `/how-to-get-a-referral-without-knowing-anyone`.
  - **The one 0 is win on `/explore/:slug`** (6/8): clean CI commit 6147 ms > 5000 ms ([#2879](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2879)).
- **Agent:**
  - 4/4 on 35 routes;
  - 3/4 on 4 (`/contact`, `/support`, `/status`, `/how-it-works`);
  - 2/4 on the 13 home-shell routes still waiting for `QUALITY-public-agent-read`;
  - 1/4 on `/developers`.
- **Journeys:** pass at 1280 and 390 on 52 routes; `/developers` fails at 390 (axe serious, `scrollable-region-focusable` on the quick-start code block).
- **True today:** pass on 48 routes; fail on 5 (`/developers`, `/for-companies`, `/help`, `/support`, `/pricing`), each against an open row.
- **Why so few 8/8:**
  - **Return (32 routes):** guides end with no next step into a request (`GUIDES-next-step`), and legal or reference pages leave nothing pending (open question, section 6).
  - **Win (25 routes, over budget only on the pessimistic local run):** home-shell routes paint only after the bundle runs (`QUALITY-public-agent-read`), and prerendered pages lose their 1.5 s first paint to the `createRoot` rebuild (`PERF-prerender-remount-lcp`).

| Route | Gauge i·w·t·r | Agent read·act | Journeys 1280/390 | True today | Gap rows |
| --- | --- | --- | --- | --- | --- |
| [`/`](#r-home) | 2·2·2·2 = **8/8** | 2·2 = **4/4** | pass | pass | — |
| [`/explore`](#r-explore) | 2·2·2·2 = **8/8** | 2·2 = **4/4** | pass | pass | — |
| [`/p/:handle`](#r-p-handle) | 2·1·2·2 = **7/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read |
| [`/explore/:slug`](#r-explore-slug) | 2·0·2·2 = **6/8** | 2·2 = **4/4** | pass | pass | #2879 |
| [`/safety`](#r-safety) | 2·1·2·2 = **7/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read · A11Y-public-one-main |
| [`/help`](#r-help) | 2·1·1·1 = **5/8** | 0·2 = **2/4** | pass | fail | QUALITY-public-agent-read · HELP-plan-carryover-truth · return: open question, section 6 · A11Y-public-one-main |
| [`/reviewer-sign-in`](#r-reviewer-sign-in) | 2·1·2·2 = **7/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read |
| [`/sign-in`](#r-sign-in) | 2·2·2·2 = **8/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read |
| [`/report`](#r-report) | 2·1·2·2 = **7/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read · A11Y-public-one-main |
| [`/app-states`](#r-app-states) | 2·1·2·1 = **6/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read · return: open question, section 6 |
| [`/for-companies`](#r-for-companies) | 2·1·1·2 = **6/8** | 0·2 = **2/4** | pass | fail | QUALITY-public-agent-read · FIRSTVISIT-employer-brands |
| [`/emails`](#r-emails) | 2·1·2·1 = **6/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read · return: open question, section 6 |
| [`/developers`](#r-developers) | 2·1·1·2 = **6/8** | 0·1 = **1/4** | fail 390 | fail | QUALITY-public-agent-read · A11Y-developers-code-region · FIRSTVISIT-pricing-consistency |
| [`/forgot-password`](#r-forgot-password) | 2·1·2·2 = **7/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read |
| [`/reset-password`](#r-reset-password) | 2·1·2·2 = **7/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read |
| [`/refer`](#r-refer) | 2·1·2·2 = **7/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp |
| [`/privacy`](#r-privacy) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | return: open question, section 6 · AGENT-public-email-readable |
| [`/terms`](#r-terms) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | return: open question, section 6 · AGENT-public-email-readable |
| [`/refunds`](#r-refunds) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | return: open question, section 6 |
| [`/shipping`](#r-shipping) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | return: open question, section 6 |
| [`/cancellations`](#r-cancellations) | 2·1·2·1 = **6/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp · return: open question, section 6 |
| [`/about`](#r-about) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | return: open question, section 6 · AGENT-public-email-readable |
| [`/contact`](#r-contact) | 2·1·2·1 = **6/8** | 1·2 = **3/4** | pass | pass | PERF-prerender-remount-lcp · return: open question, section 6 · AGENT-public-email-readable |
| [`/pricing`](#r-pricing) | 2·1·1·2 = **6/8** | 2·2 = **4/4** | pass | fail | PERF-prerender-remount-lcp · FIRSTVISIT-pricing-consistency |
| [`/support`](#r-support) | 2·2·1·1 = **6/8** | 1·2 = **3/4** | pass | fail | return: open question, section 6 · AGENT-public-email-readable · HELP-plan-carryover-truth |
| [`/status`](#r-status) | 2·2·2·1 = **7/8** | 1·2 = **3/4** | pass | pass | return: open question, section 6 · QUALITY-public-agent-read |
| [`/guidelines`](#r-guidelines) | 2·1·2·1 = **6/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read · return: open question, section 6 |
| [`/job-referral-platforms`](#r-job-referral-platforms) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/what-is-skipwait`](#r-what-is-skipwait) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/skipwait-vs-job-boards`](#r-skipwait-vs-job-boards) | 2·1·2·1 = **6/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp · GUIDES-next-step |
| [`/how-to-apply-for-jobs`](#r-how-to-apply-for-jobs) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/job-applying-platforms`](#r-job-applying-platforms) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/for-employees`](#r-for-employees) | 2·1·2·2 = **7/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp |
| [`/choosing-a-job-referral-platform`](#r-choosing-a-job-referral-platform) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/how-employees-refer-candidates`](#r-how-employees-refer-candidates) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/referral-request-message-template`](#r-referral-request-message-template) | 2·2·1·1 = **6/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step · GUIDES-inline-page-links |
| [`/how-to-ask-for-a-referral`](#r-how-to-ask-for-a-referral) | 2·1·1·1 = **5/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp · GUIDES-next-step · GUIDES-inline-page-links |
| [`/how-to-get-a-referral-without-knowing-anyone`](#r-how-to-get-a-referral-without-knowing-anyone) | 2·1·1·1 = **5/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp · GUIDES-next-step · GUIDES-inline-page-links |
| [`/job-referral-platform-india`](#r-job-referral-platform-india) | 2·2·1·1 = **6/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step · GUIDES-inline-page-links |
| [`/referral-vs-cold-application`](#r-referral-vs-cold-application) | 2·2·1·1 = **6/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step · GUIDES-inline-page-links |
| [`/linkedin-referral-message-examples`](#r-linkedin-referral-message-examples) | 2·2·1·1 = **6/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step · GUIDES-inline-page-links |
| [`/hi/job-referral-kaise-maange`](#r-hi-job-referral-kaise-maange) | 2·1·2·1 = **6/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp · GUIDES-next-step |
| [`/es`](#r-es) | 2·1·2·2 = **7/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp |
| [`/pt-br`](#r-pt-br) | 2·1·2·2 = **7/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp |
| [`/hi/job-referral-platform`](#r-hi-job-referral-platform) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/es/como-pedir-un-referido`](#r-es-como-pedir-un-referido) | 2·2·1·1 = **6/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step · GUIDES-inline-page-links |
| [`/es/elegir-plataforma-de-referidos`](#r-es-elegir-plataforma-de-referidos) | 2·2·2·1 = **7/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step |
| [`/pt-br/como-pedir-uma-indicacao`](#r-pt-br-como-pedir-uma-indicacao) | 2·2·1·1 = **6/8** | 2·2 = **4/4** | pass | pass | GUIDES-next-step · GUIDES-inline-page-links |
| [`/pt-br/como-escolher-plataforma-de-indicacoes`](#r-pt-br-como-escolher-plataforma-de-indicacoes) | 2·1·2·1 = **6/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp · GUIDES-next-step |
| [`/how-it-works`](#r-how-it-works) | 2·2·2·2 = **8/8** | 2·1 = **3/4** | pass | pass | A11Y-public-one-main |
| [`/offline`](#r-offline) | 2·2·2·2 = **8/8** | 0·2 = **2/4** | pass | pass | QUALITY-public-agent-read |
| [`/wall`](#r-wall) | 2·1·2·2 = **7/8** | 2·2 = **4/4** | pass | pass | PERF-prerender-remount-lcp |
| [`/jobs`](#r-jobs) | 2·2·2·2 = **8/8** | 2·2 = **4/4** | pass | pass | — |
## 4. Route-by-route evidence

<a name="r-home"></a>
### `/`

- **Screens:** [`captures-20261217/home-1280.png`](./captures-20261217/home-1280.png), [`captures-20261217/home-390.png`](./captures-20261217/home-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; own title, canonical `https://skipwait.me/`, JSON-LD Organization, WebSite, WebPage, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Get referred by people who work at the company you want to join. Company logos below are illustrative.", primary 'Request a referral', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'. Also clean in [A1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) (web fca32c3e).
- **Gauge: 8/8** — intent 2: opens on its purpose; win 2: clean CI slow-4G 390 LCP 2184 ms, commit 4412 ms ([N1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050)); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Request a referral' starts a request from the first screen.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** none.

<a name="r-explore"></a>
### `/explore`

- **Screens:** [`captures-20261217/explore-1280.png`](./captures-20261217/explore-1280.png), [`captures-20261217/explore-390.png`](./captures-20261217/explore-390.png).
- **Plain read (H1):** 200, title "Explore companies — skipwait.me"; own title, canonical `https://skipwait.me/explore`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "Get referred.", primary 'Find your company', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'. Also clean in [A1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) (web fca32c3e).
- **Gauge: 8/8** — intent 2: opens on its purpose; win 2: clean CI slow-4G 390 LCP 2092 ms, commit 4296 ms ([N1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050)); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: company search and 'Find your company' lead to a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** none.

<a name="r-p-handle"></a>
### `/p/:handle` (sampled as `/p/qa-no-such-handle`)

- **Screens:** [`captures-20261217/p-qa-no-such-handle-1280.png`](./captures-20261217/p-qa-no-such-handle-1280.png), [`captures-20261217/p-qa-no-such-handle-390.png`](./captures-20261217/p-qa-no-such-handle-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "This profile isn't available.", primary 'Explore companies', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'. The console 404 is the expected not-found answer for the made-up handle.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 6044 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: not-found state offers 'Explore companies' and 'Make your own'.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read.

<a name="r-explore-slug"></a>
### `/explore/:slug` (sampled as `/explore/wipro`)

- **Screens:** [`captures-20261217/explore-wipro-1280.png`](./captures-20261217/explore-wipro-1280.png), [`captures-20261217/explore-wipro-390.png`](./captures-20261217/explore-wipro-390.png).
- **Plain read (H1):** 200, title "How to get a referral at Wipro"; own title, canonical `https://skipwait.me/explore/wipro`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, robots `noindex,follow` (intentional, `shared/companySeo.ts`).
- **Load at 1280/390 (V1):** status 200 both, h1 "How to get a referral at Wipro", primary 'Ask for a referral', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'. Also clean in [A1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) (web fca32c3e).
- **Gauge: 6/8** — intent 2: opens on its purpose; win 0: clean CI slow-4G 390 commit 6147 ms > 5000 ms ([N1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050)); LCP 3876 ms; trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Ask for a referral' on the company page.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** #2879.

<a name="r-safety"></a>
### `/safety`

- **Screens:** [`captures-20261217/safety-1280.png`](./captures-20261217/safety-1280.png), [`captures-20261217/safety-390.png`](./captures-20261217/safety-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Stay safe on SkipWait.", primary 'Explore companies', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'; 2 nested `<main>` elements.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4980 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Explore companies' next step.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read · A11Y-public-one-main.

<a name="r-help"></a>
### `/help`

- **Screens:** [`captures-20261217/help-1280.png`](./captures-20261217/help-1280.png), [`captures-20261217/help-390.png`](./captures-20261217/help-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Get help.", primary 'Contact support', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'; 2 nested `<main>` elements. Also clean in [A1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) (web fca32c3e).
- **Gauge: 5/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4936 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 1: HELP-plan-carryover-truth: 'Plan credits roll over based on your plan' is not true of the plans on sale; return 1: 'Contact support' only; nothing pending.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** fail — HELP-plan-carryover-truth open.
- **Gap rows:** QUALITY-public-agent-read · HELP-plan-carryover-truth · return: open question, section 6 · A11Y-public-one-main.

<a name="r-reviewer-sign-in"></a>
### `/reviewer-sign-in`

- **Screens:** [`captures-20261217/reviewer-sign-in-1280.png`](./captures-20261217/reviewer-sign-in-1280.png), [`captures-20261217/reviewer-sign-in-390.png`](./captures-20261217/reviewer-sign-in-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Review SkipWait with a demo account.", primary 'Sign in to review', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4248 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Sign in to review' opens the demo account.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read.

<a name="r-sign-in"></a>
### `/sign-in`

- **Screens:** [`captures-20261217/sign-in-1280.png`](./captures-20261217/sign-in-1280.png), [`captures-20261217/sign-in-390.png`](./captures-20261217/sign-in-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "What brings you here?", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'. Also clean in [A1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) (web fca32c3e).
- **Gauge: 8/8** — intent 2: opens on its purpose; win 2: clean CI slow-4G 390 LCP 3888 ms, commit 4109 ms ([N1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050)); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: two choices, find or give a referral, each opening its sign-in.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read.

<a name="r-report"></a>
### `/report`

- **Screens:** [`captures-20261217/report-1280.png`](./captures-20261217/report-1280.png), [`captures-20261217/report-390.png`](./captures-20261217/report-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Report a problem.", primary 'Sign in', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'; 2 nested `<main>` elements.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4864 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Sign in' to file a report, which stays pending with a reference.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read · A11Y-public-one-main.

<a name="r-app-states"></a>
### `/app-states`

- **Screens:** [`captures-20261217/app-states-1280.png`](./captures-20261217/app-states-1280.png), [`captures-20261217/app-states-390.png`](./captures-20261217/app-states-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "See how skipwait.me behaves when things go wrong.", primary 'Go home', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4476 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: 'Go home'; reference page.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read · return: open question, section 6.

<a name="r-for-companies"></a>
### `/for-companies`

- **Screens:** [`captures-20261217/for-companies-1280.png`](./captures-20261217/for-companies-1280.png), [`captures-20261217/for-companies-390.png`](./captures-20261217/for-companies-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Hire through people who know the work.", primary 'Request a demo', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4828 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 1: FIRSTVISIT-employer-brands: the brand list includes 'skipwait.me' among 'Companies on skipwait.me'; return 2: 'Request a demo' (opens the email app).
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** fail — FIRSTVISIT-employer-brands open.
- **Gap rows:** QUALITY-public-agent-read · FIRSTVISIT-employer-brands.

<a name="r-emails"></a>
### `/emails`

- **Screens:** [`captures-20261217/emails-1280.png`](./captures-20261217/emails-1280.png), [`captures-20261217/emails-390.png`](./captures-20261217/emails-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "See every message skipwait.me sends.", primary 'Go home', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4532 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: 'Go home'; reference page.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read · return: open question, section 6.

<a name="r-developers"></a>
### `/developers`

- **Screens:** [`captures-20261217/developers-1280.png`](./captures-20261217/developers-1280.png), [`captures-20261217/developers-390.png`](./captures-20261217/developers-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Connect your assistant or build your app.", primary 'Connect an assistant', no sideways scroll; 390: /developers | 390px | scrollable-region-focusable (serious) | pre.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4464 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 1: FIRSTVISIT-pricing-consistency: the page still names retired plans (Land, Concierge) and says 'credit'; return 2: 'Connect an assistant'.
- **Agent: read 0 · act 1 = 1/4.**
- **True today:** fail — FIRSTVISIT-pricing-consistency open.
- **Gap rows:** QUALITY-public-agent-read · A11Y-developers-code-region · FIRSTVISIT-pricing-consistency.

<a name="r-forgot-password"></a>
### `/forgot-password`

- **Screens:** [`captures-20261217/forgot-password-1280.png`](./captures-20261217/forgot-password-1280.png), [`captures-20261217/forgot-password-390.png`](./captures-20261217/forgot-password-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Get back into your account.", primary 'Send reset link', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4240 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Send reset link'.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read.

<a name="r-reset-password"></a>
### `/reset-password`

- **Screens:** [`captures-20261217/reset-password-1280.png`](./captures-20261217/reset-password-1280.png), [`captures-20261217/reset-password-390.png`](./captures-20261217/reset-password-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Set a new password and get back in.", primary 'Send a new link', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4576 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Send a new link' for an expired link.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read.

<a name="r-refer"></a>
### `/refer`

- **Screens:** [`captures-20261217/refer-1280.png`](./captures-20261217/refer-1280.png), [`captures-20261217/refer-390.png`](./captures-20261217/refer-390.png).
- **Plain read (H1):** 200, title "Give a referral: does your company allow it? | skipwait.me"; own title, canonical `https://skipwait.me/refer`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "Refer on merit. Your call.", primary 'Continue with work email', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4292 ms over budget, not measured on clean CI; prerendered page, same remount pattern suspected, not yet proven; trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Continue with work email' starts referrer verification.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp.

<a name="r-privacy"></a>
### `/privacy`

- **Screens:** [`captures-20261217/privacy-1280.png`](./captures-20261217/privacy-1280.png), [`captures-20261217/privacy-390.png`](./captures-20261217/privacy-390.png).
- **Plain read (H1):** 200, title "Privacy & trust — skipwait.me"; own title, canonical `https://skipwait.me/privacy`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList; the support address in the plain HTML is hidden behind Cloudflare email protection.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know your rights.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1688 ms, commit 4365 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: legal page; nothing pending (see section 6).
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** return: open question, section 6 · AGENT-public-email-readable.

<a name="r-terms"></a>
### `/terms`

- **Screens:** [`captures-20261217/terms-1280.png`](./captures-20261217/terms-1280.png), [`captures-20261217/terms-390.png`](./captures-20261217/terms-390.png).
- **Plain read (H1):** 200, title "Terms of Service — skipwait.me"; own title, canonical `https://skipwait.me/terms`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList; the support address in the plain HTML is hidden behind Cloudflare email protection.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know your rights.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1508 ms, commit 4133 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: legal page; nothing pending (see section 6).
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — prices and rules checked (X1); owner legal text still says 'credit' (section 6).
- **Gap rows:** return: open question, section 6 · AGENT-public-email-readable.

<a name="r-refunds"></a>
### `/refunds`

- **Screens:** [`captures-20261217/refunds-1280.png`](./captures-20261217/refunds-1280.png), [`captures-20261217/refunds-390.png`](./captures-20261217/refunds-390.png).
- **Plain read (H1):** 200, title "Refunds & Cancellation — skipwait.me"; own title, canonical `https://skipwait.me/refunds`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know your rights.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1588 ms, commit 4033 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: legal page; nothing pending (see section 6).
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — prices and rules checked (X1); owner legal text still says 'credit' (section 6).
- **Gap rows:** return: open question, section 6.

<a name="r-shipping"></a>
### `/shipping`

- **Screens:** [`captures-20261217/shipping-1280.png`](./captures-20261217/shipping-1280.png), [`captures-20261217/shipping-390.png`](./captures-20261217/shipping-390.png).
- **Plain read (H1):** 200, title "Shipping & Delivery — skipwait.me"; own title, canonical `https://skipwait.me/shipping`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know your rights.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1628 ms, commit 4265 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: legal page; nothing pending (see section 6).
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — prices and rules checked (X1); owner legal text still says 'credit' (section 6).
- **Gap rows:** return: open question, section 6.

<a name="r-cancellations"></a>
### `/cancellations`

- **Screens:** [`captures-20261217/cancellations-1280.png`](./captures-20261217/cancellations-1280.png), [`captures-20261217/cancellations-390.png`](./captures-20261217/cancellations-390.png).
- **Plain read (H1):** 200, title "Cancellation Policy — skipwait.me"; own title, canonical `https://skipwait.me/cancellations`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know your rights.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4076 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: legal page; nothing pending (see section 6).
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — prices and rules checked (X1); owner legal text still says 'credit' (section 6).
- **Gap rows:** PERF-prerender-remount-lcp · return: open question, section 6.

<a name="r-about"></a>
### `/about`

- **Screens:** [`captures-20261217/about-1280.png`](./captures-20261217/about-1280.png), [`captures-20261217/about-390.png`](./captures-20261217/about-390.png).
- **Plain read (H1):** 200, title "About us — skipwait.me"; own title, canonical `https://skipwait.me/about`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList; the support address in the plain HTML is hidden behind Cloudflare email protection.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know who runs skipwait.me.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1516 ms, commit 4152 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: Pricing link; nothing pending.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** return: open question, section 6 · AGENT-public-email-readable.

<a name="r-contact"></a>
### `/contact`

- **Screens:** [`captures-20261217/contact-1280.png`](./captures-20261217/contact-1280.png), [`captures-20261217/contact-390.png`](./captures-20261217/contact-390.png).
- **Plain read (H1):** 200, title "Contact us — skipwait.me"; own title, canonical `https://skipwait.me/contact`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList; the support address in the plain HTML is hidden behind Cloudflare email protection, and reaching support is this page's job, so read scores 1.
- **Load at 1280/390 (V1):** status 200 both, h1 "Talk to a human.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4596 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: contact details and Pricing link; nothing pending.
- **Agent: read 1 · act 2 = 3/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp · return: open question, section 6 · AGENT-public-email-readable.

<a name="r-pricing"></a>
### `/pricing`

- **Screens:** [`captures-20261217/pricing-1280.png`](./captures-20261217/pricing-1280.png), [`captures-20261217/pricing-390.png`](./captures-20261217/pricing-390.png).
- **Plain read (H1):** 200, title "Pricing — skipwait.me"; own title, canonical `https://skipwait.me/pricing`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know what a referral request costs.", primary 'See plans and prices', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'. Also clean in [A1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) (web fca32c3e).
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 commit 5036 ms over budget, not measured on clean CI; prerendered page, same remount pattern suspected, not yet proven; trust 1: FIRSTVISIT-pricing-consistency: 'with a verified card' while the D-079 card check (FREE_CREDITS_REQUIRE_CARD_VALIDATION) is off; return 2: 'See plans and prices' is the real next step for a buyer.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** fail — FIRSTVISIT-pricing-consistency open.
- **Gap rows:** PERF-prerender-remount-lcp · FIRSTVISIT-pricing-consistency.

<a name="r-support"></a>
### `/support`

- **Screens:** [`captures-20261217/support-1280.png`](./captures-20261217/support-1280.png), [`captures-20261217/support-390.png`](./captures-20261217/support-390.png).
- **Plain read (H1):** 200, title "Support — skipwait.me"; own title, canonical `https://skipwait.me/support`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList; the support address in the plain HTML is hidden behind Cloudflare email protection, and reaching support is this page's job, so read scores 1.
- **Load at 1280/390 (V1):** status 200 both, h1 "Contact support.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1548 ms, commit 4264 ms (S1, pessimistic, still within budget); trust 1: HELP-plan-carryover-truth: 'Buy credits' names a page headed 'Get more referral requests.'; return 1: links to Pricing and My requests; nothing pending from this page.
- **Agent: read 1 · act 2 = 3/4.**
- **True today:** fail — HELP-plan-carryover-truth open.
- **Gap rows:** return: open question, section 6 · AGENT-public-email-readable · HELP-plan-carryover-truth.

<a name="r-status"></a>
### `/status`

- **Screens:** [`captures-20261217/status-1280.png`](./captures-20261217/status-1280.png), [`captures-20261217/status-390.png`](./captures-20261217/status-390.png).
- **Plain read (H1):** 200, title "Service status — skipwait.me"; own title and canonical, no JSON-LD.
- **Load at 1280/390 (V1):** status 200 both, h1 "Service status", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Home'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1856 ms, commit 2184 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: reference page; nothing pending.
- **Agent: read 1 · act 2 = 3/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** return: open question, section 6 · QUALITY-public-agent-read.

<a name="r-guidelines"></a>
### `/guidelines`

- **Screens:** [`captures-20261217/guidelines-1280.png`](./captures-20261217/guidelines-1280.png), [`captures-20261217/guidelines-390.png`](./captures-20261217/guidelines-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "Know your rights.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4204 ms over budget, not measured on clean CI; home-shell route, painted only after the app bundle runs (prerendered pages of the same kind first-paint at about 1.5 s, so its own HTML is the expected fix); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: reference page; nothing pending.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read · return: open question, section 6.

<a name="r-job-referral-platforms"></a>
### `/job-referral-platforms`

- **Screens:** [`captures-20261217/job-referral-platforms-1280.png`](./captures-20261217/job-referral-platforms-1280.png), [`captures-20261217/job-referral-platforms-390.png`](./captures-20261217/job-referral-platforms-390.png).
- **Plain read (H1):** 200, title "Job referral websites: how to compare them | skipwait.me"; own title, canonical `https://skipwait.me/job-referral-platforms`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Job referral websites: how to compare them and get referred in 2026", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1500 ms, commit 4051 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-what-is-skipwait"></a>
### `/what-is-skipwait`

- **Screens:** [`captures-20261217/what-is-skipwait-1280.png`](./captures-20261217/what-is-skipwait-1280.png), [`captures-20261217/what-is-skipwait-390.png`](./captures-20261217/what-is-skipwait-390.png).
- **Plain read (H1):** 200, title "What is skipwait.me? A verified job referral website"; own title, canonical `https://skipwait.me/what-is-skipwait`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "What is skipwait.me", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1500 ms, commit 4113 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-skipwait-vs-job-boards"></a>
### `/skipwait-vs-job-boards`

- **Screens:** [`captures-20261217/skipwait-vs-job-boards-1280.png`](./captures-20261217/skipwait-vs-job-boards-1280.png), [`captures-20261217/skipwait-vs-job-boards-390.png`](./captures-20261217/skipwait-vs-job-boards-390.png).
- **Plain read (H1):** 200, title "Job referral vs job boards: how they differ | skipwait.me"; own title, canonical `https://skipwait.me/skipwait-vs-job-boards`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Job referral vs job boards: how they differ and when to use each", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4072 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp · GUIDES-next-step.

<a name="r-how-to-apply-for-jobs"></a>
### `/how-to-apply-for-jobs`

- **Screens:** [`captures-20261217/how-to-apply-for-jobs-1280.png`](./captures-20261217/how-to-apply-for-jobs-1280.png), [`captures-20261217/how-to-apply-for-jobs-390.png`](./captures-20261217/how-to-apply-for-jobs-390.png).
- **Plain read (H1):** 200, title "How to apply for jobs: job boards, careers pages and referrals | skipwait.me"; own title, canonical `https://skipwait.me/how-to-apply-for-jobs`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "How to apply for jobs: boards, careers pages and referrals", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 3924 ms, commit 3942 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-job-applying-platforms"></a>
### `/job-applying-platforms`

- **Screens:** [`captures-20261217/job-applying-platforms-1280.png`](./captures-20261217/job-applying-platforms-1280.png), [`captures-20261217/job-applying-platforms-390.png`](./captures-20261217/job-applying-platforms-390.png).
- **Plain read (H1):** 200, title "Job Applying Platforms: Where to Apply and How to Get Seen | skipwait.me"; own title, canonical `https://skipwait.me/job-applying-platforms`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Job applying platforms: where to apply, and how to get your application read", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1540 ms, commit 4142 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-for-employees"></a>
### `/for-employees`

- **Screens:** [`captures-20261217/for-employees-1280.png`](./captures-20261217/for-employees-1280.png), [`captures-20261217/for-employees-390.png`](./captures-20261217/for-employees-390.png).
- **Plain read (H1):** 200, title "Refer people at your company (free, verified) | skipwait.me"; own title, canonical `https://skipwait.me/for-employees`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Refer people at your company", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4108 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: the /refer callout is the referrer's real next step.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp.

<a name="r-choosing-a-job-referral-platform"></a>
### `/choosing-a-job-referral-platform`

- **Screens:** [`captures-20261217/choosing-a-job-referral-platform-1280.png`](./captures-20261217/choosing-a-job-referral-platform-1280.png), [`captures-20261217/choosing-a-job-referral-platform-390.png`](./captures-20261217/choosing-a-job-referral-platform-390.png).
- **Plain read (H1):** 200, title "Choosing a job referral platform — skipwait.me"; own title, canonical `https://skipwait.me/choosing-a-job-referral-platform`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Choosing a job referral platform", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1492 ms, commit 4084 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-how-employees-refer-candidates"></a>
### `/how-employees-refer-candidates`

- **Screens:** [`captures-20261217/how-employees-refer-candidates-1280.png`](./captures-20261217/how-employees-refer-candidates-1280.png), [`captures-20261217/how-employees-refer-candidates-390.png`](./captures-20261217/how-employees-refer-candidates-390.png).
- **Plain read (H1):** 200, title "How employees refer candidates — skipwait.me"; own title, canonical `https://skipwait.me/how-employees-refer-candidates`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "How employees refer candidates", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1532 ms, commit 4175 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-referral-request-message-template"></a>
### `/referral-request-message-template`

- **Screens:** [`captures-20261217/referral-request-message-template-1280.png`](./captures-20261217/referral-request-message-template-1280.png), [`captures-20261217/referral-request-message-template-390.png`](./captures-20261217/referral-request-message-template-390.png).
- **Plain read (H1):** 200, title "Referral request message template | skipwait.me"; own title, canonical `https://skipwait.me/referral-request-message-template`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Referral request message template", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1456 ms, commit 3992 ms (S1, pessimistic, still within budget); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-how-to-ask-for-a-referral"></a>
### `/how-to-ask-for-a-referral`

- **Screens:** [`captures-20261217/how-to-ask-for-a-referral-1280.png`](./captures-20261217/how-to-ask-for-a-referral-1280.png), [`captures-20261217/how-to-ask-for-a-referral-390.png`](./captures-20261217/how-to-ask-for-a-referral-390.png).
- **Plain read (H1):** 200, title "How to ask for a referral: steps and examples | skipwait.me"; own title, canonical `https://skipwait.me/how-to-ask-for-a-referral`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "How to ask for a referral", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 5/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4252 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp · GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-how-to-get-a-referral-without-knowing-anyone"></a>
### `/how-to-get-a-referral-without-knowing-anyone`

- **Screens:** [`captures-20261217/how-to-get-a-referral-without-knowing-anyone-1280.png`](./captures-20261217/how-to-get-a-referral-without-knowing-anyone-1280.png), [`captures-20261217/how-to-get-a-referral-without-knowing-anyone-390.png`](./captures-20261217/how-to-get-a-referral-without-knowing-anyone-390.png).
- **Plain read (H1):** 200, title "Get a job referral without knowing anyone | skipwait.me"; own title, canonical `https://skipwait.me/how-to-get-a-referral-without-knowing-anyone`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "How to get a job referral when you know nobody", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 5/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4380 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp · GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-job-referral-platform-india"></a>
### `/job-referral-platform-india`

- **Screens:** [`captures-20261217/job-referral-platform-india-1280.png`](./captures-20261217/job-referral-platform-india-1280.png), [`captures-20261217/job-referral-platform-india-390.png`](./captures-20261217/job-referral-platform-india-390.png).
- **Plain read (H1):** 200, title "Job referral platform in India | skipwait.me"; own title, canonical `https://skipwait.me/job-referral-platform-india`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Job referral platform in India", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1496 ms, commit 4129 ms (S1, pessimistic, still within budget); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-referral-vs-cold-application"></a>
### `/referral-vs-cold-application`

- **Screens:** [`captures-20261217/referral-vs-cold-application-1280.png`](./captures-20261217/referral-vs-cold-application-1280.png), [`captures-20261217/referral-vs-cold-application-390.png`](./captures-20261217/referral-vs-cold-application-390.png).
- **Plain read (H1):** 200, title "Referral vs applying cold: what changes | skipwait.me"; own title, canonical `https://skipwait.me/referral-vs-cold-application`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Referral vs applying cold", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1576 ms, commit 4144 ms (S1, pessimistic, still within budget); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-linkedin-referral-message-examples"></a>
### `/linkedin-referral-message-examples`

- **Screens:** [`captures-20261217/linkedin-referral-message-examples-1280.png`](./captures-20261217/linkedin-referral-message-examples-1280.png), [`captures-20261217/linkedin-referral-message-examples-390.png`](./captures-20261217/linkedin-referral-message-examples-390.png).
- **Plain read (H1):** 200, title "LinkedIn referral request message examples | skipwait.me"; own title, canonical `https://skipwait.me/linkedin-referral-message-examples`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "LinkedIn referral request messages you can copy", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1556 ms, commit 4162 ms (S1, pessimistic, still within budget); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-hi-job-referral-kaise-maange"></a>
### `/hi/job-referral-kaise-maange`

- **Screens:** [`captures-20261217/hi-job-referral-kaise-maange-1280.png`](./captures-20261217/hi-job-referral-kaise-maange-1280.png), [`captures-20261217/hi-job-referral-kaise-maange-390.png`](./captures-20261217/hi-job-referral-kaise-maange-390.png).
- **Plain read (H1):** 200, title "नौकरी के लिए रेफरल कैसे मांगें: आसान तरीका और मैसेज टेम्पलेट"; own title, canonical `https://skipwait.me/hi/job-referral-kaise-maange`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "नौकरी रेफरल कैसे मांगें", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4028 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp · GUIDES-next-step.

<a name="r-es"></a>
### `/es`

- **Screens:** [`captures-20261217/es-1280.png`](./captures-20261217/es-1280.png), [`captures-20261217/es-390.png`](./captures-20261217/es-390.png).
- **Plain read (H1):** 200, title "Consigue un referido de un empleado verificado — skipwait.me"; own title, canonical `https://skipwait.me/es`, JSON-LD Organization, WebSite, WebPage, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Consigue un referido de personas que trabajan en la empresa donde quieres entrar. Los logotipos de empresas de abajo son ilustrativos.", primary 'Pedir un referido', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 commit 5236 ms over budget, not measured on clean CI; prerendered page, same remount pattern suspected, not yet proven; trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Pedir un referido' starts a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp.

<a name="r-pt-br"></a>
### `/pt-br`

- **Screens:** [`captures-20261217/pt-br-1280.png`](./captures-20261217/pt-br-1280.png), [`captures-20261217/pt-br-390.png`](./captures-20261217/pt-br-390.png).
- **Plain read (H1):** 200, title "Consiga uma indicação de um funcionário verificado — skipwait.me"; own title, canonical `https://skipwait.me/pt-br`, JSON-LD Organization, WebSite, WebPage, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Consiga uma indicação de pessoas que trabalham na empresa onde você quer entrar. Os logotipos de empresas abaixo são ilustrativos.", primary 'Pedir uma indicação', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 commit 5152 ms over budget, not measured on clean CI; prerendered page, same remount pattern suspected, not yet proven; trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Pedir uma indicação' starts a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp.

<a name="r-hi-job-referral-platform"></a>
### `/hi/job-referral-platform`

- **Screens:** [`captures-20261217/hi-job-referral-platform-1280.png`](./captures-20261217/hi-job-referral-platform-1280.png), [`captures-20261217/hi-job-referral-platform-390.png`](./captures-20261217/hi-job-referral-platform-390.png).
- **Plain read (H1):** 200, title "जॉब रेफरल प्लेटफॉर्म क्या है और कैसे चुनें"; own title, canonical `https://skipwait.me/hi/job-referral-platform`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "जॉब रेफरल प्लेटफॉर्म", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1540 ms, commit 4293 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-es-como-pedir-un-referido"></a>
### `/es/como-pedir-un-referido`

- **Screens:** [`captures-20261217/es-como-pedir-un-referido-1280.png`](./captures-20261217/es-como-pedir-un-referido-1280.png), [`captures-20261217/es-como-pedir-un-referido-390.png`](./captures-20261217/es-como-pedir-un-referido-390.png).
- **Plain read (H1):** 200, title "Cómo pedir un referido de trabajo: pasos y plantilla de mensaje"; own title, canonical `https://skipwait.me/es/como-pedir-un-referido`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Cómo pedir un referido", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1592 ms, commit 4369 ms (S1, pessimistic, still within budget); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-es-elegir-plataforma-de-referidos"></a>
### `/es/elegir-plataforma-de-referidos`

- **Screens:** [`captures-20261217/es-elegir-plataforma-de-referidos-1280.png`](./captures-20261217/es-elegir-plataforma-de-referidos-1280.png), [`captures-20261217/es-elegir-plataforma-de-referidos-390.png`](./captures-20261217/es-elegir-plataforma-de-referidos-390.png).
- **Plain read (H1):** 200, title "Qué es una plataforma de referidos y cómo elegirla"; own title, canonical `https://skipwait.me/es/elegir-plataforma-de-referidos`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Plataforma de referidos", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1592 ms, commit 4166 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step.

<a name="r-pt-br-como-pedir-uma-indicacao"></a>
### `/pt-br/como-pedir-uma-indicacao`

- **Screens:** [`captures-20261217/pt-br-como-pedir-uma-indicacao-1280.png`](./captures-20261217/pt-br-como-pedir-uma-indicacao-1280.png), [`captures-20261217/pt-br-como-pedir-uma-indicacao-390.png`](./captures-20261217/pt-br-como-pedir-uma-indicacao-390.png).
- **Plain read (H1):** 200, title "Como pedir uma indicação de emprego: passos e modelo de mensagem"; own title, canonical `https://skipwait.me/pt-br/como-pedir-uma-indicacao`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Como pedir uma indicação", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1472 ms, commit 4241 ms (S1, pessimistic, still within budget); trust 1: GUIDES-inline-page-links: the guide points to another page as a bare, unlinked path; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** GUIDES-next-step · GUIDES-inline-page-links.

<a name="r-pt-br-como-escolher-plataforma-de-indicacoes"></a>
### `/pt-br/como-escolher-plataforma-de-indicacoes`

- **Screens:** [`captures-20261217/pt-br-como-escolher-plataforma-de-indicacoes-1280.png`](./captures-20261217/pt-br-como-escolher-plataforma-de-indicacoes-1280.png), [`captures-20261217/pt-br-como-escolher-plataforma-de-indicacoes-390.png`](./captures-20261217/pt-br-como-escolher-plataforma-de-indicacoes-390.png).
- **Plain read (H1):** 200, title "O que é uma plataforma de indicações e como escolher"; own title, canonical `https://skipwait.me/pt-br/como-escolher-plataforma-de-indicacoes`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList, FAQPage.
- **Load at 1280/390 (V1):** status 200 both, h1 "Plataforma de indicações", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 6/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4216 ms over budget, not measured on clean CI; the prerendered text paints at about 1.5 s and the rebuild after createRoot is counted as LCP (L1); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 1: guide ends with related guides only; no next-step block into a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp · GUIDES-next-step.

<a name="r-how-it-works"></a>
### `/how-it-works`

- **Screens:** [`captures-20261217/how-it-works-1280.png`](./captures-20261217/how-it-works-1280.png), [`captures-20261217/how-it-works-390.png`](./captures-20261217/how-it-works-390.png).
- **Plain read (H1):** 200, title "How SkipWait works — skipwait.me"; own title, canonical `https://skipwait.me/how-it-works`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "How a referral request works.", primary 'Find your company', no sideways scroll; axe and names clean at 1280/390, but no `<main>`, so the first Tab stop 'Skip to main content' does nothing.
- **Gauge: 8/8** — intent 2: opens on its purpose; win 2: local slow-4G 390 LCP 1664 ms, commit 4463 ms (S1, pessimistic, still within budget); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Find your company' next-step block.
- **Agent: read 2 · act 1 = 3/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** A11Y-public-one-main.

<a name="r-offline"></a>
### `/offline`

- **Screens:** [`captures-20261217/offline-1280.png`](./captures-20261217/offline-1280.png), [`captures-20261217/offline-390.png`](./captures-20261217/offline-390.png).
- **Plain read (H1):** 200, title "Get referred by a verified employee — skipwait.me"; home-shell fallback: plain HTML has the landing title and canonical `https://skipwait.me/`.
- **Load at 1280/390 (V1):** status 200 both, h1 "You're offline.", primary 'Try again', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 8/8** — intent 2: opens on its purpose; win 2: offline cold start passes in clean CI ([N1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050)); local LCP 4716 ms; trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Try again'; drafts stay saved on the device.
- **Agent: read 0 · act 2 = 2/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** QUALITY-public-agent-read.

<a name="r-wall"></a>
### `/wall`

- **Screens:** [`captures-20261217/wall-1280.png`](./captures-20261217/wall-1280.png), [`captures-20261217/wall-390.png`](./captures-20261217/wall-390.png).
- **Plain read (H1):** 200, title "Internal openings shared by verified employees — skipwait.me"; own title, canonical `https://skipwait.me/wall`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "See openings shared by verified employees.", primary 'Request a referral', no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'.
- **Gauge: 7/8** — intent 2: opens on its purpose; win 1: local slow-4G 390 LCP 4664 ms over budget, not measured on clean CI; prerendered page, same remount pattern suspected, not yet proven; trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: 'Request a referral' on the openings wall.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** PERF-prerender-remount-lcp.

<a name="r-jobs"></a>
### `/jobs`

- **Screens:** [`captures-20261217/jobs-1280.png`](./captures-20261217/jobs-1280.png), [`captures-20261217/jobs-390.png`](./captures-20261217/jobs-390.png).
- **Plain read (H1):** 200, title "Browse roles worth a referral — skipwait.me"; own title, canonical `https://skipwait.me/jobs`, JSON-LD Organization, WebSite, WebPage, BreadcrumbList.
- **Load at 1280/390 (V1):** status 200 both, h1 "Browse roles worth a referral.", primary none marked, no sideways scroll; axe WCAG 2.2 AA 0 violations and 0 unnamed controls at 1280 and 390; first Tab 'Skip to main content'. Also clean in [A1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) (web fca32c3e).
- **Gauge: 8/8** — intent 2: opens on its purpose; win 2: clean CI slow-4G 390 LCP 1472 ms, commit 3757 ms ([N1](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050)); trust 2: no untrue, pressuring or missing-cost sentence found in the text scan (X1); 'never paid' / private-until-accept lines where relevant; return 2: every job row opens its company and a request.
- **Agent: read 2 · act 2 = 4/4.**
- **True today:** pass — text scan (X1).
- **Gap rows:** none.

## 5. Defects found and registered

Registered as their own rows in [PR #3060](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3060) (D-200), with packet sections in `docs/plans/QUALITY-ten.md`:

| Row | Tier | Routes | Defect |
| --- | --- | --- | --- |
| `A11Y-developers-code-region` | 3 | `/developers` | The quick-start `<pre>` scrolls sideways at 390 but cannot get keyboard focus (axe serious, `scrollable-region-focusable`). |
| `GUIDES-inline-page-links` | 3 | 8 guides | Prose names other pages as bare, unlinked paths. |
| `PERF-prerender-remount-lcp` | 2 | prerendered pages | `createRoot` rebuilds the prerendered DOM at about 3.7 s, and the rebuilt text becomes the LCP (L1). |
| `AGENT-public-email-readable` | 2 | `/contact`, `/support`, `/about`, `/privacy`, `/terms` | Cloudflare email protection hides the support address in the plain HTML. |
| `A11Y-public-one-main` | 3 | `/how-it-works`, `/help`, `/safety`, `/report` | No `<main>` (the skip link does nothing), or two nested ones. |
| `GUIDES-next-step` | 3 | 20 guides | No next-step block into a request. |
| `HELP-plan-carryover-truth` | 2 | `/help`, `/support` | "Plan credits roll over" is not true of the banded plans on sale; "Buy credits" names a page headed "Get more referral requests." |

Existing rows confirmed by this evidence:
- `QUALITY-public-agent-read`: 14 home-shell routes, plus `/status` with no JSON-LD;
- `FIRSTVISIT-pricing-consistency` (`/developers`, `/pricing`);
- `FIRSTVISIT-employer-brands` (`/for-companies`);
- [#2879](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2879) (`/explore/wipro` slow-4G).

`PERF-prerender-remount-lcp` names eight pages where L1-style local timings show the rebuild. `/refer`, `/wall`, `/pricing`, `/es` and `/pt-br` are also over budget locally, but only on commit or by less than the proxy's known overhead. They are listed under that row as suspected and need its A/B run before they count.

## 6. Noted, not registered

- **Open question for the CEO: does "return" apply to legal and reference pages?** `docs/MAGIC_GAUGE.md` passes return only when the person leaves with something pending.
  - The legal and reference pages cannot meet that without a request call to action inside legal or reference frames: `/privacy`, `/terms`, `/refunds`, `/shipping`, `/cancellations`, `/about`, `/contact`, `/support`, `/status`, `/app-states`, `/emails`, `/guidelines` and `/help`.
  - [PR #2708](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2708) recorded `/privacy` at 8/8; this file scores the same check 1 under the rule in section 2.
  - It needs one ruling: either return is n/a on these pages, or each gets a next-step block. This file does not redefine the gauge.
- **Owner legal text still says "credit".** `/refunds`, `/shipping`, `/terms` and `/cancellations` use "credit(s)" and link "Buy credits". `docs/PRICING.md` says "credit" never appears on a page (D-173, D-180), but Terms, Privacy and policy text are the owner's. This goes to his legal-text batch unchanged.
- **`/how-employees-refer-candidates`** says "On skipwait.me the credit stays spent" when an employee passes. The guide file `client/src/content/guides.ts` is owned by `FIRSTVISIT-money-truth`, whose open finding is about the same "stays used" copy. It is noted there rather than as a new row.
- **"My asks" on `/explore`** names the real navigation item (`goalNavFor` in `client/src/components/AppShell.tsx`), so it is true today. D-180 lists "My referrals" as a recommendation pending copy review, not an approved string.
- **Every "guarantee" on the 53 routes is a denial** ("Not guaranteed", "No referral is guaranteed", "Does a referral guarantee an interview? No."). "Pay for a referral" appears only as a warning, and "Where you land" on `/how-it-works` is a verb.
- **`/pricing` shows Rs229 / $4.49, Rs899 / $17.99 and Rs1,299 / $25.99**, matching D-219 and `docs/PRICING.md`. Its "3 free referrals a month at any level with a verified card" is the open `FIRSTVISIT-pricing-consistency` finding: the D-079 card check (`FREE_CREDITS_REQUIRE_CARD_VALIDATION`) is off, so no card is asked for today. No other public page claims a card.
- **`/status`** has "Home" as its first Tab stop (no skip link) on a one-block page. Its missing JSON-LD is in `QUALITY-public-agent-read`. At 20:50 UTC it showed Search and Email codes as "degraded"; that was not investigated here.
- **`/explore/wipro` serves `robots: noindex,follow`.** This is intentional (`isCompanySeoIndexable` in `shared/companySeo.ts`), and agents can still read the page.
- **The `/company/claim` scorecard row is stale.** It still reads "off — COMPANY_CLAIM_ENABLED=false", but the switch is on in production: `COMPANY_CLAIM_ENABLED: "true"` in `wrangler.jsonc` and `VITE_COMPANY_CLAIM: "true"` in `deploy-pages.yml` (`COMPANY-claim-release` done). It is an employer route outside this row and is left for its owner.

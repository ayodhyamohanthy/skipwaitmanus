# QUALITY-public-agent-read: own plain HTML for 15 public URLs (17 Dec 2026)

Row: `QUALITY-public-agent-read` (D-528, D-443), packet [`docs/plans/QUALITY-ten.md`](../plans/QUALITY-ten.md). Builder: Claude Code · 2df7, taken over by Claude Code · db76.

## What changed

Until this change, each of these 15 URLs served the home page's HTML. A fetch without JavaScript (a crawler, an LLM tool, a slow phone before the app runs) read the home page's title, canonical and h1 instead of the page it asked for:

`/help`, `/guidelines`, `/safety`, `/report`, `/suggest-company`, `/for-companies`, `/developers`, `/app-states`, `/emails`, `/sign-in`, `/verify`, `/reviewer-sign-in`, `/forgot-password`, `/reset-password`, `/offline`.

Each now gets its own prerendered file (`scripts/prerender-public-pages.tsx`). The file carries:
- the page's title, description and canonical (`shared/publicRoutes.ts`);
- its h1 and facts, taken from the page's own text or shared copy (`shared/moneyCopy.ts`, `client/src/pages/goal/support/supportContent.ts`);
- matching `WebPage` and `BreadcrumbList` JSON-LD.

Indexing:
- The six private entry pages carry `noindex, follow` and stay out of the sitemap.
- The nine info pages join the sitemap and are linked from `/`, `/es` and `/pt-br`.
- `/status` gets matching JSON-LD on its dynamic plain HTML (`functions/status.ts`).

## Plain-HTML facts (production build at 7a8750b3b, no JavaScript)

| URL | `<title>` | canonical | robots | first `<h1>` | JSON-LD types |
|---|---|---|---|---|---|
| `/help` | Help — skipwait.me | `https://skipwait.me/help` | index | Get help. | Organization, WebSite, WebPage, BreadcrumbList |
| `/guidelines` | Guidelines — skipwait.me | `https://skipwait.me/guidelines` | index | Know your rights. | Organization, WebSite, WebPage, BreadcrumbList |
| `/safety` | Safety — skipwait.me | `https://skipwait.me/safety` | index | Stay safe on SkipWait. | Organization, WebSite, WebPage, BreadcrumbList |
| `/report` | Report or block — skipwait.me | `https://skipwait.me/report` | index | Report a problem. | Organization, WebSite, WebPage, BreadcrumbList |
| `/suggest-company` | Suggest a company — skipwait.me | `https://skipwait.me/suggest-company` | index | Bring a company onto skipwait. | Organization, WebSite, WebPage, BreadcrumbList |
| `/for-companies` | For companies — skipwait.me | `https://skipwait.me/for-companies` | index | Hire through people who know the work. | Organization, WebSite, WebPage, BreadcrumbList |
| `/developers` | Developers — skipwait.me | `https://skipwait.me/developers` | index | Connect your assistant or build your app. | Organization, WebSite, WebPage, BreadcrumbList |
| `/app-states` | App states — skipwait.me | `https://skipwait.me/app-states` | index | See how skipwait.me behaves when things go wrong. | Organization, WebSite, WebPage, BreadcrumbList |
| `/emails` | Emails we send — skipwait.me | `https://skipwait.me/emails` | index | See every message skipwait.me sends. | Organization, WebSite, WebPage, BreadcrumbList |
| `/sign-in` | Sign in — skipwait.me | `https://skipwait.me/sign-in` | noindex, follow | Sign in to find or give a referral. | Organization, WebSite, WebPage, BreadcrumbList |
| `/offline` | Offline — skipwait.me | `https://skipwait.me/offline` | noindex, follow | You're offline. | Organization, WebSite, WebPage, BreadcrumbList |
| `/verify` | Verify your work email — skipwait.me | `https://skipwait.me/verify` | noindex, follow | Refer someone at your company. | Organization, WebSite, WebPage, BreadcrumbList |
| `/reviewer-sign-in` | Reviewer sign in — skipwait.me | `https://skipwait.me/reviewer-sign-in` | noindex, follow | Review SkipWait with a demo account. | Organization, WebSite, WebPage, BreadcrumbList |
| `/forgot-password` | Forgot password — skipwait.me | `https://skipwait.me/forgot-password` | noindex, follow | Get back into your account. | Organization, WebSite, WebPage, BreadcrumbList |
| `/reset-password` | Reset password — skipwait.me | `https://skipwait.me/reset-password` | noindex, follow | Set a new password and get back in. | Organization, WebSite, WebPage, BreadcrumbList |

Tests: `scripts/agentReadPublicPages.test.ts` pins every row above, the sitemap split and the landing links. It also pins the `/help` and `/safety` answers below.

## Paired A/B: what a phone sees first

Method (`ab.mjs`, this folder):
- a local production build, served by a small static server;
- Chromium at 390×844 with `scripts/liveQaNetwork.mjs`'s slow-4G throttle, with no service worker;
- largest-contentful-paint and first-contentful-paint from `PerformanceObserver`, plus the h1 at first paint;
- A serves the home page's HTML for the URL (today's live fallback); B serves the URL's own file;
- `/api/*` answers 404 in both, so both arms do identical API work.

### Gzip, as the CDN serves (1 run each, build 651e56af6; raw: [`ab-gzip-20261217.json`](quality-public-agent-read/ab-gzip-20261217.json))

| Route | A: first paint shows | A: FCP / LCP ms | B: first paint shows | B: FCP / LCP ms |
|---|---|---|---|---|
| `/help` | the home page's h1 | 1464 / 3820 | Get help. | 1208 / 1208 |
| `/guidelines` | the home page's h1 | 1384 / 3604 | Know your rights. | 1208 / 1208 |
| `/safety` | the home page's h1 | 1372 / 3868 | Stay safe on SkipWait. | 1192 / 1192 |
| `/report` | the home page's h1 | 1340 / 3744 | Report a problem. | 1184 / 1184 |
| `/suggest-company` | the home page's h1 | 1320 / 3700 | Bring a company onto skipwait. | 1180 / 1180 |
| `/for-companies` | the home page's h1 | 1308 / 3800 | Hire through people who know the work. | 1156 / 1156 |
| `/developers` | the home page's h1 | 1312 / 3700 | Connect your assistant or build your app. | 1164 / 1164 |
| `/app-states` | the home page's h1 | 1344 / 3688 | See how skipwait.me behaves when things go wrong. | 1152 / 1152 |
| `/emails` | the home page's h1 | 1356 / 3772 | See every message skipwait.me sends. | 1212 / 1212 |
| `/sign-in` | the home page's h1 | 1396 / 4144 | Sign in to find or give a referral. | 1460 / 1460 |
| `/offline` | the home page's h1 | 1356 / 3732 | You're offline. | 1176 / 1176 |
| `/verify` | the home page's h1 | 1368 / 4136 | Refer someone at your company. | 1204 / 1204 |
| `/reviewer-sign-in` | the home page's h1 | 1392 / 3604 | Review SkipWait with a demo account. | 1184 / 1184 |
| `/forgot-password` | the home page's h1 | 1420 / 3560 | Get back into your account. | 1196 / 1196 |
| `/reset-password` | the home page's h1 | 1384 / 3680 | Set a new password and get back in. | 1192 / 1192 |

- **A:** every first paint (1308–1464 ms) shows the home page's headline, "Get referred by people who work at the company you want to join." The page asked for appears only when the app mounts, with LCP 3560–4144 ms.
- **B:** every first paint is the page's own headline, and it is also the largest paint: LCP 1152–1460 ms. That is within the 2.5 s win line in `docs/MAGIC_GAUGE.md` and the 4000 ms Live QA budget on all 15.

### Uncompressed (2 runs each, build 651e56af6; raw: [`ab-uncompressed-20261217.json`](quality-public-agent-read/ab-uncompressed-20261217.json))

This is a pessimistic transfer: every byte is sent raw.
- A: LCP 8080–8900 ms.
- B: LCP 3336–3400 ms on 14 pages. `/sign-in` reads 4076–4120 ms, because it keeps the route preloads that PERF-signed-in-route-preload gave it (they start the sign-in form sooner once the app runs).

### The `/help` and `/safety` fix inside this change

The first B run recorded a second LCP on `/help` and `/safety` at about 7.7 s uncompressed. The mounted page painted its first answer, which is larger than anything in the snapshot. The cause and the fix are the same as in the PERF-prerender-remount-lcp packet: keep the first paint final.

Both snapshots now carry that answer from the same shared content:
- `/help`: "Does asking for a referral cost anything?";
- `/safety`: "What does asking for a referral cost?".

After the fix, both read LCP 3352–3380 ms uncompressed and about 1.2 s with gzip, with a single LCP entry from the snapshot.

## Captures without JavaScript (deviceScaleFactor 2)

| Page | 1280 | 390 |
|---|---|---|
| `/help` | [nojs-help-1280.png](quality-public-agent-read/nojs-help-1280.png) | [nojs-help-390.png](quality-public-agent-read/nojs-help-390.png) |
| `/developers` | [nojs-developers-1280.png](quality-public-agent-read/nojs-developers-1280.png) | [nojs-developers-390.png](quality-public-agent-read/nojs-developers-390.png) |
| `/for-companies` | [nojs-for-companies-1280.png](quality-public-agent-read/nojs-for-companies-1280.png) | [nojs-for-companies-390.png](quality-public-agent-read/nojs-for-companies-390.png) |
| `/sign-in` | [nojs-sign-in-1280.png](quality-public-agent-read/nojs-sign-in-1280.png) | [nojs-sign-in-390.png](quality-public-agent-read/nojs-sign-in-390.png) |

None of them scrolls sideways (`scrollWidth` equals the viewport). With JavaScript on, the app replaces the snapshot on mount, exactly as on the prerendered `/explore`, `/jobs`, `/plans` and `/referrer` today.

## Truth checks made in this change

- `/developers`: the snapshot says "referral requests" and "cost". The page's own copy still says "asks" and "credit"; that copy belongs to FIRSTVISIT-pricing-consistency.
- `/help`: the snapshot leaves out the plan carry-over answer. That answer is untrue for the plans on sale and belongs to HELP-plan-carryover-truth.
- `/emails`: the plain-HTML title now matches the page ("Email previews").
- `/reviewer-sign-in`: the description says what the page is, a demo account for website and payment review.
- `/guidelines`: the description says "honest requests", not the internal "asks".

## Open, not in this row

- **Live proof after landing:** a Live QA network run on the 15 URLs, and a plain `curl` of each showing the facts above.
- **Snapshot gutter:** the snapshots (these and the existing ones) have no side gutter before the app mounts. A shared snapshot style would touch every prerendered page and `client/src/index.css`, so it needs its own row.
- **Remaining gaps on the pages themselves stay with their rows:**
  - `/developers`, `/for-companies` and `/help` trust: FIRSTVISIT-pricing-consistency, FIRSTVISIT-employer-brands and HELP-plan-carryover-truth;
  - `/developers` at 390: A11Y-developers-code-region;
  - nested `<main>` on `/help`, `/safety` and `/report`: A11Y-public-one-main;
  - the return check on reference pages: the CEO question in `design/goal-ui/captures/quality-public/PROOF.md` §6.

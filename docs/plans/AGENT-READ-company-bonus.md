# AGENT-READ-company-bonus: the live public company bonus fact is missing from the agent-readable page and its public read endpoints are unlisted (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-READ-company-bonus` / Tier 2 |
| Lane / branch | `agent-read-company-bonus` / `agent/queue/agent-read-company-bonus` |
| Packet | `docs/plans/AGENT-READ-company-bonus.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `9110c138a`, D-978 |

## Why

D-443 (1) requires every public page to carry its facts in plain HTML for any agent or LLM without
running the app's JavaScript, and every public read endpoint to be documented and open to
well-behaved agents. The employer referral-programme fact on `/explore/:slug` (D-099, D-374) is a
public company fact with a live publisher, source link, checked date and a standing honesty
sentence. The feature is on in production: `BONUS_PAGES_ENABLED = "true"` (`wrangler.jsonc:105`)
and `VITE_BONUS_PAGES: "true"` (`.github/workflows/deploy-pages.yml:104`).

What is true today (main `9110c138a`):

- **The fact line is client-fetched only.** `CompanyBonusLine`
  (`client/src/pages/explore/CompanyBonusLine.tsx:12-35`, mounted at
  `client/src/pages/ExploreCompany.tsx:117`) calls `GET /api/company-bonuses` in the browser and
  keeps the line only when `isFresh(bonus.checkedAt)` and `sourceHostAllowed(bonus.sourceUrl,
  company.domains)` hold. The company page's plain-HTML snapshot is built by `companyPageMarkup`
  and `renderCompanyPage` (`shared/companyPageHtml.ts:84-112,138-166`) from the SSR reads in
  `functions/explore/[slug].ts:39-44` (company, jobs, opportunities) and carries no bonus fact; a
  plain fetch of `https://skipwait.me/explore/google` on 21 Dec 2026 contains no referral-programme
  or bonus text.
- **The public read endpoints are not open to well-behaved agents.** `client/public/robots.txt:27-35`
  disallows `/api/` and allows only `/api/search`, `/api/companies`, `/api/jobs`, `/api/locations$`
  and `/api/locations?`; `GET /api/company-bonuses` and `GET /api/company-bonuses/<slug>` are
  disallowed, although both are public, cacheable and signed out by design
  (`server/referralBonusRoutes.ts:101-109,113-127`, `Cache-Control: public, max-age=300`,
  `bonusListResponseSchema` / `bonusDetailResponseSchema` in `shared/referralBonus.ts:43-69`).
  `client/public/llms.txt:51` lists the public read JSON (`/api/search`, `/api/companies`,
  `/api/companies/<slug>`, its jobs and outcomes, `/api/jobs`) and never names the company-bonus
  endpoints.
- **Live state 21 Dec 2026:** `GET https://skipwait.me/api/company-bonuses` → `200 {"bonuses":[]}`
  (no company figure is published today, so the omission is latent until the first admin upsert
  makes a line visible to a person while agents and LLMs still cannot see it); the public detail
  shape is `{ company: { slug, name, initials }, state: "published" | "not_published", bonus:
  { amountMinor, currency, upTo, scopeNote, sourceUrl, sourceHost, checkedAt } | null }`.

No open row or pull request covers it: `AGENT-READ-company-pages` and `AGENT-READ-robots` (D-443)
built the company SSR snapshot and robots allowlist before the bonus line existed (D-374);
`AGENT-ACT-company-bonus-report` (this review's sibling row) is the write side;
`COMPANY-reply-signal`, `JOBS-*` and `SEARCH-*` rows are other company-page facts. Board and open
PRs checked 21 Dec 2026.

What an agent or LLM hits: a person asks their assistant "does Acme pay a referral bonus, and where
is that stated?"; the assistant reads `https://skipwait.me/explore/acme` and gets the company's
facts, jobs and request link but not the referral-programme figure, its source link, the checked
date or the honesty sentence, and the public JSON that carries it is disallowed in robots and
absent from `llms.txt`.

## What to build (`owns`)

- **`shared/companyPageHtml.ts`**: let `companyPageMarkup` and `renderCompanyPage` take an optional
  `bonus: PublicBonus | null = null` (keep the existing positional parameters and the three-argument
  compatibility the tests pin) and, when a bonus is present, render one `<p>` on the company page
  with the same facts the client line shows: the formatted figure (`formatBonus`), the scope note
  when set, the source link (`sourceHost` as text, `href` the published `sourceUrl`, `rel="nofollow
  noopener"`), the checked date at UTC (same day rule as the client line) and
  `REFERRAL_BONUS_HONESTY` (`shared/moneyCopy.ts`). Escape everything; no new claims, no JSON-LD
  change (no schema.org bonus type). The caller decides freshness and source-domain validity; the
  SVG/renderer prints only what it is given.
- **`functions/explore/[slug].ts`**: add
  `readJson(context.env.API, `${apiOrigin}/api/company-bonuses/${encodeURIComponent(slug)}`,
  bonusDetailResponseSchema)` to the existing `Promise.all` reads (`:39-44`; same
  `readPublicPageJson` deadline and fail-open contract); use the bonus only when the read `ok`, the
  state is `"published"`, `isFresh(bonus.checkedAt, new Date())` and
  `sourceHostAllowed(bonus.sourceUrl, company.data.company.domains)`; pass the published
  `PublicBonus` to `renderCompanyPage`, else `null`. Any failure, 404, timeout, off switch or
  hidden company leaves today's page unchanged (never a status change, as the December 2 rule
  requires).
- **`client/public/robots.txt`**: add `Allow: /api/company-bonuses` beside the D-443 allows
  (`:30-32`) and update the comment; the prefix covers the two public GETs and no POST route is a
  crawlable URL.
- **`client/public/llms.txt`**: add `GET /api/company-bonuses` and `GET /api/company-bonuses/<slug>`
  to the public-read paragraph (`:51`) with their shapes, the `public, max-age=300` cache, 404 when
  the switch is off or the company is unknown/hidden, and a sentence that every company page states
  the publisher's referral-programme fact, source link and checked date in plain HTML when one is
  published and fresh.
- **Red-first tests**:
  - `shared/companyPageHtml.test.ts`: a published bonus renders the figure, scope note, source
    link/checked date and honesty sentence in the HTML and head facts stay matched; `null` renders
    the page exactly as today; escaping (`<script>`, `$` patterns) and a bad bonus shape are safe.
  - `scripts/companyPageFunction.test.ts`: a published, fresh, same-domain bonus appears in the
    plain-fetch HTML; stale, other-domain, `not_published`, 404 or failed bonus read serves the
    page without the bonus and with the same 200; the canonical API URL is requested through the
    service binding.
  - `scripts/robotsTxt.test.ts`: `/api/company-bonuses` is allowed while the rest of `/api/` stays
    closed.
  - `scripts/llmsTxt.test.ts`: the two endpoints and the HTML sentence are pinned beside the public
    read endpoints.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1299-AGENT-READ-company-bonus.json`** and
  **`docs/plans/assignments.json`**: row state only.

No switch, environment key, schema, migration, new API route or response shape, dependency, price,
money, login, identity, privacy, legal-text or ranking-order change. The person-facing
`CompanyBonusLine` stays as it is (the server-rendered line is the same fact the client shows).

## 10/10 precheck (D-437)

- **Any agent or LLM reads the page with a plain fetch:** the referral-programme figure, scope
  note, source link, checked date and honesty sentence are in the company page HTML exactly when a
  person sees them (published, fresh, source on the company's own domain).
- **No stale or foreign-domain figure is ever printed:** stale, withdrawn, other-domain, failed or
  off serves the page as today; hidden/unknown companies get no bonus.
- **Truth:** the same wording, source and date as the client line; the honesty sentence unchanged;
  no implied endorsement or guaranteed outcome; no bonus data in JSON-LD.
- **Seeker view unchanged:** the React company page renders the same line as today; no layout
  regression at 1280 and 390.
- **Public JSON:** both endpoints answer 200 with their existing shapes and cache header; robots
  and `llms.txt` name them truthfully.

## Sources

- Code read 21 Dec 2026 (main `9110c138a`): `shared/companyPageHtml.ts:84-112,115-136,138-166`;
  `functions/explore/[slug].ts:34-50`; `shared/referralBonus.ts:15,23,43-69,83-88`;
  `server/referralBonusRoutes.ts:101-127,149-172`; `client/src/pages/explore/CompanyBonusLine.tsx:12-35`;
  `client/src/pages/ExploreCompany.tsx:117`; `client/src/components/bonus/ReportBonusFigure.tsx:50`;
  `client/src/lib/flags.ts:8`; `wrangler.jsonc:105`; `.github/workflows/deploy-pages.yml:104`;
  `client/public/robots.txt:27-35`; `client/public/llms.txt:51`;
  `shared/companyPageHtml.test.ts:10-90`; `scripts/companyPageFunction.test.ts:34-115`;
  `scripts/robotsTxt.test.ts:7-30`; `scripts/llmsTxt.test.ts:513-523`.
- Live reads 21 Dec 2026: `GET https://skipwait.me/api/company-bonuses` → 200 `{"bonuses":[]}`;
  `GET https://skipwait.me/explore/google` → 200 with no referral-programme/bonus text in the HTML.
- D-443, D-374, D-099, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-READ-company-bonus: built — new-provider-18/deepseekv4.1-flash-1214 · c24c — 2026-12-21 — takeover of the quiet claim; `shared/companyPageHtml.ts` renders the published bonus fact (figure, scope note, source link, checked date, `REFERRAL_BONUS_HONESTY`) in the plain company HTML, `functions/explore/[slug].ts` reads `GET /api/company-bonuses/<slug>` through the service binding and passes it only when published, fresh and same-domain (fail-open to null), `client/public/robots.txt` allows `/api/company-bonuses`, `client/public/llms.txt` lists both public reads and the HTML fact; red-first tests in `shared/companyPageHtml.test.ts` (12), `scripts/companyPageFunction.test.ts` (28), `scripts/robotsTxt.test.ts` (5) and `scripts/llmsTxt.test.ts` (45) pass; `pnpm check` clean; live readback after deploy remains.
- AGENT-READ-company-bonus: todo — registered by CEO review (D-978) — 2026-12-21.

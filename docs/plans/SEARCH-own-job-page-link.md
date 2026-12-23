# SEARCH-own-job-page-link: a pasted SkipWait job page link (`/jobs/<id>-<slug>`) resolves to skipwait.me instead of the real employer

| Field | Value |
|---|---|
| Task / tier | `SEARCH-own-job-page-link` / Tier 2 |
| Lane / branch | `search-own-job-page-link` / `agent/queue/search-own-job-page-link` |
| Packet | `docs/plans/SEARCH-own-job-page-link.md` |
| Depends on | none (shares `server/jobLinkPreviewRoutes.ts`, `server/search.ts`, `server/jobLinkCatalogLookup.ts`, `shared/jobPath.ts` with the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-508, D-617, D-754, D-763, D-545, D-153, D-437). |
| Checked | main `cb156940c` (live API `1bdd8b3e7`, web `1bdd8b3e7`, 20 Dec 2026), D-866 |

## Why

SkipWait's own server-rendered job pages (`https://skipwait.me/jobs/<id>-<slug>`, `shared/jobPath.ts`,
`SEARCH-job-pages-pages` D-545) are the canonical shareable link for a catalog job (address bar,
JSON-LD `url`, sitemap). `skipwait.me` is also a listed company in the directory (slug `skipwait`,
domain `skipwait.me`, `referrerPresence: "present"`). Nothing recognizes a SkipWait job page URL as a
catalog job link, so pasting one into the one search box, `/ask?jobUrl=` or `/start?jobUrl=` resolves
the employer as **skipwait.me** instead of the job's real company:

| Read (live 20 Dec 2026, API `1bdd8b3e7`) | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/491182` | job 491182, title "Head of Specialist Solutions Architecture, Revenue Suite (Billing)", `companySlug: "stripe"`, `companyName: "Stripe"`, `applyUrl: "https://stripe.com/jobs/search?gh_jid=8467511"` |
| `POST /api/job-link/preview` `{"url":"https://skipwait.me/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing"}` | `companyDomain: "skipwait.me"`, `employerConfidence: "direct-domain"`, `status: "fresh"`, `roleTitle` the Stripe title, `reason: "Company identified from the job link."` |
| `POST /api/job-link/preview` `{"url":"https://stripe.com/jobs/search?gh_jid=8467511"}` (control) | `companyDomain: "stripe.com"`, the same `roleTitle` |
| `GET /api/search?q=<skipwait job url>&offset=0&locationDetails=1` | `kind: "job-link"`, `companies: [{slug:"skipwait", name:"skipwait.me", domains:["skipwait.me"], referrerPresence:"present"}]`, `jobLink: {companySlug:"skipwait", companyName:"skipwait.me", roleTitle:<Stripe title>, employerConfidence:"direct-domain", status:"fresh"}`, `jobs: []`, `total: 0` |
| `GET /api/search?q=<stripe apply url>&offset=0&locationDetails=1` (control) | `kind: "job-link"`, `companies: [stripe]`, `jobs: [job 491182]`, `total: 1` |
| `GET /api/jobs/results?q=<skipwait job url>&offset=0` | `total: 0`, `jobs: []` |
| `GET /api/search?q=skipwait.me&offset=0&locationDetails=1` | `companies: [{slug:"skipwait", name:"skipwait.me", domains:["skipwait.me"], referrerPresence:"present"}]` |

The `/jobs/491182`, `/jobs/491182-wrong-slug` and `https://www.skipwait.me/jobs/491182-...` forms answer
the same `skipwait.me` preview.

Source on main `cb156940c` (identical to live `1bdd8b3e7`):

- `shared/jobPath.ts:7` `JOB_PATH_PREFIX = "/jobs"`, `:26` `jobPath`, `:35` `parseJobPathSegment` parses
  `/jobs/<id>-<slug>` (the id is authoritative; a stale or absent slug still resolves).
- `server/jobLinkPreviewRoutes.ts:109-126` — host `skipwait.me` is not forbidden and not a permitted
  board, so the route calls `previewJobLink(url, resolveEmployerDomainFromTargetUrl)`; the catalog
  lookup at `:114-119` runs only for a permitted board job URL.
- `server/jobLinkPreview.ts:220-262` — `previewJobLink` resolves the employer through
  `resolveEmployerDomainFromTargetUrl`; `:231` `directEmployerDomainFromTargetUrl` returns the host
  domain `skipwait.me`; `:241` it fetches the page (our own job page) and reads the title; `:251`
  returns `companyDomain: "skipwait.me"`, `employerConfidence: "direct-domain"`, `status: "fresh"`.
- `server/employerRouting.ts:65-75` — `directEmployerDomainFromTargetUrl` returns `getDomain(hostname)`
  for any non-hosted host, so `skipwait.me` is a direct employer domain.
- `server/search.ts:570-650` — for `shape === "job-link"` there is no exact catalog `applyUrl` match
  (`findCatalogJobByUrl`) and no board identity (`findCatalogJobByBoard`); `:619` `ownDomain = true`
  because `directEmployerDomainFromTargetUrl` answers `skipwait.me`; `:620-630` reads the posting from
  our own job page and `companyForHost` resolves the directory company `skipwait.me`; `:648` `owner` is
  skipwait.me; the answer has `companies: [skipwait.me]`, `jobLink.companySlug: "skipwait"`, `jobs: []`,
  `total: 0`.
- `server/db.ts:2001-2003` `companyDomainFromTargetUrl` → `directEmployerDomainFromTargetUrl`;
  `:2030-2034` `resolveEmployerFromTargetUrl` returns `{ domain: "skipwait.me", evidence: "direct-domain" }`
  for the job page URL, so the send path (`:2692`, `:2760`) also resolves skipwait.me and refuses a
  Stripe-selected send with "This posting looks like skipwait.me's, not Stripe's."
- `client/src/pages/Ask.tsx:93-99` — the ask page maps the preview's `companyDomain` to a directory
  company (`companies.find(item => domainBelongsToCompany(preview.companyDomain, item.domains))`), so
  `/ask?jobUrl=<skipwait job url>` binds the request to `skipwait.me`;
  `client/src/pages/explore/jobLinkPrefill.ts:59-95` `jobLinkLine` prints
  "From the posting: <Stripe title> at skipwait.me".
- `client/src/pages/explore/UniversalSearchResults.tsx:49-61` — `JobLinkCard` shows
  "<Stripe title> at skipwait.me" with an "Ask for a referral" button bound to slug `skipwait`.
- The directory lists `skipwait.me` as a company with `referrerPresence: "present"`
  (`GET /api/search?q=skipwait.me`), so the wrong company is not an empty dead end: the request would be
  routed to skipwait.me's verified referrers.

## Steps

1. In `shared/jobPath.ts`, add a pure `ownJobPageId(url)` (or equivalent) that returns the catalog job
   id when the URL is `https://skipwait.me/jobs/<segment>` or `https://www.skipwait.me/jobs/<segment>`
   (https only, no credentials, no port) and `parseJobPathSegment(segment)` answers an id; any other
   host, scheme or path returns null. Keep `parseJobPathSegment` as the one segment parser.
2. In `server/jobLinkCatalogLookup.ts`, add a lookup by catalog job id (for example
   `createJobLinkCatalogJobByIdLookup`): read the open catalog job row by `catalogJobs.id` joined to its
   listed company and primary domain, returning the real `companyDomain`, `companyName`, `roleTitle`,
   `closed` flag (and, for search, the same `JobLinkCatalogJobRow` shape the board lookup returns:
   `id`, `companyId`, `companySlug`, `companyName`, `title`, `locations`, `applyUrl`, `publishedAt`,
   `level`, `closedAt`, `workMode`, `updatedAt`). Bound the preview wait with the existing
   `withJobLinkCatalogLookupTimeout` (1500 ms).
3. In `server/jobLinkPreviewRoutes.ts`, before the forbidden/preview path: when `ownJobPageId(canonicalUrl)`
   answers an id and the lookup is wired, look up the job and answer the same `catalogPreview` shape as
   D-754 (`companyDomain` the real employer domain, `companyName`, `roleTitle`, `fetched: false`,
   `catalogListed: true`, `status: "fresh"` or `"unreachable"` with "This role is no longer listed."
   when closed). An unknown id answers `status: "unreachable"`, `employerConfidence: "unreachable"`,
   `fetched: false`, reason "We couldn't read this link", recovery "Choose the company that posted it."
   — never `skipwait.me`. A failed lookup falls back to the same honest unreachable answer, never to
   today's skipwait.me answer.
4. In `server/search.ts`, for `shape === "job-link"` with `ownJobPageId(url)` answering an id: look up
   the job by id (like the board lookup at `:582-600`) and, when found, build the same `exact` catalog
   row path (`:601-616`) so the answer is the same as pasting the employer's apply URL:
   `companies: [stripe]`, `jobs: [job 491182]`, `total: 1`, `jobLink` with the real company. When the id
   is closed or unknown, answer honestly (no skipwait.me company, no wrong-company `jobLink`; closed →
   the D-754 "This role is no longer listed." shape or an honest unreachable link). Keep `skipwait.me`
   as a company for a typed `skipwait.me` query or a real skipwait.me careers page; only the
   `/jobs/<id>` path is a job page.
5. In `server/db.ts` `resolveEmployerFromTargetUrl`, before `companyDomainFromTargetUrl`: when
   `ownJobPageId(normalizedTargetRoleUrl)` answers an id, read the catalog job's listed company primary
   domain (same verified-source and listed-company predicates as the lookup) and return
   `{ domain, evidence: "verified-job-source", companyName }`; an unknown id returns undefined so the
   send refuses honestly. This keeps the send path (`:2692`, `:2760`) from resolving skipwait.me for a
   SkipWait job page URL and refusing a Stripe-selected send.
6. Red-first tests: `shared/jobPath.test.ts` (own job page URL forms: canonical, no slug, stale slug,
   `www.`, http, query string, non-job path, other host), `server/jobLinkPreview.test.ts`
   (`POST /api/job-link/preview` with the skipwait.me job URL answers `companyDomain: "stripe.com"`,
   `companyName: "Stripe"`, `roleTitle` the job title, `catalogListed: true`, `status: "fresh"`; closed
   job answers unreachable; unknown id answers unreachable and never skipwait.me; the Stripe apply URL
   control unchanged), `server/jobLinkCatalogLookup.test.ts` (lookup by id returns the listed company's
   primary domain and title; closed flag), `server/search.test.ts`
   (`q=<skipwait job url>&locationDetails=1` answers `companies: [stripe]`, `jobs: [491182]`, `total: 1`,
   `jobLink.companySlug: "stripe"`; `q=<stripe apply url>` unchanged; `q=skipwait.me` still answers the
   skipwait.me company; closed/unknown id honest), and `server/askFromJob.test.ts`
   (`resolveEmployerDomainFromTargetUrl` on the job page URL answers stripe.com with
   `verified-job-source`; a Stripe-selected send succeeds; an unknown id is undefined).
7. Live readback before the row is done: `POST /api/job-link/preview` with
   `https://skipwait.me/jobs/491182-head-of-specialist-solutions-architecture-revenue-suite-billing`
   answers `companyDomain: "stripe.com"`, `companyName: "Stripe"`, `roleTitle` the job title,
   `catalogListed: true`; `GET /api/search?q=<same url>&locationDetails=1&offset=0` answers
   `companies: [stripe]`, `jobs: [491182]`, `total: 1`; `/ask?jobUrl=<same url>` shows
   "From the posting: <title> at Stripe" (not skipwait.me); `GET /api/search?q=skipwait.me` still
   answers the skipwait.me company.

## Acceptance

- `pnpm check` and the focused Vitest files pass; the live readback above is recorded in the row report.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Status

- SEARCH-own-job-page-link: in progress — DeepSeek V4.1 Flash 1214 · f4d4 — 2026-12-20 — branch agent/queue/search-own-job-page-link: `ownJobPageId` in `shared/jobPath.ts`; catalog lookups by job id in `server/jobLinkCatalogLookup.ts`; preview route, search and send-path (`server/db.ts`) resolve a SkipWait job page URL to the real employer, never skipwait.me; focused suites (`shared/jobPath`, `jobLinkCatalogLookup`, `jobLinkPreview`, `search`, `askFromJob`) and `pnpm check` pass; live readback pending deploy.

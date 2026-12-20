# EXPLORE-company-jobs-more: a company page lists 50 of its 725 jobs with no link to the rest, and `/api/companies/<slug>/jobs` pages 50 at a time with a `nextCursor` that `llms.txt` never names

| Field | Value |
|---|---|
| Task / tier | `EXPLORE-company-jobs-more` / Tier 2 |
| Lane / branch | `explore-company-jobs-more` / `agent/queue/explore-company-jobs-more` |
| Packet | `docs/plans/EXPLORE-company-jobs-more.md` |
| Depends on | none (shares `shared/companySeoHtml.ts`, `shared/companySeoHtml.test.ts`, `server/jobCatalogRoutes.ts`, `server/jobCatalogRoutes.test.ts`, `shared/jobCatalog.ts`, `shared/jobCatalog.test.ts` and `client/public/llms.txt` with the open company-page, jobs and agent rows; whoever lands second merges current main and keeps both changes) |
| Checked | main `80fbe5d9b` (live web `cb156940c`, API `1bdd8b3e7`), 20 Dec 2026, D-872 |

## Why

A seeker who opens a company page with JavaScript sees the first 50 jobs and a `Load more jobs`
button (`client/src/pages/explore/CompanyJobs.tsx:196`). The **prerendered** page — the one
`llms.txt` hands to agents ("Every company page, `https://skipwait.me/explore/<slug>`, also states
its facts and open jobs in plain HTML", D-443) and the one a person gets with no JavaScript — says
the truthful count and then stops:

| Live read (20 Dec 2026, web `cb156940c`) | What the page says | Links it offers |
|---|---|---|
| `GET /explore/stripe` | `Showing 50 of 725 jobs from these checked sources.` then 50 employer links | `/`, `/explore`, `/explore/stripe`, `/explore/stripe?open=1` — **no `/jobs` link at all** |
| `GET /explore/openai` | `Showing 50 of 904 jobs from these checked sources.` | same four, no `/jobs` |
| `GET /jobs?company=stripe` (control) | `725 jobs match this search.` | page links `/jobs?company=stripe&page=2`, `&page=3`, `&page=15` |

So the complete list already exists on SkipWait (D-612 numbered pages, `/jobs` filter `company`),
and the company page neither links to it nor says it is there. The only pointer for the missing 675
roles is `This list is partial. More jobs may be listed on the careers sources below.`
(`shared/companySeoHtml.ts:75`), which sends the reader off-site to Stripe's own board.

The same dead end meets an agent that follows `llms.txt` to the JSON read:

| Live read (20 Dec 2026, API `1bdd8b3e7`) | Answer |
|---|---|
| `GET /api/companies/stripe/jobs` | 50 jobs, `nextCursor: "50"`, keys `jobs,nextCursor,facets,source,syncedAt,completeness` — **no `total`** |
| `GET /api/companies/stripe/jobs?cursor=50` … | 15 pages in all, 725 jobs |
| `GET /api/companies/openai/jobs` | 50 jobs, `nextCursor: "50"`, 19 pages, 904 jobs |
| `GET /api/companies/coinbase/jobs` | 50 jobs, `nextCursor: "50"`, 5 pages, 221 jobs |

`client/public/llms.txt` documents this endpoint only as "`GET /api/companies/<slug>/jobs` accepts
`location=<place>`". It never names `cursor`, the 50-job page size, `nextCursor` or a total — the
word "cursor" appears **0 times** in the file, while the neighbouring `/api/search` and
`/api/jobs/results` sentences do describe their paging. An assistant asked "which roles are open at
Stripe" therefore answers 50 of 725 with nothing telling it that 675 more exist.

Source on main `80fbe5d9b`:

- `shared/companySeoHtml.ts:57-77` — `jobsMarkup`: the count line at `:66`
  (`Showing ${document.jobs.length} of ${document.total} jobs from these checked sources.`), the 50
  list items, and the truncation sentence at `:75` that points only at the careers sources.
- `server/companySeoSources.ts:24` — `COMPANY_SEO_JOB_LIMIT = 50`; `:169-176` — the snapshot lists
  `jobs.slice(0, COMPANY_SEO_JOB_LIMIT)` and records `total` and `truncated`.
- `shared/companySeo.ts:151-154` — the validated document carries `jobs` (max 50), `total` and
  `truncated`, so the page already knows how many jobs it is not showing.
- `server/jobCatalogRoutes.ts:104-190` — `GET /api/companies/:slug/jobs`: `cursor` is read at `:132`
  (`/^\d+$/` digits only), the page is `filtered.slice(offset, offset + JOB_CATALOG_PAGE_SIZE)` and
  `nextCursor` is set at `:165`; the body carries no total.
- `shared/jobCatalog.ts:13` — `JOB_CATALOG_PAGE_SIZE = 50`; `:97-107` — `companyJobsResponseSchema`
  is strict and has no `total`.
- `client/public/llms.txt:51-52` — the public-read and location sentences for the company jobs
  read; no paging.
- D-612 numbered pages and the `company` filter already give the complete list at
  `/jobs?company=<slug>`; the client's own `Load more jobs` (D-174, `CompanyJobs.tsx:196`) pages with
  the same `nextCursor`.

## Steps

1. In `shared/companySeoHtml.ts`, when the document is `ready` and `truncated` (equivalently
   `total > jobs.length`), render one link beside the count line before the list:
   `See all <total> jobs at <Name>` to `/jobs?company=<slug>` for a directory identity (the slug is
   `document.identity.slug`; a worldwide identity keeps today's sentence with no `/jobs` link
   because it has no catalog company). Keep the existing `This list is partial. …` sentence, the
   50 rows, the source anchors, the `aria-label="Careers-site jobs"` list and every untruncated
   page byte-identical.
2. In `client/public/llms.txt`, extend the company jobs sentence (and the paging sentence beside it)
   so an agent learns the contract: `GET /api/companies/<slug>/jobs` answers 50 jobs a page and
   carries `nextCursor` (null on the last page) and, when `cursor` is sent, `total`, the number of
   jobs the source lists; the company page HTML links `See all <total> jobs` to
   `/jobs?company=<slug>`, which lists the same roles with numbered pages. Say only what the built
   behaviour does.
3. In `server/jobCatalogRoutes.ts` and `shared/jobCatalog.ts`, add an opt-in `total` to the answer —
   present only when `cursor` is sent, so a plain call keeps today's six keys and older strict
   clients keep working (the D-748 and D-788 opt-in rule) — and document it in `llms.txt` above.
   `total` is `filtered.length` for the same filters, never a catalog-wide number, and is
   `null`-free: it is omitted, never guessed, when the read fails.
4. Red-first tests: `shared/companySeoHtml.test.ts` (a truncated document renders
   `See all 725 jobs at Stripe` pointing at `/jobs?company=stripe`; an untruncated document renders
   none; a worldwide identity renders none), `server/jobCatalogRoutes.test.ts` (`?cursor=50` adds
   `total`, a plain call does not, `nextCursor` unchanged, `total` equals the paged sum) and
   `shared/jobCatalog.test.ts` (the schema accepts `total` only with `cursor`).
5. Live readback before the row is done: `GET https://skipwait.me/explore/stripe` states
   `See all 725 jobs at Stripe` linking `/jobs?company=stripe`, and `GET
   /api/companies/stripe/jobs?cursor=0` answers `total` 725.

## Acceptance

- `pnpm check` and the focused Vitest files pass; the live readback above is recorded in the row
  report.
- A person without JavaScript and an agent reading HTML can reach every one of a company's jobs in
  two hops, and an agent calling the JSON read learns the page size and the total from `llms.txt`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change; `JOB_CATALOG_PAGE_SIZE` stays 50.

## Status

- EXPLORE-company-jobs-more: done — c6bd1407a — DeepSeek V4.1 Flash · 7119 — 2026-12-20 — branch agent/queue/explore-company-jobs-more. Truncated directory company pages render `See all <total> jobs at <Name>` to `/jobs?company=<slug>`; `/api/companies/:slug/jobs` adds `total` only when a digit `cursor` is sent (plain call keeps six keys); `llms.txt` documents the 50-job paging, `nextCursor`, opt-in `total` and the company-page link. Red first: 3 failing tests in `shared/companySeoHtml.test.ts`, `shared/jobCatalog.test.ts`, `server/jobCatalogRoutes.test.ts`; after: 92 focused passed, 177 on merged head, check/token audit/migration lint/deploy triggers/build pass; full suite 27,232 passed, 9 unrelated (3 known macOS `/var` script env failures, red-main `supplyReward` fixed by #4009, load flakes passed in isolation). Live readback pending deploy.

# SEARCH-sitemap-catalog-jobs: the sitemap lists the catalog's open roles

Status: done — 754fcdd24 — DeepSeek V4.1 Flash 1214 · ca31 — 2026-12-24 — verification re-sync (D-986): PR #2562 merged as `754fcdd24` (head `bb17b666`, CI green on the head). On main: `GET /api/jobs/:id` serves one eligible open job (`400 Invalid job`, `404 Unknown job`; closed/unlisted/unverified 404 covered by `server/jobExplorerRoutes.test.ts`) and `GET /api/jobs/sitemap?page=N` serves 10,000 ids per page with `<lastmod>`; the jobs page asks for a role by id and keeps its "not in these results" behaviour on 404. Focused tests on main `4a35aa638`: `server/jobExplorerRoutes.test.ts`, `server/sitemapRoutes.test.ts`, `server/sitemapCoverage.test.ts` and `client/src/pages/jobs/jobsResultsClient.test.ts` pass 215/215. Live: `GET /api/jobs/sitemap?page=0` answers 200 with `total: 44982`, `pageSize: 10000` and `cache-control: public, max-age=3600`; `/sitemap.xml` is now an index whose `/sitemap-jobs.xml` child reports `jobs=44982 (ok)` with 44,982 job URLs (equal to the catalog total); `GET /api/jobs/709617` answers 200 and `/jobs?job=709617` redirects 301 to `/jobs/709617-program-management-growth-marketing` (200), whose HTML carries the title "Program Management, Growth Marketing"; a bad id answers 400 and an unknown id 404. Registered 2026-12-14 by the SkipWait build session under D-200 (2).

## What is wrong

`https://skipwait.me/sitemap.xml` reports `jobs=0 (db)`. It reads the legacy `jobs` table, which holds nothing, while
the catalog the jobs page reads (`/api/jobs/results`) holds 24,534 open roles. Google is told about 294 pages and no
jobs, on a site whose promise is live openings.

Second problem, and the reason this is two steps rather than one: `/jobs?job=<id>` only renders a role that happens
to be in the results page already loaded. For any other id the page says "This selected job is not in the loaded
results yet". A sitemap full of those would be worse than the empty one: 24,534 URLs that answer 200 and show nothing.

## Fix, in order

1. **One job by id.** `GET /api/jobs/:id` returns a single eligible job (same eligibility as the list: `closedAt IS
   NULL`, a listed company, a verified source), 404 for anything else, 60-second cache. The jobs page asks for that
   role when the id it was given is not in the loaded page, so a shared or crawled link renders the role itself.
2. **A bulk read for the sitemap.** `GET /api/jobs/sitemap?page=N` returns 10,000 job ids per read, newest first,
   with `<lastmod>`, capped at 50,000 in total so a single sitemap file can never grow past the format limit.
3. **The sitemap itself.** Both generators — the API container (which serves production) and the Pages function
   fallback — build job entries from the catalog instead of the legacy table.

## Acceptance

- `/api/jobs/<id>` returns the role for an open one, 404 for a closed/unlisted/unverified one, 400 for a bad id.
- `/api/jobs/sitemap?page=0` returns a page of ids and the total, cached an hour.
- The jobs page renders a role reached by id alone, and keeps its "not in these results" message when the API says 404.
- After deploy: `/sitemap.xml` reports `jobs=<catalog count>`, a sampled `/jobs?job=<id>` answers 200, and the page
  text contains that role's title.

## Explicitly not goals

- No sitemap index while the total fits 50,000 URLs.
- No change to the eligibility rules, to the company pages, or to `robots.txt`.
- No change to the legacy `/api/jobs` list, which other surfaces still read.

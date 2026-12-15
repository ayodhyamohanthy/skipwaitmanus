# SEARCH-sitemap-catalog-jobs: the sitemap lists the catalog's open roles

Status: todo. Registered 2026-12-14 by the SkipWait build session under D-200 (2).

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

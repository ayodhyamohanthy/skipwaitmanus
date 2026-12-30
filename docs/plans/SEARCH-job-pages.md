# SEARCH-job-pages: job query URLs leave the sitemap, and job pages get their own paths

Status: done — 84429d95d. Registered 2026-12-15 by the SkipWait build session under D-200 (2).

## What went wrong

SEARCH-sitemap-catalog-jobs put the catalog into the sitemap as `/jobs?job=<id>` URLs: 24,366 of them, taking the
sitemap from 294 URLs to 24,660 overnight. Each one renders the same app shell with a canonical pointing at `/jobs`,
so Google treats every one as an alternate of a single page. A sampled one is already "Discovered - currently not
indexed", found through the sitemap. That spends crawl budget on the site we had just got 346 real pages indexed on.

The mistake was listing a URL shape before the page behind it was worth indexing. The roles being invisible was real;
query strings were the wrong answer to it.

## Step 1 (today): the sitemap lists only real pages again

The container sitemap drops job entries: static routes and company pages only, back to about 294 URLs. Its live note
says why (`jobs=0 (not listed: query-string job URLs are alternates of /jobs)`), so the next person to read the XML
does not re-add them.

Deliberately server-only. A change under `functions/**` would trigger a Pages deploy, and `.github/workflows/indexnow-ping.yml`
pings IndexNow with the live sitemap after every successful Pages deploy, which would post the query URLs before the
API deploy had cleaned them. No IndexNow ping is sent for this change; Manicule's hold on that ping stays.

The Pages function fallback (`functions/sitemap.xml.ts`) still carries the old job block until step 2, when it can
change safely: production serves the container's sitemap, so the fallback is not what crawlers read.

## Step 2: job pages worth indexing, then a sitemap of their own

1. A real path per open role, `/jobs/<id>-<title-slug>` (id first, so a retitled role keeps its URL).
2. That path is server-rendered: the role's title, company, location, work mode, posted date and description in the
   HTML, not the app shell.
3. Self-canonical at the new path, a unique `<title>` and meta description per role, and the existing `/jobs?job=<id>`
   URL either redirects to the new path or canonicalises to it.
4. Only then, add the job URLs back, in a separate sitemap file (`/sitemap-jobs.xml`) listed from a sitemap index, so
   page URLs and job URLs are managed and can be withdrawn independently.
5. Tests: the path shape, the canonical, the rendered title in the HTML, the redirect from the query URL, and that the
   index lists both files.

## Acceptance

- Step 1: `/sitemap.xml` reports `jobs=0` with the reason, and `grep -c '<loc>'` is about 294, with no `/jobs?job=`.
- Step 2: a sampled `/jobs/<id>-<slug>` answers 200 with the role's title in the server-rendered HTML, carries a
  self-canonical, and appears in `/sitemap-jobs.xml`.

## Explicitly not goals

- No change to `robots.txt`, to the company pages, or to the single-job read (`/api/jobs/:id`) that keeps a shared
  link working.
- No IndexNow ping from this work.
- SEARCH-job-pages-pages: done — 0d4a58aa8 — DeepSeek V4.1 Flash · 40cc — 2026-12-18 — branch agent/queue/search-job-pages-pages — D-545 step 2: server-rendered `/jobs/<id>-<slug>` pages with `JobPosting` JSON-LD, self-canonical, unique title/description, 301 from `/jobs?job=<id>`, 404 noindex for closed roles and the `/sitemap.xml` index listing `/sitemap-pages.xml` and `/sitemap-jobs.xml`; merged latest main (including the 0174 e2e-base fix `e8b9f9b6b`) and re-pointed main's newer store-scan assertions at `/sitemap-pages.xml`; full gate re-run on the final head; live acceptance via `/sitemap.xml`, `/sitemap-jobs.xml` and a sampled `/jobs/<id>-<slug>` follows the merge.

## Live verification (2026-12-24, Claude Code · db76, D-986)

Pull request #2571 merged as `84429d95d` on Dec 15 and step 2 landed through SEARCH-job-pages-pages (`0d4a58aa8`).
Checked on `https://skipwait.me` on Dec 24, API and web on `f9ef2e5e3`:

- **Step 1, in the shape step 2 gave it.** `/sitemap.xml` is now a sitemap index listing `/sitemap-pages.xml` and
  `/sitemap-jobs.xml`. The pages file has 284 `<loc>` entries, no `/jobs?job=` URL and no job path. Its note reads
  `companies=233 (seo), jobs=separate file (/sitemap-jobs.xml)`.
- **Step 2.** `/sitemap-jobs.xml` answers 200 with 44,982 `/jobs/<id>-<slug>` URLs and no query URL; note
  `jobs=44982 (ok)`. Four roles were sampled from the start, middle and end of the file. Each answered 200 with:
  - the server-rendered `data-skipwait-snapshot="job"` body;
  - a unique `<title>` naming the role and company, and an `<h1>` naming the role;
  - a self-canonical at its own path;
  - a per-role meta description.

  A Googlebot user agent and a browser user agent got the same 200 page.
- **Redirects.** `/jobs?job=709617` and `/jobs?job=662079` answer 301 to their paths. A wrong slug
  (`/jobs/709617-wrong-slug`) answers 301 to the right one, and an unknown id answers 404.
- **Structured data.** `JobPosting` JSON-LD appeared on three of the four samples. The fourth, an Expedia role with no
  resolvable country, has none, as D-871 intends: Google requires a job location.
- **Not goals, unchanged.** `robots.txt` still lists only `/sitemap.xml`, and no IndexNow ping was sent.

**Watch (resolved by JOBS-sitemap-split, D-60000, 30 Dec 2026).** The jobs file held 44,982 of the 50,000 URLs one
sitemap file may list. `JOB_SITEMAP_MAX_URLS` caps one file there, and the store lists ids newest first, so past
50,000 open roles the oldest were left out of the single file without notice. `JOBS-sitemap-split` splits the jobs
sitemap across child files under the index (`/sitemap-jobs.xml` and `/sitemap-jobs-2.xml`, each at most 50,000 URLs;
the live note reports `capped=…` if the catalog ever exceeds their combined capacity).

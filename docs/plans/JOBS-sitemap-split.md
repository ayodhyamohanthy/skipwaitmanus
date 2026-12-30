# JOBS-sitemap-split: list every open role when the catalog passes the 50,000-URL sitemap cap

`docs/plans/SEARCH-job-pages.md:75-78` warned this state before it arrived: "The jobs file holds
44,982 of the 50,000 URLs one sitemap file may list. `JOB_SITEMAP_MAX_URLS` caps it there, and the
store lists ids newest first, so past 50,000 open roles the oldest are left out of the sitemap
without notice. Before the catalog reaches that, the jobs sitemap needs to split into several files
under the index." The catalog is now past 50,000.

## Measured, 30 Dec 2026 (origin/main `3fa2638399`; live https://skipwait.me)

- `GET https://skipwait.me/api/jobs/results?offset=0` → `total: 51778`, `updatedAt:
  2026-12-29T20:01:24Z`; `/jobs` shows "51,797 across all locations" from a newer snapshot;
  `docs/qa/measurement-distribution-channels-markets.md:31` recorded the same on 25 Dec 2026
  ("`JOB_SITEMAP_MAX_URLS = 50_000` caps the file while the catalog holds 51,557 jobs").
- `GET https://skipwait.me/sitemap-jobs.xml` → 200, 9,955,794 bytes, exactly 50,000 `<loc>`
  entries; XML comment `live: jobs=50000 (ok)`; first loc
  `https://skipwait.me/jobs/859956-enterprise-account-executive`, last loc
  `https://skipwait.me/jobs/680613-sr-associate-f-a-i2c-5b`.
- `GET https://skipwait.me/api/jobs/results?offset=50000` → 50 jobs starting at id 680612
  (`Specialist - F&A - R2R 4A`, Genpact, companySlug `genpact`, referrerPresence `none`) and
  running 680612..679330. The sitemap holds `/680613-…` but no `/680612-…` entry. Job 680612 is
  live: `GET /api/jobs/680612/description` → 200, `/jobs/680612` → 301
  `/jobs/680612-specialist-f-a-r2r-4a` (200 on retry).
- Gap: 51,778 − 50,000 = **1,778 open roles (3.4%) not in the sitemap**, growing by one per new
  posting because the order is `publishedAt DESC, id DESC`; the live note still says `ok`.
- Code: `server/jobExplorerStore.ts:41-43` (`JOB_SITEMAP_PAGE_SIZE = 10_000`,
  `JOB_SITEMAP_MAX_URLS = 50_000`); `sitemapPage` `:1335-1356` caps `total` at `:1344` and orders at
  `:1349`; `listStoreJobsSitemap` (`server/sitemapRoutes.ts:177-199`) caps at `:181` and notes `ok`
  at `:196`; the jobs handler writes that note into the XML comment (`:270-272`).
- The index names exactly two children, `SITEMAP_CHILD_PATHS = ["/sitemap-pages.xml",
  "/sitemap-jobs.xml"]` (`shared/sitemapChildren.ts:8`), read by `functions/sitemap.xml.ts:6,17`,
  `server/sitemapRoutes.ts:24,260,278-281` and `shared/sitemapChildProxy.ts:22`;
  `scripts/sitemapChildren.test.ts` pins one Pages Function at `functions/<child>.ts` per child and
  the index listing exactly `sitemapChildLocations`. `GET /api/jobs/sitemap?page=N`
  (`server/jobExplorerRoutes.ts:104-110`) serves the same capped pages, page 0..100.
- Tests: `scripts/sitemapChildren.test.ts`, `server/sitemapRoutes.test.ts`,
  `server/sitemapCoverage.test.ts`, `shared/sitemapIndex.test.ts` and `scripts/releaseSmoke.test.ts`
  pin the two-child shape; nothing asserts full coverage of eligible jobs or a capped note.

## The change

- **Split under the index.** Keep `/sitemap-jobs.xml` as the first page and add further job child
  files for the overflow, each ≤ 50,000 URLs and inside the 50MB sitemap limit. List every job
  child through `SITEMAP_CHILD_PATHS`/`sitemapChildLocations`, give every index child an edge
  handler (the `scripts/sitemapChildren.test.ts` pin keeps passing), and serve each child from the
  same shared list in `server/sitemapRoutes.ts` through `proxySitemapChild`. The builder chooses the
  shape Pages Functions actually answers at the edge (explicit `functions/sitemap-jobs-2.xml.ts`
  handlers or one dynamic handler); `/sitemap-jobs.xml` stays page 1.
- **Per-file cap, true total.** `sitemapPage` and `listStoreJobsSitemap` read the true eligible
  total and page it across children in one deterministic order: each eligible job appears in
  exactly one child, none is missing, each child holds at most 50,000. Keep
  `GET /api/jobs/sitemap` bounded and documented. If any cap remains, report it truthfully in the
  live note (e.g. `capped=…`), never `ok` when eligible > listed.
- **Red-first pins:** `scripts/sitemapChildren.test.ts` (index names every job child; each has an
  edge handler), `server/sitemapRoutes.test.ts` (>50,000 eligible jobs split across children; union
  = every eligible job exactly once; each child ≤ 50,000; index names the children; note is not `ok`
  when capped), `shared/sitemapIndex.test.ts` / `server/sitemapCoverage.test.ts` /
  `server/jobExplorerRoutes.test.ts` updated for the new list and page bound. Before the change the
  split and full-coverage assertions fail (total is capped at 50,000 and one child only).

Rules:

- No change to job eligibility predicates, job page URLs or markup, robots.txt, the company
  sitemap, the job search API shape, copy, routes, schema, migration, switch, environment key,
  dependency, price, money, login rule, identity, privacy, legal text or ranking order.
- Keep every existing sitemap/route assertion green.

## Acceptance

- Live after release: `/sitemap.xml` lists the pages child and every jobs child; every child is
  200 XML, ≤ 50,000 `<loc>`; the union of jobs children equals the eligible catalog total (no id
  in two children, none missing) and the note says `ok` only when listed = eligible;
  `/sitemap-jobs.xml` still answers 200 as the first child.
- `scripts/sitemapChildren.test.ts`, `server/sitemapRoutes.test.ts`, `server/sitemapCoverage.test.ts`,
  `shared/sitemapIndex.test.ts` and `server/jobExplorerRoutes.test.ts` pass; red-first demonstrated.
- No layout, copy, API or behaviour change beyond the sitemap children and their note.

## Out of scope

Job page rendering/indexing, robots.txt, company sitemap, job source feeds
(`server/jobSources/sitemapJobs.ts`, PR #6780), the `/api/jobs/sitemap` JSON contract beyond its
page bound, and every other `JOBS-*` or SEO row.

## Status

- JOBS-sitemap-split: registered by the CEO review (D-60000), 30 Dec 2026 — row
  `docs/plans/rows/60000-JOBS-sitemap-split.json`, `status: todo`, `syncedTo: D-60000`.
- JOBS-sitemap-split: in progress — DeepSeek · 471b — 2026-12-30 — branch agent/queue/jobs-sitemap-split.
- JOBS-sitemap-split: built — DeepSeek · 471b — 2026-12-30 — branch agent/queue/jobs-sitemap-split @ 7d05c74dc6. Splits the jobs sitemap into `/sitemap-jobs.xml` (page 1) + `/sitemap-jobs-2.xml` (overflow, both ≤ 50,000 URLs, each with a Pages Function and Worker route), lifts the 50,000 read cap to the true eligible total, serves each child its own slice, and notes `capped=…` when the catalog exceeds both files' capacity. Red first: 14 assertions failed across the 6 focused test files; gate: `pnpm check` 0, focused vitest 212/212, adjacent sitemap/config suites 464/464, `pnpm build` 0. Unverified: live readback after release.
- JOBS-sitemap-split: verification re-sync — DeepSeek V4.1 Flash · 5496 — 2026-12-30 — PR #6987 (merge 291a55cdfe) is on main (`7c295a9ead`): `SITEMAP_JOB_CHILD_PATHS = ["/sitemap-jobs.xml", "/sitemap-jobs-2.xml"]` (`shared/sitemapChildren.ts:14`), `functions/sitemap-jobs-2.xml.ts` exists, `server/sitemapRoutes.ts` serves child 0/1 from one page order with capacity `2 × 50,000` and a `capped=…` note (never `ok` when eligible > listed); focused suites `scripts/sitemapChildren.test.ts`, `server/sitemapRoutes.test.ts`, `server/sitemapCoverage.test.ts`, `shared/sitemapIndex.test.ts`, `server/jobExplorerRoutes.test.ts` pass on main: 5 files, 207/207. Live leg NOT verified (29 Dec 2026 23:25 UTC): live web `git-commit` meta `3d1d8b4f57` and `/api/health` `500f4aebb5` do not descend from 291a55cdfe; live `/sitemap.xml` still lists only `/sitemap-pages.xml` + `/sitemap-jobs.xml`; `/sitemap-jobs.xml` is 200, 9,956,136 bytes, 50,000 `<loc>`, note `live: jobs=50000 (ok)`; `/sitemap-jobs-2.xml` answers 404 (app shell); live catalog total `/api/jobs/results?offset=0` is 51,778 (updatedAt 2026-12-29T23:00:25Z), so 1,778 roles remain absent. Row stays `todo`; branch moved to `agent/queue/jobs-sitemap-split-20261230` (D-1209). Remaining leg is the live readback after the release pipeline deploys main ≥ 291a55cdfe: `/sitemap.xml` names `/sitemap-jobs-2.xml`; both jobs children 200 XML with ≤ 50,000 `<loc>`; the union equals the eligible total with no duplicate or missing id; the note says `ok` only when listed = eligible; `/sitemap-jobs.xml` still answers 200 as page 1. Waits on the ordinary release pipeline (no owner action, no confirmed release hold); do not rebuild.
- JOBS-sitemap-split: done — 291a55cdfe — DeepSeek · f025 — 2026-12-30 — live readback verified after the release deployed main ≥ 291a55cdfe (live API `/api/health` 31133ec6bb, 00:35 UTC): `/sitemap.xml` names `/sitemap-pages.xml`, `/sitemap-jobs.xml` and `/sitemap-jobs-2.xml`; `/sitemap-jobs.xml` 200 XML, 50,000 `<loc>`, first `/jobs/864965-benefits-administrator`, last `/jobs/689339-interns`, comment `live: jobs=50000 (ok)`; `/sitemap-jobs-2.xml` 200 XML, 1,783 `<loc>`, first `/jobs/689338-service-delivery-manager-hro-payroll-benefits-4d`, last `/jobs/451497-account-executive`, comment `live: jobs=1783 (ok)`; union 51,783 unique ids = live `/api/jobs/results` total 51,783 (0 duplicate, 0 missing; offset=50000 ids 689338.. present in child 2); `/sitemap-pages.xml` 200 XML, 769 `<loc>`; row status done.

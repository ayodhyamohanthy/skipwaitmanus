# JOBS-sitemap-latency: the jobs sitemap children answer in seconds only after rebuilding from MySQL on every fetch

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-618000000000.md) · `agent/queue/jobs-sitemap-latency` · no dependencies. Implementation needs a separate assignment.

**Human:** a crawler reads `/sitemap.xml`, then the job children it names to discover every open role's page. The 50,000-URL child (`/sitemap-jobs.xml`) answers only after 10.3–12.2 s to first byte warm and 29–43 s on the first cold fetches, because every request pages a `COUNT(*) + ORDER BY … OFFSET` read five times and then reads titles in 100 sequential 500-id chunks, builds the 10 MB body and sends it; the 4,225-URL child answers TTFB 2.1–2.3 s because it does the same work for one page and nine title chunks. Nothing caches a child even though every response already carries `cache-control: public, max-age=3600` and repeats cost the same 11–14 s. The same latency class made `/sitemap.xml` a P0 in #2835 at the release smoke's 15 s limit. Separately, after the split the distribution measure counts only child 0 as "sitemap jobs", reporting 50,000 while the two children list 54,225. Per D-545/D-60000 the URLs, order, per-file cap and honest notes must stay exactly as they are; this row makes the fetch cheap and the measure right.

## Evidence (31 Dec 2026; origin/main `577f501f73`; live https://skipwait.me read ~11:10–11:25 UTC; live API `a44293fc13…` during the first reads, `74fda109b5…` at the last check; from this Mac over the public internet with `curl`)

- **`/sitemap-jobs.xml`.** 200, 10,046,271 bytes uncompressed (785,916 bytes gzip), note `live: jobs=50000 (ok), source=api-container`. Plain fetches: 43.3 s, 28.8 s (cold), then 16.35 s, 15.77 s, 16.12 s total, TTFB 11.58 s. Gzip fetches: TTFB 11.44 s, then 12.20 / 10.28 / 10.82 s, total 14.32 / 11.64 / 12.64 s.
- **`/sitemap-jobs-2.xml`.** 200, 632,863 bytes uncompressed, note `jobs=4135 (ok)` at 11:15 UTC and `jobs=4225 (ok)` at 11:23 UTC; three gzip fetches TTFB 2.32 / 2.14 / 2.27 s, total 2.75 / 2.46 / 2.70 s.
- **`/sitemap-pages.xml`.** 200, 62,897 bytes; TTFB 3.80 s, total 4.06 s.
- **No cache.** Responses carry `cache-control: public, max-age=3600` but no `cf-cache-status` or `age`; three consecutive fetches of `/sitemap-jobs.xml` each took 11–14 s. `shared/sitemapChildProxy.ts:29-42` fetches the container through the API binding, awaits the whole body (`:37`) and returns it with the header; it never touches the Cache API. `functions/sitemap-jobs.xml.ts` and `functions/sitemap-jobs-2.xml.ts` are thin handlers over it.
- **The work per fetch.** `listStoreJobsSitemap` (`server/sitemapRoutes.ts:189-231`): `sitemapPage(0)` at `:194`, then pages 1..4 at `:205-210` for child 0; each `sitemapPage` call (`server/jobExplorerStore.ts:1545-1566`) opens a snapshot transaction with `SELECT COUNT(*)` (`:1552`) and `ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT 10000 OFFSET n` (`:1559-1562`) (`JOB_SITEMAP_PAGE_SIZE = 10_000` at `:58`, `JOB_SITEMAP_MAX_URLS = 50_000` at `:60`). Titles then come from `JOB_TITLE_LOOKUP_CHUNK = 500` (`server/sitemapRoutes.ts:36`) sequential `inArray` reads (`:215-219`): 100 for child 0, 9 for child 1. Then `jobPageSitemapEntries`/`buildSitemapXml` build the whole body before `sendXml` (`:239-242`, `:292-303`) sends it. The read-count alignment with TTFB is derived from the code, not profiled.
- **Why it matters.** 50,000 + 4,225 = 54,225 job URLs are the site's highest-volume indexable surface (D-9994). Precedent: row `0270-P0-2835-sitemap-scan` — `/sitemap.xml` took 7–10 s and timed out the release smoke's 15 s request limit (`scripts/release-smoke.mjs:56` `REQUEST_TIMEOUT_MS = 15_000`), whose fix note says "no cache". The smoke reads only the index (`scripts/release-smoke.mjs:103-119`, `scripts/releaseSmokeCore.mjs:144-173`), so the children are not covered by it. No Googlebot/Bingbot timeout is measured or claimed; the numbers above are our own TTFB/total.
- **The measure only sees child 0.** `scripts/measureDistribution.mjs:125-133` counts `sitemap-pages.xml` and `sitemap-jobs.xml` only, so its "sitemap jobs" metric reports 50,000 while the two job children list 54,225; `scripts/measureDistribution.test.ts:149` pins that read.
- **Not covered** (31 Dec 2026; origin/main `577f501f73`; rows, decisions, packets, open PR files/titles and open issues checked): no row, packet, decision, issue or open PR names the jobs sitemap response time, its query count, title lookup loop or caching; PR #6780 touches `server/jobSources/sitemapJobs.ts` only; `JOBS-sitemap-split` (D-60000, done) is not reopened; #7525/#7530 (recount §5.44) and #7534 (OPS-run-record-honest, issue #7519) cover other findings.

## What to build (`owns`)

`server/sitemapRoutes.ts`, `server/jobExplorerStore.ts` (sitemap read path only), `shared/sitemapChildProxy.ts`, `functions/sitemap-jobs*.xml.ts` if a child handler changes, `server/sitemapRoutes.test.ts`, `server/jobExplorerStore.test.ts`, `scripts/measureDistribution.mjs`, `scripts/measureDistribution.test.ts`, this packet and its row file.

- **Read each child in a bounded pass.** Replace the per-10,000-page `COUNT(*) + ORDER BY … OFFSET` loop and the 100 sequential title chunk reads with a bounded single-pass read (keyset/one statement returning id, title and `publishedAt` for the child's slice, or one page read plus a joined title read) so child 0 costs a small constant number of database round trips instead of ~105. Preserve the exact URL set and order (`publishedAt IS NULL ASC, publishedAt DESC, id DESC`), each child's slice, the per-file cap, and the XML note (`jobs=… (ok)` / `capped=…` / `titles_missing=…`).
- **Make repeated fetches cheap.** Serve a child from cache no staler than the `max-age=3600` it already promises (edge Cache API in the Pages Function/Worker, keyed by path and invalidated by deploy/build; `ETag`/`If-None-Match` or a conditional 304 where practical), so a crawler refetch, a QA read and the distribution measure do not each rebuild the 10 MB body. Keep the child list, index, response type and headers unchanged.
- **Count every job child in the measure.** `scripts/measureDistribution.mjs` counts "sitemap jobs" as the sum of every job child named by the index (`SITEMAP_JOB_CHILD_PATHS`), red-first in `scripts/measureDistribution.test.ts`.
- **Red-first tests.** A 50,000-URL child build makes a constant number of store reads (not 100 title reads / 5 pages) with the same ordered URL output and note; a second fetch is served from cache without rebuilding; the distribution measure sums both children and reports 54,225-type totals; existing `server/sitemapRoutes.test.ts` / `shared/sitemapIndex.test.ts` / `scripts/sitemapChildren.test.ts` pins stay green.
- **Live target and acceptance.** At least three live runs with conditions named after the change: `/sitemap-jobs.xml` TTFB at or below the 2.2 s its sibling child already answers in (`/sitemap-jobs-2.xml` 2.14–2.32 s, 31 Dec 2026); a repeat fetch served from cache (cache status header or a sub-second answer); all three children HTTP 200 with the same URL counts and notes as before (union of every eligible job exactly once). Required CI on the exact head and `pnpm check` pass.

**Not in scope:** `server/jobSources/**`, job eligibility predicates, job page URLs or markup, `robots.txt`, the index or child list, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any crawler, any location:** the same three child URLs return the same bytes, with the same counts and notes, faster; a failed build still answers the empty-with-error note as today.
- **Truth (D-153):** the note stays honest (`ok` only when every eligible role in that child is listed; `capped`/`titles_missing` otherwise), and the distribution measure reports the true union of job children, not a capped file.
- **Privacy and fairness:** unchanged; no person, company, request or ranking field is touched; no new query words in logs.
- **No new cost or risk:** no new provider, dependency, schema, switch or spend; the cache TTL is no longer than the `max-age=3600` header already published.

## Acceptance

- Red-first pins fail before the change and pass after; `server/sitemapRoutes.test.ts`, `server/jobExplorerStore.test.ts`, `scripts/measureDistribution.test.ts`, `scripts/sitemapChildren.test.ts`, `shared/sitemapIndex.test.ts` and `server/sitemapCoverage.test.ts` are green; `pnpm check` and required CI on the exact head pass (D-082).
- Live readback (three runs, date/host named): `/sitemap-jobs.xml` TTFB ≤ 2 s, repeat fetch from cache, all three children 200 with unchanged URL sets, order, caps and notes; `scripts/measureDistribution.mjs` "sitemap jobs" equals the sum of the job children.
- No change to job eligibility, job pages, `robots.txt`, the index/child list, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `577f501f73`: `server/sitemapRoutes.ts:36,189-231,239-242,283-303`; `server/jobExplorerStore.ts:58,60,1545-1566`; `shared/sitemapChildProxy.ts:29-42`; `functions/sitemap-jobs.xml.ts`, `functions/sitemap-jobs-2.xml.ts`, `functions/sitemap.xml.ts`; `shared/sitemapChildren.ts`; `scripts/measureDistribution.mjs:125-133`; `scripts/measureDistribution.test.ts:149`; `scripts/release-smoke.mjs:56,103-119`; `scripts/releaseSmokeCore.mjs:144-173`; `src/worker.ts:130-134`.
- Decisions: D-618000000000, D-60000, D-545, D-9994, D-2835-sitemap-scan (row 0270), D-501, D-010, D-153, D-437, D-434, D-200, D-085, D-515.
- Live reads at ~11:10–11:25 UTC, 31 Dec 2026: `/sitemap.xml`, `/sitemap-pages.xml`, `/sitemap-jobs.xml`, `/sitemap-jobs-2.xml`, `/api/health/ready`.

## Status

- JOBS-sitemap-latency: todo — registered by CEO review (D-085, D-515 stand-in) on origin/main `577f501f73`, 31 Dec 2026; packet and row only, no runtime change yet.

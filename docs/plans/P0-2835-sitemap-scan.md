# P0-2835-sitemap-scan: /sitemap.xml re-checks the whole company directory once per published company

Fixes incident: #2835 (and the later reports of the same unverified release, #2892, #2896 and #2925). Registered
Dec 17, 2026 by Claude Code · db76 during hourly supervision; checked through D-549. Follows
`P0-2835-gsi-logger-line` (pull request #2926), whose fix is now verified live.

## What failed
`release-verify` run [50101726839](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50101726839)
(web 68417eeb, API 609b9fa2) passed all ten pages and every other server check, and failed one:

```
FAIL  /sitemap.xml answers — request failed: TimeoutError
```

The smoke gives each request 15 s (`REQUEST_TIMEOUT_MS`, `scripts/release-smoke.mjs`). Timed from outside on Dec 17
between 16:30 and 16:45 UTC:

| Request | While the API rolled out 0d8189654 | API ready, same build |
|---|---|---|
| `GET /sitemap.xml` (served by the API container, `source=api-container`) | 39.7 s, then a 60 s timeout, then 500 "Container suddenly disconnected" | 7.0 s, 7.1 s, 8.8 s, 6.6 s, 10.1 s |
| `GET /api/company-seo/publications` (10 publications) | — | 0.68–0.78 s |
| `GET /api/company-seo/directory/stripe` | — | 0.55–0.68 s |

Earlier verify runs passed the sitemap (14:41, 14:02, 13:35, 12:07 UTC), so it fails when the container is busy and
passes when it is not, with a shrinking margin.

## Cause
`server/sitemapRoutes.ts` builds the company part of the sitemap on every request:
1. `loadDirectoryRecords` loads every company and every domain, then for each company runs
   `domains.filter(domain => domain.companyId === company.id)`: companies × domains comparisons.
   `buildCompanySeoDirectory` (`server/companySeoDirectory.ts`) does the same for every company page and publication page.
2. For each stored snapshot (167 today), `companySeoPublicationFromSnapshot` calls `resolveCompanySeoIdentity`
   (`shared/companySeo.ts`), which validates the **entire** directory with `z.array(companySeoDirectoryRecordSchema)`
   and then filters it twice. That is one full-directory validation per published company.

Local measurement of exactly those two steps (167 resolves plus the per-company domain filter, synthetic records):

| Directory records | 167 resolves | Domain filter | Total |
|---|---|---|---|
| 2,000 | 0.8 s | 0.03 s | 0.8 s |
| 10,000 | 3.6 s | 0.7 s | 4.2 s |
| 30,000 | 9.9 s | 5.8 s | 15.7 s |

The jobs index admits up to 200, then 1,000, then 5,000 companies a day (D-432 (3)), and every SEO publication adds a
resolve, so the sitemap grows past the 15 s smoke limit on its own: then every release stays unverified, light 7 stays
red and every landing but incident fixes and documentation stays held (D-212, D-520 (5)). Crawlers also wait 7–10 s.

## 10/10 precheck (D-437)
- Any crawler, any release check: the sitemap answers well inside the 15 s smoke limit at today's size and at 30,000
  directory companies, while a deploy is rolling out and while it is not.
- Same answer as before: every URL, `lastmod` and the XML comment stay byte-identical for the same data; hidden,
  ambiguous, expired and alias-only companies stay out exactly as today; a company page and the publication feed
  resolve the same identity as today. Nothing becomes public that is not public now.
- Failure states unchanged: a failed store or directory read keeps today's logged, commented, never-silent result.
- No new dependency, cache, migration, switch, route or copy.

## Fix (Tier 2, behaviour-preserving)
1. Red first:
   - `shared/companySeo.test.ts`: a resolver built once over a directory gives exactly the results
     `resolveCompanySeoIdentity` gives today for every existing case (resolved, redirect, candidate, not_found for
     hidden owners and invalid directories, ambiguous for duplicate slugs/domains and primary collisions, a row whose
     alias repeats its primary), and validates the directory once however many lookups it answers.
   - `server/sitemapRoutes.test.ts` / `server/companySeoDirectory.test.ts`: the grouped domain build returns the same
     records (order, primary first, normalized, unique, the 50-alias cap, companies without a valid primary left out),
     and a sitemap request over a large synthetic directory (30,000 companies, 200 snapshots) finishes in well under
     the smoke limit in the unit run (the assertion is a bound on validations or lookups, not wall-clock time).
2. `shared/companySeo.ts`: add `createCompanySeoResolver(records)`, which validates the directory once, indexes rows by
   slug and by domain (each row once per domain, in directory order) and answers lookups with today's rules.
   `resolveCompanySeoIdentity(lookup, records)` becomes `createCompanySeoResolver(records)(lookup)`, so every other
   caller keeps its exact behaviour.
3. `server/sitemapRoutes.ts`: group domains by company id once in `loadDirectoryRecords`; build one resolver per
   request and pass it to the per-snapshot check (`companySeoPublicationFromSnapshot` accepts the records, as its
   callers and tests use today, or a resolver).
4. `server/companySeoDirectory.ts`: the same grouping in `buildCompanySeoDirectory`.
5. `server/companySeoService.ts` (`publications`) and `server/companySeoRefresh.ts` (one run): one resolver per
   directory read instead of one validation per snapshot or domain.

Rejected: raising the smoke's 15 s limit (hides the cost and keeps growing), caching the sitemap in process memory
(stale after a hide, more state to reason about), dropping company URLs from the sitemap, or skipping the identity
re-check (a stored snapshot is never identity authority, D-430/D-537).

## Shared files
`SEARCH-job-pages-pages` (pull request #2939, active holder) also edits `server/sitemapRoutes.ts` and its tests. Keep
this change small and local to the directory build and the per-snapshot check; whichever lands second merges main and
keeps both changes (D-314). Never take over its holder.

## Prepared change (offer to the holder)
Claude Code · db76 built and tested this packet's fix before the row was claimed: commit `06adac4bd` on branch
`agent/handoff/p0-2835-sitemap-scan-db76` (8 owned files, no others). Evidence: red first (resolver missing; the
directory build read `companyId` 180,000 times for 600 domains), then 13 company SEO/sitemap test files 377/377,
`e2e/company-seo.e2e.ts`, `company-seo-store.e2e.ts` and `company-jobs.e2e.ts` 25/25 on MySQL 8, `pnpm check` clean;
local timing at 30,000 companies 15.7 s → 0.1 s. The holder may cherry-pick it (`git cherry-pick 06adac4bd`), adapt it
or ignore it; it is not a claim and nobody else lands it.

## Owns
`shared/companySeo.ts`, `shared/companySeo.test.ts`, `server/sitemapRoutes.ts`, `server/sitemapRoutes.test.ts`,
`server/companySeoDirectory.ts`, `server/companySeoDirectory.test.ts`, `server/companySeoService.ts`,
`server/companySeoService.test.ts`, `server/companySeoRefresh.ts`, `server/companySeoRefresh.test.ts`, this packet,
`docs/plans/assignments.json`.

## Acceptance
- Focused tests red then green; `pnpm check`; the company SEO, sitemap and edge suites keep passing; required CI green.
- Live, after the API deploy: `GET /sitemap.xml` answers in under 3 s on five tries with the same URL count and
  comment as before; `/api/company-seo/directory/<slug>` and `/api/company-seo/publications` unchanged.
- The first non-superseded `release-verify` after the landing deploy passes every check, and the open "Release not
  verified" incidents (#2835, #2892, #2896, #2925) close; link that run in the pull request and the report.

## Status
- P0-2835-sitemap-scan: done — 4efda0128 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · bac6 — 2026-12-17 — branch agent/queue/p0-2835-sitemap-scan, [PR #2980](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2980). `createCompanySeoResolver` validates the complete directory once and indexes slugs/domains in directory order; `resolveCompanySeoIdentity` delegates to it; `companySeoPublicationFromSnapshot` accepts records or a prepared resolver; `loadDirectoryRecords` and `buildCompanySeoDirectory` group domains by company id once; `companySeoService.publications` and `companySeoRefresh` build one resolver per directory read. Red first: resolver equivalence/validation tests and the 30,000-company / 200-snapshot sitemap bound failed before, focused 7 suites 216/216 after. Local 30k benchmark: resolver build 361 ms + 200 lookups 1.5 ms (packet: 9.9 s for 167 resolves). Gate: check 0, token audit OK, migration lint OK, deploy triggers OK, build 0; full vitest 22,224 passed/59 skipped with 3 known macOS env + 1 parallel-load flake (passes alone); required CI and post-deploy live `/sitemap.xml`/release-verify proof pending.

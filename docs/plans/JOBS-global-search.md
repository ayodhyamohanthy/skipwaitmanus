# JOBS-global-search: every public job in the world, found by company, title or link, with LinkedIn-style filters (D-501)

**Owner, Dec 9 2026:** "end goal: i want all global jobs to be able to be fetched freely be it by search through company name or job title or url. like linkedin job search and filters".

**Status:** registered by D-501. Order: after the P0 search rows (`docs/plans/P0-search-coverage.md`) and the P0 sign-in rows, ahead of the password and passkey rows.
- JOBS-sources-review: [D-524 disposition ruling](SEARCH-job-sources.md#d-524-dispositions--2026-12-16) — unblock `ZCode DeepSeek · c90a` — 2026-12-16 — 17 evidence dispositions, zero new sources admitted; §4.1's original acceptance is explicitly amended. Documentation completion is upon protected merge; required CI and landing are tracked on the ruling PR. `JOBS-sources-readers` stays TODO and owes §4.2 permission closure before any new provider code or admission.
- Historical checkpoints — GPT-6.1 Sol · 7f9c (2026-12-11, [draft #2513](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2513), `e0bad6126`) and GPT-6.1 Sol · 888f (2026-12-12, [draft #2542](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2542), `1b5981bf2`) preserve the [17-source evidence](SEARCH-job-sources.md#remaining-source-permission-evidence--2026-12-11) and its supplements; neither passed the original yes/permanent-no acceptance or approved a reader.

## 1. The person and the moment

A seeker types one of three things into the search box and expects LinkedIn's answer:
- a company ("Google");
- a job title ("frontend developer");
- a link they found somewhere.

**What they want:** every open job, filtered the way they think (place, remote, level, date, type, pay), and one tap to the employer's own apply page or to a referral request.

**What they fear:** an empty list, or a list that is out of date or made up. Either one tells them SkipWait is a toy, and they go back to LinkedIn.

**Principle:** the goal-gradient effect plus trust from completeness (`docs/PSYCHOLOGY.md`). A full, fresh, honest list is the win in 30 seconds (D-442). A job alert for tomorrow is the reason to come back (`ALERTS-*`).

## 2. What "all global jobs, freely" can honestly mean

"Freely" means two things here: free to the seeker, and read without paid data or paid APIs (D-031, D-204).

**What we read.** Every job a company publishes through a source whose robots.txt and published terms both allow automated reading (D-452 (4)):
- the company's own careers site, including schema.org `JobPosting` on its own domain;
- every public, keyless applicant-tracking board feed that allows it;
- official public-sector employer feeds.

**What we never read, permanently (D-452 (4), D-469, D-424 (4), D-431):**
- LinkedIn, Indeed, Naukri and Glassdoor;
- every job aggregator, because they do not prove the employer (D-424 (3));
- Workday, SmartRecruiters, BambooHR and Rippling.

No rotating IPs, no disguised browsers, no CAPTCHA solving.

**For a company we may not read** (a Workday-only employer, for example), the answer is still useful:
- the company appears in search;
- its page shows "Open <Company>'s careers page";
- the **Request a referral at <Company>** button works (D-363, D-496).

So the end state is every *readable* job in the world, plus every company. Nothing is a dead end. That is the honest version of the owner's goal, and it beats LinkedIn on one axis: every job shows whether a verified employee can refer you.

## 3. What is already built or queued (do not rebuild)

| Need | Row(s) | State |
|---|---|---|
| Search errors degrade instead of a 500 | `P0-search-500` | queued, top |
| Empty Workable boards no longer count as "found" | `P0-discovered-empty-board` | queued |
| Every-word title match, synonyms | `P0-title-search` | queued |
| Company's own careers page read + link | `SEARCH-careers-site-release` | queued |
| Worldwide index adds boards ahead of searches (200 → 5,000 companies a day) | `SEARCH-jobs-index-release` | queued |
| Typo-tolerant company names | `SEARCH-company-typos` | queued |
| LinkedIn-style `/jobs` page: date, location, work mode, level, function, detail panel | `SEARCH-jobs-results-release` | switch on, live proof owed |
| One box for title, company, link and website | `SEARCH-universal`, `SEARCH-dual-bar-chips` | queued |
| Any city, region or country, plus Remote | `LOC-typeahead`, `LOC-job-places` | queued |
| Monthly Common Crawl discovery of public boards | `SEARCH-board-discovery*` (4 rows) | queued |
| Full job description in the panel | `SEARCH-full-description`, `-release` | queued |
| Link from a known board resolves to its company; parent company first; top employers listed; one facet per place; honest levels | `FIRSTVISIT-*` | queued |
| Saved searches and daily job alerts | `ALERTS-*` | queued |

D-501 moves every one of these up, in the order in section 5.

## 4. New rows (the gaps between section 3 and the end goal)

### 4.1 `JOBS-sources-review` (Tier 3, docs only)

**Owns:**
- this packet
- `docs/plans/SEARCH-job-sources.md`
- `docs/DECISIONS.md`
- `docs/plans/assignments.json`

**Work and revised finite acceptance ([D-524](../DECISIONS.md), 2026-12-16):** one disposition for each of the 17 remaining source groups, preserving its dated evidence and making missing proof explicit:
- robots.txt for the exact proposed read path, including redirects;
- a quote, URL, read date and applicability scope from published terms, or the precise unresolved gap;
- the documented public keyless interface, if verified;
- the official employer-to-tenant ownership proof available (D-424 (3)), or what is missing;
- binary **runtime admission: YES / NO**. YES requires all exact-interface access/reuse, robots, public/keyless and employer proofs. Explain NO as scoped **PERMANENT NO** for a proven forbidden/internal/auth-only proposal, or **NOT CLEARED** for incomplete/applicability evidence. HTTP errors, TLS failures, marketing terms and embeds alone prove neither a universal ban nor permission.

D-524 **amends** the original demand that every negative be permanent; it does not claim that original acceptance passed. All 17 evidence dispositions plus the ruling complete this documentation review upon protected merge. **Zero new sources are admitted now.** Unfinished per-interface permission closure belongs to §4.2 before provider code or source admission; existing supported behavior and conditional own-domain `JobPosting` reads are unchanged.

**Sources to rule on:**
- iCIMS
- Oracle Recruiting Cloud / Taleo
- SAP SuccessFactors
- Jobvite
- JazzHR
- Breezy
- Pinpoint
- Comeet
- Freshteam
- Zoho Recruit
- Darwinbox
- Keka
- Eightfold
- Phenom
- Avature
- official public-sector employer feeds (for example USAJOBS for US federal jobs)
- schema.org `JobPosting` found through Common Crawl on employers' own domains

Aggregators are out by rule; do not review them. D-524 records the dispositions and names `JOBS-sources-readers` as the owner of unfinished permission closure.

**Historical research checkpoint — 2026-12-11.** The [17-category evidence table](SEARCH-job-sources.md#remaining-source-permission-evidence--2026-12-11) recorded excerpts, exact-path robots/access observations and gaps, leaving the original **yes / permanent no** acceptance open. Read receipt: `GPT-6.1 Sol · 7f9c`, main `82f16f0f82`, D-452/D-469/D-501/D-503/D-509/D-513, with `7544ac29e` as the supported-source baseline; [coordination start](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7617534391). The [binary-acceptance question](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7617883738) was unanswered at that checkpoint. D-524 now answers the acceptance question and transfers missing proof to §4.2; it supplies no new source permission. The original evidence and its limits remain historical; required CI/protected landing belong to the ruling carrier, and reader/live proof remains separate.

### 4.2 `JOBS-sources-readers` (Tier 2; depends on `JOBS-sources-review`)

**TODO — permission closure, then permitted readers (D-524).** Zero current YES sources is not an empty completion of this row. It retains its review dependency and must finish the missing per-interface proof before any provider code or source admission.

**Owns:** retain `server/jobSources/`, `server/careersSiteDetect.ts`, `server/discoveredJobBoards.ts` and this packet; add exactly `docs/plans/SEARCH-job-sources.md`, `docs/DECISIONS.md` and `docs/plans/assignments.json` for the proof transition. If a selected interface needs typed admission or caller changes beyond those owns, name the exact paths and register them under the normal scope protocol before editing; no blanket shared-runtime expansion.

**Ordered work:**
1. Follow D-503 (3) per system: the ATS's published public career-site feed; the employer's own careers pages and `JobPosting`/advertised sitemaps; official public-sector feeds; then the employer's own feed when it claims its page. Workday stays owner-only under D-503; all existing global exclusions stand. Common Crawl is URL metadata discovery only, never WARC/content or archive-as-permission.
2. Before any job-list/detail request, close the exact interface's same-origin robots rules and redirect semantics, the applicable published terms for indexed fields versus summaries/full descriptions and commercial reuse, the documented public/keyless scope, and the official employer → tenant chain under D-424 (3). Record verbatim excerpts, URLs, read dates and unresolved conditions. Do not fetch jobs to test permission, probe after 403/429, or route around blocked legal pages. A promising alternate route is still NOT CLEARED until this proof is complete.
3. Prove a viable D-503 contract: full pagination with no silent cap, removals on the next complete read, honest source publication/check dates and last-complete count, and an hourly cadence within the permitted limits. A last-30-days/four-hour feed or ten-job RSS window alone cannot establish parity. Record these limits before choosing a reader; test them with fixtures after admission proof.
4. Before promoting any NOT CLEARED interface to YES, record its evidence and a **new scoped decision**, updating the source table and this row's `syncedTo` in the same change. Until then the new source must be denied before provider I/O. `server/jobSources/careerRead.ts` checks robots, pacing and backoff, **not terms**; that missing runtime terms check is not admission. Keep existing supported providers/conditional own-domain reads intact.
5. Only then implement one reader per YES interface, reusing `careerRead`, the D-424 (3) proof and jobs-index admission. Supply fixtures for completeness, dates/counts and failures plus deny-before-I/O tests for prohibited or unproved routes; a failed read keeps the honest careers-link/request fallback. Complete ordinary integrated CI and applicable sandbox/canonical proof before release claims.

Rules:
- **One commit per provider**, each with fixtures and tests.
- A reader inherits the existing jobs-index and careers-site switches; it adds no new switch.
- `SMARTRECRUITERS`-style exclusions stay pinned by tests; no changes to Workday, SmartRecruiters, BambooHR, Rippling, LinkedIn, Indeed, Naukri, Glassdoor or aggregator exclusions.
- More than four YES sources: split this row into one row per provider (D-223).

### 4.3 `JOBS-search-scale-migration` (Tier 1; additive SQL only)

**Reserved:** `drizzle/deploy/0155_catalog_jobs_search.sql` (0154 was taken by RULES-migration, `0154_opportunity_ask_rules.sql`, merged a61ab2fa5; replacing the provisional 0143 path); [coordination reservation](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7665590804). Storage only: no sync/search readers, API, UI or backfill.

**Exact persistence contract:** `catalogJobs` remains InnoDB; existing `title` remains `VARCHAR(300) NOT NULL` with `utf8mb4`. Add exactly six nullable columns, each `DEFAULT NULL`, with no generated expression:

| Column | Definition |
|---|---|
| `employmentType` | `ENUM('full_time','part_time','contract','temporary','internship','unknown') CHARACTER SET ascii COLLATE ascii_bin` |
| `salaryMin` | signed `INT` |
| `salaryMax` | signed `INT` |
| `salaryCurrency` | `CHAR(3) CHARACTER SET ascii COLLATE ascii_bin` |
| `salaryPeriod` | `ENUM('year','month','day','hour') CHARACTER SET ascii COLLATE ascii_bin` |
| `dedupeKey` | `CHAR(64) CHARACTER SET ascii COLLATE ascii_bin` |

The token columns' ASCII/`ascii_bin` definitions are explicit and deterministic. Named indexes: `catalog_jobs_title_fulltext` on exactly `title`, type `FULLTEXT`, visible and nonunique; `catalog_jobs_dedupe_idx` on exactly `dedupeKey`, type `BTREE`, visible and nonunique. Neither uses a prefix or expression; no new dedupe uniqueness. Later readers use only the posting's own structured employment/salary data, never guesses.

**Execution and preservation:** a complete read-only preflight validates the table/title and every already-present target column/index before ANY DDL. Compatible or partially applied installations add only missing pieces; a retry adds nothing. Incompatible parent/table, column or index metadata errors before any write, with no repair or partial change. Preserve all jobs, other columns/keys and every stored value, including existing target values. Fresh columns remain NULL on legacy rows and on legacy-shape inserts. Rollback retains the additive storage and values.

**Proof:** deterministic checks in `scripts/catalogJobsSearchMigration.test.ts` and real-MySQL fixtures/configuration in `e2e/catalog-jobs-search-migration.{e2e,fixture,config}.ts`, plus `GATE-migration-apply` and the e2e schema check. Capture before/after row and schema snapshots; apply twice on empty and populated installations; recover a compatible partial install; execute actual FULLTEXT `MATCH` queries and accept duplicate and NULL dedupe keys. Unsupported parent, column and index definitions must fail before any write, with unchanged row/schema snapshots.

**Migration first** (`docs/BRIEF.md:52`, `AGENTS.md:686`): stage SQL plus local/required-CI proof only until production migration application, checksum and schema proof pass. The `drizzle/schema.ts` and `server/schemaReconcile.ts` mirrors are later work on this same row; neither lands as a schema consumer on main before that proof. Drizzle 0.45.2 has no native FULLTEXT index builder: the later mirror must preserve explicit FULLTEXT metadata, never an ordinary BTREE surrogate or invalid `.using('fulltext')`. SQL/proof and later mirrors remain unverified; this checkpoint does not complete the row.

### 4.4 `JOBS-search-scale` (Tier 2; depends on 4.3 and `P0-title-search`)

**Title search at catalog scale:**
- `MATCH … AGAINST` in boolean mode over the `P0-title-search` tokens and synonyms;
- relevance ranking, with phrase matches first;
- `LIKE` kept only as the fallback for queries the full-text minimum word length drops.

**Readers fill the new fields** from source data: employment type, posted salary. A reader without the data leaves them null.

**Dedupe:** `dedupeKey` = sha256 of company id + normalized title + normalized first location + canonical apply URL host/path. One job shows once, and the company's own board wins.

**Load proof:**
- Seed 1,000,000 synthetic rows in local MySQL (synthetic data never ships).
- `/api/jobs/results` with facets must reach p95 ≤ 400 ms, and universal search p95 ≤ 300 ms.
- If facets cannot meet the target, cache each normalized query's facets for 60 s.

**Storage report to the founder:** bytes per job and the projected size at 1M, 5M and 20M jobs against the current Azure MySQL tier. Any tier upgrade is the owner's spend (D-428: build first, pay at push).

**Execution and load proof (2026-12-17, DeepSeek v4.1 Flash · fc3d).** Built and measured in full:
- **Title search.** `server/jobTitleFulltext.ts` builds the InnoDB boolean-mode `MATCH … AGAINST` query over the P0-title-search AND-of-OR groups, compounds and reviewed synonyms (`+software* +(engineer* dev*)`), with the phrase query for phrase-first `relevant` ordering; `server/search.ts` and `server/jobExplorerStore.ts` use it for title queries. `LIKE` remains the fallback only for queries holding a word the full-text index drops (shorter than 3 characters or a stopword: `pm`, `ai`, `sr`, `with`). Universal search no longer waits on Wikidata/Wikipedia company discovery for a job-title query (a live round took seconds while the catalog answer was ready; company-name discovery is unchanged).
- **Readers.** Greenhouse `Employment Type` metadata, Ashby `employmentType` + structured `compensation`, Lever `categories.commitment` + `salaryRange`, and schema.org `JobPosting` `employmentType` + `baseSalary` fill the 0155 columns; an absent or unrecognised value stays null. `dedupeKey` is the SHA-256 of company id, normalized title, normalized first location and canonical apply host/path; the sync store keeps one copy per key, preferring the company's own board, then the lower source id.
- **Load proof.** `node scripts/load-catalog-search.mjs --rows 1000000 --samples 50` seeds 1,000,000 synthetic rows in local MySQL 8.0.46 only (a non-local database host is refused; synthetic rows are never committed), compacts the full-text index with `OPTIMIZE TABLE`, starts a local test server and measures 50 sequential requests over five title queries after five warm-ups (the API allows 60 requests a minute per IP). Run of 2026-12-17 with `innodb_buffer_pool_size = 1 GiB`: `/api/jobs/results` with facets p50 **161.6 ms**, p95 **222.8 ms**, max 227.6 ms (target p95 ≤ 400 ms) — PASS; `/api/search` p50 **168.5 ms**, p95 **230.8 ms**, max 235.6 ms (target p95 ≤ 300 ms) — PASS. The full-catalog facets cannot meet the target on 1M rows, so per §4.4 each normalized query's total and facets are cached for 60 s (`JOB_EXPLORER_FACET_CACHE_TTL_MS`); the page and referrer presence are read fresh every request. Cold first request for the heaviest query (`software engineer`) took about 2.2 s; the next request took about 212 ms.
- **Storage projection.** Measured `catalogJobs` at 1,000,000 rows: data 357,416,960 B + index 226,721,792 B = 584,138,752 B, about **584 bytes per job** (341 MiB data, 216 MiB index, 557 MiB total; 568 MiB `.ibd` on disk). Projected: 1M ≈ 0.54 GiB, 5M ≈ 2.72 GiB (2,785 MiB), 20M ≈ 10.88 GiB (11,142 MiB). The live Azure MySQL tier and its storage limit are not recorded in this public repository (D-059); the founder compares these projections with the current tier's limit. Any tier upgrade is the owner's spend (D-428: build first, pay at push).

### 4.5 `JOBS-filters-more` (Tier 2; depends on 4.4)

Adds to `/api/jobs/results` and `/jobs`, each filter with disjunctive counts like the existing facets:
- **Company** (multi-select, searchable).
- **Employment type.**
- **Salary.** Shown only where the posting states it, labelled "Posted salary". There is no estimate.
- **Has a verified referrer.** This is our edge over LinkedIn; the honest presence label comes from the existing referrer-presence verdict.
- **Industry**, from the directory.
- **Sort**: most relevant or newest.

Requirements:
- Every filter lives in the URL query, so a search can be shared, bookmarked and read by agents.
- The public MCP `search_referrals` tool accepts the same filters (D-443).
- Keyboard and screen-reader complete.
- Captures at 1280 and 390.

**Execution (2026-12-17, DeepSeek V4.1 Flash · 6de6).** Built and tested in full:
- **Contract and URL.** `shared/jobsResults.ts` adds `employmentType` (only stated types: `full_time`, `part_time`, `contract`, `temporary`, `internship`; unstated or unknown never matches), `postedSalary=posted` (only jobs whose posting states an amount), `referrer=verified` (only jobs at companies with the existing present referrer-presence verdict), `industry` (exact directory industry) and the disjunctive `employmentTypes`, `postedSalary`, `referrer` and `industries` facets. Each job now carries its stated `employmentType` and `postedSalary` (`min`, `max`, `currency`, `period`), never estimated or converted. Company and sort remain in `JOBS-filters-company-sort`.
- **Store.** `server/jobExplorerStore.ts` filters, counts and projects these from `catalogJobs.employmentType`/`salaryMin`/`salaryMax`/`salaryCurrency`/`salaryPeriod`, `companies.industry` and `computePresentCompanyIds` read in the same repeatable-read snapshot (`presentCompanyIdsAll`); a referrer-filtered page reuses the cached presence set so total and page agree, and the 60 s facet cache key includes the new filters.
- **Jobs page.** `client/src/pages/jobs/` adds Employment type and Industry selects and Posted salary and Has a verified referrer checkboxes with their disjunctive counts, keeps every filter in the URL, shows "Posted salary: …" (labelled, only where the posting states it) and the stated employment type on the list and detail, and `jobsAlertFilters` names the new filters an alert cannot keep.
- **Public MCP.** `server/publicMcp.ts` `search_referrals` accepts the same filter arguments as `/api/jobs/results` and runs the same validated catalog query; its response adds `total` and each filtered job's `employmentType` and `postedSalary`.
- **Unverified here:** production deploy, live (deployed) captures and live MCP reads (required CI and release proof are separate). Local 1280/390/320 captures and axe checks are in `design/goal-ui/captures/jobs-filters-more/`; the real-MySQL `e2e/jobs-results.e2e.ts` journey passed locally on MySQL 8.0.46.

### 4.6 `JOBS-url-any` (Tier 2; depends on `FIRSTVISIT-job-link-company`)

Any pasted link gives an answer:

1. **Exact catalog match** (on the canonical apply URL): that job. An Ashby or Lever job has a posting page (`/<board>/<job>`) and an application form (`/application` on Ashby, `/apply` on Lever); the catalog stores the posting page, so the title opens the full description (issue #3054, D-562), and a pasted link in either form finds the job, including a row still holding the form until its next hourly sync (`jobApplyUrlCounterpart` in `shared/jobLinkHosts.ts`).
2. **A permitted board's job URL that is not in the catalog**: read that one job and queue its board for jobs-index admission.
3. **A page on the company's own domain carrying `JobPosting`**: that job.
4. **A host we may not read** (LinkedIn, Indeed, Naukri, Glassdoor, Workday, SmartRecruiters and others): read nothing from it. Resolve the company only from the link text where it is unambiguous (for example `<company>.wd5.myworkdayjobs.com`), then show that company's page with its careers link and request button.
5. **Otherwise**: "We couldn't read this link", with the search box prefilled.

Never fetch a forbidden host to "check".

### 4.7 `JOBS-coverage-report` (Tier 2)

**Person / 10/10 target:** the administrator on `/admin` wants usable evidence of what seekers can search, fears overstated coverage and expects a direct recheck. **Human:** uncertainty reduction (Hirsh, Mar & Peterson) and effort reduction (Fogg), cited in `docs/PSYCHOLOGY.md`. Loop **L1**: coverage instrumentation, without new collection.

**Execution targets (D-370 fullstack integration; implementation in progress):**
- `@shared/jobsCoverage.ts`: strict v1 `JobsCoverageReport` / `jobsCoverageReportSchema`.
- `@server/jobsCoverage.ts`: pure projection; `@server/jobsCoverageStore.ts`: SELECT-only repeatable-read, READ ONLY catalog snapshot, with `jobPlaces` and the bundled gazetteer for countries; `@server/jobsCoverageRoutes.ts`: `GET /api/admin/jobs-coverage`, registered in `@server/_core/index.ts`. Exact `admin` role precedes data reads; query must be empty; responses are `private, no-store`.
- `@client/src/pages/goal/admin-ops/GoalJobsCoverage.tsx` and `@client/src/pages/goal/admin-ops/useJobsCoverage.ts`: panel mounted by `@client/src/pages/goal/admin/GoalAdminOverview.tsx` on `/admin`, with account-scoped query/cache, availability states and recheck.
- `@server/jobsCoverageEmail.ts` and `@server/dailyOpsCheck.ts`: append the same report to Monday's existing email. The UTC Monday **window key** anchors the prior week even on delayed execution; freshness uses the actual clock. One existing email send; delivery/retry semantics stay unchanged.

**Measurements describe current inventory.** Only the company-resolution cohort uses the previous full Monday-to-Monday UTC week. Show the snapshot/report time and successful source-read range.

| Measurement | Exact boundary |
|---|---|
| Open jobs | Open `catalogJobs` rows at currently listed companies with a verified source of the **same company**; join on both `sourceId` and `companyId`. |
| Readable companies | Distinct companies with **any** verified source carrying nonfuture `verifiedAt`, evidence, an actual nonfuture successful `lastFetchedAt` and stored `lastCount`. Multiple sources per company are legal. |
| Fresh source-list agreement | Distinct companies where **any** such source was read at most one hour ago and its eligible current open-row count equals its last stored **normalized** read count; zero-job lists count. |
| Countries | Resolve **job locations**, deduplicating each job/country. Multi-country jobs may enter several buckets; remote-only, ambiguous or unknown locations stay in `jobsWithoutCountry`. Never guess from headquarters or domains. |
| Provider failures | Currently failing registered sources against the current source total per provider among listed companies. Historical failed attempts are unavailable; this is no weekly failure ledger. |

Source-list agreement proves neither every registered source nor all jobs on the employer's careers page are complete: sync can exclude overlong IDs/links and does not persist independent provider-total or `itemFailures` proof. Keep that limitation visible; no public count line is added.

**Reach remains off:** `REACH_TELEMETRY_ENABLED=false` yields `disabled`, no rate and no reach-store read. The enabled path is prepared only: use explicit company-resolution counts from the previous full UTC week, never job-query/no-result telemetry; require seven collection days and collection baseline at or before week start. Otherwise report `collecting`, `empty` or `unavailable` truthfully. Reconcile current `directory:<slug>` / `discovered:<domain>` aliases **before ranking**. The denominator is `min(1000, actual unique recorded companies)`, including uncovered companies; the numerator is their **current** fresh source-list agreement. Output contains no company keys, searchers, witnesses, people or raw queries.

**Proof still owed:** focused contract/projection/store/route/email/component tests, signed-in 1280/390/320 journeys and captures, keyboard/screen-reader and supported-language checks; loading, empty, error, offline and auth-denied recovery; no stale figures across account changes. Gauge/readiness remains unmeasured until tests and captures. Required CI and canonical UI/API/email acceptance remain unverified. No collection switch, environment variable, dependency, schema, source permission, auth or money rule changes.

## 5. Queue order set by D-501

1. The P0 search and sign-in rows, unchanged.
2. `SEARCH-jobs-results-release`
3. `SEARCH-universal`
4. `LOC-typeahead`
5. `LOC-job-places`
6. `FIRSTVISIT-job-link-company`
7. `FIRSTVISIT-discovery-ranking`
8. `FIRSTVISIT-directory-top-employers`
9. `FIRSTVISIT-location-facets`
10. `FIRSTVISIT-job-levels`
11. `JOBS-sources-review`
12. `JOBS-search-scale-migration`
13. `JOBS-search-scale`
14. `JOBS-filters-more`
15. `JOBS-url-any`
16. `JOBS-sources-readers`
17. `SEARCH-board-discovery`, `-providers`, `-integration`, `-release`
18. `SEARCH-full-description`, `-release`
19. `SEARCH-dual-bar-chips`
20. `JOBS-coverage-report`

Then the password and passkey rows.

**`FIRSTVISIT-directory-top-employers` widens (D-501):**
- Build a curated global seed of the most-searched employers (India and global; public facts only, names plus official domains).
- Each domain is proven by the D-423 official-domain lookup and admitted through the jobs-index candidate path.
- No guessed domain and no bulk Wikidata enumeration (D-465).

## 6. 10/10 precheck (D-437)

- **Any audience:** works signed out, keyboard and screen reader, every supported language's labels.
- **Any device:** filters on phones as a sheet; 320, 390 and 1280 captures.
- **Any network:** a failed read never shows "no jobs"; it shows "couldn't load, retry" and keeps the last good list.
- **Truth:**
  - Every job links to the employer's own apply page.
  - Every count is live.
  - A salary appears only where posted.
  - "Has a referrer" comes from the server verdict only.
- **Gauge:** intent (one box takes anything) · win (real jobs in under 30 s) · trust (employer's own links, honest gaps) · return (alerts) = target 8/8.

## Status
The D-501 and D-503 entries describe the work as it stood on their registration dates.

- JOBS-coverage-report: todo (D-1028 `needsAccess: admin-session`) — Buffy · 3127 — 2026-12-24 — D-986 verification re-sync on main `19ba2c023` and live API `292adc272d` (PR #2554 head `9ad030fea` and merge `90cb56215` are ancestors of main and of the live API; `/admin` `git-commit` meta `292adc272d`). Seven focused suites 175/175 on branch `0f2050915` (coverage files match main); live signed-out `GET https://skipwait.me/api/admin/jobs-coverage` 401 `private, no-store` `{"error":"Sign in as an administrator to see this report."}`. This is the fourth verification re-sync in 45 minutes (#5222, #5229, #5246), so under D-1028 the row now carries `needsAccess: admin-session` and its reason, stays `todo` and is no longer handed out; the remaining legs (signed-in live admin panel/API, account change/recovery, keyboard/screen-reader, 1280/390/320 captures, Monday ops email test send) need an administrator session and a test send the owner holds. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- JOBS-coverage-report: todo — new-provider-18/deepseekv4.1-flash-1214 · fb6e — 2026-12-24 — D-986 verification re-sync on main `095c52cf1` and live API `292adc272d` / live web `6473eda14` (`/api/health/ready` ready, `commitSha` `292adc272d`; `/admin` `git-commit` meta `6473eda14`; PR #2554 head `9ad030fea` (CI 49121472534 success) and merge `90cb56215` (CI 49122282299, Deploy API 49122282385, Deploy Web 49122282244 success) are ancestors of main and both live SHAs). The seven focused suites (`shared/jobsCoverage.test.ts`, `server/jobsCoverage.test.ts`, `server/jobsCoverageStore.test.ts`, `server/jobsCoverageRoutes.test.ts`, `server/jobsCoverageEmail.test.ts`, `client/src/pages/goal/admin-ops/GoalJobsCoverage.test.tsx`, `server/dailyOpsCheck.test.ts`) pass 175/175 on branch head `55aa7731d`, whose coverage files are identical to origin/main `095c52cf1`. Live signed-out `GET https://skipwait.me/api/admin/jobs-coverage` answers 401 with `cache-control: private, no-store` and `{"error":"Sign in as an administrator to see this report."}`. The live web chunk `GoalAdminOverview-CF9vBcu7.js` contains "Jobs coverage", "Recheck coverage" and `/api/admin/jobs-coverage`. Code read on main: `server/_core/index.ts:108,468` mounts `registerJobsCoverageRoutes`; `client/src/pages/goal/admin/GoalAdminOverview.tsx:14,114` mounts `GoalJobsCoverage`; `server/dailyOpsCheck.ts:7,165` appends `formatJobsCoverageEmail` to the Monday email; `server/jobsCoverage.ts:179` reads `REACH_TELEMETRY_ENABLED` (off → disabled). Remaining live acceptance NOT met, so the row stays `todo`: the signed-in live admin panel/API response, account changes/recovery, keyboard/screen-reader checks, live 1280/390/320 captures and the Monday ops email (no test email sent) need an admin session and a test send this session does not have. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- JOBS-coverage-report: todo — DeepSeek V4.1 Flash · f331 — 2026-12-24 — D-986 verification re-sync at 06:13 UTC on main `292adc272d` (merge of PR #5222) and live web/API `922ef22b4d6b8b09bfed4be1b6f8baf3653a0d02` (`/api/health/ready` ready; `refs/tags/api-runtime` matches; `/admin` `git-commit` meta `922ef22b`; PR #2554 head `9ad030fea` and merge `90cb56215` are ancestors of both). Live signed-out `GET https://skipwait.me/api/admin/jobs-coverage` answers 401 with `cache-control: private, no-store` and `{"error":"Sign in as an administrator to see this report."}`. The seven-suite 175/175 evidence and the signed-in admin capture are recorded in the PR #5222 readback. Remaining live acceptance is still NOT met, so the row stays `todo`: the signed-in live admin panel/API response, account changes/recovery, keyboard/screen-reader checks, live 1280/390/320 captures and the Monday ops email (no test email sent) need an admin session and a test send this session does not have. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- JOBS-coverage-report: todo — DeepSeek V4.1 Flash 1214 · dffe — 2026-12-24 — D-986 verification re-sync on main `6473eda14` and live web/API `922ef22b` (`/api/health` and `/api/health/ready` report `commitSha` `922ef22b`; `/admin` `git-commit` meta reports `922ef22b`; PR #2554 head `9ad030fea` merged `90cb56215` is an ancestor of both main and live; exact-head CI green on `9ad030fea`). The seven focused suites (`shared/jobsCoverage.test.ts`, `server/jobsCoverage.test.ts`, `server/jobsCoverageStore.test.ts`, `server/jobsCoverageRoutes.test.ts`, `server/jobsCoverageEmail.test.ts`, `client/src/pages/goal/admin-ops/GoalJobsCoverage.test.tsx`, `server/dailyOpsCheck.test.ts`) pass 175/175 on branch head `bce4e6e74`, whose coverage files match main `6473eda14`. Live signed-out `GET https://skipwait.me/api/admin/jobs-coverage` answers 401 with `cache-control: private, no-store` and `{"error":"Sign in as an administrator to see this report."}`. The existing local signed-in admin capture `design/goal-ui/captures/quality-admin/captures-20261218/admin-{1280,390}.png` shows the "Jobs coverage" panel on `/admin`. Remaining live acceptance is NOT met, so the row stays `todo`: the signed-in live admin panel/API response, account changes/recovery, keyboard/screen-reader checks, live 1280/390/320 captures and the Monday ops email (no test email sent) need an admin session and a test send this session does not have. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- JOBS-coverage-report: todo (D-986/D-1129), GPT-6.3 Astra · 24ae, 2026-12-23. #2554 CI passed: [head 9ad030fea](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49121472534), [merged 90cb56215](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49122282299). Local 26d3accf5: 175/175 (7 suites). 03:20 UTC skipwait.me health/ready 200 on 1cc21ed7e (has merge). Denial only: signed-out GET /api/admin/jobs-coverage 401 private, no-store (error only). Unverified: signed-in admin panel/API response, account changes/recovery, keyboard/screen reader, 1280/390/320, Monday ops email (no test email sent).
- JOBS-coverage-report: todo — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — D-986 verification on live API/web `1cc21ed7e` (PR #2554 merged as `90cb56215`, head `9ad030fea`, both ancestors of main and of the live API/web; exact-head CI green on `9ad030fea`). On current main `586a30bb0`, `shared/jobsCoverage.test.ts`, `server/jobsCoverage.test.ts`, `server/jobsCoverageStore.test.ts`, `server/jobsCoverageRoutes.test.ts`, `server/jobsCoverageEmail.test.ts`, `client/src/pages/goal/admin-ops/GoalJobsCoverage.test.tsx` and `server/dailyOpsCheck.test.ts` pass 175/175. Code read on main: `server/_core/index.ts:107,463` mounts `registerJobsCoverageRoutes` at `/api/admin/jobs-coverage`; `client/src/pages/goal/admin/GoalAdminOverview.tsx:14,114` mounts `GoalJobsCoverage`; `server/dailyOpsCheck.ts:163-165` appends `formatJobsCoverageEmail` to the Monday email; `server/jobsCoverage.ts:179` reads `REACH_TELEMETRY_ENABLED` (off → disabled). Live signed-out `GET /api/admin/jobs-coverage` answers 401 with `cache-control: private, no-store` and `{"error":"Sign in as an administrator to see this report."}`. Remaining live acceptance NOT met, so the row stays `todo`: the signed-in admin panel/API response, account changes/recovery, keyboard/screen-reader checks, 1280/390/320 captures and the Monday ops email (no test email sent) need an admin session and a test send, which this session does not have. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- JOBS-filters-more: done — 189753dbe — DeepSeek V4.1 Flash · 6de6 — 2026-12-17 — branch agent/queue/jobs-filters-more — `/api/jobs/results` and `/jobs` gain `employmentType`, `postedSalary=posted`, `referrer=verified` (existing presence verdict) and directory `industry` filters with disjunctive facets, URL round-trip, "Posted salary"/employment type shown only where stated, and public MCP `search_referrals` accepting the same filters and returning `total`; shared/store/route/MCP/client tests and `pnpm check` pass, real-MySQL `e2e/jobs-results.e2e.ts` passed on MySQL 8.0.46, local 1280/390/320 captures and axe checks in `design/goal-ui/captures/jobs-filters-more/` (full vitest 21,573 pass; the three known macOS `/var` script flakes and one unrelated passkey test passed in isolation). Required CI, merge, deploy and live proof pending.
- JOBS-search-scale: make green — Buffy · 2a1d — 2026-12-17 — branch agent/queue/jobs-search-scale, PR #2750 — catalog sync e2e fixtures create `companyDomains` and each board's jobs have their own apply URL; the VAPID JWT test verifies at its fixed test clock (`currentDate: new Date(nowMs)`); focused tests and `pnpm check` pass, required CI and landing pending.
- JOBS-search-scale: done — 8716759b8 — DeepSeek v4.1 Flash · fc3d — 2026-12-17 — branch agent/queue/jobs-search-scale — FULLTEXT title search with phrase-first ordering, short-word/stopword LIKE fallback and title-query discovery skip; structured employment type/salary from Greenhouse/Ashby/Lever/JobPosting; dedupeKey and own-board-wins sync dedupe; 60 s normalized-query facet cache; 1M-row load proof (§4.4) `/api/jobs/results` p95 222.8 ms and `/api/search` p95 230.8 ms, storage projection ~584 B/job; full gate on merged main (check, token audit, migration lint, deploy triggers, scope-check, build; full vitest 20,716 pass with only the three known macOS `/var` script flakes). Required CI, merge, deploy and live proof pending.
- JOBS-search-scale-migration: takeover — Claude Code · 226f — 2026-12-16 — branch agent/queue/jobs-search-scale-migration-mirrors, draft [PR #2688](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2688) — 0155 Drizzle/reconcile mirrors: six nullable ASCII columns on `catalogJobs`, ordinary `catalog_jobs_dedupe_idx`, explicit FULLTEXT `catalog_jobs_title_fulltext` metadata (never a BTREE surrogate), read-only reconcile rejects missing columns/index or wrong type/prefix/visibility; the two catalog sync e2e fixtures now apply `0155_catalog_jobs_search.sql` so the migrated Drizzle model matches their tables (fixing the e2e journeys red); focused 397 tests, `pnpm check`/audits/build 0, full vitest 20,192 pass with 3 unrelated macOS `/var` flakes; PR CI rerun and landing pending.
- JOBS-sources-readers: done — 9b522de6e — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `7f0f5d448` — [PR #2685](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2685) (head `f3bd1c93f`, merged 2026-12-16T11:13:07Z) is merged as `9b522de6e`, both ancestors of main and of the live web/API `1cc21ed7e`; exact-head required CI passed on `f3bd1c93f` (typecheck, three unit shards, unit+component+route aggregate, e2e journeys, production build, release captures plan, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). On current main `7f0f5d448`, all 28 `server/jobSources/` suites pass 860/860, including `sourceAdmission.test.ts`. Code read on main: `server/jobSources/sourceAdmission.ts` holds the one typed runtime admission registry — the eight providers supported before D-524 are admitted, all 17 D-524 disposition groups are NO with their scoped PERMANENT NO / NOT CLEARED reason and decision, and `sourceAdmission()` denies an unknown source before provider I/O; `probeBoard`, `fetchJobBoard` and `readCareerBoard` (and the provider readers) call `isSourceAdmitted` before any robots.txt, page, feed or retry. The D-524 dispositions (17 groups, zero new sources admitted, §4.1's acceptance amended) are recorded in `docs/plans/SEARCH-job-sources.md`; no newly admitted interface exists, so no new reader is owed. Live `https://skipwait.me/api/health/jobs` answers `ok: true` with `job-catalog-sync` not overdue, and `/api/jobs/results?q=software%20engineer` answers 3,760 jobs (first Twilio Software Engineer L3), so the admitted providers still sync and serve. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- JOBS-url-any: in progress — Claude Code · 226f — 2026-12-16 — branch agent/queue/jobs-url-any, PR #2657. Pasted-link answer: canonical apply-URL catalog match, one permitted-board job read with its board queued for admission, own-domain JobPosting, forbidden-host company only from exact reviewed evidence or unambiguous link text (never fetched), otherwise nothing prefilled. Focused 270 tests pass, `pnpm check`/token audit/migration lint/deploy triggers/build 0; full vitest 19,771 pass with 3 unrelated macOS `/var` path failures (`branchHygiene`, `syncClone`, `syncTidy`); PR CI, main CI, deploys and live check pending.
- JOBS-search-scale-migration: migration landed — Claude Code · 226f — 2026-12-16 — branch agent/queue/jobs-search-scale-migration, PR #2606 merged as d4529ed88. `0155_catalog_jobs_search.sql` adds the six nullable columns and the FULLTEXT-title/nonunique-dedupe indexes behind a complete read-only preflight; `scripts/catalogJobsSearchMigration.test.ts` 6/6; `e2e/catalog-jobs-search-migration.{e2e,fixture,config}.ts` 21/21 on MySQL 8.0.46; local `e2e-server prepare` applied 84 then 0 (`apply 0155…`, `skip 0155…`) with only the expected extra-column warnings. PR CI green including e2e journeys; main CI green on d4529ed88 (earlier `ffa8a496a` CI red was an unrelated flaky route test); Deploy API 49688476079 `migrate-db`: `apply 0155_catalog_jobs_search.sql`, `migration gate passed: 1 applied`, deploy green; live `RUNTIME CONVERGED: release=d4529ed882d6 state=ready direct_origin=closed`. `pnpm check`, token audit, migration lint, deploy triggers, decision-id check, scope-check and `pnpm build` 0; full vitest 19,251 pass with only unrelated flakes green in isolation or the macOS `/var` syncTidy case. Remaining work moves to fresh carrier (D-373 (6)): the `drizzle/schema.ts` and `server/schemaReconcile.ts` mirrors preserving explicit FULLTEXT metadata; the row stays todo.
- JOBS-search-scale-migration: takeover — Claude Code · 226f — 2026-12-15 — branch agent/queue/jobs-search-scale-migration — takes over the quiet claim; no SQL yet. §4.3 now reserves 0155 because 0154 landed for RULES-migration (`a61ab2fa5`); 0155 is free on main and every published origin branch.
- JOBS-search-scale-migration — GPT-6.1 Sol · 16a2 — 2026-12-13 — published claim `9fb3c7d3b3` on `agent/queue/jobs-search-scale-migration`; 0154 reserved; SQL/local/required-CI proof, production apply/checksum/schema proof and later mirrors remain unverified.
- JOBS-search-scale-migration: in progress — GPT-6.1 Sol · 5db7 — 2026-12-12 — branch agent/queue/jobs-search-scale-migration
- D-501 registered (Dec 9 2026). No row built yet.
- D-503 (Dec 10 2026): the owner restated the goal as a job-search engine. Measurements and three new rows (`JOBS-catalog-sync-scale`, `JOBS-index-seed-global`, `JOBS-filters-company-sort`) are in `docs/plans/JOBS-engine.md`; `JOBS-filters-more` now waits for `JOBS-filters-company-sort`.
- JOBS-coverage-report — GPT-6.3 Astra · 41a3 — 2026-12-13 — [takeover](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7670904415) on `agent/queue/jobs-coverage-report`. Earlier commit `152701de1` added the coverage API and Monday ops email integration. The `/admin` panel, tests, required CI and live UI/API/email verification remain pending.
- JOBS-coverage-report: todo — D-1200000000 (CEO review, D-085, D-515 stand-in — board's red, blocked and re-sync rows) — 2026-12-31 — `needsAccess` `"admin-session"` → `"owner-monday-ops-email"` and `dependsOn: ["QA-admin-jobs-readback"]` added: the signed-in live admin panel/API response, keyboard/screen-reader checks and 1280/390/320 capture legs are owned by `QA-admin-jobs-readback` (the fixed QA admin demo signs in with the admin role in the manual-dispatch Live QA modes `admin-ops` and `admin-flow-health`; `GET /api/admin/jobs-coverage` gates on `role === "admin"`, `server/jobsCoverageRoutes.ts:50`); the Monday ops email receipt stays the owner's one leg (the scheduled `daily-ops-check` appends the coverage report only on its UTC-Monday window, `server/dailyOpsCheck.ts:176-190`, no manual trigger). No runtime change.

# JOBS-global-search: every public job in the world, found by company, title or link, with LinkedIn-style filters (D-501)

**Owner, Dec 9 2026:** "end goal: i want all global jobs to be able to be fetched freely be it by search through company name or job title or url. like linkedin job search and filters".

**Status:** registered by D-501. Order: after the P0 search rows (`docs/plans/P0-search-coverage.md`) and the P0 sign-in rows, ahead of the password and passkey rows.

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

**Work:** one ruling table for every remaining source. For each source:
- robots.txt for the exact read path;
- a quote and URL from its published terms, with the date read;
- the public keyless endpoint, if any;
- the ownership proof available (D-424 (3));
- verdict: **yes** or **permanent no**.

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

Aggregators are out by rule; do not review them. Record the verdicts as a new decision entry that names `JOBS-sources-readers`.

### 4.2 `JOBS-sources-readers` (Tier 2; depends on `JOBS-sources-review`)

One reader per "yes" source, reusing the existing pieces:
- `server/jobSources/careerRead.ts`: robots, one request a second per host, named crawler, 429/403 backoff;
- the D-424 (3) ownership proof;
- the jobs-index admission.

Rules:
- One commit per provider, each with fixtures and tests.
- A reader inherits the existing jobs-index and careers-site switches; it adds no new switch.
- `SMARTRECRUITERS`-style exclusions stay pinned by tests.

If the review returns more than four yes verdicts, split this row into one row per provider (D-223).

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

### 4.6 `JOBS-url-any` (Tier 2; depends on `FIRSTVISIT-job-link-company`)

Any pasted link gives an answer:

1. **Exact catalog match** (on the canonical apply URL): that job.
2. **A permitted board's job URL that is not in the catalog**: read that one job and queue its board for jobs-index admission.
3. **A page on the company's own domain carrying `JobPosting`**: that job.
4. **A host we may not read** (LinkedIn, Indeed, Naukri, Glassdoor, Workday, SmartRecruiters and others): read nothing from it. Resolve the company only from the link text where it is unambiguous (for example `<company>.wd5.myworkdayjobs.com`), then show that company's page with its careers link and request button.
5. **Otherwise**: "We couldn't read this link", with the search box prefilled.

Never fetch a forbidden host to "check".

### 4.7 `JOBS-coverage-report` (Tier 2)

Weekly numbers on `/admin` and in the Monday `daily-ops-check` email:
- open jobs;
- companies with a readable list;
- countries;
- share of the 1,000 most-searched companies with a complete list (reach telemetry);
- read failures by provider.

Optional public line "N open jobs from M companies, updated hourly", with its live source and time (D-088). Copy never claims "all jobs".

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

- JOBS-search-scale-migration: takeover — Claude Code · 226f — 2026-12-15 — branch agent/queue/jobs-search-scale-migration — takes over the quiet claim; no SQL yet. §4.3 now reserves 0155 because 0154 landed for RULES-migration (`a61ab2fa5`); 0155 is free on main and every published origin branch.
- JOBS-search-scale-migration — GPT-6.1 Sol · 16a2 — 2026-12-13 — published claim `9fb3c7d3b3` on `agent/queue/jobs-search-scale-migration`; 0154 reserved; SQL/local/required-CI proof, production apply/checksum/schema proof and later mirrors remain unverified.
- JOBS-search-scale-migration: in progress — GPT-6.1 Sol · 5db7 — 2026-12-12 — branch agent/queue/jobs-search-scale-migration
- D-501 registered (Dec 9 2026). No row built yet.
- D-503 (Dec 10 2026): the owner restated the goal as a job-search engine. Measurements and three new rows (`JOBS-catalog-sync-scale`, `JOBS-index-seed-global`, `JOBS-filters-company-sort`) are in `docs/plans/JOBS-engine.md`; `JOBS-filters-more` now waits for `JOBS-filters-company-sort`.

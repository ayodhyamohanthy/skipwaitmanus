# JOBS-global-search: every public job in the world, found by company, title or link, with LinkedIn-style filters (D-501)

**Owner, Dec 9 2026:** "end goal: i want all global jobs to be able to be fetched freely be it by search through company name or job title or url. like linkedin job search and filters".

**Status:** registered by D-501. Order: after the P0 search rows (`docs/plans/P0-search-coverage.md`) and the P0 sign-in rows, ahead of the password and passkey rows.
- JOBS-sources-review: research checkpoint — GPT-6.1 Sol · 7f9c — 2026-12-11 — [draft #2513](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2513) records [17-source permission evidence](SEARCH-job-sources.md#remaining-source-permission-evidence--2026-12-11); focused checks passed (5 tests, registry/scope); §4.1 acceptance OPEN pending governing terms, binary decision and required CI; no new source or reader approved.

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

**Research checkpoint — 2026-12-11; §4.1 acceptance OPEN.** The [17-category permission evidence table](SEARCH-job-sources.md#remaining-source-permission-evidence--2026-12-11) records dated source excerpts, exact-path robots/access observations and source-specific gaps; it does not satisfy the original **yes / permanent no** requirement above. Read receipt: `GPT-6.1 Sol · 7f9c`, main `82f16f0f82`, D-452/D-469/D-501/D-503/D-509/D-513, with `7544ac29e` as the earlier supported-source baseline; [coordination start](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7617534391). Missing governing tenant terms and the [binary-acceptance question](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7617883738) remain pending, with no answer claimed. No new decision or source approval is supplied; no new reader may start from this evidence-only checkpoint, even if its documentation carrier merges. The `JOBS-sources-readers` dependency is unchanged; the new decision entry, reader `syncedTo`, required CI and any live proof remain pending.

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

- JOBS-url-any: in progress — Claude Code · 226f — 2026-12-16 — branch agent/queue/jobs-url-any, PR #2657. Pasted-link answer: canonical apply-URL catalog match, one permitted-board job read with its board queued for admission, own-domain JobPosting, forbidden-host company only from exact reviewed evidence or unambiguous link text (never fetched), otherwise nothing prefilled. Focused 270 tests pass, `pnpm check`/token audit/migration lint/deploy triggers/build 0; full vitest 19,771 pass with 3 unrelated macOS `/var` path failures (`branchHygiene`, `syncClone`, `syncTidy`); PR CI, main CI, deploys and live check pending.
- JOBS-search-scale-migration: migration landed — Claude Code · 226f — 2026-12-16 — branch agent/queue/jobs-search-scale-migration, PR #2606 merged as d4529ed88. `0155_catalog_jobs_search.sql` adds the six nullable columns and the FULLTEXT-title/nonunique-dedupe indexes behind a complete read-only preflight; `scripts/catalogJobsSearchMigration.test.ts` 6/6; `e2e/catalog-jobs-search-migration.{e2e,fixture,config}.ts` 21/21 on MySQL 8.0.46; local `e2e-server prepare` applied 84 then 0 (`apply 0155…`, `skip 0155…`) with only the expected extra-column warnings. PR CI green including e2e journeys; main CI green on d4529ed88 (earlier `ffa8a496a` CI red was an unrelated flaky route test); Deploy API 49688476079 `migrate-db`: `apply 0155_catalog_jobs_search.sql`, `migration gate passed: 1 applied`, deploy green; live `RUNTIME CONVERGED: release=d4529ed882d6 state=ready direct_origin=closed`. `pnpm check`, token audit, migration lint, deploy triggers, decision-id check, scope-check and `pnpm build` 0; full vitest 19,251 pass with only unrelated flakes green in isolation or the macOS `/var` syncTidy case. Remaining work moves to fresh carrier (D-373 (6)): the `drizzle/schema.ts` and `server/schemaReconcile.ts` mirrors preserving explicit FULLTEXT metadata; the row stays todo.
- JOBS-search-scale-migration: takeover — Claude Code · 226f — 2026-12-15 — branch agent/queue/jobs-search-scale-migration — takes over the quiet claim; no SQL yet. §4.3 now reserves 0155 because 0154 landed for RULES-migration (`a61ab2fa5`); 0155 is free on main and every published origin branch.
- JOBS-search-scale-migration — GPT-6.1 Sol · 16a2 — 2026-12-13 — published claim `9fb3c7d3b3` on `agent/queue/jobs-search-scale-migration`; 0154 reserved; SQL/local/required-CI proof, production apply/checksum/schema proof and later mirrors remain unverified.
- JOBS-search-scale-migration: in progress — GPT-6.1 Sol · 5db7 — 2026-12-12 — branch agent/queue/jobs-search-scale-migration
- D-501 registered (Dec 9 2026). No row built yet.
- D-503 (Dec 10 2026): the owner restated the goal as a job-search engine. Measurements and three new rows (`JOBS-catalog-sync-scale`, `JOBS-index-seed-global`, `JOBS-filters-company-sort`) are in `docs/plans/JOBS-engine.md`; `JOBS-filters-more` now waits for `JOBS-filters-company-sort`.
- JOBS-coverage-report — GPT-6.3 Astra · 41a3 — 2026-12-13 — [takeover](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7670904415) on `agent/queue/jobs-coverage-report`. Earlier commit `152701de1` added the coverage API and Monday ops email integration. The `/admin` panel, tests, required CI and live UI/API/email verification remain pending.

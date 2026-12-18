# JOBS-engine: a global job-search engine, not a company directory (D-503)

**Owner, Dec 10 2026:** "Skipwait should be a global job-search engine—not just a company directory. The target experience is: Company name: find the employer and its available jobs. Job title: search across employers worldwide. Job URL: show the matching posting when readable; otherwise provide an honest company/careers-page fallback. LinkedIn-style filters: location, remote/hybrid/onsite, company, experience, employment type, date posted, posted salary, and relevance/newest. if they are restrictions figure out a way to get all global jobs their career page and our should match".

This packet holds the rows D-503 adds. `docs/plans/JOBS-global-search.md` (D-501) keeps the rest of the program and its order.

## 1. Measured on the live site (Dec 9 2026, about 23:00 UTC, API `d3e32cb18`)

| Experience | Measured | Gap |
|---|---|---|
| Job title, worldwide | The catalog holds 3,156 open jobs from 12 companies. "nurse" 0 jobs, "software engineer bangalore" 0, "java developer" 1, "accountant" 5, "software engineer london" 1 | The catalog is the product, and it is small and one-country |
| Company name | 39 directory companies. Airbnb, Figma, Notion, Razorpay, Revolut, Spotify, Canva and Shopify are found only through the live worldwide lookup and show 0 catalog jobs in search | A company's jobs reach title search only once its board is in the catalog (`SEARCH-jobs-index-release`, off) |
| Job link | `jobs.ashbyhq.com/openai` and `jobs.lever.co/palantir` answer `unreachable` with no company. A Greenhouse job link names Stripe but shows no posting. A Workday or LinkedIn link answers `unreachable` with no fallback | `FIRSTVISIT-job-link-company`, `JOBS-url-any` |
| Filters | `/api/jobs/results` has date posted, location, work mode, level and job function. No company, employment type, posted salary or sort | `JOBS-filters-company-sort` (below), then `JOBS-search-scale-migration`, `JOBS-filters-more` |
| Careers page and ours match | The 23:00 UTC hourly refresh re-read 3 of 20 boards (Stripe, OpenAI, Coinbase) in its two-minute budget. The other 17 kept their 22:00 copy until a visitor opened them. Every "Posted" date on a Greenhouse job is its last edit, not its first posting | `JOBS-catalog-sync-scale` (below) |
| Speed | `/api/jobs/results` answers in about 1.0 s on 3,156 jobs (seven statements, one after another). The first location search after a deploy took 13.5 s | `JOBS-search-scale`; the cold location read is noted for `P0-search-500` |

Why the refresh is at capacity with 20 boards: `upsertJobs` and `closeMissing` (`server/jobSources/catalogSyncStore.ts`) send one statement per job, and the run reads boards one after another. A changed 1,900-job board costs about 1,900 round trips. Adding boards before this is fixed would make every list staler, which is the opposite of the owner's "should match".

## 2. What D-503 rules

1. **Jobs first.** Search answers with jobs; the directory is one kind of result. Title search across employers is the main path, so the catalog's size, freshness and speed are the product.
2. **A restriction is a routing problem, never a wall to climb.** D-452 (4) stands: no rotating addresses, no disguised browsers, no CAPTCHA solving, no read where robots.txt refuses our named crawler. "Figure out a way" means: for every employer behind a system we may not read, use the route that employer publishes for search engines and career sites, in this order:
   - the applicant-tracking system's public feed made for career sites, where robots and terms allow it;
   - the employer's own careers pages and their schema.org `JobPosting` data, including the sitemaps its robots.txt lists, read at a polite rate;
   - official public-sector employer feeds;
   - the employer adding its own feed when it claims its company page (D-107).
   Where none of these exists yet, the company still appears with its careers link and the request button (D-363, D-496). `JOBS-sources-review` records the verdict per system with this order in mind.
3. **Open question kept for the owner (legal reading, not acted on):** Workday career sites. Evidence in `docs/plans/SEARCH-real-data-evidence-dec9.md` section 7: tenant robots.txt files allow every crawler on the public career site and list job sitemaps; each job page carries `JobPosting` data; Workday's site terms forbid scraping "our Sites" without saying whether an employer's career site is one; and Workday answers HTTP 429 after about 8 requests in 15 minutes. D-469 stays in force until the owner says yes or no.
4. **A company's list matches its careers page.** For every company with a readable source:
   - every job the board returns is listed, with no silent cap;
   - a job the board no longer returns leaves our list on the next read;
   - every proven board is re-read at least hourly (D-452 (8)), and the page says when it was read;
   - the date shown as "Posted" is the date the employer first published the job, when the source gives it;
   - each source row keeps the count of the last complete read, so a drift between that count and our open rows is a defect a check can see.
5. **Order.** `JOBS-catalog-sync-scale` goes directly before `SEARCH-jobs-index-release`, because the index must not outgrow the refresh. `JOBS-index-seed-global` and `JOBS-filters-company-sort` follow the release. `FIRSTVISIT-job-link-company` and `JOBS-url-any` move up behind them.

## 3. Rows

### 3.1 `JOBS-catalog-sync-scale` (Tier 2)

**Owns:**
- `server/jobSources/sync.ts`, `server/jobSources/sync.test.ts`, `server/jobSources/syncAtomic.test.ts`
- `server/jobSources/catalogSyncStore.ts`, `server/jobSources/catalogSyncStore.test.ts`
- `server/jobSources/greenhouse.ts`, `server/jobSources/greenhouse.test.ts`
- `e2e/catalog-sync-scale.e2e.ts`
- this packet

Steps:
- **Write only what changed, in bulk.** One read of the source's stored rows, then multi-row inserts for new and changed jobs, one statement that closes the jobs the board no longer returns, and one that stamps the rest as seen. The publication stays one transaction, with the same lock and snapshot check as today.
- **An unchanged board costs one statement.** A `304` updates the source row only.
- **Boards on different hosts are read at the same time; one host is never asked twice at once.** Lever's one-second crawl delay is kept. A `429` or `403` ends that host's reads for the run.
- **Honest dates.** A Greenhouse job's "Posted" date is `first_published`, falling back to `updated_at`.
- **A failed read keeps the last good list.** Search hides the jobs of a source marked failing, and a failing source is retried after 20 hours. So a read that fails for a passing reason (network, timeout, 5xx, a damaged body) writes nothing while the last good read is less than a day old; the board is read again the next hour. A board that answers that it is gone (404, 410) is marked failing at once. A 429 or 403 is the host's answer to us and never marks a board.
- No schema change, no new switch, no new source.

Proof:
- Local MySQL, the live catalog's boards read from the real providers: the same final rows as today's code, with the statement count and the wall time of both, before and after.
- A changed board of 1,000 jobs with 10 edits, 5 new and 5 gone writes 15 rows and closes 5; a replayed publication writes nothing.
- A run over 300 synthetic sources (fixtures, no network) finishes inside the budget.

### 3.2 `JOBS-index-seed-global` (Tier 2; depends on `SEARCH-jobs-index-release` for landing order only)

**Owns:**
- new `server/jobsIndexSeed.ts` and `server/jobsIndexSeed.test.ts`
- `server/jobsIndexSweep.ts` (the import of the seed only)
- this packet

Steps:
- A curated worldwide list of employers: company name and official domain, public facts only (D-501 (4)). No guessed domain and no bulk Wikidata enumeration (D-465).
- Before it lands, every entry is checked from the sandbox with the repo's own D-424 (3) proof (`createBoardProof`) against the real public boards, with our crawler name and per-host pacing. Entries whose board proves itself go first, so the index's hourly checks are not spent on companies with no readable board.
- The seed stays the last-priority origin: companies people search for still go first.
- This row carries the seed part of `FIRSTVISIT-directory-top-employers` (D-501); that row keeps its directory check.

Proof: the check's totals (entries, proven boards by provider, open jobs on those boards, countries) recorded here; unit tests pin the list's shape (unique domains, valid names, no reserved or guessed domain).

### 3.3 `JOBS-filters-company-sort` (Tier 2)

**Owns:**
- `shared/jobsResults.ts`, `shared/jobsResults.test.ts`
- `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.ts`
- `client/src/pages/jobs/`
- this packet

Steps (the part of `JOBS-filters-more` that needs no new column):
- **Company** filter on `/api/jobs/results` and `/jobs`: multi-select, with live counts like the other facets.
- **Sort**: most relevant or newest. Newest is today's order. Most relevant uses the title ranking search already has.
- Both live in the URL query, like every other filter.
- `JOBS-filters-more` keeps employment type, posted salary, verified referrer and industry, and waits for this row.

Proof: unit and store tests; `e2e/jobs-results.e2e.ts` on local MySQL; captures at 1280 and 390.

### 3.4 `P0-catalog-sync-overdue` (Tier 2, release fix)

**Observed (Dec 10 2026, 18:06 UTC).** `https://skipwait.me/api/health/jobs` answers `ok: false` with only `job-catalog-sync` overdue, which means no successful run in three hourly windows. The API has served `95105159c` (PR #2435, `JOBS-catalog-sync-scale`) since 16:37 UTC, so the 17:00 and 18:00 ticks ran the new code and still did not succeed. The live release (web `893127bf`) is red on light 6 ("Watched"), and `node scripts/next-task.mjs --auto-land` lands nothing but a registered release fix. About ten green pull requests are waiting.

**Who and what.** A seeker searching a company or a title gets the job list as it stood about three hours ago, and a closed job may still show. Every builder's finished work is held from landing.

**Likely cause (read from the code, Dec 10 18:20 UTC; confirm in step 1).** `server/jobSources/sync.ts` counts every unhealthy board in `failed`: a read that throws (`fail()`), a 429/403 answer (`failed += 1`), and a publication that is not ok (`if (!outcome.ok) failed += 1`). `server/scheduledJobRunner.ts:77` turns any `failed > 0` into a failed run. Since the jobs-index release (Dec 10) admits boards daily, the hourly refresh reads hundreds of boards, so one bad board in any run is near certain and the job never records a success. Each board's own failure is already kept on its source row (marked failing, hidden after 20 hours), so the run should fail only when the run itself breaks: the store throws, nothing could be read, or every lane was refused. Report per-board failures as a count in the run's output and in Sentry, never as the job's verdict. A test: 50 boards, one 404 and one 429, gives a succeeded run with both counted. A store that throws on `loadSources` still gives a failed run.

**Light 3 at the same time.** The released web commit `893127bf` (PR #2452, BUG-2328) still has its heartbeat branch `agent/heartbeat/2328-live-qa-a11y-public-1280px-label-content-name-mismatch-serious-sw-identity-sw-mo` (last push Dec 7). The task is landed, so deleting it is D-205 hygiene and clears "Landed cleanly". A cloud session's proxy refuses branch deletion, so a session with push rights does it.

**Steps.**
1. Read the facts before changing code. Get `/api/admin/jobs` (admin session; the `OPS-live-qa-runner` workflow or the admin capture path) for `job-catalog-sync`: the last run's window, status, attempt, error, processed and failed counts. Also check Sentry for `job-catalog-sync` events since 16:37 UTC. Record them here.
2. Reproduce the failure as a failing test: the run throwing, a lease outliving its window, a run that ends `failed` because one board failed, or a run past the two-minute budget. Fix the cause in `server/jobSources/` or the runner, not by changing the overdue rule or the window.
3. A run that reads some boards and leaves the rest for the next hour counts as succeeded (packet §3.1). One failing board marks only that source failing, never the whole job.
4. Proof: focused tests red then green, then `/api/health/jobs` `ok: true` live after the deploy, with the admin job row showing a succeeded run. Then rerun `--auto-land`.

**Never.** Weaken `isJobOverdue`, widen the window, skip or quarantine a test, or switch the catalog off to turn the light green. Never read a refused provider (D-452 (4)).

### 3.5 `P0-catalog-field-clamp` (Tier 2)

**Why.** `P0-catalog-sync-overdue` (#2478) keeps one bad board from failing the hourly run, but the board itself still fails. The Databricks Greenhouse board (818 jobs) carries three postings whose location names are 349, 415 and 381 characters, longer than `catalogJobs.rawLocation` VARCHAR(300), so MySQL refuses the publication (ER_DATA_TOO_LONG) every hour and search hides the board as failing after its day of grace. Any other board can hit the same limit on `title` (300) or `department` (200).

**Steps.**
1. Failing test first: a Greenhouse, an Ashby and a Lever fixture each with a 400-character location, a 350-character title and a 250-character department; the real-MySQL catalog sync journey (`e2e/job-catalog-sync.e2e.ts`) publishes them and must fail today.
2. Fit each provider text field to its column at the one place provider rows become catalog rows (shared by the three adapters, not three copies): cut by code point, never inside a surrogate pair, at the last word boundary that fits, ending with "…". Read the lengths from one constant next to `drizzle/schema.ts` so a column change moves the limit with it.
3. Location parsing (`locations`, `workMode`) still reads the full provider text before the cut, so filters keep every place.
4. `externalId` (190) and `applyUrl` (2048) are identity and links: never cut them. A posting whose id or link is over its column is skipped and counted as a per-board item failure, and the rest of the board publishes.
5. Proof: tests red then green; after the deploy, the Databricks source row reads `verified` with a fresh `lastSyncedAt`, and its jobs show on `/explore/databricks`.

**Never.** Widen or migrate a column for this, drop a whole board, or hide the cut text from the posting's own page (the full description comes from the provider, D-465).

### 3.6 `JOBS-index-seed-boards` (Tier 2; D-570)

**Owns:**
- `server/jobsIndexSeed.ts`, `server/jobsIndexSeed.test.ts`
- new `server/jobsIndexSeedBoards.ts` and `server/jobsIndexSeedBoards.test.ts`
- `server/jobsIndex.ts` and `server/jobsIndex.test.ts` (trying a recorded board first)
- this packet

Steps:
- A seed entry may carry the board found on the company's own site: `board: { provider, token }` for Greenhouse, Ashby or Lever. `createBoardProof` tries that board first, then its usual guesses; `boardProof` (D-424 (3)) still decides, unchanged.
- Add the D-570 companies whose board proved itself with open jobs, most open jobs first, after the current 411. Public facts only: name, official domain, ISO country, board. No company whose board did not prove itself, no empty board, no unread system.
- Before landing, re-run the proof over every new entry with the sweep's own polite reader (robots.txt, our crawler name, per-host pacing) and record the totals here.

Proof: the re-run's totals (entries, proven boards by provider, open jobs, countries); unit tests pin unique domains, valid boards and that a recorded board which fails `boardProof` is never admitted.

### 3.7 `JOBS-index-seed-boards-2` (Tier 2; D-570 (5))

The second batch of D-570 boards, from the rest of the owner's Firecrawl credits (both accounts used up on Dec 18 2026). Same owns, rules and proof as §3.6: append the newly proven employers with open jobs to `server/jobsIndexSeedBoards.ts`, most open jobs first, after the first batch; public facts only; re-run the proof with the sweep's polite reader before landing and record the totals here. Board links found only by web search count only after they pass `boardProof` like every other entry.

### 3.8 `JOBS-index-seed-boards-3` (Tier 2; D-570 (5))

The third batch of D-570 boards: the context.dev and Exa discovery of December 18 2026 (company-index searches for larger employers, then searches restricted to the public Greenhouse, Ashby, Lever and Workable board hosts). Same owns, rules and proof as §3.6, with these additions:
- A board found without a company (Exa's board-host searches) is tied to the official domain its own evidence names (its website or a non-board job host), and proves itself only by that domain (`boardProof` "domain", untrusted name). A board naming no such domain is left out.
- The headquarters country is recorded only where a source states it; `server/jobsIndexSeedBoards.ts` entries may leave it out. The sweep never reads it.
- Left out on top of §3.6: job aggregators and job sites (D-501), staffing and recruiting firms, test boards, shared hosts (Notion, GitHub Pages, Webflow, Wix and similar), and any board over 1,500 open jobs until a person has looked at it.
- Re-run the proof with the sweep's polite reader over every recorded board before landing and record the totals here.

### 3.9 `JOBS-index-seed-boards-4` (Tier 2; D-606, P0): the December 2026 Common Crawl boards

1. `mkdir -p .discovery && python3 -I scripts/jobs-discovery/cc_fetch.py` (free; one request at a time; the index is often slow or answers 502, the script retries). Output: `.discovery/cc-boards.jsonl`.
2. Turn the tokens into the input `scripts/jobs-discovery/verify_exa.mts` reads and run it: each board is tied to the official domain its own evidence names and proved by that domain only.
3. `gen3.py` (point it at the new proof output), append to `server/jobsIndexSeedBoards.ts`, run `polite.mts` over every recorded board, drop failures, record totals here and land after `JOBS-index-seed-boards-3`.

### 3.10 `JOBS-index-seed-boards-5` (Tier 2; D-606, P0): the remaining Firecrawl discovery

1. Rebuild the company list (`collect.py`, `build.py`; Y Combinator's open company list and larger employers may be added in front) and run `pipeline.py`, `pass2.py` and `pass3.py` on the owner's Firecrawl account at its full limits (2 browsers, crawl starts 3 a minute) until its credits reach 0 or the list ends.
2. Prove the finds with `verify.mts` (keep only tokens matching the company's name or domain label, or linked from its own site), then `gen3.py`, `polite.mts`, and land after `JOBS-index-seed-boards-4`. Referral-program text the extraction found is not published unless a person checks each page and records the source link and date (D-099).

### 3.11 `JOBS-index-recorded-lane` (Tier 2; D-607, P0)

**Owns:** `server/jobsIndexSweep.ts`, `server/jobsIndexSweep.test.ts`, `shared/jobsIndex.ts`, this packet.

Steps:
- `JOBS_INDEX_RECORDED_LANE_LIMIT = 100` in `shared/jobsIndex.ts`.
- In `createJobsIndexSweep`, after the usual picks, add up to that many seed candidates whose domain has a recorded board (`JOBS_INDEX_SEED_BOARD_BY_DOMAIN`) and that are neither covered nor recently checked; check them with `dailyLimit: JOBS_INDEX_CAP_CEILING`. Every other candidate keeps the ladder cap, and the lane's admissions do not stop the ladder's picks.
- Unchanged: robots.txt, host pacing, the 429/403 back-off (a throttled run starts nothing new), the run budget, `recordCheck` caching and the run record.

Proof: unit tests that a recorded seed candidate is checked with the ceiling, that an unrecorded one keeps the ladder cap, that the lane stops at its limit and after a throttle; then the sweep's first live runs after the deploy (admissions per run in the run records).

### 3.12 `JOBS-cc-raw-fallback` (Tier 2; D-608, P0)

**Owns:** `server/boardDiscovery.ts`, `server/boardDiscovery.test.ts`, `server/boardDiscoveryIntegration.ts`, `server/boardDiscoveryIntegration.test.ts`, this packet.

When the CDX index server fails, times out or throttles for a scope, read that scope from the collection's raw index instead: fetch `cluster.idx` for the collection once a month (cached), find the blocks whose SURT range covers the scope's host (for example `com,ashbyhq,jobs)/`), and range-read only those gzip blocks from `https://data.commoncrawl.org/cc-index/collections/<id>/indexes/<shard>`. Same output (board URLs) into the same cursor and discovery queue; same monthly request budget, one request at a time and the same back-off. Reference implementation: `scripts/jobs-discovery/cc_raw.py`. Proof: unit tests with recorded `cluster.idx` and block fixtures (prefix boundaries, a scope spanning several blocks, a failed range read), and a sandbox run against `CC-MAIN-2026-51` recorded here.

### 3.13 `JOBS-discovery-fast-lane` (Tier 2; D-608, P0; after `JOBS-index-recorded-lane`)

**Owns:** `server/jobsIndexSweep.ts`, `server/jobsIndexSweep.test.ts`, `server/boardDiscoveryIntegration.ts`, `shared/jobsIndex.ts`, this packet.

Discovery candidates whose board already passed the proof in the discovery step are checked in the D-607 lane (against the ceiling, re-proven at check time); unproven discovery candidates keep the ladder. The ladder counts only non-lane admissions, so seekers' searched companies keep their whole step. Proof: unit tests for both kinds of discovery candidate and for the ladder count, then the first live runs after the deploy.

### 3.14 `JOBS-sources-fallback` (Tier 2; D-609, P0)

**Owns:** `server/jobSources/**`, `server/discoveredJobBoards.ts`, `server/companyDiscovery.ts`, their tests, this packet.

Write down, per read, the first and second route, and make the second automatic on a failure or throttle of the first: Greenhouse (`boards-api` feed, then the public board page's `JobPosting` data), Ashby (posting API, then the public board page data), Lever (postings API, then the public board page), Workable, Recruitee, Personio, Teamtailor (their documented feed, then the public careers page), company discovery (Wikidata, then Wikipedia). Each second route passes the same D-452 (4) check and the same per-host pacing and back-off; the job list it reads must be complete or the read counts as failed (no partial list replaces a good one). Proof: per-provider unit tests where the first route fails and the second answers, and where both fail and the last good list stays.

### 3.15 `JOBS-sources-open-lists` (Tier 2; D-609; P0 by D-614)

A monthly scheduled job (D-616 (5): automatic, no session) downloads the StoreSignal ATS job boards directory (`boards.csv`, CC BY 4.0, from `raw.githubusercontent.com/storesignalhq/ats-job-boards`) and any other openly licensed board list, keeps boards on permitted systems, and hands them to the same D-424 (3) proof and admission lanes as Common Crawl finds (tied to the domain the board's own evidence names; nothing enters the repo, D-570); credit "StoreSignal ATS job boards directory" with a link wherever the list is used, as the licence asks.

### 3.16 `JOBS-sources-new-providers` (Tier 2; D-609; P0 by D-614)

Breezy and Pinpoint: run the D-452 (4) review (robots.txt of the feed hosts, published terms) first and record it; only on a yes, add readers with the D-424 (3) employer proof, complete pagination and hourly viability, as JOBS-sources-readers did.

### 3.17 `JOBS-sources-official-feeds` (Tier 2; D-609; P0 by D-614)

Official public-sector job feeds: USAJOBS (the owner registers the free key), Sweden's JobTech (CC0), and India's National Career Service and EU EURES if a permitted feed exists. Jobs are listed under the employing agency as a company; no referral request is offered where no referrer can exist.

USAJOBS notes (read Dec 18 2026, https://developer.usajobs.gov/tutorials/code-list): the code lists are at `https://data.usajobs.gov/api/codelist/<name>`, among them `agencysubelements` (agencies and organization codes, the search's `Organization` filter), `occupationalseries` (job categories, the `JobCategoryCode` filter), `payplans` and `postalcodes`; the tutorial calls them with no key. A request from the sandbox was refused by the site's network filter (Access Denied), so check them from the production server and never work around a refusal. The job search API needs the free key the owner registers at developer.usajobs.gov, sent with the registered email as the API asks; read its Rate Limiting and Terms of Service pages before the first call. **Key on file (owner, Dec 18 2026: "we got the usajobs api too").** Runtime names: `USAJOBS_API_KEY` (sent as `Authorization-Key`) and `USAJOBS_USER_AGENT` (the email the key was registered with, sent as `User-Agent`), both Worker secrets set by the owner in Cloudflare, never in the repo or a workflow input; the build declares both in `.env.example` (blank), forwards them in `src/worker.ts`, adds them to the config-contract test, and stays off when either is missing (the reader skips with a logged `usajobs_key_missing`, never fails the run). Never log or echo either value.

### 3.18 `JOBS-company-registries` (Tier 2; D-609; P0 by D-614)

**Owns:** `server/companyRegistries.ts`, `server/companyRegistries.test.ts`, this packet.

GLEIF LEI (CC0), SEC EDGAR and UK Companies House (free key on file since Dec 18 2026; runtime name `COMPANIES_HOUSE_API_KEY`, a Worker secret sent as HTTP Basic username with an empty password, declared and forwarded like `USAJOBS_API_KEY`) as sources of legal names, countries and official domains for directory companies and discovery candidates; never a source of jobs.

Steps:
- `lookupCompanyRegistries({ name, country?, domain? }, { fetchImpl?, companiesHouseKey? })` asks the three registries by company name only, at the same time: GLEIF `GET https://api.gleif.org/api/v1/lei-records?filter[entity.legalName]=<name>&page[size]=25`; SEC EDGAR's ticker index (`https://www.sec.gov/files/company_tickers.json`) to find up to 3 companies whose title carries every query word, then each one's submissions record (`https://data.sec.gov/submissions/CIK##########.json`); Companies House `GET https://api.company-information.service.gov.uk/search/companies?q=<name>` with the owner's key (`companiesHouseKey`, or the `COMPANIES_HOUSE_API_KEY` Worker secret; sent as HTTP Basic username with an empty password). Requests carry the identifying SkipWait User-Agent (`REGISTRY_USER_AGENT`, with admin@skipwait.me as SEC EDGAR's fair-access contact) and a 5-second timeout.
- The answer is `{ companies, degraded, sources }`. Each company is `{ registry, registryId, legalName, country, domain, status, sourceUrl }`: the LEI, CIK or company number; the registry's legal name; ISO 3166-1 alpha-2 country only where the record states one (GLEIF legal or headquarters country; EDGAR's business address, US for a two-letter state code and null for a foreign filer's mixed code; Companies House's UK nation mapped to GB); the official domain only where the record carries a website (EDGAR's filed `website`; GLEIF and Companies House records carry none today, so it stays null); the registry's status (GLEIF entity status, Companies House company status; EDGAR has none). No country or domain is guessed.
- `rankRegistryCompanies` keeps only legal names that carry every query word (a registry may answer loosely), orders exact legal name first, then same country, matching official domain and active status, drops duplicate registry ids and caps at `REGISTRY_MAX_RESULTS` (8).
- Honest failure: every payload is Zod-validated and a malformed entry is dropped on its own. A registry that fails (network, HTTP error, an answer that is not the documented shape) leaves its companies out and is `failed`; the other sources still answer and `degraded` is true. Companies House without a key in `companiesHouseKey` or `COMPANIES_HOUSE_API_KEY` sends no UK request and is `no_key` (degraded); the key stays the owner's free key on the cloud environment, declared and forwarded like `USAJOBS_API_KEY`.
- No job board is read, no schema, no migration, no switch, no new dependency.

Proof: `server/companyRegistries.test.ts` — 17 tests, red first (Cannot find module './companyRegistries') then green: GLEIF name, country, status, record URL and loose-match filtering; EDGAR ticker index, submissions, website domain, foreign country null; Companies House basic-auth key, UK country, malformed items dropped; failed source isolation, keyless Companies House, short query, registry hosts only; ranking, dedupe and cap. `pnpm check` clean. Live probe (sandbox, Dec 18 2026, 20:25–20:55 UTC): GLEIF's API answered a legal-name filter for Stripe (59 records, first `STRIPE`, BE) and Apple Inc. (`HWUPKR0MPOU8FGXBT394`, US); SEC EDGAR's ticker index (10,344 companies) and submissions for Apple, Microsoft, ASML, Novartis and others answered (names, state codes; `website` empty in every sampled record); Companies House answered 401 without the key, so its parsing is proved by fixtures only, not yet live.

### 3.19 `JOBS-freshness-watchdog` (Tier 2; D-611, P0)

**Owns:** new `server/jobFreshnessWatchdog.ts` and its test, `server/scheduledJobRegistry.ts`, this packet.

An hourly scheduled job: read the newest `catalogJobs` posting time and each source's consecutive failed syncs; when the newest job is over 3 hours old, or any source has failed 3 syncs in a row, send one alert to both administrator addresses through the existing operational-alert path (the one `server/reviewDeliveryRetry.ts` uses), naming the sources and the last good sync time; at most one alert per condition per UTC day, and none while the catalog is switched off. Proof: unit tests for the three cases (fresh, stale catalog, failing source) and the once-a-day limit; then the first live run's record.

### 3.20 `JOBS-newest-first` (Tier 2; D-611, P0)

**Owns:** `shared/jobsResults.ts`, `shared/jobsResults.test.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.ts`, `client/src/pages/jobs/`, this packet.

Default `sort` is `newest`; "Most relevant" stays an option and stays in the URL. Every job card shows its posting age from the board's own date ("Posted today", "Posted 2 days ago", "Posted 3 weeks ago"), in the visitor's language; a job with no board date shows none. A search that names a company keeps that company's own jobs first (D-500 follow-up). User surface: Gauge 8/8 and Agent 4/4 with captures at 1280 and 390 (D-528), and the public MCP and `/api/jobs/results` default documented in `client/public/llms.txt`.

### 3.21 `JOBS-numbered-pages` (Tier 2; D-612, P0; after `JOBS-newest-first`)

**Owns:** `client/src/pages/jobs/`, `shared/jobsResults.ts`, `shared/jobsResults.test.ts`, `server/jobExplorerRoutes.ts`, `client/public/llms.txt`, this packet.

Replace the infinite "Load more roles" query with numbered pages: `page=<n>` in the URL (1-based; offset = (n-1) × 50), page links for the first page, the two either side of the current one, an ellipsis and the last page, and Previous/Next, all real links with accessible names ("Page 3", "Next page"), keyboard reachable, at least 44 px on phones; a filter or sort change resets to page 1; a page past the end shows the last page; the count line states the total. The server-rendered `/jobs` HTML carries the same page links for agents (D-443). Proof: tests for the page window (1, middle, last, small totals), URL round trip and reset; captures at 1280 and 390; Gauge 8/8 and Agent 4/4 (D-528).

### 3.22 `JOBS-sync-busy-first` (Tier 2; D-614, P0)

**Owns:** `server/jobSources/catalogSyncStore.ts`, `server/jobSources/sync.ts`, their tests, `server/scheduledJobRegistry.ts`, `wrangler.jsonc` (the `triggers.crons` line only), this packet.

Order due boards busy first: a source whose newest `catalogJobs.firstSeenAt` is within 48 hours is due 12 minutes after its last fetch and sorts ahead of every other due source; the rest stay oldest first and due after 50 minutes. Run `job-catalog-sync` every 15 minutes: its `windowMs` becomes 15 minutes and `wrangler.jsonc` adds `*/15 * * * *` beside the hourly tick (check first that every other scheduled job still runs once per its own window, with a test). Keep the per-host gap, back-off, robots check and 4-minute budget. The run output adds `busyRead` and `oldestDueMinutes`. Never get blocked (D-614 (3b)): the job records its reads per provider in its run output, and before the 15-minute cadence starts it freezes the trailing 7 days' average per provider as that provider's daily cap (automatic, D-616 (5); no hand measurement); quiet boards (no new job in 14 days) are due every 3 hours to pay for busy ones; keep conditional `ETag` reads; a 429 or two 403s rest the provider 1 h, then 2, 4 … up to 24 h on repeats, honouring a longer `Retry-After`, persisted so 15-minute runs never shorten a rest; keep the user agent and the D-452 (4) checks. If the cap leaves no room for 15-minute busy reads, keep the hourly run with the busy-first order and report the numbers. Extra proof: tests that the daily cap holds, a rest survives the next run and doubles on a repeat, and quiet boards wait 3 hours. Before the cadence change lands, record the Containers usage of the last 7 days against the included allowance in this packet; if 4x the sync time would pass it, stop and report the number to the owner (D-031). Proof: unit tests for the order (busy before older quiet, quiet oldest first, ties by id) and the due times; a scheduler test that hourly jobs do not run four times an hour; then the first live run records.

### 3.23 What each source allows, blocks and how we honour it (D-614 (3b); read Dec 18 2026)

Checked from the sandbox: each host's live `robots.txt` where the network allowed it, the code on `main` (`server/jobSources/`), and the providers' public docs as summarised by web search where their docs hosts were not reachable (marked "secondary"). Re-read before raising any read rate.

| Source (what we read) | robots.txt / terms | Published rate limit | How we honour it |
|---|---|---|---|
| Greenhouse `boards-api.greenhouse.io/v1/boards/<token>/jobs` | robots: all allowed except `/embed/`. Public, no key needed for reading. | None published (secondary); responses are cached on their side; hammering can be blocked. | 250 ms gap, one read at a time per host, `ETag` conditional reads, 429/403 back-off. |
| Lever `api.lever.co` / `api.eu.lever.co` `/v0/postings/<token>?mode=json` | robots: `Allow: /`, `Crawl-delay: 1`. Lever's postings-api README: published postings "are publicly viewable. These jobs may be scraped by third parties". `jobs.lever.co` declares `Content-Signal: search=yes, ai-train=no, use=reference` (EU DSM Art. 4 reservation) and blocks named AI crawlers. | Only application POSTs (2 a second); none for reads. | One-second gap on both regions (one lane). Listing and search with a link back is `search=yes`. **Never use Lever job text to train or fine-tune a model (`ai-train=no`).** |
| Ashby `api.ashbyhq.com/posting-api/job-board/<token>` | The documented public posting API (no key). `jobs.ashbyhq.com` disallows `/api/`, `/b/` and `/meeting/`: we never read those paths. `api.ashbyhq.com/robots.txt` answers 401. | Not published; reported per-IP limit (secondary). | 250 ms gap, back-off on 429. |
| Workable `apply.workable.com/api/v1/widget/accounts/<token>` | Public widget feed (no key). Host not reachable from the sandbox: robots is checked at read time by `permittedCareerRead`. | Not published for the widget feed (secondary). | Robots check on each read, shared host pacer (at least 1 s). |
| Personio `<token>.jobs.personio.de/xml` | Public XML feed, no credentials (Personio support, secondary). Robots checked at read time. | None published. | Same as Workable. |
| Teamtailor `<token>.teamtailor.com/jobs.rss` | Public RSS. Robots checked at read time; terms not yet read (the docs host was unreachable). | None found. | Same as Workable. |
| Recruitee `<token>.recruitee.com/api/offers/` | Careers Site API, documented as needing no authorisation (secondary; one support page says otherwise). Robots checked at read time. | The 1,000/min limit is for the token API, not the careers API (secondary). | Same as Workable. |
| Common Crawl (index server, raw index, `data.commoncrawl.org`) | Open data; their terms of use apply. | Index server throttles and returns 502s under load. | Raw-index fallback (`JOBS-cc-raw-fallback`), paced range reads. |
| StoreSignal ATS boards directory | CC BY 4.0. | Not applicable (a git repository). | Credit with a link wherever used (`JOBS-sources-open-lists`). |
| **Never read** | BambooHR (Terms §4.2 forbids robots and spiders), Rippling (Customer Terms §2.6), SmartRecruiters (D-424 (4)), Workday (unread until the owner rules, D-469), LinkedIn, Indeed, Naukri, Glassdoor and aggregators (D-501). | | No request at all, not even robots.txt; those companies get a careers link and a referral request. |

Every read keeps the `skipwait.me job catalog (+https://skipwait.me/contact)` user agent, which no provider above blocks. Open questions for `JOBS-sync-busy-first`: read Greenhouse's, Ashby's, Workable's, Teamtailor's and Recruitee's own terms pages from the production network (their docs hosts were refused here), and record each provider's measured reads a day before any cadence change.

### 3.24 `JOBS-cc-older-crawls` (Tier 2; D-616, P0)

**Owns:** `server/boardDiscovery.ts`, `server/boardDiscoveryStore.ts`, `server/boardDiscoveryStoreContracts.ts`, their tests, this packet. If the walk needs a new persisted column for the collection being read, stop and register a migration row first (schema changes ship as their own row).

Today `latestCommonCrawlCollection` picks only the newest collection. Once every scope of the newest collection is complete for the month's run, continue with the next older collection (by the `CC-MAIN-YYYY-WW` ordinal), finishing one before starting the next, back to collections from 2023. A newer collection appearing in `collinfo.json` always pre-empts the walk. Keep the monthly request budget, one request at a time, source back-off and the raw-index fallback (`JOBS-cc-raw-fallback`). Candidates from an older collection go through the unchanged D-424 (3) proof and admission lanes; a dead or empty board is never admitted. Record per collection: candidates, proven boards, admissions; skip the rest of a collection whose proven yield falls under 1 % after its first 500 candidates. Proof: tests for collection order (newest, then older by ordinal, legacy ids skipped), pre-emption by a newer collection, the yield stop, and the budget holding across collections.

## Status

- `JOBS-discovery-fast-lane`: done — 5be127bb9 — Kimi k3.1 pro · 6381 — 2026-12-19 — branch `agent/queue/jobs-discovery-fast-lane` (D-608). `createDiscoveryIndexSource` marks an eligible discovery candidate whose board already passed the D-424 (3) proof in the discovery step (`discoveryBoardProofed`: a persisted proof intent, `outcome` `proving` with a `resolvedDomain`), and its admission carries the new `JOBS_INDEX_DISCOVERY_LANE_ORIGIN` (`discovery_lane`) instead of `discovery`. `createJobsIndexSweep` lists discovery candidates while the lane has room even when the ladder step is full, checks a proofed one in the D-607 lane against `JOBS_INDEX_CAP_CEILING` (re-proven at check time through the existing `index`), keeps an unproven one on the ladder's cap, puts the proofed ones after the recorded seed boards inside the lane's own limit, and adds today's lane admissions (`countDailyDiscoveryLaneAdditions`) to the ladder's room, so the ladder counts only admissions that are not the lane's. Red first: 3 new cases in `server/jobsIndexSweep.test.ts` failed (processed 0 of 1, `limits` empty, `proofed` undefined); green: 45/45 there, 207/207 across the eight related index and board-discovery suites, `tsc --noEmit` clean. Gate on the branch merged with main `1baf7134b`: `pnpm check` 0, token audit OK, migration lint 0, deploy triggers OK, `pnpm build` 0; full local vitest 24,110 passed / 59 skipped / 5 unrelated failures (3 macOS temp-path scripts and 2 server files that fail the same way on main). Unverified until the deploy: the first hourly runs admitting a proofed discovery board in the lane (admissions per run in the run records).
- `JOBS-index-recorded-lane`: pr — Claude Code · serene — 2026-12-18 — branch `agent/queue/jobs-index-recorded-lane` (D-607). After the usual picks, each sweep run checks up to `JOBS_INDEX_RECORDED_LANE_LIMIT` (100) seed companies with a recorded board, against `JOBS_INDEX_CAP_CEILING`, with its own run budget and the same robots/pacing/back-off; recorded seed companies leave the ladder's seed pick. The ladder now counts only non-seed admissions (`countDailySeedAdditions`, the admission log's `origin`), so seekers' searched companies keep their whole step; a full ladder reads no ladder source. Tests: three new lane cases in `server/jobsIndexSweep.test.ts` fail on the old code and pass; the existing cap test keeps its guarantee with an empty lane; sweep, index and scheduler suites pass; `tsc` clean. Unverified until the deploy: admissions per run in the run records.
- `JOBS-catalog-sync-scale`: make-green — Claude Code · db76 — 2026-12-10 — takeover `d22ddcc52` after ZCode GPT-6.1 Sol · ac51 went quiet (last push 14:05 UTC), integrating main `996dec6a3`. Two required checks were red on [PR #2435](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2435) head `b376e4945`: the unit contract caps a scheduled job description at 200 characters (the new `job-catalog-sync` text was 279), and `catalog-sync-scale.e2e.ts` counted statements in `performance_schema.events_statements_summary_by_digest`, which is full (10,000 digests) late in the shared CI database, so new digests went uncounted (Expected 5, Received 0). Fix: the description now reads 198 characters, and the test truncates the digest table in `reset()` and asserts `Performance_schema_digest_lost` did not grow during each measurement, so a full table fails loudly instead of counting zero. Local MySQL 8.0.46 with the digest table filled first: red 2 failed (Expected 5/3, Received 0), green 3/3 (300 boards: first run 1,347 ms, hourly run 472 ms); 20 focused unit files, 411 tests pass. Earlier build (Claude Code · vibecode): `planCatalogPublication` and bulk writes (`server/jobSources/catalogSyncStore.ts`), provider lanes, pipelined publications and the failed-read rule (`server/jobSources/sync.ts`), Greenhouse `first_published` dates. Measured on local MySQL 8.0.44 against the 12 real seeded boards that hold the live 3,156 jobs: first fill 3,264 statements on main, 132 here; a full re-read of unchanged boards 3,248 statements on main, 92 here with no job row written; the stored rows are identical in every field except the posted date (1,617 Greenhouse rows now carry `first_published`; jobs "posted in the last 7 days" fall from 890 to 328). `e2e/catalog-sync-scale.e2e.ts` and `e2e/job-catalog-sync.e2e.ts` pass on the same database (15 journeys). One change beyond the packet's steps: a read that fails for a passing reason (network, 5xx, damaged body) keeps the board's last good list for a day before the source is marked failing, because search hides a failing source's jobs for 20 hours. Unverified: production timing (measure the first hourly run after the deploy).
- `JOBS-index-seed-global`: done — Claude Code · db76 — 2026-12-11 — takeover through the picker after GPT-6.1 Sol · 9ce3 claimed the row and pushed nothing for two hours; branch `agent/queue/jobs-index-seed-global`. Decisions checked through D-512; none changes this row. `server/jobsIndexSeed.ts` holds 411 employers in 34 countries (name, official domain, headquarters country; public facts only, no guessed domain, no bulk enumeration), the earlier 50 included; `server/jobsIndexSweep.ts` imports and re-exports it as before, and the seed stays the last origin. **The check (sandbox, December 11, 01:35–02:05 UTC):** every entry went through `createBoardProof` with the sweep's own reader (robots.txt, one request a second per host, the named crawler, the live three-provider order with `BOARD_DISCOVERY_ENABLED` false), four at a time, 60 s each; the 6 answers cut short were checked once more at 120 s. 1,981 reads, 1 failed, 0 throttled. Results: 219 boards proved (Greenhouse 123, Ashby 74, Lever 22; 123 by the official domain, 96 by the company's name under its domain-label slug). 204 of them listed open jobs, 22,491 in all (Greenhouse 118 boards and 16,893 jobs, Ashby 67 and 4,581, Lever 19 and 1,017), from employers in 26 countries; those 204 go first, most open jobs first. Not proven: 187 (no board on the three systems under the names the proof tries) and 5 still cut short (Forto, Supercell, Sword Health, Lemonade, dLocal). Follow-up for the queue: 15 proven boards listed no open jobs (Spotify, Webflow, Deel, Confluent, Loom, Highspot, Wiz, Freshworks, Talkdesk, Spendesk, Lightricks, Thinkific, Nubank, Loft, Mercari). They go last here, but the proof admits an empty board, so the index would show a dormant board's zero jobs for a company that hires elsewhere; the proof or the company page should treat a proven empty board as unread. Tests: `server/jobsIndexSeed.test.ts` failed first (module missing), then 72 tests pass with the sweep and index suites; `tsc` clean. Unverified until the deploy: the hourly sweep admitting these companies (`/api/admin/jobs` needs an admin session).
- `JOBS-index-seed-boards`: pr — Claude Code · serene — 2026-12-18 — taken at the owner's direct request (D-570), branch `agent/queue/jobs-index-seed-boards`. Decisions checked through D-570. `server/jobsIndexSeedBoards.ts` adds 266 employers (name, official domain, ISO country, recorded board; Ashby 219, Greenhouse 30, Lever 17; 16 countries; 4,662 open jobs at check time, most first) after the 411 earlier entries; `createBoardProof` reads a recorded board first and `boardProof` still decides. Left out: four with no headquarters country on record, one already in the seed, and the board vendor Ashby itself (a vendor's job links all sit on its own domain, so the proof can't tell its boards apart). **The check (sandbox, December 18, 06:56–06:57 UTC):** every new entry went through `createBoardProof` with the sweep's own polite reader (`createPoliteBoardIo`: robots.txt, the catalog crawler name, per-host pacing), four at a time; the sandbox sent the same requests through its proxy because the guarded fetch resolves DNS itself. 266 of 266 listed through the recorded board (238 by the official domain, 28 by name under the domain-label slug); 537 reads, 0 failed, 0 throttled. Tests: `server/jobsIndexSeedBoards.test.ts`, the new proof cases in `server/jobsIndex.test.ts`, `jobsIndexSeed` and `jobsIndexSweep` suites, 82 pass; `tsc` clean. Unverified until the deploy: the hourly sweep admitting these companies.
- `JOBS-index-seed-boards-2`: pr — Claude Code · serene — 2026-12-18 — the second D-570 batch, branch `agent/queue/jobs-index-seed-boards-2`. Decisions checked through D-570. 126 more employers appended to `server/jobsIndexSeedBoards.ts` (Ashby 96, Greenhouse 21, Lever 9; 16 countries; 3,203 open jobs at check time, most first), 392 recorded boards in all. Web-search finds were kept only when the board slug matches the company's name or domain label, or the board was linked from the company's own site (10,297 links down to 199 before the proof). **The check (sandbox, December 18, after 14:40 UTC):** all 392 recorded boards went through `createBoardProof` with the sweep's own polite reader: 392 of 392 listed through the recorded board (333 by the official domain, 59 by name under the domain-label slug); 789 reads, 0 failed, 0 throttled. Tests: `server/jobsIndexSeedBoards.test.ts` and `server/jobsIndexSeed.test.ts` pass. Unverified until the deploy: the sweep admitting these companies.
- `JOBS-filters-company-sort`: make-green — GPT-6.1 Sol · e98e — 2026-12-11 — integrating `origin/main` `aa2a2c5b5` into takeover `ee227b6b3`, resolving only this packet and `assignments.json` while preserving main's seed/clamp/overdue history and unrelated queue updates; artifact [PR #2470](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2470). Earlier implementation `0ad175071` by Claude Code · ffb3 (2026-12-10) added multi-select `company` with disjunctive live counts (`facets.companies`) and `sort` (`newest` default, `relevant` title-first ranking) across the shared contract, store and jobs UI, persisted in the `/jobs` URL; its reported 306 unit/component/route tests, `tsc --noEmit`, `scope-check` and `pnpm build` passes are historical evidence. Unverified: browser company/sort acceptance at 1280/390, real-MySQL `e2e/jobs-results.e2e.ts` on the integrated result, current-head required CI and canonical release proof; the registry remains `todo` until acceptance passes.
- `P0-catalog-field-clamp`: done — Claude Code · 21dd — 2026-12-10 — branch `agent/queue/p0-catalog-field-clamp`, handed out by the picker as P0 (D-509). `toUpsert` fits the title (300), the location (300) and the department (200) through `server/jobSources/catalogText.ts`: text that fits is unchanged; longer text is cut by code point at the last word boundary that leaves room for "…". The lengths come from `CATALOG_JOB_TEXT_LIMITS` beside the table in `drizzle/schema.ts`, which the columns themselves now use. Places, work mode, level and function are still read from the full text. The fitted text is what is stored, so an unchanged long posting is not rewritten on the next read. A posting whose id (190) or link (2048) is over its column is left out, counted in `itemFailures` and reported to Sentry once per board; the rest of the board publishes. Red first: 7 unit tests (`expected 350 to be less than or equal to 300`), and on a local MySQL 8.0.46 the three new journeys in `e2e/job-catalog-sync.e2e.ts` failed with `Data too long for column 'title' at row 1` while the 12 older ones passed. Green: those journeys and `e2e/catalog-sync-scale.e2e.ts` 18/18 on MySQL 8.0.46, 64 focused unit tests, `server/jobSources/` and the scheduled-job suites 469/469, `tsc` clean; six deliberate breaks of the fix each fail a test. Unverified until the deploy and the next hourly run: the Databricks source reads `verified` with a fresh `lastFetchedAt` and its jobs show on `/explore/databricks`. A cloud session has no admin session, so the source row itself was not read.
- `P0-catalog-sync-overdue`: done — `80b5ec453` — Claude Code · db76 — 2026-12-10 — takeover after the claim by Codex GPT-6 · e273 (`4d097f009`, 18:37 UTC) went two hours with no push or heartbeat. Step 1: a cloud session has no admin session, so `/api/admin/jobs` and Sentry were not read here; the cause was confirmed from the code exactly as described above. Fix: `server/jobSources/sync.ts` reports a board's own failure (a read that throws, a 429/403, a publication that is not ok) as `itemFailures`, and the run fails only when every board it tried failed or the run throws; `server/scheduledJobRunner.ts` adds `itemFailures` to the run's `failedCount` (the admin job row) and never lets them decide the verdict. Each failed read still reaches Sentry per board, as before. Red first: 5 failing tests (50 boards with one 404 and one 429 failed the run), while the all-failed and store-throws controls passed. Green: `server/jobSources/` and the scheduled-job suites 487/487 after merging main, `tsc` clean. Unverified until the deploy: `/api/health/jobs` `ok: true` after the next hourly run, with the admin job row showing a succeeded run.

- `JOBS-cc-raw-fallback`: pr — DeepSeek V4.1 Flash · da1f — 2026-12-19 — branch `agent/queue/jobs-cc-raw-fallback`. D-608 raw-index fallback: when a CDX count/page request fails or throttles, `server/boardDiscovery.ts` switches that scope to the collection's raw index, parses `cluster.idx` once into a bounded in-process per-collection cache (compact blocks from exact-host/domain SURT prefixes, predecessor boundary included), and range-reads only those gzip `cdx-*.gz` blocks aligned to the existing reserved count/page cursor, budget, dispatch and back-off counters; block rows are scope-filtered, status-200-only and validated against the recorded CC-MAIN-2026-51 CDX fields. `server/boardDiscoveryIntegration.ts` pins the two allowed Common Crawl origins (`index.commoncrawl.org`, `data.commoncrawl.org`), validates exact raw collection paths, sends `Range` bytes with byte/timeout caps and shares the cache across hourly runs and scopes; `rawCache` is injectable for tests. Proof: red-first tests in `server/boardDiscovery.test.ts` (prefix/domain ranges, predecessor/neighbor boundaries, multi-block scope, malformed cluster/block, size/line/status/scope filtering, URL allowlists, cache eviction, count/page/cluster/range failures and retry) and `server/boardDiscoveryIntegration.test.ts` (hourly sweep count+2 page raw path); 100 focused tests pass, `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` clean; full Vitest 24,128 pass with 3 known host script flakes (`branchHygiene`, `syncClone`, `syncTidy`) and 3 load flakes that pass alone (`companySeoRefresh`, `jobDescriptionRoutes` 2). Sandbox run against `CC-MAIN-2026-51` with the production transport and index failure forced on `jobs.ashbyhq.com`: `cluster.idx` 112,569,965 bytes fetched once in 10,817 ms, parsed into 3 blocks (incl. boundary predecessor), then three range reads of `cdx-00038.gz` (`290,366` B in 833 ms, `336,133` B in 774 ms, `271,141` B in 807 ms) producing 846 scoped board candidates; cursor completed (`totalPages=3`, `nextPage=3`, `dataDispatches=3`), monthly budget `requestsUsed=5`, zero index page requests. Unverified until deploy: first hourly raw fallback in production; no switch, schema, env, dependency or source-policy change.
- `JOBS-company-registries`: done — f974d8a93 — Claude Code · 7b00 — 2026-12-19 — branch `agent/queue/jobs-company-registries`. `server/companyRegistries.ts` asks GLEIF (legal-name filter, 25 a page), SEC EDGAR (ticker index, then up to 3 submissions records) and Companies House (`/search/companies`, `companiesHouseKey` or `COMPANIES_HOUSE_API_KEY`, basic auth) by company name, returning registry id, legal name, country, official domain, status and record URL; no job board is read. Country and domain stay null unless the record states them (GLEIF and Companies House carry no website). Zod-validated payloads, bad entries dropped; a failed source leaves only its own companies out and marks the answer degraded; no key makes Companies House `no_key`, no UK request. `rankRegistryCompanies` keeps every-word name matches, exact first, then country, domain and active status, capped at 8. Tests: `server/companyRegistries.test.ts` 18 pass (red first, module missing); `pnpm check`, token audit, migration lint, deploy triggers, build clean; full vitest 24,132 pass, 59 skipped (9 load/host flakes pass alone). Live: GLEIF and EDGAR answered the probe; Companies House with the key unverified.

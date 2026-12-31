# P0: people search a company, a title or a careers page and find no jobs (D-500)

**Owner, Dec 9 2026:** "company name title job, career job fetching searches is our biggest trouble. users are not getting companies and jobs listed in those companies, immediately fix this now".

## Measured on the live site (Claude Code session, Dec 9 2026, about 15:20 UTC, API `f29770026`)

Universal search, `GET /api/search?q=…`:

| Query | Companies | Jobs |
|---|---|---|
| google, microsoft, amazon, flipkart, swiggy, zomato, razorpay, deloitte | not in the directory (only a Wikidata "discovered" name) | 0 |
| tcs, infosys, wipro, neutrinos | in the directory | 0 |
| stripe | in the directory | 8 |
| accenture | in the directory | 1, a Stripe job |
| software engineer | `kind: company-name` because Wikidata returned "SOFEL" | 20, all Stripe |
| sales | `kind: company-name` because of "Salesforce" | 20, 18 Stripe |
| product manager | job title | 20, from Coinbase, Stripe, MongoDB and OpenAI |
| frontend developer | job title | **0** |

Other measurements:
- The whole catalog is 3,166 jobs (`/api/jobs/results` total) from about 20 seeded boards (`shared/jobSourceSeed.ts`). The directory has 39 companies.
- Picking a worldwide company (`GET /api/discovered-companies/jobs?name=…&domain=…`) gives `state: "listed"` with **0 jobs** on `https://apply.workable.com/<name>/` for Razorpay, Swiggy, Flipkart, Zomato **and Microsoft**. None of them hires on Workable. The empty Workable answer is accepted as the company's board, so the page shows an empty list. This hides the "none" path, the careers-page link and the honest request path.

## Causes in code

1. **Empty boards count as found.** `probeCareerBoard` (`server/jobSources/careerBoards.ts:49-101`) accepts any 200 from the Workable widget feed. The board name equals the slug, which then "proves" itself by its own name under the domain-label slug. A board with no jobs and no link from the official careers page is not evidence of anything.
2. **Title search matches the exact phrase only.** `like(catalogJobs.title, pattern)` (`server/search.ts:327`) needs "frontend developer" to appear verbatim, so "Frontend Engineer" and "Front-End Developer" never match. Abbreviations (SDE, Sr, PM) never match either.
3. **A loose worldwide name flips a title search into a company search.** `kind = companies.length > 0 || discovered.length > 0 ? "company-name" : "job-title"` (`server/search.ts:286`). "SOFEL" for "software engineer" counts as a company.
4. **The catalog is small.** Only seeded Greenhouse, Ashby and Lever boards feed it. The built jobs index (`JOBS_INDEX_ENABLED = false`) and the careers-page check (`CAREERS_SITE_ENABLED = false`) would grow it automatically, but both are switched off.
5. **The largest employers publish jobs on their own sites or on Workday, iCIMS or SmartRecruiters.** Our rules never read those (D-452 and the system map). For them the honest answer today is the careers-page link plus a referral request to the company (D-363).

## Rows, in queue order (after `P0-search-500`)

### `P0-discovered-empty-board` (Tier 2)

**Owns:**
- `server/jobSources/careerBoards.ts`
- `server/discoveredJobBoards.ts`
- `server/discoveredCompanyJobs.ts`
- `server/jobSources/careerBoards.test.ts`, `server/discoveredCompanyJobs.test.ts`
- `client/src/pages/explore/DiscoveredCompanyJobs.tsx` (the empty state only)
- this packet

Steps:
- Reproduce with the Microsoft and Razorpay payloads above, as fixtures.
- An empty board, or a board proved only by a slug or name that equals the searched name, is **absent**. The lookup then tries the next provider and finally answers `none`. A board linked from the official careers page still counts, even when empty.
- A cached wrong `listed` answer (6 h cache) is invalidated by bumping the cache key version.
- The `none` screen shows three things, all real:
  - "We can't read <Company>'s job list yet";
  - the careers-page link when known (D-496 release);
  - the existing **Request a referral at <Company>** button (D-363).

### `P0-title-search` (Tier 2)

**Owns:**
- `server/search.ts` (the catalog query and `kind` only)
- `server/jobExplorerStore.ts` (the title query only)
- new `shared/jobTitleTerms.ts` (tokens and synonyms) and its test
- `server/search.test.ts`, `server/jobExplorerStore.test.ts`
- this packet

Steps:
- **Match every word, not the phrase.** Split the query into words, and each word must appear in the title, as a bounded `AND` of `LIKE`s. Fold hyphens and spaces ("front-end", "front end", "frontend").
- **Expand a small, reviewed synonym list:**
  - developer = engineer = dev
  - SDE = software development engineer = software engineer
  - Sr = senior, Jr = junior
  - PM = product manager
  - mgr = manager
  - QA = quality assurance = test
  - ML = machine learning, AI = artificial intelligence
  - UX = UI = product designer
  - BA = business analyst
  - HR = people
  - intern = interns = internship (BUG-7438, 31 Dec 2026: each reads as a whole word, so "intern" no longer lists Internal or International roles; "internship" keeps matching from its start)
  - mechanic = mechanics, office = offices, care = carer = caregiver, bar = bartender = barback = barman (BUG-7477, 31 Dec 2026). Each first word now reads as a whole word. Live before the fix: "mechanic" listed 346 Mechanical roles out of 367, "office" 131 Officer roles out of 303, "care" 62 Career roles out of 219, and "bar" about 45 place names (Barcelona, Bareilly, Barueri). "java" (4 JavaScript titles out of 195) is left for a technical-skill review, because a skill reading moves the query onto the LIKE path
  - car = cars, art = arts = artist, pet = pets, law = lawyer, fire = firefighter, web = website, tax = taxation (BUG-7490, 31 Dec 2026). Each first word now reads as a whole word. Live before the fix: "car" listed Care 153, Career 53, Card/Cards 40 and Carolina 20 of 382 results, "art" Artificial 39 of 78, "pet" Petaling Jaya / Petaluma / St. Pete of 8, "law" Lawrence / Lawton / Lawful of 57, "fire" Firefly / Firewall / Fireworks of 26, "web" Webex / WebLogic / WebRTC of 159 and "tax" Taxonomy of 154
- **Rank** whole-phrase matches first, then all words in order, then all words anywhere.
- **Fix `kind`:** a worldwide (discovered) name counts as a company only when its normalised name equals the query, or starts with it and the query has no title words. So "software engineer" and "sales" stay job-title searches, and their companies show below the jobs.
- Proof:
  - "frontend developer", "sde 2", "sr product manager" and "data analyst bengaluru" return the matching catalog jobs;
  - "software engineer" returns `kind: job-title`;
  - "Stripe" still returns `company-name`.
- `P0-search-500` also owns `server/search.ts`. Whichever lands second merges main and keeps both (D-314).

### `SEARCH-careers-site-release` and `SEARCH-jobs-index-release`, moved up

Moved to right after the two rows above:
- The careers-page check gives every company page its official careers link and reads linked supported boards or `JobPosting` data.
- The jobs index adds proven Greenhouse, Ashby and Lever boards of searched and seeded companies to the catalog every day, at up to 200, then 1,000, then 5,000 a day.

Both are built, and both switches stay rollback-able. Their packets' sandbox proofs stand.

### What this does not do

It does not read Workday, iCIMS, SmartRecruiters or company-own job APIs. That is a separate ruling, recorded as an open question in D-500, because it decides most of the large-employer coverage.

## Proof for the whole fix

Rerun the table above after the three rows land and record it here. Each query must show either real jobs or the honest careers-link-plus-request answer, never an empty list presented as the company's board.

## Status

- `P0-discovered-empty-board`: done — e6b7b8801 — DeepSeek V4.1 Flash 1214 · f2bd — 2026-12-22 — verification re-sync (D-986): PR #2426 merged as `e6b7b8801` (head `c2b69edac`, CI green on the PR head; the merge commit's own CI run 48417409067 was cancelled); live web `c30ddde9` includes the merge. Live: `GET /api/discovered-companies/jobs` no longer returns an empty Workable board as `listed` — Microsoft, Swiggy, Flipkart and Zomato answer `degraded` with `source: null` (no probe finished), Razorpay answers `listed` with its real Greenhouse board and jobs; Zomato Portugal answers `none` and the live /explore none screen shows "We can’t read Zomato Portugal’s job list yet.", the website link (`Visit zomatoportugal.com`; careers-page link when known) and "Request a referral at Zomato Portugal"; `DISCOVERED_JOBS_CACHE_VERSION` is `v2`; focused tests `careerBoards.test.ts` + `discoveredCompanyJobs.test.ts` 87/87 and `discoveredCompanyJobs.test.tsx` 25/25 pass. Reran the packet table live: software engineer/sales/product manager/frontend developer answer `kind: job-title` with 20 jobs; Microsoft/Amazon/Google/Razorpay/Deloitte/Stripe/Accenture show jobs; Flipkart/Swiggy/Infosys/Wipro/Neutrinos show 0 jobs and their company pages carry the honest careers-link-plus-request answer.
- `P0-title-search`: done — a1462ba25 — new-provider-19/deepseekv4.1-flash-1214 · eaae — 2026-12-22 — verification re-sync (D-986): PR #2427 merged as `a1462ba25` (head `69b70a001`, CI green on the PR head); live web and API `aaec8483a` include the merge; focused tests `shared/jobTitleTerms.test.ts` + `server/search.test.ts` + `server/jobExplorerStore.test.ts` 1345/1345 pass. Live `GET /api/search`: "frontend developer" 20 jobs (Capco, TransPerfect), "sde 2" 20 jobs (SDE 2 Infra @ Fam, Software Engineer II @ Elastic), "sr product manager" 20 jobs (Sr Product Manager @ Nium), "data analyst bengaluru" 20 jobs with Bengaluru first, all `kind: job-title`; "software engineer" `kind: job-title`; "Stripe" `kind: company-name` (1 company, 20 jobs); "sales" and "product manager" `kind: job-title` with companies below the jobs. Reran the packet table live: google 12 jobs, microsoft 20, amazon 5, razorpay 20, deloitte 20, accenture 5 (titles at other companies; Accenture's own page shows the honest empty state), flipkart/swiggy/zomato/tcs/infosys/wipro/neutrinos 0 jobs and their company pages show "We can’t read <Company>’s job list yet.", the website link and the request path.

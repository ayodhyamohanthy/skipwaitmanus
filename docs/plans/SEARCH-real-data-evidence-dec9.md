# Search on real data: what was measured on Dec 9 2026 (evidence for D-500 and D-501)

**What this is.** Measurements, not rulings. A Claude Fable 5.2 session (Vibecode sandbox) ran the production code paths against:
- a local MySQL 8.0.44 loaded with the live catalog's 3,166 public jobs (read through `GET https://skipwait.me/api/jobs/results`);
- the real public job boards and company sites, with SkipWait's own crawler name (`skipwait.me job catalog (+https://skipwait.me/contact)`).

Nothing here changes a decision. Each section names the row it is evidence for.

## 1. After `P0-title-search` (#2427, merged): three search defects remain

Production wiring (`createUniversalSearchDeps`), same catalog, three builds:

| Search | Before #2427 | With #2427 | With the follow-up (section 5) |
|---|---|---|---|
| frontend developer | 0 jobs | 14 jobs, 5 companies | 14 jobs, 5 companies |
| sde 2 | 0 | 9 jobs, 4 companies | 9 jobs, 4 companies |
| coinbase | 1 job | **1 job** (its board holds 255) | Coinbase's own jobs, newest first |
| Stripe | 8 jobs | **8 jobs** (its board holds 735) | Stripe's own jobs, newest first |
| software engineer | 20 jobs, 1 company | **20 jobs, 1 company** | exact titles first, 3 companies |
| stripe frontend engineer | 0 | **0** | 4 Stripe frontend jobs |
| pm | titles that contain the letters "pm" | **"Manager, Sales Development", "Account Development Representative"** | Product Manager titles |
| hr | titles that contain the letters "hr" | HR titles, then **"Threat Investigator Team Lead"** | HR and People titles |

Causes, in `server/search.ts` and `shared/jobTitleTerms.ts`:
1. **A company search does not list the company's jobs.** The catalog read matches titles only, so "coinbase" returns the one job whose title says "Coinbase". The find page then shows the heading "Jobs at Coinbase" over 1 job.
2. **The bounded read has no order.** It takes the first 100 matching rows the database holds, then ranks those.
3. **A short term matches inside other words.** The SQL is `LIKE '%pm%'`, and the whole-phrase ranks (0 to 2) use a plain substring, so "pm" ranks "Development" titles above product managers.
4. **A company and a title together find nothing.**

## 2. After `P0-discovered-empty-board` (#2426): the honest "none" screen is never reached

Real providers, `lookupDiscoveredCompanyJobs`, careers-site check off:

| Company | Live today | With #2426 | With the follow-up (section 5) |
|---|---|---|---|
| Microsoft, Razorpay, Swiggy | `listed`, 0 jobs on Workable | **`degraded`** ("We couldn't reach … Try again") | `none` in about 2 s |
| Google, Deloitte | `degraded` | **`degraded`** | `none` in about 2 s |
| Figma, Notion | `listed` (147 and about 170 jobs) | unchanged | unchanged |

Cause: Recruitee redirects the `robots.txt` of every tenant it does not host to `https://recruitee.com/careers_not_hosted` (HTTP 301). `probeCareerBoard` reads that as a failed read, so every lookup without a board is `degraded`. A `degraded` answer is never cached, so each visit re-reads about 15 URLs. `www.swiggy.com/robots.txt` answers 403, which `probeOfficialCareers` also reads as a failure.

**#2426 and #2427 conflict with each other** in `docs/plans/P0-search-coverage.md` (both add a `## Status` section). #2427 merged first, so #2426 is "dirty" until its branch keeps both status lines.

## 3. Careers-site check (`SEARCH-careers-site-release`): two things to fix before the switch

The row has had no heartbeat since Dec 5. Real sites, `careersSite: true`:

- **Redirects defeat it.** `razorpay.com/careers` answers 301 (to `/careers/`), `razorpay.com/` answers 307 and `microsoft.com/robots.txt` answers 301. No redirect is followed (`server/jobSources/fetch.ts`), so Razorpay answers `degraded`. Razorpay's own careers page links `job-boards.greenhouse.io/razorpaysoftwareprivatelimited`: **17 open jobs on a source we already read**, under a board name the domain-label guess ("razorpay") cannot find. With same-site redirects followed (section 5), Razorpay answers `listed`, 17 jobs.
- **A refusal is treated as transient.** `transientRead` (`server/careersSite.ts:113`) counts 403 and an off-site redirect as "try again". With the switch on (and both fixes above), Microsoft, Swiggy, Uber, Spotify and Freshworks answer `degraded`; with it off they answer `none`. Microsoft and Swiggy answer in 2 to 3 s, so that is a refusal, not a timeout. Releasing the switch as built replaces the honest none screen with "Try again" for such companies.

## 4. Jobs index (`SEARCH-jobs-index-release`): the proof the row asks for, and one defect

Local MySQL 8.0.44, real boards, `createJobsIndexSweep({ enabled: () => true })` then `createJobCatalogSync()`:

- First hourly run: 20 checked, 12 admitted (Airbnb, Figma, Dropbox, Robinhood, Reddit, Lyft, GitLab, Cloudflare, Twilio, Okta, Asana, Datadog), 8 directory companies `not_proven` (Infosys, TCS, Wipro, Accenture, Neutrinos, Cognizant, Capgemini, Kraken), 19 s.
- A later run from the same start: 20 checked, **20 admitted**, 10 s. The next catalog sync read 22 boards in 8 s (1 failed): open jobs **3,166 → 7,668**, companies with jobs **12 → 31**.
- Title search then answers across companies: "frontend developer" from 6 companies, "product manager" from 9, "software engineer" from 5; "Figma" and "airbnb" list their own jobs (with the section 5 follow-up).
- Pace as built: 20 companies an hour at the first cap step (200 a day).
- Replay: the same registration again answers `already_indexed`; six racing copies of one registration add it once; no company is left without its source.
- Day boundary, one after another, cap 3: 3 admitted at 23:59:59.9, 3 more at 00:00:00.1.
- **Defect: the daily cap does not hold for admissions that run at the same moment.** Twelve concurrent `registerSource` calls on one day with cap 3 admitted **10**. `admitIndexedSource` counts the day's audit rows and then inserts, inside separate transactions with no lock. One sweep limits itself in process, so the practical overshoot is small, but the row's acceptance ("concurrent admission at the daily boundary") fails as built.

## 5. Follow-up fixes built on top of #2426 and #2427

Three commits, each with tests; gate run locally on all three together (typecheck, token audit, migration lint, deploy triggers, full vitest, build) and `e2e/jobs-results.e2e.ts` against local MySQL:

1. **Company jobs and whole words** (`server/search.ts`, `shared/jobTitleTerms.ts`): a search that names a directory company lists its own open jobs first; the bounded read is ordered the way the ranking orders it; a term is a word (bound `REGEXP_LIKE` patterns from the same reader the ranking uses, with the #2427 `LIKE` reading as the fallback if the pattern statement fails); a term the title does not say may be the company's name; a search typed without accents finds an accented title. The exported API and every test of #2427 are kept.
2. **None, not "Try again"** (`server/jobSources/careerBoards.ts`, `officialCareers.ts`, `DiscoveredCompanyJobs.tsx`): a tenant the provider does not host is absent; an official page the site refuses (401, 403, 451) or no longer has (410) is skipped; the degraded screen also shows the company's site and the request button.
3. **Same-site redirects** (`server/jobSources/fetch.ts`, `careerRead.ts`, `officialCareers.ts`): the guarded fetcher still follows nothing but tells a page read where a redirect points; the career reader follows at most 3 redirects that stay on the same registrable domain, through the same guarded fetcher, checking each host's robots.txt again.

## 6. Sources: what the employers named in D-500 run on (for `JOBS-sources-review`)

One careers page and one robots.txt per company, read Dec 9 2026 with our crawler name:

| Employer | Careers system seen | robots.txt for the careers page | Note |
|---|---|---|---|
| Razorpay | Greenhouse (`razorpaysoftwareprivatelimited`) | allowed | 17 jobs through the public board feed; missed only because of section 3 |
| Neutrinos | Keka | allowed | D-496 |
| Wipro | SAP SuccessFactors (`careers.wipro.com`) | allowed | on the review list |
| Microsoft | Eightfold (`apply.careers.microsoft.com`) | `Allow: /careers` | on the review list |
| Accenture | own search page, links Workday | allowed | Workday, see section 7 |
| Google | own (`google.com/about/careers`) | allowed | no structured job data in the page's HTML |
| Amazon | own (`amazon.jobs`, answered at `atoz.amazon`) | allowed | same |
| Deloitte | own (`apply.deloitte.com`) | `Allow: /*/careers`, 17 sitemaps | sitemaps may list job pages |
| TCS, Infosys | not readable | **HTTP 403 for the page and for robots.txt** | permanent careers-link-plus-request |
| Flipkart, Swiggy | own, rendered in the browser | no robots.txt file | |
| Zomato | no answer in 20 s | | |

## 7. Workday: what its robots.txt, its pages and its terms actually say (evidence under D-469 (4))

D-469 (1) rests on two findings: a robots.txt request that answered HTTP 422, and Workday's site terms. Read on Dec 9 2026:

**Robots.** A 422 is not a robots answer. Two tenants' own addresses answered 200 and **allow every crawler on the public career site**:

```
# https://nvidia.wd5.myworkdayjobs.com/robots.txt  (HTTP 200)
Sitemap: https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/siteMap.xml

User-agent: *
Allow: /NVIDIAExternalCareerSite/
Disallow: /NVIDIAExternalCareerSiteResearch/
Disallow: /talentcommunity/
Disallow: /NVIDIARecruitAds/
Disallow: /refreshFacet/
```

`https://salesforce.wd12.myworkdayjobs.com/robots.txt` answers the same way, with nine `Sitemap:` lines and an `Allow:` for each public career site. (`walmart.wd5` answered 422 once, as D-469 saw.)

**What the allowed pages hold.** The sitemap above lists 100 job pages. One of them, read once, is 19 KB of HTML with one schema.org `JobPosting` block: title, `datePosted`, `employmentType`, `jobLocation`, `hiringOrganization`, `identifier` and the full description. That is the data D-452 (3) describes: "schema.org `JobPosting`, which companies publish so job search engines can index them".

**It throttles hard.** After about 8 requests to four tenants in 15 minutes, every Workday host answered **HTTP 429** to this address, robots.txt included, and no further request was sent. Under D-452 (4) ("backoff on 429 or 403") a reader from one address would spend most of its time backed off.

**Terms.** Workday's Online Terms of Service (last updated 08/13/2026, `https://www.workday.com/en-us/legal/site-terms.html`) say:
- scope: "apply to your access to and use of (a) the website located at www.workday.com and all associated web pages, websites and corresponding social media pages, (b) any web pages, websites, corresponding social media pages, materials, or other documents (including all content therein) that directly reference these Terms, (c) the Community (as defined below), and (d) the Workday APIs (as defined below)";
- prohibited: "Use any data mining, robots or similar data gathering or extraction methods designed to scrape or extract data from our Sites"; "Develop or use any applications that interact with our Sites without our prior written consent"; "Bypass or ignore instructions contained in our robots.txt file".

The job page read above does not mention or link these terms. Whether an employer's career site on `myworkdayjobs.com` is one of "our Sites" is not stated in the text. That is a legal reading, not an engineering one.

**What this does and does not say.** It does not reopen D-469: Workday stays unread. It corrects the robots half of the record (career sites allow crawlers and publish job sitemaps), adds the throttle, and puts the exact terms text in front of the owner, who alone can rule (D-452 (4) needs both halves). Even with a yes, the throttle means Workday-hosted jobs are better taken from Common Crawl's copy of those pages (already on the `JOBS-sources-review` list) than from Workday's servers.

**SmartRecruiters is unchanged.** `https://api.smartrecruiters.com/robots.txt` still reads `User-agent: LinkedInBot / Allow: /v1/companies/` then `User-agent: * / Disallow: /` (D-424 (4) stands).

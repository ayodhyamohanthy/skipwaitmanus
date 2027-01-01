# SEARCH-every-company: every company, its careers jobs and a referral request (D-431)

> Read `docs/BRIEF.md` first. Three rows, each claimed through the picker. Builds on D-360, D-363, D-423 and D-424.

## Owner's words (Dec 1 2026)

"company search should work all copanies and their career jobs should reflect and seekers can ask for referrals (cta)", after "i want the first experience to be the best experience not a prototype experience . build", and "you build what we have pending. do as automated as possible".

## Live check that opened this (Dec 1 2026, web `55f7eaab0`)

`GET /api/search?q=<name>` and `GET /api/discovered-companies/jobs?domain=&name=` on skipwait.me:

| Query | Search result | Careers jobs |
|---|---|---|
| Stripe | directory company | 8 (directory catalog) |
| Figma | discovered `figma.com` | 138 (Greenhouse) |
| Notion | **none: read as a job title** | 177 on Ashby when asked by domain (`notion.so`) |
| Rippling | **none: read as a job title** | none (own ATS) |
| Zalando, Postman, Razorpay, Swiggy | discovered | **none** (boards the reader does not support) |

At the opening live check, the request button was built but off (`DISCOVERED_REQUEST_ENABLED = false`, merged in #1823 with 68 MySQL journeys). D-431 supplies its release word; the release branch enables it only through sandbox CI and the protected release path below.

## Rows

### SEARCH-worldwide-request-release (Tier 1, switch `DISCOVERED_REQUEST_ENABLED`)
The owner's release word is D-431. Do the D-393 sandbox acceptance named in `SEARCH-worldwide-gaps.md`:
- a demo seeker picks a discovered company and sends a request with an optional job link from `/ask`;
- the request waits free (no debit, D-034);
- the company joins the directory only from its verified official domain;
- the admin sees the addition.

Add or extend the e2e journey and take captures at 1280 and 390. Then flip the switch in `shared/companies.ts`, change nothing else, and run the live check plus a 24 h Sentry watch. Rollback: false. Copy stays honest: no referrer yet, the request waits free, and no promise of a referral (D-153, D-323).

Release candidate verification (December 1, `GPT-6.1 Sol · 4a88`): the preserved sandbox regression and released-route MySQL journey cover verified-domain admission, zero waiting debits, administrator-only additions and no demo-to-real delivery. Five focused local suites pass 91 tests; typecheck, production build, design-token audit, migration lint, deploy-trigger coverage and scope check pass. No local MySQL/Docker executable is available, so the real-MySQL journey must pass required CI before landing. Canonical 1280/390 captures and the post-release 24-hour Sentry watch remain unverified; a pre-release route query is not that watch.

Make-green evidence (December 2, `Cline GPT-6 · 5111`): [prior CI 46699866239](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46699866239) passed 98 real-MySQL/browser journeys, including both discovered-request scenarios, but five assertions in four unit-test files still assumed the request switch was off. The integrated tree reproduced those five failures, then passed 96 tests in seven focused files after preserving explicit rollback coverage, checking the released exact-company handoff and administrator-only default route, and adding the newly active admin read to its fixture. Typecheck, token audit, migration lint and deploy-trigger checks pass. Full integrated gate, new-head required CI and canonical acceptance remain separate; no release completion is inferred from the earlier run.

### SEARCH-find-every-company (Tier 2)
A company name that is also a word or product (Notion, Rippling, Square, Box) still returns the company. When company discovery finds an exact-name match, show the company alongside any job-title results instead of hiding it behind the job-title reading. Add red-first fixtures for Notion and Rippling, keep the existing classification tests, and run a live check after release. No new source or key (D-031).

Implementation scope: `server/companyDiscovery.ts`, `server/companyDiscoverySources.ts`, their focused tests, `server/search.test.ts`, this packet and this row's `assignments.json` scope. Keep the existing exported discovery/search contracts. After the normal Wikidata pass, one bounded company-class search may recover an exact name; only a typed, exact-name company's own English Wikipedia article may supply a missing website, and only one unambiguous matching registrable domain is accepted. Provider schemas, four-second request deadlines, existing budget/concurrency/breaker/cache limits, partial-result degradation and product/place rejection remain. No migration, dependency, config, activation or charging change. Verify the preserved red fixtures, discovery/search/route consumers, typecheck and build before the protected PR; canonical release acceptance stays separate.

### SEARCH-jobs-more-sources (Tier 2)
Read more permitted, keyless careers sources with the D-424 (3) ownership proof (the board must prove it is the company's), the same caps, filters and level/function classifiers, and honest states. Robots and terms were checked Dec 2, 2026; re-check each at build time and record it here:

| Source | Status |
|---|---|
| Workable (`apply.workable.com`) | robots allows all |
| Personio tenant feed (`<slug>.jobs.personio.de`) | `Allow: /` |
| BambooHR (`<slug>.bamboohr.com`) | Adapter disabled; Terms §4.2 restricts robots/spiders from monitoring or copying Service content except customer-data export under the docs. [Official terms](https://www.bamboohr.com/legal/terms-of-service) were checked Dec 2, 2026; last updated Sep 18, 2026. |
| Rippling ATS (`ats.rippling.com`) | Adapter disabled; [Customer Terms §2.6](https://static-assets.ripplingcdn.com/legal/en-US/customer_terms_of_service.html) (last updated Nov 4, 2026) restrict automated systems and scraping (checked Dec 2 2026), although robots allows the public path; not read under D-424 (4)/D-423. |
| Teamtailor career sites | disallows only app paths |
| Recruitee tenant (`<slug>.recruitee.com`) | no robots; `api.recruitee.com` disallows all and is not used |
| schema.org `JobPosting` on the company's own official careers page | only where that site's robots allow, e.g. `jobs.zalando.com` allows |
| Workday (`myworkdayjobs.com`) | only if its robots and terms permit; the Dec 1 check did not load |

- SmartRecruiters stays unread (D-424 (4)).
- A board that fails answers "couldn't reach" with a retry.
- A company with no readable source answers "No listed jobs we can read yet" with its careers link.
- Every one of those states still offers the referral request (row above).


### SEARCH-careers-site-detect (Tier 2)
Owner, Dec 1 2026 (later the same day): "look how linkedin and other job boards get jobs from different companies and implement".

**How the large boards get jobs** (researched Dec 1):
- **LinkedIn** shows free "Basic Jobs" taken in from partner ATSs, partner job boards and company career sites, and its paid Job Wrapping "scans your company's career site" ([LinkedIn Job Posting overview](https://learn.microsoft.com/en-us/linkedin/talent/job-postings/job-posting-overview), [Manatal on job wrapping](https://support.manatal.com/docs/linkedin-job-wrapping)).
- **Indeed** takes XML feeds pushed by employers and ATSs and, where no integration exists, keeps scanning public career sites ([Indeed XML feed guide](https://docs.indeed.com/job-sync-xml/xml-feed), [Indeed: what is aggregation](https://uk.indeed.com/help/employers/articles/what-is-aggregation)).
- **Google for Jobs** crawls each job's own page and reads its schema.org `JobPosting` structured data ([Google JobPosting docs](https://developers.google.com/search/docs/appearance/structured-data/job-posting)).

Pushed feeds and paid partnerships are not available to SkipWait (D-031). The free, permitted equivalents are the two below.

**What this row builds**, all read-only, keyless, honouring robots.txt and crawl delays, with a named user agent, bounded and cached:
1. **Find the careers page** from the company's official domain: the homepage's Careers or Jobs link, the common paths (`/careers`, `/jobs`, `careers.` and `jobs.` subdomains), and the site's own sitemap.
2. **Detect the ATS** from that page's job links, embeds and scripts: Greenhouse, Lever, Ashby, Workable, Recruitee, Personio, BambooHR, Teamtailor, Rippling, Workday, iCIMS, JazzHR, Breezy and SmartRecruiters. Return the provider and board slug, and read the board through its existing or new reader. A board found this way is proven the company's because the link comes from the company's own official domain (D-424 (3)). SmartRecruiters is detected but still not read (D-424 (4)).
3. **Read structured job data, as Google for Jobs does:** where no readable ATS is found, take the job pages linked from the careers page or listed in the site's sitemap, and read each page's `JobPosting` JSON-LD. Only on the company's own domain, only where robots.txt allows, within the same caps.
4. **Always show the careers link (D-432 (1)):** once the official careers page is found, the company page shows "Open <company>'s careers page", with or without readable jobs (`client/src/pages/explore/CareersPageLink.tsx`).
5. **Cache what was found** per company (provider, slug or careers page, and when it was checked), so a page view never crawls. Refresh with the existing scheduled-job pattern.

#### December 3 continuation ruling (D-200/D-309/D-378; D-457 checked)

The workspace-only block is cleared by the official unblock ruling in
`docs/DECISIONS.md`, "December 3 careers-site published-carrier ruling".
Continue from the current origin tip of `agent/queue/search-careers-site-detect`:
`413387a87` already publishes discovery, JobPosting, cache/refresh and route
implementation. Preserve those commits and inspect their tests; do not restart
from the older claims-only report. The predecessor's unpublished local files
remain untouched. If its branch is occupied, the next official picker holder
uses a detached separate worktree and reconciles remote changes before a normal
push to the same carrier. No second claim or duplicate task follows.

Finish and prove the official careers link in the existing company flow, then
run focused contracts/route/scheduler and job-reader tests, required CI and
signed-in canonical desktop/phone acceptance. Existing owned paths are not an
excuse to omit the published `shared/careersSite.ts`, route registration and
scheduled-job contracts from inspection. D-452 supersedes the older source
examples above: detection never authorizes reading Rippling's prohibited API,
SmartRecruiters or another restricted source. Keep hourly/freshness rules,
robots/crawl delays, keyless bounded reads and complete results or an honest
retry; do not cache partial lists as complete.

10/10 precheck: seekers and referrers on desktop and phone, direct/company-search
entry, keyboard/screen reader, supported languages and slow/offline networks
get a usable official careers link and honest jobs/empty/error states without
invented records or a new charge. This ruling supplies no runtime, permission,
complete-list or live-journey acceptance; only actually tested states count.

#### What landed (Dec 3, Claude Code · abf4)

Merged current main (`careers-site-refresh` sits before `jobs-index-sweep`, which stays last). All new reading is behind **`CAREERS_SITE_ENABLED` (false, `shared/careersSite.ts`)**: off, the worldwide lookup is unchanged, the refresh reports `flag_off`, `GET /api/careers-site` answers 404 and no link renders. The packet named no switch; a released switch (`DISCOVERED_JOBS_ENABLED`) covers reading boards, not crawling homepages, sitemaps and job pages, so the new reads start off (AGENTS.md rule 9) and `SEARCH-careers-site-release` turns them on.

Reuse, not duplication: every read goes through main's `server/jobSources/careerRead.ts` (`careerIo`, `permittedCareerRead`: robots.txt, one second per host, the `JOB_SOURCE_USER_AGENT` crawler name with its contact URL, at most three guarded same-site redirects with destination robots checks, byte caps; D-500 follow-up, PR #2431) and the existing Greenhouse/Ashby/Lever (`probeBoard`) and Workable/Personio/Teamtailor/Recruitee (`probeCareerBoard`) readers. `server/careersSiteJsonLd.ts` keeps its own JobPosting parser because a single job page may omit `url` and `hiringOrganization`, which main's careers-listing parser (`careerPage.ts`) requires.

D-452 source audit (tests in `server/careersSite.test.ts`): SmartRecruiters, BambooHR, Rippling, Workday, iCIMS, JazzHR and Breezy boards linked from a careers page are kept as the careers link but never requested (not even robots.txt); a job page robots.txt disallows is never read and no partial list is shown; a host that answers 429 or 403 gets no request for an hour; free, keyless sources only. Added in this step: the back-off, a guessed path (`/careers`, `careers.`) counts only when it names a board or reads as a careers page (no soft "not found" page becomes a link), and a JobPosting list is dated by when its pages were read and re-read hourly (D-452 (8)).

The careers link (D-432 (1)): `CareersPageLink.tsx`, ported from handoff `3ab83cadf` and verified: a contract-checked https page only, accessible name "Open <company>'s careers page (opens in a new tab)", reachable by Tab, 44 px target; nothing while unknown, loading, offline or failed. On a worldwide company with no readable jobs it replaces the bare website link; beside a degraded board it stays as the way to the jobs. [Captures](../../design/goal-ui/captures/search-careers-site-detect/) at 1280 and 390 (found, keyboard focus, none, error) from a local client with fixtures.

### SEARCH-careers-site-release (Tier 2, switch `CAREERS_SITE_ENABLED`, off)
Turn on what `SEARCH-careers-site-detect` built: `CAREERS_SITE_ENABLED = true` in `shared/careersSite.ts`, nothing else; `false` is the one-line rollback. Before the flip:
1. Update only the tests that pin the off state (`server/careersSiteRoutes.test.ts`, `client/src/pages/explore/careersPageLink.test.tsx`), keeping an explicit rollback case that false still 404s and renders no link.
2. A sandbox run (never production) with the switch on against about ten real companies of each kind: a homepage linking a Greenhouse, Lever or Ashby board; a Workable, Personio, Teamtailor or Recruitee tenant; a JobPosting-only site; a SmartRecruiters or Workday site (link shown, board never requested); a site with no careers page. Record each request's host and path and check every one was allowed by that host's robots.txt.
3. Decide the first view of a company with no readable board: the site check can outlast the 12 s lookup deadline, so that view answers "We couldn't reach … Try again" once (degraded is never cached; the retry reads the finished check). Accept it with evidence or wait longer for the check.
4. The cache is per process: with several containers each checks once a day per viewed company. Fine at today's scale; record the request count from the sandbox run.

After deploy: captures at 1280 and 390 on skipwait.me of a company page with its careers link, `GET /api/careers-site?name=&domain=` answering 200, and 24 hours of Sentry with no new issue from `/api/careers-site` or the worldwide lookup.

#### December 4 takeover plan and 10/10 precheck

Human moment: a seeker opening a company's jobs wants the real employer careers
link, not a careers-page product or tracking destination; uncertainty must never
be presented or cached as "none". First and repeat visits, desktop/phone,
keyboard/screen reader, supported languages, any country and slow/offline states
must preserve that trust and the existing referral path, without invented jobs.
Human: reduce psychological entropy (Hirsh, Mar & Peterson, 2012;
`docs/PSYCHOLOGY.md`) with an honest destination or retry, not false certainty;
the seeker should thank us if shown exactly how it works. No new UI, capture or
8/8 Gauge result is claimed by this backend proof.
Under D-153/D-432/D-452 and D-370 full-edit scope, the activation-only plan above
also requires narrowly scoped source repairs in `@server/careersSiteDetect.ts`
and `@server/careersSite.ts`, red-first cases in `@server/careersSiteDetect.test.ts`
and new focused `@server/careersSite.release.test.ts`; no unrelated refactor.
Typed exports/API, schema/migrations, money, UI and dependencies remain unchanged;
robots, source permissions and host backoff are not relaxed. The switch stays off.
Plan: prove destination selection and uncached uncertainty, then the real-provider
sandbox matrix, full gate/build, required CI and canonical/24 h acceptance.
[Local proof](../../design/goal-ui/captures/search-careers-site-release/PROOF.md)
records only completed checks, not a release-ready or live-journey claim.

#### December 4 audit and timeout/retry proof

Source checkpoint `1c4b6b875`, integrated HEAD `f304efef6`, is followed by a reviewed
sandbox audit script/test/receipt and `server/discoveredCompanyJobs.careersRetry.test.ts`.
The audit ran once: exit 1,
**INCOMPLETE** matrix (10 companies, 80 guarded attempts; 3 found, 6 degraded,
1 none; 20 local-route HTTP 200s). Zero policy errors/restricted attempts do not
prove provider coverage: only `example.com` covers a matrix case (no careers).
The final seven-file rerun passes 156/156 (including timeout/retry, release, route
and client cases); the harness rerun passes 8/8. These selections overlap the
earlier 123/123 and 117/117 runs and are not additive. Integrated verification
passes typecheck, build, the 503-file token audit, migration lint (Bash 5.3.20),
deploy-trigger coverage and diff checks; 19 affected files pass 309 tests.
The full suite **TIMED OUT at 1,200,000 ms: NOT PASS** (28 completed files,
1,346 passed, 1 skipped, 0 reported failures; no final summary or process exit).
Next, find proper provider examples without relaxing robots, cross-site redirect refusal or
one-hour host backoff; the incomplete matrix is not an external global blocker.
The [proof](../../design/goal-ui/captures/search-careers-site-release/PROOF.md)
retains root-relative replay commands, source digests, existing build warnings and the
committed-diff-only scope result. Source/verification artifacts are now committed
and pushed at `385cd6833640589ba341d6650ab807cb88cff7ad` on
`agent/queue/search-careers-site-release`; complete committed scope passes with
five full-edit notices (the earlier four-notice check is historical, not equivalent).
The provider matrix and canonical/24 h acceptance remain unverified;
`CAREERS_SITE_ENABLED` stays false. No PR opened while acceptance is incomplete;
autoLand has no PR to land. A future candidate still needs complete acceptance,
a normal protected PR and its own exact required green CI.

#### December 4 published checkpoint and CI outcome

Primary confirmed `gh run view 47378586107`: [CI 47378586107](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47378586107)
**success** for exact `385cd6833640589ba341d6650ab807cb88cff7ad`, not the later docs
head. E2E journeys, typecheck, build, all three unit shards and the unit aggregate
passed; captures and plans were skipped, not UI or release proof. The local full-suite
**TIMEOUT/NOT PASS** above remains historical; the provider matrix is still incomplete.

Local coordination failures only: primary `--report red` timed out at 600,000 ms
without a confirming footer; the initial heartbeat also timed out at 120,000 ms.
Neither record is confirmed, and these environment/reporting failures assert no
new global task block. Primary will publish the shared PR #811 comment fallback;
no successful report, heartbeat or fallback comment is claimed here.

### SEARCH-jobs-index (Tier 2, D-432 (3), switch `JOBS_INDEX_ENABLED`, off)
Title search today reads only `catalogJobs` for the listed companies ("software engineer" returned 20 jobs from 2 companies on Nov 30). Grow that catalog worldwide:
1. A company whose Greenhouse, Ashby or Lever board passes the D-424 (3) proof (`server/discoveredJobBoards.ts`), or whose board `SEARCH-careers-site-detect` finds from its own official careers page, joins the directory from that verified official domain (the D-423 admission transaction) and gets a `companyJobSources` row with `status: verified`, the proof URL as `evidenceUrl` and a machine marker in the evidence. Never a namesake board, never SmartRecruiters.
2. The existing sync (`server/jobSources/sync.ts`) fills `catalogJobs` with the same level/function classifiers, so `/api/search` title results and `/jobs` reach those jobs with no new read path.
3. A scheduled sweep (`server/scheduledJobRegistry.ts`, existing lease pattern) adds at most 200 companies a day: first companies seekers searched for (worldwide discovery picks), then `SEARCH-board-discovery` candidates once that row lands, then company discovery results. Robots and crawl delays honoured, named user agent, cached; a page view never crawls. **Cap ladder (D-465 (5)):** the cap is one config value that rises 200, then 1,000, then 5,000 a day, each step only after 7 days with fewer than 1% failed or throttled reads and no new cost; a test pins that a step never skips.
4. If the machine marker needs a column, that is a separate Tier 1 migration row registered first (next free SQL number at build time); prefer the existing columns.

**As built (Dec 3, Claude Code · 4e76):** the machine marker is the evidence URL fragment `#skipwait-jobs-index-proof-v1`, so no column was needed. The cap is read, never typed: each run reads its `jobs_index.run` audit rows (cap used, requests sent, failed, throttled; kept 30 days) and `jobsIndexDailyCap` (`shared/jobsIndex.ts`) steps 200 → 1,000 → 5,000 one step at a time, after 7 days held with a run in each of those days, at least 1,000 reads and fewer than 1% failed or throttled; a step at 1% or more drops back one; `JOBS_INDEX_CAP_CEILING` holds it below a step if one would bring a cost of our own. A run checks 20, 84 or 417 companies an hour by step, within its two-minute budget, so the top step is a ceiling, not a promise. Candidate order: REACH-backend's resolved searches (last 30 days), seekers' suggestions with a website, directory companies with no verified source, then a curated seed. A nameless candidate (a search pick's domain or a suggestion) gets a name only from the D-423 company lookup's exact official-domain match, one lookup at a time. Reads (D-452 (4)): user agent `skipwait.me job catalog (+https://skipwait.me/contact)`, robots.txt per host (a 403 or 429 robots.txt is unreachable), one request at a time per host with its crawl delay, and a 429 or 403 leaves that host alone for an hour and ends the run's new checks. The catalog sync re-reads every verified board hourly (D-452 (8)); conditional reads need a stored validator, so they are the separate rows `SEARCH-board-validator-migration` and `SEARCH-board-conditional-reads` below.

Tests red first: proof pass adds company + source once (replay adds nothing); proof fail adds nothing; daily cap; switch off adds nothing. Acceptance: required CI; then with the switch on in a sandbox, "software engineer" returns jobs from more than 2 companies.
**10/10 user precheck (D-437):** a seeker entering a company, title, URL or description from any supported language, country, device or entry path should get real, current jobs only from a board proven to belong to the company's official domain, then have an honest next step. First and repeat searches must stay useful with keyboard/screen-reader operation in the owning UI, no-results, malformed input, stale cache, provider timeout, slow/offline network and switch-off; a partial or failed board is never called empty, and existing search/request paths remain usable. The index itself is background-only (a page view never crawls), bounded to 200 new companies per UTC day, replay-safe, privacy-minimal and honest about source freshness. Prove the source/domain boundary, cap and replay under concurrency, provider failure/retry and disabled behavior; then prove in the sandbox with the switch on that title search returns jobs from more than two companies. Desktop/phone journey captures and assistive-technology checks belong to the composed `/jobs` owner and remain required there; this backend task cannot claim them.

**Resolved by D-453 (Dec 3); kept for history.** **Implementation blocker found during takeover (Dec 2):** current `GET /api/search` and `/api/companies/search` return discoveries but persist no selected-company search events, and the client selection is in-memory. No durable search-pick feed exists for the required first-priority source. The planned careers detector has no landed result store/interface at this base, so its evidence cannot yet be consumed either. `SEARCH-jobs-index` does not own those route/client/detector boundaries; do not substitute send-time company admissions for search intent or invent a new persistence/collection contract inside this row. Resolve with a file-owned upstream pick-source contract/row (and any needed migration-first registration) before claiming the D-432 candidate-priority acceptance. The row may still build independently against already durable company/source inputs, but its full acceptance remains blocked until that source exists.

### SEARCH-jobs-index-release (Tier 2, `JOBS_INDEX_ENABLED`, true since December 10, 2026)

#### December 9 dependency ruling and executable acceptance (Cline · fd26)

Official unblock `affe8a4fe`, main `2241271122`, and existing release
[draft #2362](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2362) at
`b9fb2301e` were inspected against current instructions and decisions through
D-480. Continue that carrier; preserve the inherited preflight/49-test receipt
when merging this ruling. The December 8 claim that conditional reads remain
unfinished is superseded by observed merged [#2271](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2271),
final head `49ace6011`, merge `dcda08d18`, green [final-head CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47723209493),
green [main CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47723791117)
and exact [API convergence](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47723791099/job/146320068166).
The existing MySQL 12-case and guarded 200→304 sandbox proofs remain recorded
below; no live scheduled 304 is claimed. Keep the dependency edge; reconcile
only that completed prerequisite's stale status. The release stays `todo` on
`agent/queue/search-jobs-index-release`, checked through D-480, with its switch off.

The existing draft promises a real-MySQL admission → catalog sync → title-search
proof and concurrent-cap regression. Its exact release ownership now includes
`@server/jobsIndex.ts`, `@server/jobsIndex.test.ts`,
`@server/jobsIndexSweep.test.ts` and `@e2e/jobs-index.e2e.ts`, plus its affected
documentation. First reproduce concurrency at the daily boundary: distinct
companies cannot both spend the last admission, same-source retries add nothing,
and rollback leaves no company/domain/source/audit fragment. Preserve D-423
admission, D-424 ownership proof, source permissions, robots/backoff and the
D-465 cap ladder. Add proof-failure, source conflict and switch-off cases, then
run the enabled sandbox sweep through the production catalog sync/title-search
store so `software engineer` returns jobs from more than two companies. Fixtures
prove contracts only; record permitted provider reads separately. Repair the
owning admission transaction only if the regression proves a defect; a necessary
schema change must first use the migration-first handoff. No parallel index,
new provider, dependency, guessed freshness or lower cap test is a substitute.

10/10: seekers get current jobs for the right employer and an honest next step
on first/repeat visits, any language/country/device/entry path, keyboard and
screen reader, and empty/error/slow/offline states; referrers trust the employer
and source. Human: effort reduction and uncertainty reduction
(`docs/PSYCHOLOGY.md`) require real source, cap and replay evidence. Background
reads never run on page views. Existing composed UI acceptance remains required.

After those checks, use protected final-runtime CI and the existing activation
and canonical 1280/390 acceptance. D-497 supersedes the watch gate: flip once the
row's own exact-commit proof passes, verify it live, then monitor Sentry for 24
hours without holding the row open; `false` remains rollback. This ruling changes
no runtime or switch. The prior green release-head CI covers a packet-only
checkpoint, not the missing scenario. Earlier macOS EPERM through the required
shared symlink is historical local-run evidence, not a task block.

Inherited focused-test receipt: the preceding `GPT-6.1 Sol · d836` status recorded
49/49 tests across `shared/jobsIndex` and `server/jobsIndexSweep`. Preserve this as
historical unit-test evidence only; it does not establish the real-MySQL admission
race, rollback, or catalog-to-title-search acceptance required by this ruling.

#### December 9 integration read receipt (GPT-6.1 Sol · c3f0)

Main `de92a3b04a4cfc1ad1aa28626e95364ed6e56736`, claim `2a7afc803`, current
BRIEF/PRD/AGENTS/COLLABORATION/BUILD_CONTINUITY/BUGFREE_GATE/KIT instructions,
this packet and D-423/D-424/D-432/D-452/D-453/D-465/D-475/D-497/D-500 were read.
Prior #2271 merged as `dcda08d18` with the proof above; #2362 remains packet-only
and retains its inherited receipts. Growth loop L1: broader proven-company jobs
help seekers find the right employer and take an honest referral next step.
The existing D-437 10/10 precheck and Human effort/uncertainty-reduction principle
above remain the acceptance target. This bounded step merges main and updates
only `@docs/plans/SEARCH-every-company.md`; no contract, runtime, schema,
dependency or switch change. Next: real-MySQL daily-cap concurrency/replay/rollback
regression, then enabled admission → catalog sync → title search across more than
two companies; permitted-provider and desktop/phone canonical proof remain
unfinished. D-500 changes queue priority, not source permissions; D-497 makes the
24-hour watch post-flip monitoring only. `JOBS_INDEX_ENABLED` stays false.

Focused baseline: native Node with the existing shared Vitest runner passed
`shared/jobsIndex.test.ts` (16), `server/jobsIndex.test.ts` (23) and
`server/jobsIndexSweep.test.ts` (33): 3 files, 72 tests, exit 0 in 95.26 seconds.
`git diff --check` and the staged packet delta against integrated main pass.
The staged check against the older branch head flags only main's unchanged
`scripts/scopeCheck.test.ts` blank EOF line; no test file was edited. Main then
advanced to `40e926a0d` with an identical tree; that merge preserves these results.
These unit baselines do not establish the pending real-MySQL or release proof.

#### December 10 release build (Claude Code · db76, takeover `39aceee2a`)

Current main, instructions and decisions through D-503, the previous outcome
(Cline · fd26's unblock, GPT-6.1 Sol · c3f0's receipts) and this packet were read.
The ruling above is followed step by step.

1. **The race, reproduced first.** `e2e/jobs-index.e2e.ts` copies the production
   table definitions from the prepared e2e schema into a throwaway MySQL 8 database.
   With one place left in the day, two admissions for different companies both
   answered `added` (red at `8c9df0bf6`): the admission's daily count was a snapshot
   read, so each saw the last place free.
2. **The repair, in the owning admission transaction (`35eb4f949`).** Inside the
   admission, `countIndexAdditions` now counts through
   `operational_activity_action_idx` with `FOR UPDATE`. It locks only the index's
   own `jobs_index.source_added` rows and the gap after them, so a second admission
   waits for the first and then counts it; other audit actions are never locked.
   Before any addition exists that day, both locking reads share one gap and InnoDB
   rolls one back as a deadlock. The store now retries a deadlock or lock timeout
   (1213, 1205) the way it already retried a duplicate key: the whole transaction is
   rolled back first, up to three attempts. The sweep's own count stays a plain read.
   No schema change, new provider, dependency or lower cap.
3. **MySQL proof (11 cases, all green).**
   - The last-place race: one added, the other refused with nothing written.
   - A three-way first-ever race with one place: one added, two deadlock losers
     retried and refused.
   - The same board admitted twice at once: added once, retry already indexed.
   - A failure mid-admission rolls back the company, domain, source and audit together.
   - Source conflict, hidden company, already indexed, the UTC day boundary, proof
     failure (none, degraded, untrusted name, invalid input) and switch off.
   - Both race tests fail without the repair and passed 6 of 6 repeats with it.
   - Unit suites: 74 tests, including the lock retry and its three-attempt limit.
4. **Switched on, end to end (`ddc6782d4`).** The test points `getDb` at a throwaway
   copy of every prepared table, from a worker of its own. With the switch on,
   these production factories run with fixture provider answers only:
   - The sweep's MySQL store and the admission store admit the three fictional
     Greenhouse boards that prove their company by job links on its own domain.
   - They cache the unproven board and the unreachable one, and add nothing on a
     second run.
   - The production catalog sync store loads exactly those three boards and
     publishes their jobs.
   - The `/jobs` title search returns the four "software engineer" roles at all
     three companies, with no referrer invented.
5. **Permitted real reads, recorded separately (sandbox, 2026-12-10 06:14 UTC).**
   The production sweep ran with its robots.txt gate, host pacing and read meter.
   Its inputs were the first six curated seed companies, a throwaway database and
   no fixtures:
   - All six were admitted with a verified Greenhouse source: airbnb, figma,
     dropbox, robinhood, reddit, pinterest.
   - The run made 13 reads (robots.txt included), with 0 failed and 0 throttled,
     and recorded `{"cap":200,"reads":13,"failed":0,"throttled":0}`.
   - The production `job-catalog-sync` then published 909 open jobs: 182, 147, 92,
     184, 172 and 132.
   - "software engineer" returned 155 jobs; the first page spanned five companies.
   - No board outside Greenhouse, Ashby or Lever was read, and nothing was written
     outside the throwaway database.
6. **Flip.** `JOBS_INDEX_ENABLED = true` (`shared/jobsIndex.ts`). The pin
   (`shared/jobsIndex.test.ts`) was red first. The registration test now proves the
   released hourly job reaches its store, rather than skipping as `flag_off`.
   `false` stays the rollback: the sweep stops before any read, and boards already
   indexed keep syncing.

**Live baseline before release:** `GET https://skipwait.me/api/jobs/results?q=software%20engineer`
answered 200 with `total` 506 (2026-12-10, before deploy). The first hourly sweep
after deploy admits at most 200 companies that day, and the next catalog sync
fills their jobs. The live check compares this total and records the run's
`jobs_index.run` row. D-497 makes the 24-hour Sentry watch post-flip monitoring
only.

Human: effort reduction and uncertainty reduction (`docs/PSYCHOLOGY.md`). A
seeker's title search reaches jobs at many more real employers, each one proven
to belong to the company's own domain. Gauge: intent 2 · win 2 (more real jobs
on the first search) · trust 2 (proven sources only, honest referrer presence)
· return 1 (the catalog grows daily) = 7/8. Agent: read 2 (the same public
`/api/jobs/results` and `/api/search`) · act 0 (background job, no new
action) = 2/4. Growth loop L1.

### SEARCH-board-validator-migration (Tier 1, D-452 (8))
All three board APIs the catalog reads send an `ETag` and answer `If-None-Match` with `304 Not Modified` and no body (checked Dec 3 2026 against `boards-api.greenhouse.io`, `api.lever.co` and `api.ashbyhq.com`). This row adds nullable `companyJobSources.etag VARCHAR(255)` through `0136_company_job_source_validator.sql`: guarded apply/replay, no backfill, no reader or activation. Production migration proof precedes schema-dependent code; the existing conditional-reader row owns the matching Drizzle/readiness declarations with their first consumer, following the `SESSION-per-device` migration-first handoff.

#### 0136 contract, precheck and execution scope

For a seeker finding current jobs, an employee reviewing them or an administrator
maintaining coverage, this storage-only step must preserve every existing source,
job, timestamp, permission and request across devices, entry paths, countries and
supported languages. Keyboard/screen-reader, slow-network and offline experiences
stay unchanged; this is not proof of their separate audience journeys. Trust means
no invented freshness, source fetch, charge or change to a cached job list.

Main `7ea5c5b8970a332b330e68f4995585611924d62d`, current instructions and
decisions through D-468, the prior #2105 outcome and this packet were read.
No prior implementation/PR exists on claim `64ca6ea3c`. Main, all published
migration paths and open PR files ended at 0135 before reservation on December 4.
The existing conditional-reader carrier has no published branch or PR.

- Targets: `@drizzle/deploy/0136_company_job_source_validator.sql`,
  `@e2e/company-job-source-validator-schema.e2e.ts`, this packet, the two affected
  rows in `@docs/plans/assignments.json` and the reservation in
  `@docs/KIT_V4_BUILD_PLAN.md` section 5. No new export, route, dependency or key.
- Contract: one ordinary nullable `VARCHAR(255)` column, default NULL, no generated
  expression or automatic value. Existing rows receive NULL, not an invented tag.
  A compatible column is retained, including all strong/weak validator bytes;
  incompatible type, length, nullability, default or generated attributes refuse
  visibly before DDL rather than rewriting the definition or data.
- Proof: isolated localhost MySQL 8 databases; legacy 0120 source/job fixtures;
  empty/populated apply-twice, exact old-row/timestamp preservation, stored-validator
  replay, 255-character round trip and drift refusal. Required exact-head CI and
  guarded production apply/checksum/schema evidence remain separate gates.
- Retry the identical migration after connection loss; never rewrite an applied
  file or clear its ledger receipt. On drift, retain storage and register a reviewed
  forward fix. Rollback retains the column and every stored validator.
- Migration-first handoff (D-200/D-314/D-370): no `drizzle/schema.ts` or
  `server/schemaReconcile.ts` edit in this SQL-only row. After recorded production
  proof, `SEARCH-board-conditional-reads` adds `etag` to `companyJobSources` and
  SELECT-only readiness metadata before using it. Boot must never run DDL.

#### Local migration proof (December 4, 2026)

SQL SHA-256: `76ed300a69e438715b83e2fcb4ba9945f7a97001e653c57cbc0bfb9e45e65424`.
The regression loads SQL during collection: before implementation it exited 1
with ENOENT at line 6. The DB-only temporary Playwright config then ran
`company-job-source-validator-schema.e2e.ts` against isolated localhost MySQL
Community 8.0.46 on port 33174: **8 passed (15.3s)**. Each test creates and drops
only its random database in nested finally cleanup; no application DB is used.
The official x86_64 archive's published MD5 matched before local execution;
no system service or existing database was changed.

Proof covers empty and populated apply twice, all legacy source/job rows,
timestamps, columns and indexes unchanged, no validator backfill, old-writer
inserts still defaulting NULL, byte-exact strong/weak/255-character tags surviving
replay, 256-character rejection, and five drift refusals (type, length,
nullability, default, generated expression) without changing rows or DDL.
Four focused Vitest files (`schemaDeployGuard`, `schemaReconcile`, `registerShape`,
`briefContract`) pass **102 tests**; migration lint, design-token audit,
deploy-trigger checks and the 660-row assignment validation pass.

`NODE_OPTIONS=--max-old-space-size=6144 pnpm check` and the separate strict
ES2022 typecheck of the e2e file pass. These are local results, not production
application or conditional-reader proof. Full suite/build, required CI, guarded
production checksum/schema evidence and canonical readiness remain unverified.


### SEARCH-board-conditional-reads (Tier 1, D-452 (8))
After the migration is live: the hourly catalog sync sends the stored validator; a 304 counts as a successful read (`lastFetchedAt` moves, no job changes, the source stays verified); a 200 replaces the validator only after its jobs are upserted and missing ones closed, so a failed write never hides a change. The guarded fetch forwards `If-None-Match` and reports the new `ETag`; no other header and no other host. Tests: 304 keeps every job and closes none; 200 updates jobs then the validator; a failed upsert keeps the old validator; a provider without an `ETag` reads in full as today. Acceptance: required CI; then in a sandbox, a second hourly run of an unchanged board sends `If-None-Match` and gets 304.

Owns the matching `companyJobSources.etag` declaration in `drizzle/schema.ts` and
its declaration/SELECT-only readiness metadata in `server/schemaReconcile.ts`.
Do not land these until 0136 production apply/checksum/schema proof is recorded;
the migration's merge alone does not establish that prerequisite.

#### December 6 implementation precheck (Codex GPT-6 · fe7b)

Seeker moment / 10/10: a fast current company-job list, first time and every
repeat, on any device, country, entry path or supported language, including
keyboard/screen-reader, slow and offline use. Preserve existing UI, access and
money behavior. A 304 preserves every job and count; failures never masquerade
as empty or fresh. Human: preserve truthful evidence of the last source check
(labour illusion, Buell & Norton 2011, cited in `docs/PSYCHOLOGY.md`); loop L1.

Base `4a2bce617cb49a83f1b9ccc191e7bfc8545f0261` includes main `27d24e590`;
decisions checked through D-477, with no newer conditional-read scope change.
Primary's migration evidence: 0136 first applied in run `47345572552`, job
`145087978472` (December 4, 13:45:06 UTC), SHA-256
`76ed300a69e438715b83e2fcb4ba9945f7a97001e653c57cbc0bfb9e45e65424`;
run `47545949786`, job `145756535710` (December 5, 17:14:53 UTC) validated
the ledger hash and skipped the applied migration. This worker has not made a
separate current production SQL read or observed a live 304.

Targets: `@drizzle/schema.ts` (etag only), `@server/schemaReconcile.ts` and
`@server/schemaReconcile.test.ts` (SELECT-only readiness),
`@server/jobSources/{fetch,greenhouse,ashby,lever,sync}.ts` and paired tests,
`@server/jobCatalogRoutes.ts` and paired test (stored page-open projection),
this subsection and only this row's scope/sync in `@docs/plans/assignments.json`.
Add a dedicated conditional JSON helper/result and a bounded single entity-tag
validator; retain unconditional `fetchGuardedJson`'s payload contract. Propagate
validator/304 through all three providers and Lever regions. A 304 only commits
source refresh metadata; a 200 commits validator/count/time after upsert and
closeMissing. Full 200 without a usable tag clears the old one. Preserve exact
strong/weak bytes (RFC 9110 §§8.8.3, 13.1.2, 15.4.5;
[official source](https://www.rfc-editor.org/rfc/rfc9110.html#name-if-none-match)).
Hourly and page-open source projections both carry tag/count. No public ETag,
new host/header API, redirect/DNS guard, robots/backoff, timing/admission, SQL,
dependency or environment change. Tests first, then focused seven-file Vitest
and memory-bounded `pnpm check`; full build/CI and sandbox second-read 304 proof
remain the primary's composed acceptance. Row remains `todo` until actual proof.

Local verification: red-first seven-file Vitest returned **49 failed / 118
passed** (167 total); failures covered absent validator/helper propagation,
304 preservation, store/page-open metadata and readiness. Implementation passed
all 167. A further structural-extra-options regression reproduced **1 failed /
38 passed** in the fetch suite: unconditional JSON/text wrappers now explicitly
suppress a stray `etag` rather than letting an object spread forward it. The
final focused run, including schema deploy guard and unchanged discovery/careers
readers, passed **221 tests in 10 files** (25.85 s). A failing response stream
returns `network_error`; no failed response changes jobs or successful freshness.
On 304 the original sent tag is retained byte-exact, including strong/weak form;
no body/JSON read, upsert, closure or `lastSeenAt` write occurs. Full responses
commit their usable tag (or NULL) only after every upsert and closure. Both hourly
and page-open projections preserve tag/count and Lever-region evidence without
publicly exposing validator metadata. Both memory-bounded
`NODE_OPTIONS=--max-old-space-size=6144 pnpm check` runs completed successfully
(exit 0), including the final runtime changes. Diff whitespace and assignment
isolation checks pass; only this row's `owns`/`syncedTo` changed, with status
still `todo`.
No commit, push, PR, build, full suite, live 304 or separate production SQL read
was performed by this implementation worker. Required CI, composed sandbox
second-read 304 proof and canonical release verification remain outstanding.

#### December 7 continuation scope (GPT-6.1 Sol · eabb)

Preserve `d7edf8f26` and recovery `90b908a0e`; the primary's refreshed preflight
records main `44f25d35b` and unchanged decisions through D-478. Published carrier
`7311742e7` is retained by empty reclaim `ce7f828e0` (identical tree).
Primary-supplied 0136 production evidence records apply
[run 47345572552 / job 145087978472](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47345572552/job/145087978472)
and checksum validation
[run 47684908991 / job 146196473853](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47684908991/job/146196473853),
SHA-256 `76ed300a69e438715b83e2fcb4ba9945f7a97001e653c57cbc0bfb9e45e65424`;
no standalone current metadata read is claimed. 10/10 means trustworthy current
jobs on first and repeat visits, in every country and supported language, on any
device or entry path, with keyboard/screen-reader access and honest empty,
error, slow and offline states; composed proof of the unchanged UI remains
unverified. The repair addresses overlapping cron/page-open publications through
the required `CatalogSyncStore.applyFetch` boundary. `sync.ts` owns orchestration;
`catalogSyncStore.ts` owns persistence. Typed `CatalogFetchPublication` separates
full lists from 304, and `CatalogFetchOutcome` separates applied from superseded
responses; there is no optional non-atomic fallback. Public API contracts stay
unchanged.

HTTP and normalization finish before the transaction. The store locks the source
row `FOR UPDATE`, then compares its pre-fetch snapshot: source/company IDs,
provider, board token, evidence URL, status, opaque ETag, count and nullable
`lastFetchedAt`. ETag bytes are compared exactly in JavaScript, including case
and strong/weak form, independently of SQL collation; nullable fields normalize
omitted values to null. A missing or changed snapshot makes delayed full/304
successes and failures write nothing. A matching full response atomically commits
all job upserts, missing-job closures and validator/count/freshness; a matching
304 updates only source metadata and preserves every job. MySQL timestamps have
second precision and are not revision tokens: equal stored snapshots can still
match within one second, while every accepted full publication stays atomic.

Runtime-worker evidence, confirmed by the primary: the three second-upsert,
closure and metadata rollback regressions went from red to green; earlier focused
runs passed **251 unique focused tests across 11 files** (263 executions; 12 Lever
cases overlap). The earlier `pnpm check` exit **0** predates a subsequent type-only
annotation change. The primary's reader review confirms the boundary.
New coverage lives in `@server/jobSources/syncAtomic.test.ts` and
`@server/jobSources/catalogSyncStore.test.ts`; existing store fixtures were
adapted to the required boundary.

Recovered final proof matches current bytes: **27/27** suite-source hashes and
**1,199/1,199** composed-proof hashes match, verified by the worker and reviewed
by the primary. The isolated MySQL **8.0.46** Playwright run of
`@e2e/job-catalog-sync.e2e.ts` reports **12 passed, exit 0**, with zero unexpected,
skipped or flaky cases. It proves the real source-row lock barrier, rollback on
the second upsert/closure/metadata write, stale cron/page-open 304 handling,
failure and source rebound.

The composed local provider proof ran December 6, **19:23–19:24 UTC** through the
default guarded Stripe Greenhouse provider and production Drizzle store against
isolated localhost MySQL: the first **200** stored **751 jobs**; the second
**304** transferred **0 body bytes**, preserved the all-column job fingerprint
and source tag/count, kept the source verified and advanced freshness by one
application-clock hour. This was an advanced application clock, not a one-hour
wait, scheduler run or production acceptance. Read-only SQL confirms zero
leftover fixture databases.

Historical local root typecheck **TIMED OUT / NOT PASS** at **900 seconds** via SIGTERM,
exit **143**, with zero TypeScript diagnostics. Strict typing of both new
unit-fixture files and the e2e file passed (exit **0**, source hashes unchanged).
The local 11-file Vitest run reported **249 passed / 2 failed**; the completed
two-file single-worker retry reported **22 passed / 2 failed**. Both runs failed on
the same **20-second timeouts**: `server/jobCatalogRoutes.test.ts` (Bengaluru
through India) and `server/jobSources/locationFiltering.test.ts` (Chicago alias).
Those failures remain recorded; their exact Vitest cause is unestablished.

The primary recovered a cold-location diagnostic: current **29.696 s wall /
6.213 s CPU**, baseline **29.506 s wall / 7.477 s CPU**, with identical gazetteer,
resolver and snapshot bytes; location matching itself took **under 4 ms**.
This demonstrates enough local cold-path cost to exceed the test limit, but
does not isolate the Vitest failures or establish a new product regression.

For published repair `9842e0e59`, the primary verified that typecheck, scope check,
production build, e2e journeys and all other unit shards actually passed in
[CI 47703786571](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47703786571).
[Unit shard 1 / job 146253540980](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47703786571/job/146253540980)
reported **5,092 passed / 1 failed / 12 skipped**: its sole failure was the full-result
equality at `scripts/buildGazetteer.test.ts:30`, differing only in the
`cities15000.zip` source SHA-256. This supersedes the unverified typecheck/build/
journey status for those bytes; the overall required-CI run still failed.
Main `7766836c4` was integrated at published `15927776d`; the worker verified
**20/20** conditional-read runtime/schema/test files remain byte-identical to
`9842e0e59` across that integration and this bounded fixture repair.

The installed fflate `ZipOptions.mtime` contract defaults to the current time;
ZIP stores it at two-second precision. The fixture rebuilt identical city text
with different archive timestamps, while the generator correctly hashed the raw
ZIP bytes. The bounded CI fix pins the fixture's `mtime` to the valid fixed date
`2026-01-01T00:00:00Z`. The existing deterministic case now fakes **only Date**,
advances from `00:00:00Z` to `00:00:02Z` across its first and final inputs, and
restores real timers in `afterEach`. All existing assertions and 13 cases remain.
Before fixing `mtime`,
`LANG=en_US.UTF-8 pnpm vitest run scripts/buildGazetteer.test.ts --maxWorkers=1 -t 'builds a versioned hierarchy deterministically and drops small cities and neighbourhoods'`
failed deterministically: **1 failed / 12 skipped**, exit **1**, with only the ZIP
checksum differing. After the fix,
`LANG=en_US.UTF-8 pnpm vitest run scripts/buildGazetteer.test.ts --maxWorkers=1`
passed **13/13**, exit **0**, **25.23 s**. No generator, snapshot, runtime, schema,
dependency, timeout or checksum assertion changed. Final-head required CI and
canonical acceptance remain pending; no activation is claimed.

Earlier focused publication checks: design-token audit (**513 files**), deploy-migration
lint and deploy-trigger coverage passed. The scope command returned exit **0**
but its queue and scope checks reported `spawnSync git ENOBUFS`: **fail-open,
not a scope pass**. Its scope comparison read committed HEAD only; the manual
diff-scope assertions then covered the three authored documentation targets.
The later successful CI scope check above applies to the published repair;
the new fixture/docs/registry delta still needs final-head CI.

Documentation scope: `@AGENTS.md` adds only the catalog-refresh owning row;
`@docs/PRD.md` adds only source-freshness product truth; only this task's `owns`
in `@docs/plans/assignments.json` gains those two paths and the explicitly
authorized `@server/jobSources/catalogSyncStore.test.ts`. The bounded CI repair
adds only `@scripts/buildGazetteer.test.ts` to this row's `owns` under D-370;
task order, status, dependencies and all other rows remain unchanged.

Primary-reported December 7 baseline, **before the transaction repair**:
typecheck exited 0 and 175 focused tests passed. A real public Stripe board
probe recorded 200 then 304 and 2.815 s elapsed; the 304 wrote no jobs and
preserved the job fingerprint (temporary results reported by the primary).
These results do not verify the repaired implementation or final head.
Current repair evidence and the remaining gates are recorded above.


### SEARCH-board-discovery (Tier 2, D-465 (4), switch `BOARD_DISCOVERY_ENABLED`, off)
The [executable packet](SEARCH-board-discovery.md) and December 4 D-200/D-223
source/migration ruling preserve the original builder, ID, carrier, seven-provider
candidate scope and every existing owned path, including #2112's published pure
contracts/parser and audit history. The row still owns its full runtime build;
it is not contracts-only, done or converted into release. Four new rows supply
the SQL prerequisite before it, then provider-catalog support, scheduler/index
integration and release immediately after it. No migration number is reserved.

Bounded Common Crawl URL/metadata preparation and SQL proceed independently.
Wikidata enumeration remains `source_unavailable` / `policy_disallowed`, with
zero queries pending authoritative permission or an evidence-checked permissible
free path; CC0 and the one-company lookup do not authorize enumeration. Candidates
are never directory proof: independent official-domain evidence and D-424 (3)
ownership proof precede existing transactional admission/catalog sync. Production
SQL proof precedes schema-dependent landing. The packet locks durable monthly
budgets/cursors, cross-page identity conflicts, backoff/fencing and composed
sandbox/canonical acceptance. `BOARD_DISCOVERY_ENABLED` stays false; planning is
not ingestion, migration application, activation or global-coverage proof.

#### Initial contracts/extraction step (Dec 4, GPT-6.1 Sol · a23a)

Read receipt: main `7ea5c5b8970a332b330e68f4995585611924d62d`, claim
`838a982bdaaef7070f50fb7f465f299583f25529`; BRIEF/PRD/AGENTS,
COLLABORATION, this row, its assignment, existing catalog/source contracts,
D-452 and D-465–D-468 checked. The prior outcome is the claim only, with no
prior implementation. D-465 supplies discovery authority; newer D-466–D-468
do not change this row. Growth loop L1; no charge or paid-send change.

10/10 precheck: a seeker searching for a company wants genuine jobs quickly,
fears a namesake's jobs or false completeness, and expects a trustworthy next
step; a referrer expects their employer's identity never to be guessed. Use
effort reduction (Fogg Behavior Model, `docs/PSYCHOLOGY.md`) honestly: discover
ahead of searches, but prove ownership before display. People would thank us
for less search effort, not invented coverage. Across countries, supported
languages, entry paths, desktop/phone, keyboard/screen readers and slow/offline
networks, preserve the existing jobs and empty/error/retry flows. This pure
step handles malformed input deterministically without I/O; it proves no new
UI, directory admission, source permission or live journey.

Scope: only `@shared/boardDiscovery.ts`, `@shared/boardDiscovery.test.ts` and
this packet. Strict source-discriminated candidates separate Common Crawl
board addresses from Wikidata official-company claims; neither is ownership
proof. Board tokens retain the readers' lowercase ASCII letter/digit/hyphen
shape and 63-character cap (below the catalog's 120); URLs cap at 2,000,
company names/domains reuse the index's 160/255 limits, and canonical Wikidata
IDs cap at 21 characters. Employee count is a nullable nonnegative safe integer.
The extractor emits a canonical HTTPS root, drops queries/fragments, and
never derives a company domain from a board token. Archived HTTP may normalize
only on the same allowlisted hosts; credentials, every explicit port (default
included), host tricks and encoded path separators/dots are refused. Personio
keeps its `.de`/`.com` host; Workable's legacy tenant host normalizes to
`apply.workable.com/<token>/`. Only the packet's named Greenhouse/Lever regions
are admitted; regional expansion needs a region-aware identity contract.

Shared checkpoint `6350bc80b` verification (Dec 4): `pnpm vitest run shared/boardDiscovery.test.ts` first
failed with the expected missing `./boardDiscovery` module (exit 1), then
passed all 116 extraction/strict-contract tests after implementation (exit 0).
Final integrated validation below covers the shared contract and parser together.
`BOARD_DISCOVERY_ENABLED` stays false; no mounted runtime, network, schema,
migration, config or dependency-contract change.
Still required: Wikidata's D-452 interpretation below, candidate migration/storage,
monthly replay-safe readers, sweep/proof integration, disabled/no-request tests,
required CI and sandbox/canonical acceptance. Runtime acceptance is unverified.

#### Source-policy audit (inspected Dec 4 2026)

- **Common Crawl terms:** [Terms of Use](https://commoncrawl.org/terms-of-use), updated March 7 2024, grant a limited service licence, preserving third-party terms, privacy and rights; no PII harvesting for separate use or service disruption. This is neither a blanket content licence nor ATS-reading permission.
- **Index access:** the [FAQ](https://commoncrawl.org/faq) warns of heavy rate limits: HTTPS, sleep between calls, no multithreading or proxy networks, slow down on 503 and wait 24 hours after an IP block. No numeric Common Crawl QPS allowance is published in the inspected pages.
- **Robots/bulk boundary:** the [index robots.txt](https://index.commoncrawl.org/robots.txt) explicitly comments that the general crawler `Disallow: /` does not prohibit talking to the CDX API. The [index homepage](https://index.commoncrawl.org/) directs bulk filtering to the columnar index; paid Athena is **not selected** (D-031).
- **Pagination:** [official pywb docs](https://pywb.readthedocs.io/en/latest/manual/cdxserver_api.html) document page counts (`showNumPages=true` returning `pages`), zero-based `page` and `pageSize`. The latter counts compressed blocks, not rows; use the same size for count/data calls. No `collapse=urlkey` guarantee is claimed: canonical normalization and durable uniqueness are still required.
- **Wikidata:** [Copyright](https://www.wikidata.org/wiki/Wikidata:Copyright) licenses structured data as CC0, and the [SPARQL API docs](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API) invite anonymous queries; nevertheless both [query robots.txt](https://query.wikidata.org/robots.txt) and [query-next robots.txt](https://query-next.wikidata.org/robots.txt) disallow `/sparql`.
  Wikidata's D-452 interpretation remains unresolved ([coordination requested](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7413587478)): no Wikidata discovery queries or activation of that source pending resolution. This does not hold Common Crawl pure preparation or the whole task; the audit itself activates nothing.

**PROPOSED Common Crawl runtime pacing/budgets — unimplemented, not provider quotas or permission:**
- One outstanding request deployment-wide under a sequential durable lease; named SkipWait user agent/contact URL, HTTPS, and at least 5 seconds after each response before another call.
- At most 10 data pages per scope (pinned collection + host query), and 100 calls total per UTC calendar month, including metadata, counts and retries across deployments. The pure URL builder already fixes `pageSize=1` compressed block; execution and durable budgets are not implemented.
- Stop on 429/503 for at least 24 hours or longer `Retry-After`; 403 stops source access, with no evasion. Parser bounds below are implemented, not streaming-fetch limits; capped/partial traversal is never complete.
- Pin the discovered collection ID in durable cursors and reuse it for retries, never silently switch to the latest collection mid-scope. Retain only canonical board/company URLs, never archived bodies, query strings or PII.

#### Completed pure Common Crawl parser checkpoint (Dec 4)

- `@server/boardDiscovery.ts` now provides pure module exports `latestCommonCrawlCollection`, `commonCrawlIndexUrl`, `commonCrawlPageCountSchema` and `parseCommonCrawlBoardPage`, reusing the shared normalizer. Official HTTPS endpoints and declared host/domain scopes only; compressed-block counts, not row counts.
- Source-shape research: `GET https://index.commoncrawl.org/collinfo.json` returned HTTP 200 on Dec 4 with 130 descriptors, first `CC-MAIN-2026-47`, ending with `CC-MAIN-2012`, `CC-MAIN-2009-2010`, `CC-MAIN-2008-2009`. Source comments cite that inspection; the deterministic 130-descriptor test fixture preserves this shape, not a claim of live ingestion.
- Implemented application bounds: 512 metadata descriptors; the three explicit legacy IDs are strictly validated but never selectable/requestable. NDJSON input is bounded to 4 MiB, 8 KiB per UTF-8 line and 3,000 lines. Malformed metadata/rows or ambiguous identities fail all-or-nothing with closed codes, no raw payload logs; filtered/empty output is not a pagination end marker.
- Verification at parser checkpoint `a8fc8c1b3`: expected missing-module red, then five actual metadata/conflicting-identity regressions red → **187 focused tests pass (116 shared + 71 server, exit 0)**; focused TypeScript with exact checkpoint roots reports **zero diagnostics**. Integrated full-repository verification is recorded below.
- This is unmounted, no-I/O preparation only: no fetch, source cache, API/scheduler, store or activation wiring. **No Wikidata response parser is implemented.**

#### Final integrated local validation (Dec 4)

Validated shared contracts `6350bc80b` and pure parser `a8fc8c1b3` with main
`284246b60` integrated. The initial integrated build failed with Tailwind
`ENOENT` against a stale shared `node_modules` path. Replacing that symlink
with worktree-local pinned dependencies (`pnpm install --frozen-lockfile --offline`,
exit 0; 1,146 packages reused, zero downloads) resolved it without manifest or
lockfile changes. No source repair was needed.

- `pnpm vitest run shared/boardDiscovery.test.ts server/boardDiscovery.test.ts shared/jobsIndex.test.ts server/jobsIndex.test.ts server/jobsIndexSweep.test.ts`: **259/259 tests pass across five files**, exit 0 (116 shared discovery + 71 server discovery + 16 shared index + 23 server index + 33 sweep); Vitest 44.42 s, command 61.96 s wall.
- `pnpm check --incremental false --extendedDiagnostics`: **zero diagnostics**, exit 0, 4,360 files; check 301.94 s, TypeScript total 350.25 s, command 362.95 s wall (900 s limit, no timeout). This includes both discovery modules and the integrated repository with local pinned dependencies.
- Retained `pnpm build` run with those local dependencies: **exit 0**, 80.2 s wall; not repeated for this docs-only update.
- Design-token audit, deploy-migration lint, deploy-trigger contract check, task scope check and `git diff --check`: **all exit 0**.

Proof logs: `/private/tmp/opencode/board-discovery-a23a-finaltests.log`,
`/private/tmp/opencode/board-discovery-a23a-final-check.log`,
`/private/tmp/opencode/board-discovery-a23a-isolated-build.log` and
`/private/tmp/opencode/board-discovery-a23a-static-checks.log`.
These are local checks, not required CI or runtime/live acceptance. Durable
queue/storage, candidate migration and verified application, monthly readers,
scheduler/sweep ownership-proof integration, Wikidata permission/response parser,
sandbox/canonical acceptance remain pending. The task is in
progress; no activation or production change, and `BOARD_DISCOVERY_ENABLED` stays off.

Handoff: [draft #2112](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2112), head `9caecef4b`, is deliberately not landable. The primary session delivered the normal `--report blocked` to `agent/reports/log` for the pending first migration carrier and [unresolved D-452 Wikidata source-policy question](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7413587478); this holds runtime acceptance only, not pure preparation. Next: register the required SQL/e2e paths within this row, prove the candidate migration by applying it twice on real MySQL, then build durable queue/cursor, monthly-budget/backoff and scheduler/sweep ownership-proof integration. No Wikidata queries before policy resolution, and no migration, runtime or activation actions without the required permission; this grants no new policy, rows or authority. Required CI is separate.

#### Pending migration and runtime (not implemented)

1. The candidate migration remains part of **this row**, next free SQL number with apply-twice real-MySQL proof; none is registered/applied yet. Current `owns` omits required SQL/e2e paths: register those exact paths before migration work, without silently changing the row's scope or `(provider, token)` uniqueness.
2. Preserve that additive queue, plus durable UTC-calendar-month budget/cursor and source backoff state; audit logs or `companyJobSources` rows are not substitutes. Dependent runtime/schema integration waits for verified migration; no switch flip.
3. Regional ambiguity needs an explicit durable cross-page disposition before persistence/retry. Within one page, Personio `.de`/`.com` collisions for one provider/token return `conflicting_candidate` in either order, never first-wins; that does not implement cross-page/month conflict handling or authorize changing the identity contract.
4. Existing `SEARCH-jobs-index` accepts company name + official domain and proves only Greenhouse/Ashby/Lever. A board token is **not** a domain. Other permitted providers may remain candidates, but need explicit file-owned catalog/proof integration before any admission/completeness claim.

### SEARCH-full-description (Tier 2, D-465 (6), switch `JOB_FULL_DESCRIPTION_ENABLED`, on since SEARCH-full-description-release)

**Status:** runtime built — Claude Fable 5.2 · c904 — Dec 9 2026, takeover on `agent/queue/search-full-description-runtime-20261209` (foundation [PR #2280](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2280) kept as merged). Provider reader, eligibility-first read service, public `GET /api/jobs/:id/description` and the panel under the Summary on `/jobs` are in and mounted. Flag false: the route answers 404 before any lookup and the page requests nothing. Proven on the branch: 443 tests in the feature's nine suites, the eligibility read on MySQL 8 (`e2e/job-description-store.e2e.ts`), the real built server answering 404 while off, captures at 1280/390/320, one sandbox read each of a real Greenhouse and Ashby posting. Not proven: anything in production, a live Lever read, required CI on the merge commit. Not built: a description on the company page job list (it has no detail panel) and standalone discovered jobs. Release stays with `SEARCH-full-description-release`. Details in the December 9 runtime section below.

**Release (SEARCH-full-description-release, Claude Code · db76, Dec 10 2026):** `JOB_FULL_DESCRIPTION_ENABLED = true` in `shared/jobDescription.ts`; `false` is the rollback. Runtime from [PR #2417](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2417) (merged Dec 9). Proven on the release branch before landing: the feature's suites with the switch on (the route answers for an eligible job and the production wiring asks the store before any provider; the results-list tests now leave the panel's public description read out of their counts), the MySQL 8 eligibility e2e including the mounted route on the built server (invalid id 400, unknown job 404, both `no-store`; `e2e/job-description-store.e2e.ts`, 5/5), 1280/390/320 captures of the long, failed, offline, removed and busy states from a build with the switch on (`design/goal-ui/captures/search-full-description/`, 0 overflow, 0 markup, 0 axe findings), and one read-only live read each with the real reader of public postings: Greenhouse (Discord, 233 ms, 16 blocks; Stripe, 152 ms, 15 blocks) and Ashby (OpenAI, 581 ms, 22 blocks), no raw tag in any text. No Lever board is in the live catalog, so a live Lever read stays unproven. Required CI on the merge commit, the canonical `GET https://skipwait.me/api/jobs/<id>/description` check and `/jobs` captures after the deploy follow the landing; the 24 h Sentry watch follows the flip (D-497).

Planned dark path under construction: the job detail panel (`/jobs`, catalog-backed company pages) must show the stored summary at once, then the full description from that job's own posting:
1. Public `GET /api/jobs/:id/description` accepts only positive safe-integer numeric catalog IDs, never a user-supplied URL, provider token or standalone discovered-job string ID. Before any provider read or cached response, require an open catalog job, a listed company and a verified source belonging to that same company. Off must answer 404 before store/provider work; cached content never bypasses current eligibility.
2. Read only that posting: Greenhouse job endpoint with content, Lever posting, Ashby board payload shared with the 15-minute on-open refresh of D-452 (8), or the official careers page's matching `JobPosting.description`. Recheck robots and published terms under D-452; named crawler, per-host serialization/crawl delay, conditional reads and 429/403 backoff remain mandatory. Workday is excluded (D-469); no prohibited source, workaround, paid API or new source permission follows from this plan.
3. Reduce provider content to a validated safe text AST of headings, paragraphs and lists. Return no raw HTML, scripts, styles, images, forms or outside links. Use a bounded 15-minute process cache and singleflight for concurrent reads; no full-text database persistence or per-catalog-job storage growth. Keep the per-IP 60/minute limit and public 15-minute cache contract.
4. Show "From <Company>'s careers site · updated <time>" using the actual source/read time, and always preserve the labelled summary and the posting link (the job title since D-562; formerly "Apply on the careers site"). Loading, slow, failed, offline and removed-posting states must explain the result plainly without invented text or freshness. The existing referral entry and employer identity remain intact.
5. Agents receive the same safe text/provenance in public JSON (D-443), with no new grant, private field or write. Standalone discovered jobs currently have string IDs and no catalog handoff; this build does not automatically cover them.

#### December 9 release unblock and unfinished-build recovery (D-200/D-373 (6))

On main `2241271122e3e4792e42158ba4323a5356d30c4c`, the shared contract,
safe-content converter and read-only store are present. [PR #2280](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2280)
merged head `b7803661851c8485fc882933fa630faa928817db` as
`f8ef9af5ae617bd540ab97df6739e0642f9e1313` on December 7. Its own handoff
explicitly leaves the guarded reader, cache/service, route and client integration
unfinished. Those modules and the API/UI mounts remain absent; the source switch
is false. Required CI on the foundation is not proof of the complete feature.

The original build carrier is deleted, so retaining it would let merged-PR
evidence mark the unfinished build done. Give only the existing
`SEARCH-full-description` row the fresh, unclaimed carrier
`agent/queue/search-full-description-runtime-20261209`, checked absent on origin.
Retain task IDs, FIFO positions, statuses, lanes, ownership and dependencies;
preserve all published foundations and never copy predecessor unpublished work.
The normal picker must assign runtime work; this unblock claims no build.

`SEARCH-full-description-release` remains `todo`, waiting for the actual build
through its unchanged output dependency. Clear the obsolete dependency-only block
through the official unblock report, not an owner hold, a forced completion or
a flag flip. D-452/D-465/D-469 source permission, eligibility before cached text,
bounded fifteen-minute cache/singleflight, safe AST, mounted API/UI with summary
and Apply fallback, exact CI, 1280/390/320 captures, canonical verification and
the scoped 24-hour watch remain required. No runtime, provider permission, money,
identity, legal, schema, dependency or activation change is made here.


#### December 9 runtime build — Claude Fable 5.2 · c904

Takeover of the fresh carrier through the picker. The merged foundation (contract, safe-content
converter, read-only store) is used as it is; nothing in it changed.

**What a person gets (switch on).** Opening a job on `/jobs` shows the stored Summary at once,
then "Full description" underneath: "From <Company>'s careers site · updated <time>" and the
posting's own headings, paragraphs and lists as plain text. If the read fails the panel says so
in one plain line (removed, no description, busy, unreachable, too slow, can't be shown safely),
offers "Try again" only where trying again can help, and the Summary, the title's posting link
(D-562; formerly "Apply on the careers site") and "Request a referral" stay exactly as they were. Agents get the same text and provenance from
the public JSON route, with no account and no new grant (D-443).

**Built.**
- `server/jobDescriptionSources.ts`: one request built from the validated store record alone
  (never the apply link, never anything a caller typed): Greenhouse
  `/v1/boards/{token}/jobs/{id}`, Lever `/v0/postings/{token}/{id}` (EU host by token prefix or
  evidence page), Ashby `/posting-api/job-board/{token}`. Every read goes through the guarded
  fetch (allowlisted host, DNS pin, no redirects, byte cap) named as SkipWait's crawler; one
  request at a time per host; Lever's one-second crawl delay; a 429 stops reads of that host for
  5 minutes and a 401/403/451 for 60 minutes; an overall 12-second limit answers `timeout`.
  An Ashby board answers all its postings for 15 minutes (at most 4 boards, each up to 8 million
  characters of description).
- Conditional reads (D-452 (4)): the reader keeps the validator a source sends (at most 200
  postings, oldest forgotten first) and sends it back once the window is over; stored text is
  reused only on the source's own 304. `server/jobSources/fetch.ts` gained
  `fetchGuardedJobPostingJson`, the single-posting twin of the board read; the board read is unchanged.
- `server/descriptionRead.ts`: eligibility first on every call (open job, listed company, verified
  source of that same company), then a 15-minute memory of at most 200 jobs keyed by job and
  source, then one provider read with singleflight. Settled failures are remembered 2 minutes;
  transient ones are not. Name and link in the answer come from the current record.
- `server/jobDescriptionRoutes.ts`, mounted in `server/_core/index.ts`: off answers 404 before
  parsing; canonical numeric IDs only; per-IP 60 a minute; `public, max-age` for the time left
  on an available answer, `no-store` otherwise; a store outage or a stored row the store refuses
  is 503 and an answer that fails the contract is 500, each reported with a closed reason and no
  row content.
- `client/src/pages/jobs/JobDescription.tsx`, placed after the Summary in `JobsResultsDetail.tsx`:
  text nodes only, wrapped at any width, one request per opened job, nothing requested while off.

**Two places this differs from the plan above, on purpose.**
1. *Ashby payload.* The plan shares the Ashby board payload with the on-open refresh. On main that
   refresh runs when a board's copy is over an hour old and sends the stored validator, so an
   unchanged board answers 304 with no payload to share. The reader keeps its own 15-minute copy
   and revalidates with the board's validator: one full read per board per process, then bodiless
   304s while the board is unchanged.
2. *Company pages.* The company page job list has no detail panel: each row opens the posting
   itself, and the list was made compact on purpose on December 1 (XP-company-jobs-scannable).
   A description there needs a design choice (a panel or an expanding row) that this build does
   not make. `/jobs` is the only surface.

**Source permission, rechecked December 9 2026 (D-452 (4)).** `boards-api.greenhouse.io/robots.txt`
disallows only `/embed/`. `api.lever.co` and `api.eu.lever.co` allow `/` with `Crawl-delay: 1`,
which the reader keeps. `api.ashbyhq.com/robots.txt` answers 401 (no robots file); the reader asks
for the same board path the catalog already reads, nothing new. No new host, provider or path
family; Workday stays excluded (D-469).

**Local proof (not required CI, not production).**
- `pnpm check` passed. The feature's nine suites pass, 443 tests: content 105, shared contract 99,
  store 68, guarded fetch 62, reader 44, read service 19, route 18, panel 18, `/jobs` layout 10.
  `pnpm vitest run client/src/pages/jobs client/src/components/goal client/src/test scripts`
  passed 3,526 tests in 165 files.
- `e2e/job-description-store.e2e.ts` on a local MySQL 8.0.46 with migrations 0120 and 0136 in a
  throwaway database: 5 of 5 pass, including the real built server answering 404 "Not found" with
  `no-store` while the switch is off. Removing any one of the four eligibility conditions from
  the store's SQL makes the proof fail (checked for each, then restored).
- One sandbox run of the real store, read service and reader against two public postings
  (read-only; a seeded Greenhouse board and a seeded Ashby board): both came back as plain text
  blocks with no tag-like text; inside the window no request was made; after it the conditional
  request drew a 304 from each; a job closed in the database answered "not found" with no request.
  No Lever board is seeded, so Lever is proven by fixtures only.
- Captures at 1280, 390 and 320 for the long, failed, offline, removed and busy states in
  `design/goal-ui/captures/search-full-description/` (`capture.mjs`, `results.json`): no sideways
  overflow, no markup made from text, Summary and the careers link present, one primary action,
  no serious accessibility finding, no page error. Scratch build with the switch forced on and a
  fictional company; not production evidence.

**Left for the release row.** Flip the constant, canonical verification on skipwait.me, and the
Sentry watch as monitoring after the flip (D-497). A first live Lever posting should be read and
looked at when one exists in the catalog.


#### December 6 takeover continuation — GPT-6.1 Sol · e30b

Official claim `98f326548`; reviewed main `c14fad5e2`, now included in merge target
`04d15b386`. Current AGENTS/BRIEF/PRD, packet and D-452/D-465/D-469/D-474–D-478
read. Prior `c4c990bb1` and `dfa237d43` are planning only. The published expanded
contract/path proposal stays preserved; the workspace ruling approves no expansion.
L1 goal: full, trustworthy job text; the existing 10/10 precheck below still applies.
Primary reports the live `/jobs?q=engineer` baseline still shows Summary only;
this is not 1280/390 acceptance. Its fresh Lever documentation check confirms
lists/additional are separate complete content; the conditional-only source gate
remains. No runtime change; `JOB_FULL_DESCRIPTION_ENABLED=false`.

#### December 6 e30b contract checkpoint plan and local proof

Continue from current-main merge `e4da7e6c8` on the existing carrier. This bounded
checkpoint owns only `shared/jobDescription.ts`, its contract test and this
packet's plan/current status. The named user moment and 10/10 precheck above
apply: seekers, referrers and agents must receive original Unicode text and
honest provenance, or a closed unavailable reason without invented freshness.

Export the disabled source constant, `JOB_DESCRIPTION_CACHE_TTL_MS = 900000`,
finite `JOB_DESCRIPTION_LIMITS`, strict numeric-ID/route-params/block/response
schemas and inferred `JobDescriptionBlock`, `JobDescriptionResponse` and
`JobDescriptionUnavailableReason`. Reuse the company-name (1–160 characters)
and credential-free HTTP(S) source-link (at most 2,048 characters) schemas from
`shared/jobsResults.ts`. Reject padded URLs before its parser can normalize
whitespace. Source URLs describe provenance, never an arbitrary-URL
fetch input; catalog eligibility, source ownership and provider policy remain
later server checks. The numeric route string is canonical positive decimal,
with no coercion of leading zeros, signs, exponents, hex or unsafe integers.

AST variants are strict headings (levels 2/3/4), paragraphs and ordered/unordered
lists with text-only items. Preserve text, whitespace and Unicode; nonblank text
may contain literal angle brackets, comparison operators or tag-like strings
without becoming HTML. No HTML/href/attributes/children fields. Reject, never
truncate, more than 256 blocks, 128 items per list, 16,000 UTF-16 code units per
heading/paragraph, 8,000 per list item or 100,000 across all block text/items.
Available content must be nonempty. Canonical UTC millisecond timestamps
(`YYYY-MM-DDTHH:mm:ss.sssZ`, existing repository convention) require a real
calendar date and `readAt < expiresAt <= readAt + 900000`. Unavailable responses
contain only state, numeric job ID and one of `policy_disallowed`,
`source_unavailable`, `posting_removed`, `no_description`, `invalid_content`,
`over_cap`, `timeout`, `busy`.

Write meaningful tests first and retain the actual missing-module red output,
then implement and run the contract suite, existing job-catalog/results suites
and typecheck using existing dependencies. No fetch, runtime/UI/list-contract,
schema, environment or source-permission change. Lever remains conditional
under D-452; all other description providers remain fixture-only. The flag
stays false; composed CI, captures and release proof remain unverified.

Local proof on merge `e4da7e6c8`, using existing dependencies:
- Before module creation, `pnpm vitest run shared/jobDescription.test.ts --maxWorkers=1`
  exited 1 with `Cannot find module './jobDescription'` (one failed suite, no tests).
  Actual output: local `search-description-e30b-contract-red.log`.
- The first three-suite run exposed two URL-whitespace normalization failures
  (175 passed, 2 failed, exit 1). Preserved unchanged tests; added validation of
  the original URL before the existing parser. Actual output retained separately
  in local `search-description-e30b-contract-url-red.log`.
- Final `pnpm vitest run shared/jobDescription.test.ts shared/jobCatalog.test.ts shared/jobsResults.test.ts --maxWorkers=1`
  passed all 177 tests in three suites (99 new contract cases, 78 compatibility
  cases), exit 0. Actual output: local `search-description-e30b-contract-green.log`.
- `pnpm check` passed, exit 0; repeated after the final URL correction and passed,
  exit 0. Actual outputs: local `search-description-e30b-contract-typecheck.log`
  and `search-description-e30b-contract-typecheck-final.log`. `git diff --check`
  passed. Logs live in the approved temporary `opencode` directory, outside the
  repository; these are local results, not required CI or canonical release proof.

#### December 7 e30b safe-content converter checkpoint and local proof

Continue shared checkpoint `a4ebb2e13`; modify only
`@server/jobDescriptionContent.ts`, `@server/jobDescriptionContent.test.ts` and
this packet's converter proof/two current e30b status lines. D-465 (6) supplies
safe-content authority; D-370 permits the necessary helper separation. The
workspace-only ruling grants no expansion or provider permission.
The person-first 10/10 precheck above applies: preserve original Unicode wording
and complete reading order, or return one closed failure without partial claims.

Export `parseJobDescriptionContent(input: string, format: 'html' | 'encoded_html' |
'text' = 'html'): JobDescriptionContentResult`, with `{ok:true, blocks}` or
`{ok:false, reason:'no_description'|'invalid_content'|'over_cap'}`. Reuse shared
text/count/aggregate limits and validate emitted blocks with their strict schema.
Use a bounded forward tokenizer (quoted attributes, comments, 8,192-character
tags, 16,384 tokens, depth 64; raw input at most 1,000,000 UTF-16 code units),
drop forbidden subtrees/attributes, then decode text entities. No repeated
regex stripping or executable HTML output. Whole-markup encoding unwraps at
most twice, stopping at real tags; plain text retains literal markup and uses
blank-line paragraphs. Nested lists flatten into consecutive list runs; parent
tails and paragraph fragments remain in order with no duplicated words.

Run the new regression before module creation and retain that actual red log,
then converter/shared-contract suites and final `pnpm check` with existing
dependencies and one Vitest worker. Record actual results below. This pure
checkpoint performs no I/O, provider, route/UI, schema, config or dependency
change; the flag stays false. Source/route/UI/CI/canonical acceptance is separate.

Local proof recorded December 7 on shared checkpoint `a4ebb2e13`, with existing dependencies:
- Before module creation, `pnpm vitest run server/jobDescriptionContent.test.ts --maxWorkers=1`
  exited 1: `Cannot find module './jobDescriptionContent'`, one failed suite and
  no tests. Actual output is retained in `search-description-e30b-content-red.log`.
- Final corrected-source `pnpm vitest run server/jobDescriptionContent.test.ts shared/jobDescription.test.ts --maxWorkers=1`
  passed **204 tests in two files**, exit 0 (105 converter + 99 shared contract;
  the shared cases overlap the previous 177-test checkpoint, not an additive total).
  This run followed all three TS2802 corrections: `Array.from` for both Sets,
  explicit `Generator<Token, void, void>`, and `Array.from(tokenize(input))`.
  Its existing log records start `18:32:25` and duration `22.36s`; no converter
  or test source changed afterward. Actual output is retained in
  `search-description-e30b-content-green.log`; this receipt did not repeat tests.
- Initial `pnpm check` exited 2 with three TS2802 errors for Set/generator
  iteration under the repository's existing compiler target. Only the new
  converter's iteration was changed to bounded array traversal; tests and config
  were preserved. Corrected-source `pnpm check` passed, exit 0, no diagnostics.
  Both the initial failure and final pass are retained in
  `search-description-e30b-content-typecheck.log`; this receipt did not repeat it.
- `git diff --check` passed. The three logs live under the approved local
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/` directory,
  outside the repository. The converter preserves finite supported typography/
  NBSP entities and numeric Unicode; unsupported entities remain literal text.

These are pure converter/contract checks, with no provider I/O, mounted API/UI,
schema/config/dependency change or activation. `JOB_FULL_DESCRIPTION_ENABLED`
stays false; provider/API/UI/captures/required CI/build/release proof remains pending.

The following e30b status lines and store receipt are historical evidence from
published `a0c731c3c9d0cafffde76237846eff5dafe29a05`; current ownership and status
remain with GPT-6.1 Sol · 5a8f above.

> **Status:** GPT-6.1 Sol · e30b — Dec 7 store import checkpoint on `ddc3ad3de`; Dec 6 takeover `98f326548`, main integrated at `e4da7e6c8`; 272 integrated store/content/contract tests pass; prior typechecks passed, whole-app recheck pending; old compatibility timeout retained; flag false; MySQL/provider/API/UI/captures/CI/release pending.
>
> - SEARCH-full-description: store import checkpoint — GPT-6.1 Sol · e30b — Dec 7 on `ddc3ad3de`; Dec 6 claim `98f326548`, merge `e4da7e6c8`; 272 integrated store/content/contract tests pass; prior typechecks passed, whole-app recheck pending; old compatibility timeout retained; flag false; MySQL/provider/API/UI/captures/CI/release pending.

#### December 7 e30b read-only store import checkpoint

Import only reviewed `@server/jobDescriptionStore.ts` (80 lines) and
`@server/jobDescriptionStore.test.ts` (234 lines) from isolated base `a4ebb2e13`
into authoritative converter head `ddc3ad3de`, using byte-identical patches and
source/destination SHA-256 checks. This packet's short receipt and two current
e30b status lines are the only other edits; the existing precheck still applies.
Run store + converter + shared-description suites together with one worker;
record the actual integrated result below, with no new whole-app typecheck.

Exports: strict `jobDescriptionRecordSchema`, inferred `JobDescriptionRecord`,
`JobDescriptionDatabase.execute(SQL): Promise<object>`, `JobDescriptionStore.get(number)`,
`createJobDescriptionStore({database?})` and `JobDescriptionStoreUnavailableError`.
Validate positive safe IDs before lazy database acquisition; one bound-ID SELECT
joins `c.id=j.companyId` and `s.id=j.sourceId AND s.companyId=j.companyId`, then
requires open/listed/verified before `LIMIT 1`. Strict raw mysql2 tuple/one-row
validation rechecks company ownership, eligibility and requested ID; preserves
bounded opaque source fields, derives provider/name/URL constraints from shared
contracts, and rejects unsafe or padded URLs. Only an empty valid query is null;
missing database is typed failure and executor failures propagate. Internal source
metadata is never a public response. No fetch, cache, API mount or activation.

Earlier isolated evidence remains: expected missing-module red; five suites
**273 passed / 1 timeout**, then existing-store-only **28 passed / the same timeout**
at `server/jobExplorerStore.test.ts:142` (location hierarchy/gazetteer, 20 seconds).
That existing test has no source import path to the description store. Scratch
`pnpm check` passed; these focused/type checks are not full compatibility green.
Actual earlier logs remain `search-description-e30b-store-{red,green,typecheck}.log`
under the approved local `opencode` directory. Do not retry or alter that existing
test, location dependencies or Vitest timeouts in this checkpoint.

Integrated local proof on `ddc3ad3de`, December 7:
- `pnpm vitest run server/jobDescriptionStore.test.ts server/jobDescriptionContent.test.ts shared/jobDescription.test.ts --maxWorkers=1`
  passed **272 tests in three files**, exit 0 (68 store + 105 converter + 99 shared;
  overlapping earlier checkpoints, not an additive total), duration 11.04 seconds.
  Actual output: approved local `search-description-e30b-store-integrated-green.log`.
- Both source/destination SHA-256 pairs matched and `cmp` passed for each reviewed
  store file. `git diff --check` and the exact three-file scope assertion passed.
  No new whole-app typecheck or existing compatibility-test retry ran here.

Next proof: use the existing native MySQL **8.0.46** binary with a fresh owned
datadir/socket and reviewed `0120` catalog migration, never an existing database.
Real MySQL, transport/backend/API/provider/UI integration, whole-app validation,
required CI and canonical acceptance remain pending. `JOB_FULL_DESCRIPTION_ENABLED`
stays false; no production or activation proof is claimed.

#### December 7 published-store import validation (GPT-6.1 Sol · 5a8f)

Import onto docs-merge head `c601eaa0b` from published
`a0c731c3c9d0cafffde76237846eff5dafe29a05`. Both store files in the worktree
and Git index are byte-identical to that commit's objects:
`server/jobDescriptionStore.ts` blob `ac873847d135c53bff3040e15236c6783ebd9120`;
`server/jobDescriptionStore.test.ts` blob `530326414a1dec25fa0acf856f59786e9cd26939`.

Direct Node 22 validation with existing dependencies:
`/Users/ayodhyarammohanthy/.nvm/versions/node/v22.23.2/bin/node node_modules/vitest/vitest.mjs run server/jobDescriptionStore.test.ts --maxWorkers=1`
passed **68 tests in one file**, exit **0**, duration **9.85 seconds**.
Actual output is retained in approved local
`search-description-5a8f-merge-validation-20261207/store-import-vitest.log`.
This result is separate from the historical 272-test checkpoint above.
Registry bytes remain unchanged from `c601eaa0b` with all **780 rows** and this
task's current ownership/status preserved; this import changes no planned paths.
No whole-app typecheck/build or real-MySQL acceptance ran in this step.
`JOB_FULL_DESCRIPTION_ENABLED=false`; the full feature and composed acceptance
remain incomplete/unverified.

#### Takeover/read receipt (in progress; no new decision)

Main base: `27d24e590c46305b9aabe6ffeb60f1741681efb5`; published task head:
`cbd5fd98e37e4ebe05cf94e94c41080f07fe4318`; existing carrier:
`agent/queue/search-full-description`; isolated detached worktree:
`search-full-description-9ba6`. The published remote contains no full-description
implementation. Uncommitted predecessor work was not copied or modified.

Read current `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md`,
`docs/BUILD_CONTINUITY.md`, this packet's original lines 336–343,
`docs/PSYCHOLOGY.md` and D-465–D-476 from the task checkout; D-477 was read from
`origin/main` because this published task head's register ends at D-476.
D-465 (6) authorizes the description; D-452 governs source permission and
15-minute on-open freshness; D-469 excludes Workday; D-475 retains the separate
`SEARCH-full-description-release` activation row; D-477 keeps Goal `--g-*`
tokens, WorkOS, Chargebee, R2 privacy and zero fabricated facts. D-466–D-474
and D-476 add no full-description scope expansion. Only this build row advances
`syncedTo` to D-477. Its queue order, `todo` status, carrier and dependencies,
and every other queue row including the release row, are preserved.

#### Person-first 10/10 precheck (D-434/D-437/D-454)

**Human:** a seeker selecting a real job wants complete, trustworthy duties,
fears the wrong or stale posting and wasted tabs, and expects the employer's
original wording with a useful Apply/referral next step. A referrer browsing
expects the same correct employer identity, safe public facts and no pressure.
Effort reduction (Fogg Behavior Model, B = MAP) and uncertainty reduction
(Hirsh, Mar & Peterson, 2012), cited in [docs/PSYCHOLOGY.md](../PSYCHOLOGY.md),
support keeping the description and honest provenance beside the existing
summary. They would thank us only if fallback stays useful and no description,
freshness or employer approval is fabricated.

10/10 means first time and every time, for seekers, referrers and their agents:
- Direct `/jobs`, search selection and catalog-backed company-page entry preserve
  the selected job, employer, summary, Apply and existing referral draft path.
- At 1280, 390 and 320, keyboard and screen-reader users can read long headings,
  paragraphs and lists, operate retry and leave the phone sheet without losing
  context; every supported language, Unicode text and country remains readable.
- Loading, no description, error, slow/offline network and removed postings give
  an honest state and recovery; failure never replaces the summary or Apply.
- Public JSON and the UI agree on safe text, job identity and actual read time;
  stale or cross-company content is refused, and injection cannot become HTML.
- Trust worth sharing comes from real source attribution and a working next
  step, not a promised referral, fake facts or an unsupported completeness claim.

Growth loops **L1/L6**: reduce effort before the existing referral entry and
preserve useful job-selection progress. Planned consent-respecting measures are
description load/failure and job-selection-to-referral-entry counts; collect no
query text, provider body or personal data. No payment or request-cost change,
spending or measured lift is claimed.

#### Exact planned paths and proof boundary

D-370 supports the exact row-owned paths below for existing D-465/D-452
permitted-source work, retaining other `owns` entries; the workspace continuation
ruling grants no blanket scope or source-policy permission:
- Contract: `shared/jobDescription.ts`, `shared/jobDescription.test.ts`.
- Read/cache/content/store/routes: `server/jobDescription.ts`,
  `server/jobDescription.test.ts`, `server/jobDescriptionContent.ts`,
  `server/jobDescriptionContent.test.ts`, `server/jobDescriptionSources.ts`,
  `server/jobDescriptionSources.test.ts`, `server/descriptionRead.ts`,
  `server/descriptionRead.test.ts`, `server/jobDescriptionStore.ts`,
   `server/jobDescriptionStore.test.ts`, `server/jobDescriptionRoutes.ts`,
   `server/jobDescriptionRoutes.test.ts`.
- Store eligibility proof: `e2e/job-description-store.e2e.ts` for real-MySQL
  open-job/listed-company/verified-same-company-source eligibility checks.
- Shared Ashby payload and existing registration: `server/jobSources/ashbyPayload.ts`,
  `server/jobSources/ashbyPayload.test.ts`, `server/jobSources/ashby.ts`,
  `server/jobSources/ashby.test.ts`,
  `server/jobCatalogRoutes.ts`, `server/jobCatalogRoutes.test.ts`,
  `server/_core/index.ts` (route registration only).
- Existing client mounts/proof: `client/src/pages/jobs/JobDescription.tsx`,
  `client/src/pages/jobs/jobDescription.test.tsx`,
  `client/src/pages/jobs/JobsResultsDetail.tsx`,
  `client/src/pages/jobs/JobsResultsLayout.test.tsx`,
   `client/src/pages/explore/CompanyJobs.tsx`,
   `client/src/pages/explore/companyJobs.test.tsx` (existing lowercase filename),
   `client/src/test/goalPagesBoundary.test.ts` (`AUDITED` registration for the new
   nested Goal component),
   `design/goal-ui/captures/search-full-description/**`.
- Documentation: this packet, `docs/plans/assignments.json` (this row only),
  `AGENTS.md`, `docs/PRD.md`, `docs/BRIEF.md`, `docs/DECISIONS.md`, `.env.example`.

`JOB_FULL_DESCRIPTION_ENABLED=false` is a planned source-controlled constant in
`shared/jobDescription.ts`; `.env.example` documents it with a comment only.
There is no environment override, required Worker binding, new key, dependency
or schema/migration. Registration in the existing server is the only planned
mount boundary. Legal text stays untouched.

Tests must go red first for provider fixtures, HTML injection, cross-company or
ineligible IDs, bounded cache/singleflight/expiry, failure fallback and switch-off
404/no work. Required CI, signed-in seeker/referrer journeys, agent JSON parity,
keyboard/screen-reader checks and inspected 1280/390/320 long-description,
failed-read and offline captures remain acceptance gates. This receipt claims
no implementation, test result, capture, source-permission recheck or release
proof; all remain **unverified**. The separate release row owns activation and
canonical checks plus its 24-hour Sentry watch (D-475); the build keeps the flag off.

#### December 6 workspace-only unblock (D-200/D-309/D-378; D-477 checked)

The decision register's "December 6 full-description published-carrier
continuation" resolves report `4f909a4e3`: the carrier advanced from
`cbd5fd98e` to [published planning checkpoint `c4c990bb1`](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/c4c990bb194f4528338d4adf2cc7f74b0dfa693e),
which already records isolated continuation. Runtime is still unverified. The
predecessor's dirty files are preserved, not a prerequisite or a source artifact.

The next official builder resumes the same carrier from its current origin tip
in a clean separate checkout, detached if its branch is occupied. Immediately
symlink the existing dependencies; no install unless the package manifest or
lockfile changed. Preserve all published checkpoints, merge current main and
resolve this ruling alongside the carrier's expanded packet/registry proposal;
do not overwrite either or assume unlanded scope changes are approved by this
ruling. Never copy, discard, commit or publish the predecessor's unpublished files.
No new claim, duplicate task or takeover of an active holder is authorized.
Coordinate on the affected PR and picker reports; PR #811 no longer accepts
comments. Normal non-force carrier pushes and protected exact-green CI apply.

10/10 precheck: a seeker deciding whether a job fits, or a referrer reading the
same public facts, gets the source's full text or an honest labelled summary and
careers link, without lost referral intent or invented freshness. First and repeat
visits, every country/supported language, keyboard/screen-reader users, desktop,
390/320 phones, direct/search/company entry, loading, empty, removed, error, slow
and offline states must be covered by the composed build/release proof. D-452
source restrictions, D-469 Workday refusal and the default-off switch remain.
This docs ruling proves no runtime, provider permission or user journey.

#### December 6 current continuation and source-audit receipt

Primary GPT-6.1 Sol · 69ab reports current-main/preflight and prior repo-only
outcome reads complete; locally confirmed main `fcc121cba` integrated at
`23fe06830` after takeover `a8f0db5c4`, with `c4c990bb1` preserved. This receipt
is planning only, with no PR or implementation/release proof. Existing D-465/D-452
scope only: no migration, environment change, dependency or activation.

Read-only source receipts supplied by the primary, December 6, 2026,
10:51–10:53 UTC; these requests fetched no posting content:

- Greenhouse: `docs.greenhouse.io/job-board` 200 and
  `greenhouse.com/master-subscription-agreement` 200 (updated February 1, 2026)
  establish customer API/MSA scope, not third-party permission.
  `boards-api.greenhouse.io/robots.txt` 200 disallows `/embed` only; an API path
  not denied by robots is not terms permission.
- Lever: `github.com/lever/postings-api` 200 says “These jobs may be scraped by
  third parties.” `lever.co/legal/terms-of-service` 200 (updated August 25, 2023)
  is customer-scoped; `api.lever.co/robots.txt` and `api.eu.lever.co/robots.txt`
  both 200, `Allow: /`, `Crawl-delay: 1`. A public server-feed read is conditionally
  permitted only on the verified employer board with D-452 controls.
- Ashby: `developers.ashbyhq.com/docs/public-job-posting-api` 200 describes
  organization careers use; `ashbyhq.com/resources/terms` 200 (updated
  September 29, 2025) is customer-scoped, with no established third-party permission.
  `api.ashbyhq.com/robots.txt` 401 Unauthorized: fail closed, no auth retry.

Production gate: Lever only under D-452; Greenhouse/Ashby parsers remain
fixture-only unless new evidence establishes applicability. Full source
applicability is unproven; unknowns return `policy_disallowed` before I/O. This
is no new legal ruling. Own-domain `JobPosting` has no numeric catalog handoff;
do not fabricate one or add a source. Workday, Rippling, SmartRecruiters and
BambooHR remain excluded. No legacy-reader change while the flag is off.
Provider fixtures/local captures do not prove real-provider or signed-in
canonical behavior; code, tests, captures, CI and release remain unverified.

Metadata checks only: `pnpm vitest run scripts/nextTask.test.ts -t 'is valid and every packet it names exists'` passed (1 test, 186 skipped);
`node --input-type=module` running pure `validateAssignments` and scoped-diff
assertions returned `[]`/passed; `git diff --check` passed. No full typecheck/build in this step.


### SEARCH-jobs-results-page (Tier 2, D-432 (4), switch `JOBS_RESULTS_V2`, off)
`/jobs` (`client/src/pages/JobExplorer.tsx`) becomes a LinkedIn-style results page for a title search: the result list on the left (company, title, location, posted date, "Referrers here" or "No referrers yet"), the picked job's detail panel on the right (a full-screen sheet on phones), filters for date posted, location, on-site/hybrid/remote, level and job function with counts (the D-424 (2) set, from the server), and per job "Apply on the careers site", "Ask for a referral" and Save (signed-in; existing saved-jobs path if one exists, otherwise Save is left out, never faked). Goal design (`DESIGN.md`), loading, empty, error and offline states, one black commit per screen. Captures at 1280 and 390; keyboard and screen-reader checks. No pressure copy (D-104).

#### User-back 10/10 precheck (D-434/D-437)
A seeker arriving from any title-search or direct `/jobs` entry wants relevant real
jobs and a clear next step, fears misleading counts or bought outcomes, and expects
filters and Back to preserve context. Referrers browsing get the same honest public
facts, never private employee data. First time and every time: every supported
language, country, keyboard and screen-reader user can browse, filter, select, Apply
or enter the existing referral flow on desktop and phone without a dead end. Long
and non-Latin text, null dates/locations, zero matches, loading, slow/error/offline
and retry states must stay understandable, preserve intent and never invent jobs,
counts, availability or a full description. Trust worth sharing means accurate
full-catalog counts, safe careers links and a request cost shown by the existing
flow, not a promised referral. Prove the composed signed-in seeker/referrer journeys,
keyboard/screen-reader behavior and 1280/390 captures before release; this contract
step does not claim those journeys or live proof. Growth loops L1/L2; measure search
to job selection and referral-flow entry without storing query text.

#### Reference lock and decision ledger
| Reference / inspected source | Adopted boundary |
|---|---|
| `DESIGN.md`, `client/src/components/goal/GoalListRow.tsx`, `GoalDetailPane.tsx` | Own-product list/detail foundation, Goal tokens and one black commit; no new external brand colors or reskin. |
| Owner D-432 (4), LinkedIn comparison | Filter/count and list-detail interaction semantics only, not LinkedIn identity, colors or a new component dependency. |
| `shared/search.ts`, `server/search.ts` | Existing `q` name and 200-character trimmed-query cap; browse permits empty `q`. Universal search's 20 hits / 200 candidates must never determine results totals or facets. |
| `shared/jobCatalog.ts`, `shared/jobLevel.ts`, `shared/jobFunctions.ts`, `shared/discoveredJobs.ts` | Catalog fields, numeric levels 1–10, existing function/work-mode taxonomy, 50-row pages and day/week/month choices; disjunctive counts below are explicit. |
| `drizzle/schema.ts` `catalogJobs.snippet` | Only the persisted 400-character snippet exists; label it as a summary and link to the careers site for the full description. No invented full text. |
| `drizzle/schema.ts` `savedRoles.jobId` | FK points to `jobs.id`, not `catalogJobs.id`; omit Save, never pass catalog IDs to this path or fake persistence. |
| D-433–D-437 | Checked through D-437: no catalog-behavior change. D-435 delegates `/jobs` mobile chrome/navigation to `MOBILE-app-shell`; this row owns job content and its phone detail sheet, not a competing shell. |

#### Exact scoped implementation plan and contract
Current contract-only step edits `@shared/jobsResults.ts`,
`@shared/jobsResults.test.ts`, `@docs/plans/SEARCH-every-company.md` and only this
row in `@docs/plans/assignments.json`. Add red-first strict schemas/inferred types,
then the off source constant `JOBS_RESULTS_V2 = false`; do not change an existing
contract, runtime, UI, dependency, environment key or schema. No migration is needed:
all projected fields already exist. Run the focused contract suite and `pnpm check`.

The future read-only `GET /api/jobs/results` consumes `jobsResultsQuerySchema`:
`q` trimmed to at most 200 characters (absent/empty means browse), optional
`location`, `workMode`, numeric catalog `level`, taxonomy `function` and
`posted=day|week|month`; `offset` defaults to 0, accepts decimal HTTP strings or
numbers and normalizes to a safe nonnegative integer capped at 1,000,000. Never
coerce arrays, booleans, nulls or exponent notation. Pages contain at most 50 jobs.
Rows derive from the catalog, with company slug/name, positive safe-integer ID,
deduplicated locations, nullable date/department/function, persisted snippet and
HTTP(S)-only credential-free Apply link. Presence is only `present|none`, never
availability, names or a referrer count. The strict response is
`{ jobs, total, facets, nextOffset }`; all five facet dimensions are required:
`locations`, `workModes`, `levels`, `functions`, `posted` (sparse option counts).

Each disjunctive facet counts jobs matching `q` plus every active filter **except
its own**, over the **full eligible open catalog before pagination**. Deduplicate
each job's locations before counting. Date windows are rolling 1/7/30-day UTC
windows, overlapping; null dates match none of them. Facet counts may exceed the
fully filtered total. Sort `publishedAt DESC NULL LAST, id DESC`; compute total
and facets from the same catalog snapshot, never the universal-search shortlist.
`nextOffset` is offset plus page length while more matches and an allowed offset
remain, otherwise null; an exhausted requested offset may return an empty page.

Next implementation stays in the task's owned `@server/jobExplorerStore.ts` and
test (full-catalog SQL/facets/order), `@server/jobExplorerRoutes.ts` and test
(strict query/response and switch-off 404), and `@server/_core/index.ts` **import
and route registration only**. Existing owned job UI paths consume the contract
after backend proof. `@AGENTS.md`, `@docs/PRD.md`, `@docs/BRIEF.md` are reserved
only for the corresponding system-map/product updates when runtime is added;
none is edited by this contract step. Keep the flag off until composed acceptance.

## Unchanged
No price, money rule, login rule or legal text changes. Nothing is charged before a referrer can see a request (D-034). Free and keyless sources only (D-031, D-204).

### SEARCH-jobs-results-release (Tier 2, owner Dec 3: "pusht o production whatever is built")
Turn on the built LinkedIn-style `/jobs` results page: `JOBS_RESULTS_V2 = true` in `shared/jobsResults.ts`, keeping `false` as the one-line rollback. Before the flip: the existing results-page tests pass with the switch on (update only tests that pin the off state, keeping an explicit rollback test that the off value still serves the old page and 404s the API); `pnpm check`, focused tests and `pnpm build`; captures of a real title search (for example "software engineer") at 1280, 390 and 320 against local data, plus empty, error and detail-sheet states. After deploy: the same search on skipwait.me at 1280 and 390, `GET /api/jobs/results?q=engineer` answers 200 with jobs and counts, and 24 hours of Sentry with no new issue from `/jobs`. Human: a seeker who types a job title wants a list they can scan and filter in seconds, like LinkedIn; the summary is labelled as a summary and Apply goes to the company's site.

#### December 4 release continuation

Read receipt: main `7ea5c5b8970a332b330e68f4995585611924d62d`; local
`instructions.md`, current BRIEF/PRD/AGENTS, continuity/collaboration/delegation,
BUGFREE_GATE, roadmap, this packet and decisions D-425–D-468 checked. The official
picker resumed `Codex GPT-6 · b0ce` after two 25-second lock retries. Prior carrier
`72bf0e528` held only the start note; its unpublished release edits/captures were
inspected and preserved in the earlier worktree, then resumed in isolation on the
same carrier. L1/L2: a seeker can scan actual jobs and enter the existing private
request flow. No price, schema, dependency, sign-in method or charging change.

The switch-on contract and the missing existing header actions were reproduced
as three failing tests before implementation. The new page now keeps Sign in
and the signed-in My referrals link through the existing discovery account slot.
Explicit switch-off route and old-page tests remain, while the default-page test
uses the released source switch. Local public-catalog replay proves UI behavior
only; production SQL, authenticated journeys, exact release and the post-release
24-hour watch are separate acceptance checks.

Local evidence on December 4: all 202 focused tests in eight files pass;
`pnpm check`, the production build, token audit, migration lint and deployment
trigger coverage pass. The [release harness and captures](../../design/goal-ui/captures/jobs-results-release/)
replay 50 real public catalog rows through the Express route and built client at
1280/390/320; all 14 axe scans have zero violations, and there are no page errors
or results-page overflow. The full local suite was attempted under machine load
above 100 and hit timeouts in checkout classification, export, clone-cleanup,
Sentry privacy and the 50-row UI case; the latter passes in the focused run.
Exact-head required CI must establish the complete gate before landing.

#### December 4 make-green recovery

Cline GPT-6 · 63e0 preserved PR #2106 and claimed takeover `a99885b94` after
one live-lock wait and a 25-second retry. Current instructions and decisions
through D-468 were checked against main `7ea5c5b89`; the original checkout's
24 unfinished files were left untouched. CI runs 47324557034 and 47344263397
both reproduce five real-MySQL/browser failures: `/api/jobs/results?offset=0`
answers 503. All unit shards, typecheck and build pass on the takeover head.

Root cause: installed Drizzle 0.45.2 combines `WITH CONSISTENT SNAPSHOT` and

`READ ONLY` without MySQL's required comma. MySQL 8.0.46 independently rejects
that statement with error 1064. Two red-first assertions reproduce the malformed
driver output. Keep repeatable-read isolation and read-only access, establishing
the single snapshot on the first SELECT; every total, facet, row and presence
read stays inside that transaction. The new real-MySQL journey covers 55 jobs,
50/5 pagination, full facets, null dates and a concurrent write between reads.
That populated journey found a second 503: raw Drizzle queries return MySQL
TIMESTAMP strings, while the projection accepted only Date or ISO values.
Two additional red-first tests reproduce it. The store now parses the exact
UTC storage format into the existing ISO response contract and continues
rejecting invalid calendar dates, times and arbitrary text.

The local capture harness now reads its fixed application HTML once at startup,
removing the request-time file read CodeQL flagged on line 50. No product UI,
access, money, schema, provider, dependency or rollback behavior changes in this
repair. The existing user/device/entry/accessibility/language/slow/offline/empty/
error precheck remains the acceptance target. Human: a seeker expects the first
results request to work and its totals to agree with the rows; consistent reads
reduce uncertainty without hiding failures. Validation: 203 focused tests in
eight suites passed before the timestamp cases, then all 63 final store/route
tests passed, including the 29-case store suite. Typecheck, token audit,
migration lint, deploy-trigger coverage, assignment validation, test-integrity
and diff checks pass. Isolated MySQL 8.0.46 applied all 66 migrations, replayed
with zero changes and passed the new populated/concurrent-write journey (2.5 s).
The production build also passed. Integrated full CI, canonical captures and
the 24-hour watch remain pending until their actual results are recorded.

## Status
- SEARCH-careers-site-release: done — `107d6b88d` — DeepSeek 4.1 Flash · 119b — 2026-12-16 — takeover of `agent/queue/search-careers-site-release-complete` from ZCode · 71bf; salvaged its uncommitted PROOF.md (`11f2d020e`) and merged main `37fb47b05`; `CAREERS_SITE_ENABLED = true` with the off rollback pinned (5 focused suites 71/71, sandbox harness 19/19), 21-company sandbox receipt (125 guarded reads, 0 policy errors) and PROOF.md updated; exact required CI, deploy readiness and canonical 1280/390 captures follow.
- SEARCH-careers-site-release: in progress — ZCode · 71bf — 2026-12-16 — branch agent/queue/search-careers-site-release-complete; starting from main 259dab271 (D-523); flip, matrix, rollback and captures pending.
- SEARCH-careers-site-release: fresh carrier — ZCode · 0374 — 2026-12-16 — D-523: PR #2519 (`afeb7c92b`) merged while `CAREERS_SITE_ENABLED` stayed false on main, so the picker read the row done; it keeps todo and moves to absent fresh carrier `agent/queue/search-careers-site-release-complete` for the unchanged flip, sandbox matrix, go-neutrinos 1280/390 captures, rollback proof and canonical link.
- SEARCH-careers-site-release in progress — GPT-6.3 Astra · c4f8 — 2026-12-13 — `agent/queue/search-careers-site-acceptance-20261211` [#2519](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2519), integrating `9f75d22a`. `CAREERS_SITE_ENABLED=false`. Source matrix, CI, activation and live acceptance remain open.
- SEARCH-careers-site-release: in progress — GPT-6.1 Sol · ff4e — 2026-12-11 — takeover `32e6bd06a`, carrier `agent/queue/search-careers-site-acceptance-20261211`; preserved hourly careers-to-held-jobs cache freshness repair `20a362073`; final-URL detection repair preserves locale/trailing-slash relative links and the sitemap careers destination (red: 3 failed/10 passed; green: 7 suites/160 tests); final typecheck/build, token audit, GNU Bash migration lint and deploy-trigger checks pass; required shard-1 CI audit step added (missing-step red: 1 failed/39 skipped; CI contracts 41/41, prior unchanged Node harness 11/11 and deploy-trigger check pass; capture-isolation source-path false positive corrected narrowly); observed robots-redirect audit lineage repaired on base `22232ce65` (red: 7 failed/11 passed, additional concurrent-stale red: 1 failed; final Node harness 19/19, CI caller 41/41; original tests/receipt schema/60 s timeout retained, no extra wrapper reads or runtime changes; evidence appended to existing PROOF.md); source matrix/browser/exact required CI/activation/canonical proof remain unverified; switch false.
- SEARCH-careers-site-release: acceptance recovery — GPT-6.1 Sol · 8d77 — 2026-12-11 — merged [#2145](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2145) kept the switch false; canonical route 404/company link absent on API `2b367a766`; D-373 (6) moves remaining work to `agent/queue/search-careers-site-acceptance-20261211`; [Neutrinos source proof](JOBS-neutrinos.md#december-11-source-investigation-and-remaining-acceptance), matrix, protected flip and live acceptance remain open; watch is post-flip monitoring.
- SEARCH-jobs-index-release: done — Claude Code · db76 — 2026-12-10 — takeover `39aceee2a`, [PR #2362](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2362); daily-cap race reproduced on MySQL 8 (`8c9df0bf6`) and fixed in the admission (locking count + bounded lock retry, `35eb4f949`); 11/11 MySQL cases including the switched-on sweep → catalog sync → title search across three companies (`ddc6782d4`); permitted real reads: 6 seed boards admitted, 909 jobs synced, 0 failed/throttled; `JOBS_INDEX_ENABLED = true`; required CI, live total vs the 506 baseline and the 24 h Sentry watch follow the merge.
- SEARCH-full-description-release: done — `5f0b76d24` — Claude Code · db76 — 2026-12-10 — takeover `b6bf689d1`, [PR #2438](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2438); `JOB_FULL_DESCRIPTION_ENABLED = true`, feature suites, MySQL 8 e2e 5/5, captures and live Greenhouse/Ashby reads pass; required CI, canonical check after deploy and 24 h Sentry watch follow.
- SEARCH-jobs-index-release: unblock — Cline · fd26 — 2026-12-09 — `affe8a4fe`; #2271 prerequisite proven merged/CI-green/deployed, #2362 retained for isolated-MySQL admission/cap/catalog/title-search proof; switch false, release/canonical/24 h acceptance unverified.
- SEARCH-jobs-index-release: integration — GPT-6.1 Sol · c3f0 — 2026-12-09 — claim `2a7afc803`, [PR #2362](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2362); main integrated, inherited receipts retained, 3 files/72 baseline tests pass; real-MySQL cap/replay/rollback, enabled sweep → catalog sync → title-search proof and sandbox/final-runtime CI/canonical 1280/390 acceptance remain; `JOBS_INDEX_ENABLED=false`; D-497's 24 h Sentry watch is post-flip monitoring only.
- SEARCH-full-description: done — de92a3b04 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `95653e626` — [PR #2417](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2417) (head `0d7f7c85f`, merged 2026-12-09T16:29:06Z) is merged as `de92a3b04`, both ancestors of main and of the live web/API `1cc21ed7e`; exact-head required CI passed on `0d7f7c85f` (typecheck, three unit shards, unit+component+route aggregate, e2e journeys, production build, release captures plan, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). On current main `95653e626`, `shared/jobDescription.ts:6` is `JOB_FULL_DESCRIPTION_ENABLED = true` (false is the rollback) and `client/src/pages/jobs/jobDescription.test.tsx`, `server/jobDescriptionContent.test.ts`, `server/jobDescriptionRoutes.test.ts`, `server/jobDescriptionSources.test.ts`, `server/jobDescriptionStore.test.ts` and `shared/jobDescription.test.ts` pass 363/363. Live web/API `1cc21ed7e` include the merge; `GET /api/jobs/665433/description` answers `state: "available"`, company Twilio, sourceUrl the Greenhouse posting, `readAt`/`expiresAt` 15 minutes apart, and 40 blocks (36 paragraphs, 4 lists); `GET /api/jobs/665718/description` answers 20 blocks; an invalid id answers 400 and a missing id answers 404; on `/jobs?q=software+engineer` the first job's detail panel opens at `?q=software+engineer&loc=India&job=526008` and shows "From Playpower Labs's careers site · updated Dec 23, 8:17 AM" with the full description and the Summary. The company page list and standalone discovered jobs remain outside this row as the packet names. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- SEARCH-full-description-release: unblock — GPT-6.1 Sol · b589 — 2026-12-09 — claim `9462de23a`, [#2280](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2280) foundation preserved; existing build carrier corrected, unchanged release dependency retained; runtime and activation unverified, flag false.
- SEARCH-careers-site-release: make green — GPT-6.1 Sol · cc3a — 2026-12-06 — takeover `0a833c3dd` on [draft #2145](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2145), integrating main `af18cfb00` and preserving both packet updates; switch false, exact-head CI/source matrix/UI/canonical/24 h acceptance unverified.
- SEARCH-careers-site-release: in progress — GPT-6.1 Sol · ea07 — 2026-12-05 — [draft PR #2145](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2145), source `7495dffa8`, [CI 47531757638 green](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47531757638); 57-attempt audit incomplete (complete JobPosting/restricted-linked-unread missing); switch false, UI/canonical/24 h acceptance unverified.
- SEARCH-careers-site-release: in progress — Cline GPT-6 · 63e0 — 2026-12-05 — continuation `a10d7b489`, integrated main `c5b761ecc` at `4bc078c40`; 156 focused tests/typecheck/build pass; audit provenance and receipt preservation repaired, source matrix/canonical captures/24 h acceptance remain unverified, switch false.

- SEARCH-careers-site-release: published branch checkpoint, not release-ready — GPT-6.1 Sol · c794 — 2026-12-04 — exact `385cd6833640589ba341d6650ab807cb88cff7ad` ([CI passed](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47378586107), [proof](../../design/goal-ui/captures/search-careers-site-release/PROOF.md)); complete committed scope passes with five full-edit notices; audit failed/INCOMPLETE, local full-suite TIMEOUT/NOT PASS retained; switch false, no PR; skipped captures/plans are not UI proof, signed-in/canonical/24 h acceptance unverified; CI does not cover the later docs head.

- SEARCH-board-conditional-reads: merged and deployed — GPT-6.1 Sol · eabb; reconciled by Cline · fd26 — 2026-12-09 — [#2271](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2271), `dcda08d18`, [final-head CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47723209493), [main CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47723791117) and [API convergence](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47723791099/job/146320068166) passed; local timeout history retained, no live scheduled 304 or index activation claimed.
- SEARCH-board-conditional-reads: in progress — Codex GPT-6 · 0409 — 2026-12-06 — official takeover 0f6f4bbb9; recovery d7edf8f26 preserved for integration; current tests, sandbox 304 and canonical acceptance remain unverified.
- SEARCH-full-description: unblock — Cline · 5f37 — December 6, 2026 — lock `3c5432830`, inspected published checkpoint `c4c990bb1`; workspace-only continuation ruling preserves all unpublished files; runtime, source permission, required CI, captures and release remain unverified.

- SEARCH-jobs-results-release: done — 4a125a8d5 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `3bc8ea1c0` — [PR #2106](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2106) (head `a0693c78f`, merged 2026-12-05T17:07:06Z) is merged as `4a125a8d5`, both ancestors of main and of the live web `e77faee1e` and live API `a32c615cb`; exact-head required CI passed on `a0693c78f` (typecheck, three unit shards, unit+component+route aggregate, e2e journeys, production build, release captures plan, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). On current main `3bc8ea1c0`, `shared/jobsResults.ts:18` is `JOBS_RESULTS_V2 = true` (false is the one-line rollback) and `shared/jobsResults.test.ts`, `server/jobExplorerRoutes.test.ts` and the seven `client/src/pages/jobs/` suites pass 874/874. Captures exist at 1280/390/320 in `design/goal-ui/captures/jobs-results-release/` (results, detail, empty, error, filters). Live web `e77faee1e` and API `a32c615cb` include the merge; `/jobs?q=software+engineer&location=India` at 1280, 390 and 320 shows the results page with the count line ("195 jobs match this search" at 320), the Filters control, the company filter, the sort select and job cards, with no overflow and no error; `/api/jobs/results?q=software%20engineer&company=okta&company=fivetran&location=India&sort=relevant` answers 200 with 37 jobs. The 24 h Sentry watch follows the flip as monitoring and keeps nothing open (D-497). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- SEARCH-board-discovery: in progress — GPT-6.1 Sol · a23a — 2026-12-04 — [draft #2112](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2112), head 9caecef4b; 259 tests, full types/build/static green; runtime/migration/Wikidata policy and live acceptance pending; switch off.
- SEARCH-board-validator-migration: local proof — GPT-6.1 Sol · 74ce — 2026-12-04 — reservation `7bca5a47c`, 0136 MySQL 8/8, focused Vitest 102/102 and both typechecks pass; full suite/build, exact CI and production apply/checksum/readiness unverified.
- Dec 3 2026: D-465 (owner: "we should get universal global companies job links") adds `SEARCH-board-discovery` and `SEARCH-full-description` and the SEARCH-jobs-index cap ladder (200, 1,000, 5,000 a day); SEARCH-jobs-index re-synced to D-465 in the same commit (Claude Code · a746). No switch is turned on.
- SEARCH-careers-site-detect: done — Claude Code · abf4 — 2026-12-03 — merged main `2efd886b0` (kept `jobs-index-sweep` last); `CAREERS_SITE_ENABLED` (false) gates the site check, refresh, route and link; 429/403 host back-off, soft-404 guard and honest JobPosting dates added; D-452 source tests (seven providers linked but never requested, robots-disallowed job pages unread); careers link ported from `3ab83cadf` and verified with captures at 1280/390; `SEARCH-careers-site-release` registered. Unverified: real sites, signed-in journeys and canonical acceptance (the release row's sandbox run and live check).
- SEARCH-careers-site-detect: unblock — Codex GPT-6 · ccc4 — December 3, 2026 — lock `78e669939`, published carrier `413387a87`; isolated continuation preserves prior local edits; runtime, source permission, full gate and canonical acceptance remain unverified.
- Dec 3 2026: D-452 (owner) makes every careers-page job the top priority, read only from free, permitted sources and never by evading a block; it rules that Rippling's job API is not read (its terms restrict scraping) and moves SEARCH-workday-boards up beside this packet's rows (Claude Code · a746).
- Dec 3 2026: D-453 rules the SEARCH-jobs-index block: build now from directory companies and company discovery; REACH-backend's company-resolution receipts and careers-site evidence improve the order when they land and do not hold the row (Claude Code · a746).
- Dec 1 2026: registered by Claude Code · 77ec (D-431).
- SEARCH-jobs-more-sources: done when its pull request merges (row set `done` in that pull request) — Claude Code · 4f98 (took over from GPT-6.1 Sol · 71b2) — 2026-12-03 — `7a218a255`; the Rippling terms question is answered by D-424 (4)/D-423 (a source whose terms forbid reading is not read): Rippling now answers absent before any request, robots.txt included, exactly like BambooHR (`TERMS_FORBID_READING` in `server/jobSources/careerBoards.ts`), with detection, parser and ownership-witness code kept fixture-tested. Verified locally after merging main `3370de476`: 49 career-source tests and 220 tests across the 17 focused jobs/search files pass, `pnpm check`, `pnpm build` and the scope check pass. Canonical release and 24-hour watch unverified.

### December 2 takeover verification

Read receipt: main `9170b102b660f45239cddb8af035e23a62581eba`; `instructions.md`, BRIEF/PRD/AGENTS, BUILD_CONTINUITY, COLLABORATION, BUGFREE_GATE, queue, this packet and D-426–D-431 checked. Prior carrier had source commit `8b8781a53` and no PR. The previous session's dirty worktree is preserved and untouched; official takeover uses a separate session worktree and pushes only to the assigned task carrier. Growth loop L1: more accurate company jobs support an honest next referral action.

The takeover fixes early caching of partial structured lists, selected robots crawl-delay groups and public/private-suffix ownership using the existing `tldts` dependency. Exports and response shape remain compatible. No schema, dependency, configuration, price, sign-in or legal-copy change. Local fixtures are verification data only; provider admission and canonical exact-release acceptance remain separate.

Teamtailor pagination follow-up: three tests failed on the preserved reader (100-job truncation, later-page failure, ignored offset), then passed with offset traversal and duplicate-page refusal; all 38 source/completeness/pagination tests passed together. [Official Teamtailor RSS documentation](https://support.teamtailor.com/en/articles/659553-job-feed-in-xml) documents the 100-job default and `offset` parameter; read December 2, 2026. The public `career.teamtailor.com/jobs.rss` returned HTTP 200 with 16 items during this session. No canonical deployment or 24-hour watch is claimed.
- `SEARCH-jobs-more-sources` implements the bounded feed/structured-data readers and official-link ownership checks; `SEARCH-careers-site-detect` separately owns finding careers links from homepages/sitemaps, broader ATS detection and scheduled refresh. No duplicate discovery path is added here.

### Crawler-selection precheck and repair

Seeker moment: a company result must show genuine, complete jobs or an honest retry, never a missing list caused by applying another crawler's rules. For seekers/referrers on any device, language, entry path or network, this backend step preserves the existing accessible filters, referral actions and offline/error UI; it adds no new audience flow. Trust requires company proof, source permission, bounded reads, no partial-list caching and no data/charging change. These are this step's 10/10 conditions, not a claim that the global D-430 journey bar has passed.

The robots selector incorrectly treated the descriptive `catalog` word in its HTTP User-Agent as crawler identity. It now selects using the crawler identifier rather than incidental description text. A behavioral regression covers both unwanted denial and a false permission from another crawler's Allow rule; matching SkipWait and default-group behavior stay covered. No provider policy, robots restriction, budget, cap or authentication boundary is relaxed.
- SEARCH-worldwide-request-release: make green — Cline GPT-6 · 5111 — December 2, 2026 — takeover `6e6737b3a` on [#1895](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1895); prior CI passed MySQL journeys/build/typecheck but five switch-off assumptions failed; integrated validation, canonical captures and 24 h watch remain unverified.
- SEARCH-find-every-company: in progress — GPT-6 · e0a4 — 2026-12-01 — takeover `d751d8a0f`, preserved red fixtures `b8fab3cab`; 113 focused tests/typecheck/build/static audits pass, real-source HTTP 200 returns Notion/Rippling/Box; full-suite and canonical release remain unverified.
- Dec 1 2026: D-432 adds SEARCH-jobs-index and SEARCH-jobs-results-page and the always-there careers link to SEARCH-careers-site-detect (Claude Code · cb1d).
- SEARCH-jobs-results-page: in progress — GPT-6.1 Sol · a8de — 2026-12-02 — branch `agent/queue/search-jobs-results-page`; backend red → green (128 focused: 73 contract, 23 store, 32 route including 5 preserved legacy); UI red-first missing modules and 6/7 layout regressions → green (46 UI/client + 24 legacy discovery + 128 backend = 198 focused); pnpm check/build and git diff --check exit 0. Phone filter disclosure, separate phone request dock, sticky desktop decision and SEO metadata without catalog JobPosting JSON-LD implemented; source switch `JOBS_RESULTS_V2=false` unchanged. Before captures recorded five P1 layout failures; after-fix pixel recapture is unverified (harness hardcodes before/, evidence preserved). Real MySQL/snapshot races, signed-in journeys, real-device safe areas and canonical acceptance remain unverified. Takeover — Claude Code · e451 — 2026-12-02: merged main (the page now sits in the phone app shell via `DiscoveryFrame` when `MOBILE_APP_SHELL` is on), aligned the detail facts with the 44 px company link, added the AGENTS.md map row, and took the after-fix [captures](../../design/goal-ui/captures/jobs-results/) with the switch on locally against synthetic data: list and detail at 1280; list, detail sheet and filters at 390/320; empty and error states at all three; no page errors. Still unverified: real catalog data, signed-in journeys and canonical acceptance.
- SEARCH-jobs-index: done when its pull request merges (row set `done` in that pull request) — Claude Code · 4e76 (took over from GPT-6.1 Sol · 290b, Codex GPT-6 · b316 and GPT-6.1 Sol · 075c) — 2026-12-03 — merged main `eacbdaebc` (kept REACH-backend's `reach-telemetry-retention` beside `jobs-index-sweep`, which stays last); D-465 (5) cap ladder read from recorded runs (`9c058c327`); sweep on the ladder with one-request-per-host reads, 429/403 back-off, a contact URL in the crawler's user agent, and the name lookup from handoff `87c1cc723` now tested (`8a6c90a8f`); every verified board re-read hourly (`07e907750`). The D-453 block is resolved. `JOBS_INDEX_ENABLED` stays false. Unverified: the sandbox run with the switch on ("software engineer" from more than 2 companies) and the ladder's first step-up, which needs 7 days of runs; conditional reads wait for `SEARCH-board-validator-migration`.

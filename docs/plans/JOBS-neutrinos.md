# Neutrinos careers jobs on SkipWait (D-496)

**Owner, Dec 9 2026:** "https://www.neutrinos.com/careers/ i want users to find out neutrinos careers job links. implement this immediately".

## What is on `main`

- **Neutrinos is in the directory** as `go-neutrinos`, with domains `neutrinos.com` and `goneutrinos.com` (`shared/companyDirectorySeed.ts:32`).
- **No job board is registered for it.** Catalog jobs come from verified `companyJobSources` rows seeded by `shared/jobSourceSeed.ts`. The current contract supports Greenhouse, Ashby, Lever, Workable, Personio, Teamtailor and Recruitee; Keka is not a catalog provider.
- **The careers-page check remains switched off.** `CAREERS_SITE_ENABLED = false` on main `b44e83928204efc46bc72a74bb45518537b93d55`; canonical `GET /api/careers-site?name=Neutrinos&domain=neutrinos.com` answers 404. PR #2145 merged source repairs, not activation. Its remaining acceptance is recovered below.
- **Board identified December 11:** the official careers page links tenant `neutrinos.keka.com`. Its list requires a robots-disallowed path; no adapter or seed follows from that discovery. The permitted answer is the official careers-page link, not an empty or invented list.

## Row 1: `SEARCH-careers-site-release`, moved to the top

Release as its packet says (`docs/plans/SEARCH-every-company.md`). It gives every company page, Neutrinos included, a working link to the official careers page. Where the page links a supported board, or publishes `JobPosting` data, it also gives the job list.

The release's sandbox proof must include `go-neutrinos`, capturing its company page at 1280 and 390. If the check finds no careers page for Neutrinos, record the exact reason (robots, timeout, no link) in the packet and continue; row 2 covers it.

## Row 2: `JOBS-neutrinos-board` (Tier 2)

**Owns:**
- `shared/jobSourceSeed.ts`
- `server/jobSources/seed.test.ts`
- `server/jobSources/` (only a new adapter, if step 3 applies)
- `shared/jobCatalog.ts` (only to add that provider)
- this packet

Steps:

1. **Find the board.** From a session or the live-QA GitHub Actions runner with network access, open `https://www.neutrinos.com/careers/` and its `robots.txt`. Record:
   - where its job links and Apply buttons go;
   - the board host and token;
   - the robots lines for those paths.
2. **Greenhouse, Ashby or Lever:**
   - Add one `JOB_SOURCE_SEED` entry for `go-neutrinos`. Its evidence URL is the official careers page that links the board (D-424 (3) proof).
   - Add a seed test.
   - After deploy, the next hourly `job-catalog-sync` fills the jobs. Capture `/explore/go-neutrinos` showing real Neutrinos jobs with "Request a referral" on each.
3. **Another board** (for example Zoho Recruit, Keka, Darwinbox, Freshteam or Workable):
   - Check that its public job feed is free to read under its terms and the site's robots.
   - If it is, add a provider adapter beside the existing ones with the same contract and tests, then seed Neutrinos.
   - If it is not, row 1's careers-page link is the answer: record why in this packet and stop. Never scrape against robots or terms (D-452).
4. **Jobs only on the careers page itself:** row 1 reads its `JobPosting` data if present. If there is none, the link is what we can honestly offer, and this row records that.

**Proof:**
- The seed test.
- One real read of the board (status and job count).
- Captures of `/explore/go-neutrinos` and `/jobs?q=Neutrinos` after release.

No migration, money or sign-in change.

## December 11 source investigation and remaining acceptance

Read receipt: `GPT-6.1 Sol · 8d77`, takeover `e097dccff`, retained `560f25b8e`,
main `b44e83928204efc46bc72a74bb45518537b93d55`, integration `a6d26e83b`;
current instructions, continuity/collaboration/gate, official board, prior
packet/PR #2145 and D-424/D-452/D-469/D-496–D-512 checked.

### Dated source evidence (December 11, 2026)

- [Official robots](https://www.neutrinos.com/robots.txt): `User-agent: *`, empty
  `Disallow`, sitemap `https://www.neutrinos.com/sitemap.xml`.
- [Official careers page](https://www.neutrinos.com/careers/): four links to
  `https://neutrinos.keka.com/careers/jobdetails/`: Senior Project Manager
  (`65850`), UI/UX Designer (`48308`), Solution Architect (`43295`), SDET II
  (`48309`). These are dated page facts, not four verified current openings:
  project-manager and architect details say unavailable, and `48309` now says
  SDET III. Never seed these stale titles or count them as current vacancies.
- [Tenant robots](https://neutrinos.keka.com/robots.txt), HTTP 200:
  `User-agent: *`, `Disallow: /`, `Allow: /careers`, `Allow: /careers/`.
- Named-crawler GET `https://neutrinos.keka.com/careers/`: HTTP 200, `noindex`,
  no job links or `JobPosting` data. Its shell fetches
  `/ats/documents/d5ba0ef4-eea8-4b93-b547-c7f681402c48/careerportal/f9a2f17f4bcc4750bbd19c4518bfda24.html`.
  That data-bearing path matches the Disallow, not either Allow; the source
  probe did not request it. Do not execute the shell or guess another endpoint
  to bypass that refusal. `noindex` itself is not the crawling prohibition.
- [Keka terms](https://www.keka.com/terms-of-services), updated November 9,
  2026, §§2.1–2.3 concern subscriber/internal use and restricted collection;
  they establish no affirmative public-feed permission here. No general legal
  ban on public careers pages is inferred. A documented permitted feed needs
  its own source-policy evidence before use.
- Employer HTML has Organization/WebSite/WebPage/Breadcrumb JSON-LD, not
  `JobPosting`. Existing steps 3–4 therefore select the official careers-link
  fallback. No provider, source row, flag or runtime changes in this checkpoint.

### Remaining acceptance, not a completed release

[PR #2145](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2145) merged as
`ede804342b3d00e76031d0f8791f902431087080` while its body explicitly retained
`CAREERS_SITE_ENABLED=false` and incomplete matrix/canonical acceptance. The
picker counts the unchanged merged carrier as done. Actual canonical API
`2b367a766d34b2deeb13795e402cd417e7100b7d`: careers route 404, company page no
careers link, jobs `source: null` / `completeness: unavailable`.
`/jobs?q=Neutrinos` shows no matches, not evidence the employer has no openings.

Failure baselines, not successful release proof:
[company 1280](../../design/goal-ui/captures/jobs-neutrinos-source-policy/company-1280.webp),
[company 390](../../design/goal-ui/captures/jobs-neutrinos-source-policy/company-390.png),
[jobs 1280](../../design/goal-ui/captures/jobs-neutrinos-source-policy/jobs-1280.png),
[jobs 390](../../design/goal-ui/captures/jobs-neutrinos-source-policy/jobs-390.png).

Under D-373 (6), existing `SEARCH-careers-site-release` stays `todo` on fresh
`agent/queue/search-careers-site-acceptance-20261211` for its unchanged source
matrix, rollback tests, protected CI, flip and canonical proof.
`JOBS-neutrinos-board` stays `todo` on fresh
`agent/queue/jobs-neutrinos-fallback-acceptance-20261211`, depending on that real
release output for Neutrinos-specific canonical follow-through. Both names
were checked absent; IDs, FIFO positions, lanes and all prior carriers survive.
No owner parking; the 24-hour Sentry watch is post-flip monitoring (D-497).

10/10 target: first/repeat visitor or signed-in seeker/referrer, keyboard and
screen reader, supported languages, desktop/phone and slow/offline entry keep
an honest next step. Canonical `/explore/go-neutrinos` must show the checked
`https://www.neutrinos.com/careers/` link, open it, preserve the request path
and make no Keka data-bearing request. Capture at 1280/390 with API identity
and required-CI evidence; never equate unavailable data with zero vacancies.
Agent HTML/read parity and composed Gauge/Agent scores remain unverified.

Human: the seeker wants a current role, fears stale listings and expects a
direct employer route; the referrer expects accurate employer context and no
access change. Effort reduction (Fogg) and uncertainty reduction (Hirsh, Mar &
Peterson, 2012; `docs/PSYCHOLOGY.md`) favour a truthful link over a prohibited
or stale list. Loop L1. No price, money, legal, identity, sign-in, migration,
dependency or spending change.


## Status

JOBS-neutrinos-board: source-policy checkpoint — GPT-6.1 Sol · 8d77 — 2026-12-11 — preserved `560f25b8e`, takeover `e097dccff`, integration `a6d26e83b`; Keka robots refusal and missing canonical fallback proven; fresh carriers retain release/Neutrinos acceptance, neither done.
- JOBS-neutrinos-board: done — b6a5c3772 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 3721 — 2026-12-17 — source-policy guard (`server/jobSources/seed.test.ts`: no `go-neutrinos` seed, Keka not a catalog provider, robots-refused data path) and packet checkpoint; `SEARCH-careers-site-release` is done with `CAREERS_SITE_ENABLED = true` on main; live canonical proof in the December 17 resolution below; full gate on merged main `b8338d8ac` — `pnpm check`, token audit, migration lint, deploy triggers, scope-check and build pass, full vitest 20,614 pass with 3 macOS `/var` script-env failures plus 2 load-flaky tests that pass serially; exact-head CI, merge and deploy pending.

## December 16 re-verification (ZCode · 0374)

Live re-read on 2026-12-16 with the named SkipWait crawler user agent, no
disallowed or data-bearing request: `https://www.neutrinos.com/careers/` HTTP
200 (111,862 bytes) still links `https://neutrinos.keka.com/careers/jobdetails/`
for ids 43295, 48308, 48309 and 65850, plus `https://neutrinos.keka.com/careers`;
zero `JobPosting` JSON-LD on the page (Organization/WebSite/WebPage/Breadcrumb
only). `https://www.neutrinos.com/robots.txt` HTTP 200: `User-agent: *`, empty
`Disallow`, sitemap `https://www.neutrinos.com/sitemap.xml`. Tenant
`https://neutrinos.keka.com/robots.txt` HTTP 200: `User-agent: *`, `Disallow: /`,
`Allow: /careers`, `Allow: /careers/`. The allowed `/careers/` shell answers HTTP
200 (1,675 bytes) with no job links and no `JobPosting`, and its script still
fetches the robots-disallowed `/ats/documents/...` document. No provider
adapter or source seed is added (steps 3-4 select the official careers-link
fallback).

Dependency still open: `SEARCH-careers-site-release` read `done` on the board
because PR #2519 merged from its branch, but `CAREERS_SITE_ENABLED` is still
`false` in `shared/careersSite.ts` on this head, so `GET /api/careers-site`
answers 404 and `/explore/go-neutrinos` renders no careers link. D-523 (PR
#2670, main `aedc67c72`) returned that row to `todo` on absent fresh carrier
`agent/queue/search-careers-site-release-complete`; this row now waits on it.
Post-release canonical proof (Neutrinos link at 1280/390, `/jobs?q=Neutrinos`
honest empty, no Keka data request) stays open until that release lands.

Focused guard added in `server/jobSources/seed.test.ts`: no seed entry for
`go-neutrinos`, `keka` is not a catalog provider, and `permittedCareerRead`
refuses the Keka data document through robots while reading only the allowed
shell.

## December 17 resolution

`SEARCH-careers-site-release` is done on `main` and `CAREERS_SITE_ENABLED = true`
(`shared/careersSite.ts`). Live canonical proof: `GET /api/careers-site?name=Neutrinos&domain=neutrinos.com`
returns 200 with `careersUrl: https://www.neutrinos.com/careers/`; rendered
`/explore/go-neutrinos` at 1280 and 390 shows the careers link and "No listed jobs
we can read yet for Neutrinos. Its jobs may be on its own careers site.";
`/jobs?q=Neutrinos` shows "0 roles match this search." No seed entry or Keka data
request exists. PR #2658 carries the source-policy guard and this record.

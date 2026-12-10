# Neutrinos careers jobs on SkipWait (D-496)

**Owner, Dec 9 2026:** "https://www.neutrinos.com/careers/ i want users to find out neutrinos careers job links. implement this immediately".

## What is on `main`

- **Neutrinos is in the directory** as `go-neutrinos`, with domains `neutrinos.com` and `goneutrinos.com` (`shared/companyDirectorySeed.ts:32`).
- **No job board is registered for it.** Catalog jobs come from verified `companyJobSources` rows. The code seed for those rows is `shared/jobSourceSeed.ts`, loaded by `server/jobSources/seed.ts`. Only Greenhouse, Ashby and Lever are catalog providers (`shared/jobCatalog.ts`).
- **The careers-page check is built but switched off.** `CAREERS_SITE_ENABLED = false` (`shared/careersSite.ts`, built by `SEARCH-careers-site-detect`). When on, the company page shows "Open <company>'s careers page" for a checked https careers page. It also reads a board that page links to, or the page's schema.org `JobPosting` entries. Its release row `SEARCH-careers-site-release` was far down the queue.
- **Unchecked:** the Claude Code session that registered this could not reach neutrinos.com (the cloud egress proxy refused it). So which board the careers page uses is not yet known.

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

## Status

JOBS-neutrinos-board: in progress — GPT-6.1 Sol · 66b2 — 2026-12-11 — branch agent/queue/jobs-neutrinos-board; source discovery and runtime/live proof pending.

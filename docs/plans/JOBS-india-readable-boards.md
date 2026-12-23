# JOBS-india-readable-boards (D-749)

Owner report, 19 Dec 2026: searching `mechanical` in India returned no India jobs and the owner chose
"Add Indian readable boards now". Live check the same day: the catalog held 37,942 open jobs (2,935 in
India, 0 mechanical in India) and was fetching new jobs (newest 07:17 UTC, 993 posted in 24 h). The gap
is source coverage, not a broken fetch.

## What this row changes

1. **Indian recorded boards first.** `server/jobsIndexSeedBoards.ts` puts the three Indian employers
   already recorded in the seed at the front of `JOBS_INDEX_SEED_BOARD_ENTRIES` so the recorded lane
   admits them before the pending batches:
   - Fam — `famapp.in`, Lever `fampay` (9 jobs, Bengaluru)
   - Athena Education — `athenaeducation.co.in`, Lever `athena-education` (2 jobs, Kolkata/Gurugram)
   - Playpower Labs — `playpowerlabs.com`, Ashby `playpowerlabs` (1 job)

   Each board passes the unchanged D-424 (3) proof at check time by its official domain (the Lever and
   Ashby board pages link the company's own site). Proof run on 19 Dec 2026 with `createBoardProof`:
   all three `listed`, `proof: "domain"`.

2. **The recorded lane survives a ladder-host throttle.** `server/jobsIndexSweep.ts` snapshots the
   meter's throttle count before the recorded lane and stops the lane only when a throttle happens
   during the lane itself. A 429/403 on a ladder host (for example the Workable tokens that answer 429)
   still backs that host off for an hour through the host guard and ends the ladder's new checks
   (D-452 (4)), but no longer blocks the recorded lane's boards on other hosts. This is why batches 3–4
   (2,277 proven boards) had stalled after batches 1–2 were admitted.

## Tests

- `server/jobsIndexSweep.test.ts`: red-first test that a ladder-host throttle does not stop the
  recorded lane; the existing test that a throttle inside the lane stops it stays green.
- `server/jobsIndexSeedBoards.test.ts`: the three Indian boards are first and carry `country: "IN"`.
- Focused suites: `jobsIndexSweep`, `jobsIndexSeedBoards`, `jobsIndex`, `jobsIndexSeed` (96 tests).

## Not changed

No proof rule, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change. Razorpay's Greenhouse board (`razorpaysoftwareprivatelimited`) stays out:
its token is not the domain label and the board does not link `razorpay.com`, so it fails the D-424 (3)
proof; a proof extension or another Indian source needs the owner's ruling. Indian manufacturing
employers on Workday/SmartRecruiters/Darwinbox/Keka/Zoho/custom sites stay unread (D-452 (4), D-469).

## Status

- JOBS-india-readable-boards: done — e71f3a09f — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `a8037eb0e` — [PR #3603](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3603) (head `7c2eaf6d3`, merged 2026-12-19T10:13:52Z) is merged as `e71f3a09f`, both ancestors of main and of the live API `7eee15126`; exact-head required CI passed on `7c2eaf6d3` (typecheck, three unit shards, unit+component+route aggregate, e2e journeys, production build, queue gate, release captures plan, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). On current main `a8037eb0e`, `server/jobsIndexSweep.test.ts`, `server/jobsIndexSeedBoards.test.ts`, `server/jobsIndex.test.ts` and `server/jobsIndexSeed.test.ts` pass 99/99 (the recorded lane still runs after a ladder-host throttle; the three Indian boards are first and carry `country: "IN"`). Code read on main: `server/jobsIndexSeedBoards.ts:32-34` (Fam `famapp.in` Lever `fampay`, Athena Education `athenaeducation.co.in` Lever `athena-education`, Playpower Labs `playpowerlabs.com` Ashby `playpowerlabs`, all `country: "IN"`, first in the list); `server/jobsIndexSweep.ts:517-521` (`laneThrottledBefore` snapshot before the recorded lane; the lane stops only when a throttle happens during the lane, while the ladder stops on any throttle at `:508`). Live `https://skipwait.me/api/health` answers 200 `{state: "ready"}` with `schemaReconciled: true` on API `7eee15126`; `/api/companies/fam` and `/api/jobs/results?company=fam` show 8 jobs (Data Analyst, People Operations Associate); `/api/companies/athena-education` and `/api/jobs/results?company=athena-education` show 2 jobs (Senior Associate/Associate Manager - Education Consulting, Technical Director- Writing); `/api/search?q=Playpower` resolves `playpower-labs` and `/api/jobs/results?q=playpower` shows 1 job (Backend Software Engineer); `/explore/fam`, `/explore/athena-education` and `/explore/playpower-labs` render those jobs. Note: the main Pages site `/` answered 500 (Cloudflare 1101) during this check while the API-served company pages answered 200; that is a separate live web incident, not this row. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

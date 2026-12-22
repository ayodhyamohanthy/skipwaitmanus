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

   **Preserve unstarted recorded boards (D-749).** A host can return 429 or 403 and stop the seeker
   queue before it reaches a board also in the recorded seed. Under the proposed fix, that board keeps
   its turn in the recorded lane. The sweep never retries a domain it already tried, and the host
   backoff and throttle rules stay the same.

## Tests

- `server/jobsIndexSweep.test.ts`: red-first test that a ladder-host throttle does not stop the
  recorded lane; the existing test that a throttle inside the lane stops it stays green.
- `server/jobsIndexSeedBoards.test.ts`: the three Indian boards are first and carry `country: "IN"`.
- Focused suites: `jobsIndexSweep`, `jobsIndexSeedBoards`, `jobsIndex`, `jobsIndexSeed`.
  Original D-749 run: 96/96 passed. Proposed repair: 101/101 passed.

## Not changed

No proof rule, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change. Razorpay's Greenhouse board (`razorpaysoftwareprivatelimited`) stays out:
its token is not the domain label and the board does not link `razorpay.com`, so it fails the D-424 (3)
proof; a proof extension or another Indian source needs the owner's ruling. Indian manufacturing
employers on Workday/SmartRecruiters/Darwinbox/Keka/Zoho/custom sites stay unread (D-452 (4), D-469).

## Status

**2026-12-23 · GPT-6.3 Astra · f585:** Original PR #3603 merged at `e71f3a09f`. Proposed repair: 101/101 focused tests passed. Live API `a4f3ebfaa`, 02:10–02:11 IST: `/api/health/jobs` showed `jobs-index-sweep` not overdue; `/api/companies` and `/api/jobs/results?company=fam&company=athena-education&company=playpower-labs` listed Fam 8, Athena Education 2, Playpower Labs 1. The repair release and live acceptance of the first sweep and pending batches remain unverified.

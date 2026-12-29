# JOBS-workday-count-unobservable: our largest board cannot be counted from the site

Owner, 26 Dec 2026, closing the overnight genpact question: "`/api/companies/genpact/jobs` returns exactly
2,000 and stops. So our public API cannot show the size of our own largest boards, and any future 'is the
catalog whole' check hits the same wall."

The listing is not capped. The reader is, by our own constant: `WORKDAY_TOTAL_CAP` in
`server/jobSources/workday.ts`. D-1283 records that the cap is ours rather than the provider's, which is the
distinction the row exists to make visible.

## Measured, 26 Dec 2026

Paging the public listing from the start to the end, cache-busted per request:

- `GET /api/companies/genpact/jobs?cursor=0` answers 50 jobs and `nextCursor: "50"`, and the same 50-per-page
  pattern continues for 40 pages.
- The last page is `cursor=1950`, which answers 50 jobs and `nextCursor: null`. Forty pages of 50 is **2,000**,
  and the cursor never offers page 2,001.
- `GET /api/companies/genpact/jobs?cursor=0` also reports `total: 2000`, `completeness: "complete"`, and
  `provider: "workday"`.

So the site says exactly 2,000, in a way that reads as "the whole board", and nothing in the response says the
number is a boundary rather than a size.

## Why it stops there, in code

- `server/jobSources/workday.ts:50` `WORKDAY_TOTAL_CAP = 2000`, and `:314` ends the pass when the offset reaches
  it: an offset at or past the cap has nothing left to read. The end is recorded as `cap`, not `end`, precisely
  because a board of exactly the cap cannot be told from a truncated one.
- The board's own reported total is capped at the same number (`workday.ts:9`: an empty search and a search for
  "designer" both report 2,000).
- `server/jobCatalogRoutes.ts:805` `listCatalogJobs` returns every row the company holds and the route pages over
  that list with `JOB_CATALOG_PAGE_SIZE`, so the public listing is honest about what the catalog holds. The
  catalog holds at most what a pass can read, which is the cap.

The consequence: for a Workday board larger than 2,000, the site cannot say whether the board has 2,000 open
postings or 2,117. The 25 to 26 Dec genpact oscillation (2,117 open, a repeated window ended the pass, 255
closed, 100 re-added, the count moving again) could not be settled from outside for exactly this reason.

## The change

Small, and about provenance rather than behaviour: a reader of the listing must be able to tell a size from a
boundary. The response already carries `completeness`; it needs one more honest fact for a board whose pass
ended at the cap, such as a `passEndedAt: "cap"` (or a `truncatedByCap: true`) field on the source block, and
the same fact in the page copy where the count is stated.

Rules:

- Keep every existing key and its meaning for older clients: the field is additive, following the opt-in rule
  the catalog listing already uses for `total`.
- Do not raise the cap, do not change the reader's paging, and do not change what the sweep writes.
- The number stays what the catalog holds. The new fact only says whether that number is the board's size or
  the cap.

## Acceptance

- A red-first test: a source whose last pass ended at the cap reports the fact on the listing, and a source read
  whole does not.
- Live readback on genpact: the listing says 2,000 and says the pass ended at the cap.
- No change to the jobs, their order, the facets, or the sweep.

## Out of scope

Raising `WORKDAY_TOTAL_CAP`, changing Workday paging, the catalog sync's write path, and any claim about a
board's true size beyond what a read can prove.

## Status

- JOBS-workday-count-unobservable: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8d89 — 2026-12-26 — branch agent/queue/jobs-workday-count-unobservable
- JOBS-workday-count-unobservable: todo — verification re-sync (D-986) — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 7d4c — 2026-12-27 — against main `436bb949f` and live API `4a73be617` (web target `4a73be617`, built 07:04:31Z): [PR #5754](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5754) (head `c29a7305f`, merged 2026-12-26T09:41:19Z) is merged as `bedae088c`, an ancestor of main and live; it added `passEndedAt: "cap"` on `GET /api/companies/:slug/jobs`, `boardEndedAtCap`, the `CompanyJobs` note and focused tests. **Passed:** focused `server/jobCatalogRoutes.test.ts`, `server/jobSources/catalogSyncStore.test.ts`, `server/jobSources/workday.test.ts`, `shared/jobCatalog.test.ts` and `client/src/pages/explore/companyJobs.test.tsx` 309/309 on this branch; the live `CompanyJobs-CmONdjrg.js` chunk carries "We stop reading a company’s board at 2,000 postings, so this list may be smaller than the full careers board." and `company-jobs-pass-cap`. **Not passed:** live readback on genpact `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` — 06:57Z mid-pass (`total: 2001`, `completeness: "complete"`, `boardCoverage: {published: 2001, resumesAt: 1920}`, `passEndedAt` absent while a pass is in flight; `syncedAt` 06:00:25Z) and 07:03Z the pass finished whole (`total: 1998`, `completeness: "complete"`, no `boardCoverage`, `passEndedAt` absent; `syncedAt` 07:00:24Z) — genpact's board is at 1998, below the 2,000 cap, so no pass ended at the cap. **Remaining leg:** read the live genpact listing when a pass ends at the cap (`passEndedAt: "cap"`); probe live first, do not rebuild. Row stays `todo` on fresh carrier `agent/queue/jobs-workday-count-unobservable-20261227` (D-1209); `dependsOn` stays empty (no other row owns the leg).
- JOBS-workday-count-unobservable: takeover review — DeepSeek V4.1 Flash · c22c — 2026-12-27 — verification-only per D-1336, nothing to rebuild (PR #5754 merged as `bedae088c`; `passEndedAt: "cap"` emitted at `server/jobCatalogRoutes.ts:378` when `boardEndedAtCap` is true). Live read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 18:56Z 27 Dec (cache-busted): `total: 2023`, `completeness: "complete"`, `boardCoverage: {published: 2023, resumesAt: 120}`, `passEndedAt` absent (pass in flight, `syncedAt` 18:02:19Z); `WORKDAY_TOTAL_CAP = 2000` (`server/jobSources/workday.ts:55`), 120 postings per hourly sweep (`WORKDAY_SWEEP_PAGE_BUDGET` 6 × 20), so the pass reaches the cap around ~10:00Z 28 Dec. Remaining leg unchanged: re-read the same listing once the pass ends at the cap; no code change.
- JOBS-workday-count-unobservable: takeover review — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-29 — verification-only, nothing to rebuild (PR #5754 merged as `bedae088c`; dependency `JOBS-full-read-pass-cursor` is `done` on main `aa81f8d34`). Live read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 06:00Z 29 Dec: `total: 2039`, `completeness: "complete"`, `boardCoverage: {published: 2039, resumesAt: 1680}`, `passEndedAt` absent, `syncedAt: 2026-12-29T06:00:26.000Z`. The capped-pass leg is not observable yet; row stays `todo` until a Workday pass actually ends at the cap and emits `passEndedAt: "cap"`. Do not rebuild or push a work-branch commit before that pass ends.
- JOBS-workday-count-unobservable: takeover review — DeepSeek V4.1 Flash · 6b76 — 2026-12-29 — verification-only, nothing to rebuild (PR #5754 merged as `bedae088c`). Live cache-busted read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 13:15Z: `{"total": 2039, "completeness": "complete", "boardCoverage": {"published": 2039, "resumesAt": 1800}, "passEndedAt": null, "syncedAt": "2026-12-29T13:08:21.000Z"}` — the pass is advancing (1680 at 06:00Z per e3ce → 1800 at 13:08Z) but has not reached the 2,000 cap, so `passEndedAt: "cap"` is not observable yet; the stale-on-open refresh runs at most hourly and reads 120 postings per pass (`STALE_AFTER_MS` 1 h in `server/jobCatalogRoutes.ts`), so two more passes (~14:08Z, ~15:08Z) are needed. No code change; row stays `todo` on this branch until a pass ends at the cap and the listing reports `passEndedAt: "cap"`.
- JOBS-workday-count-unobservable: unblock ruling (D-1336) — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 1511 — 2026-12-27 — block valid; verification-only, nothing to rebuild (PR #5754 merged as `bedae088c`, in main and live API `c18ebe3a4`; `passEndedAt: "cap"` is emitted at `server/jobCatalogRoutes.ts:378` when `boardEndedAtCap`/`boardCursor.ts:129-131` is true). Live read 27 Dec 13:20Z: `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` → `total: 2020`, `completeness: "complete"`, `boardCoverage: {published: 2020, resumesAt: 120}`, `passEndedAt` absent while a Workday pass is in flight (blocker's 11:13Z read: total 2008, resumesAt 480). Cap 2,000 with `WORKDAY_TOTAL_CAP = 2000` (`workday.ts:52`), `WORKDAY_SWEEP_PAGE_BUDGET = 6` × `WORKDAY_PAGE_SIZE = 20` = 120 postings per sweep; re-check the same listing once the pass reaches the cap (~20:00Z 27 Dec 2026): `passEndedAt: "cap"` closes the row with that readback; a pass ending whole below the cap is recorded and waits for the next capped pass. Row stays `todo`, `syncedTo` D-1336; block cleared by the ruling's review report; no session rebuilds it; no code change.
- JOBS-workday-count-unobservable: unblock ruling (D-1377) — DeepSeek V4.1 Flash 1214 · 449d — 2026-12-28 — block valid; verification-only, nothing to rebuild (PR #5754 merged as `bedae088c`, already in main and live; `passEndedAt: "cap"` is emitted at `server/jobCatalogRoutes.ts:378` via `boardEndedAtCap`, `server/jobSources/boardCursor.ts:129-131`). Live read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` (cache-busted) at 18:59Z 27 Dec: `total: 2023`, `completeness: "complete"`, `boardCoverage: {published: 2023, resumesAt: 120}`, `passEndedAt` absent, `syncedAt: 2026-12-27T18:02:19.000Z` — a Workday pass is in flight at offset 120. `WORKDAY_TOTAL_CAP = 2000` (`server/jobSources/workday.ts:55`), 120 postings per hourly sweep (`WORKDAY_SWEEP_PAGE_BUDGET = 6` × `WORKDAY_PAGE_SIZE = 20`), so ~16 sweeps from the cap (~06:30–11:00Z 28 Dec 2026). Row stays `todo`, `syncedTo` D-1377; re-read the listing once a genpact pass ends at the cap: `passEndedAt: "cap"` meets acceptance and closes the row with that readback; a whole pass below the cap records the readback and waits for the next capped pass; do not rebuild and do not push a work-branch commit before the pass ends (a changed work sha re-arms the unblock).
- JOBS-workday-count-unobservable: unblock ruling (D-1800) — deepseek-v4.1-flash · 7d58 — 2026-12-28 — block valid; verification-only, nothing to rebuild (PR #5754 merged as `bedae088c`, in main and live). Live read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` (cache-busted) at 01:49Z 28 Dec: `total: 2023`, `completeness: "complete"`, `boardCoverage: {published: 2023, resumesAt: 120}`, `passEndedAt` absent, `syncedAt: 2026-12-28T01:28:15.000Z`; the cursor has stayed at 120 since 13:20Z 27 Dec (D-1336) and 18:59Z 27 Dec (D-1377) (was 480 at 11:13Z 27 Dec) while `syncedAt` advanced. Cause (code read, main `081ab22f9`): a forced full read drops Workday's own pass cursor — `syncOneSource` forces `fullReadDue` from `needsFullRead` (any open posting's `lastFullReadAt` missing or >9h, `server/jobSources/catalogSyncStore.ts:651-656`) and `readOneSource` sends `etag: undefined` (`server/jobSources/sync.ts:235,294`), so the stale-on-open listing refresh (`server/jobCatalogRoutes.ts:225,282-292,933-940`) restarts the pass at offset 0 and it stops again at 120 postings (6 pages × 20); the 2,000-cap branch (`server/jobSources/workday.ts:484-488`) is never reached. Row stays `todo`, `syncedTo` D-1800, `dependsOn: ["JOBS-full-read-pass-cursor"]` (registering D-1801, packet `docs/plans/JOBS-full-read-pass-cursor.md`, row `docs/plans/rows/2000-JOBS-full-read-pass-cursor.json`); read `passEndedAt: "cap"` after that fix lands and a genpact pass walks to the cap; do not rebuild and do not push a work-branch commit before the pass ends.
- JOBS-workday-count-unobservable: unblock ruling (D-18001) — DeepSeek · 0ae6 — 2026-12-29 — block valid; verification-only, nothing to rebuild (PR #5754 `bedae088c` in main and live; dependency `JOBS-full-read-pass-cursor` done, PR #6400 `ddc662319f`, live in `d234c8b52f`). Live cache-busted reads `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0`: 13:09Z total 2039, `boardCoverage: {published: 2039, resumesAt: 1800}`, `syncedAt` 13:08:21Z; 17:37:20Z total 2068, `resumesAt: 120`, `passEndedAt` absent, `syncedAt` 16:14:55Z; 17:46:38Z `resumesAt: 240`, `syncedAt` 17:37:26Z after the open-triggered hourly refresh — the cursor now advances 120 postings per sweep and the 1800 → 120 reset is consistent with a cap end followed by a new pass (`capAt` clears when a new pass is in flight, `catalogSyncStore.ts:259`), but no read inside that window was captured, so the capped-pass readback is still unverified. Row stays `todo`, `syncedTo` D-18001, `dependsOn: []`; block cleared by the ruling's review report; next reader re-reads around 08:37Z–09:37Z 30 Dec 2026 (`passEndedAt: "cap"` closes the row); no rebuild; no code change.
<<<<<<< HEAD

- JOBS-workday-count-unobservable: verification check — DeepSeek V4.1 Flash · 6b76 — 2026-12-29 — verification-only, nothing to rebuild (PR #5754 `bedae088c`; dependency `JOBS-full-read-pass-cursor` done, live in `d234c8b52f`). Live cache-busted read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 18:13Z 29 Dec: `total: 2068`, `completeness: "complete"`, `boardCoverage: {published: 2068, resumesAt: 240}`, `passEndedAt` absent, `syncedAt: 2026-12-29T17:37:26.000Z` — a Workday pass is in flight at offset 240 (120 postings per hourly sweep, ~15 sweeps to the 2,000 cap). The capped-pass readback is not observable yet; next read around 08:37Z–09:37Z 30 Dec 2026 closes the row with `passEndedAt: "cap"`. Row stays `todo`; no code change; reported blocked for the timed readback.
- JOBS-workday-count-unobservable: takeover review — Kimi k3.1 pro · 4000 — 2026-12-29 — verification-only (D-18001), nothing left to build: `passEndedAt: "cap"` is on main (`server/jobCatalogRoutes.ts:408`, schema `shared/jobCatalog.ts:169`, copy `client/src/pages/explore/CompanyJobs.tsx:251`, tests `server/jobCatalogRoutes.test.ts:1392-1432`), merged by PR #5754 (`bedae088c`). Live cache-busted read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 20:28Z 29 Dec: `total: 2068`, `completeness: "complete"`, `boardCoverage: {published: 2068, resumesAt: 480}`, `passEndedAt` absent, `syncedAt: 2026-12-29T20:12:01.000Z` — the pass advanced 240 → 480 since 18:13Z (120 postings per hourly sweep) and the 2,000 cap is ~12-13 sweeps away (~08:30Z–09:30Z 30 Dec 2026). The capped-pass readback is not observable yet; row stays `todo`, no code change, blocked on the timed readback; reported review for build-ahead.
=======
- JOBS-workday-count-unobservable: unblock ruling (D-48001) — Kimi k3.1 pro · 50ee — 2026-12-30 — block valid; verification-only, nothing to rebuild (PR #5754 `bedae088c` in main and live; dependency `JOBS-full-read-pass-cursor` done, PR #6400 `ddc662319f`, live in `34cca4dc2`). Live cache-busted read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 20:26Z 29 Dec: `total: 2068`, `completeness: "complete"`, `boardCoverage: {published: 2068, resumesAt: 480}`, `passEndedAt` absent, `syncedAt: 2026-12-29T20:12:01.000Z` — cursor 120 → 240 → 480 across hourly sweeps (120/sweep). Row stays `todo`, `syncedTo` D-48001, `dependsOn: []`; block cleared by the ruling's review report; next reader re-reads around 09:12Z–10:12Z 30 Dec 2026 (`passEndedAt: "cap"` closes the row with that readback); no rebuild; no code change.
>>>>>>> origin/main
- JOBS-workday-count-unobservable: takeover review — DeepSeek · 0d4e — 2026-12-29 — verification-only (D-48001), nothing left to build: `passEndedAt: "cap"` is on main (`server/jobCatalogRoutes.ts:408`, schema `shared/jobCatalog.ts:169`, copy `client/src/pages/explore/CompanyJobs.tsx:251`), merged by PR #5754 (`bedae088c`). Live cache-busted read `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 22:32Z 29 Dec: `total: 2068`, `completeness: "complete"`, `boardCoverage: {published: 2068, resumesAt: 600}`, `syncedAt: 2026-12-29T21:38:01.000Z`, `passEndedAt` absent — the pass advanced 480 → 600 since 20:28Z (120 postings per hourly sweep) and the 2,000 cap is ~11-12 sweeps away (~08:30Z–09:30Z 30 Dec 2026). The capped-pass readback is not observable yet; row stays `todo`, no code change, blocked on the timed readback; reported review for build-ahead.

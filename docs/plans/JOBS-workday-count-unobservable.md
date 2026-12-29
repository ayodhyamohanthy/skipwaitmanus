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

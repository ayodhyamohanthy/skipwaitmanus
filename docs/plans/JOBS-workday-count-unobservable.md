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

# JOBS-successfactors-partial-completeness: a failed page, the page cap or the changed-page stop is not a complete SuccessFactors board

Status: done — b64f10f5f — new-provider-18/deepseekv4.1-flash-1214 · 0ba6 — 2026-12-22 — branch agent/queue/jobs-successfactors-partial-completeness. Registered 22 Dec 2026 by the DeepSeek V4.1 Flash · 91f3 CEO review under D-085. The registration decision for this row is this pull request's new CEO-review decision in `docs/DECISIONS.md`; its id is assigned at merge (D-1037). Re-read 22 Dec 2026 after #4482's shifted-page fix (D-1059) landed: the byte-identical repeated page stays the only "adds nothing new" natural end; every other stop before the portal's total is a failure.

## The gap

`fetchSuccessFactorsJobBoard` has three ways to return an incomplete list as success:

- **A page failure after page 0.** `server/jobSources/successFactors.ts:182` returns `{ ok: false, reason: read.reason }` only when `page === 0`. Any failed page after that returns `{ ok: true, notModified: false, jobs, bytes, etag: null }`, with the rows read so far. A transient 503 or timeout on a middle page of a board whose portal total is 2,487 therefore returns part of the board as a successful read.
- **The page cap before the portal's total.** The loop at `:178-196` exits when `page` reaches `pages` (default `SUCCESS_FACTORS_MAX_PAGES`, 400, at 25 rows a page) and `:197` returns `{ ok: true, ... }` without proving the portal's total was reached. The guard is needed against endless pagination, but it is not a truncation point (D-1038) and its exit is currently indistinguishable from a complete read. A board over 10,000 postings, or any board whose total is not reached at the cap, is served complete.
- **D-1059's two-changed-page stop before the portal's total.** D-1059 (landed through #4482 on 22 Dec 2026) changed the read after a list shift: a page that adds no new rows ends the read only when it is byte-identical to the page before it, while a changed page that repeats postings is tolerated twice before the loop stops. That tolerance is the right guard against a shifting list, but the stop at `:187-193` is not proof of completion. `:197` still returns `{ ok: true, ... }` when the portal total has not been reached. A Deloitte-size board that repeats after a shift and then stops short is served complete.
- **What the publication layer does with it.** `server/jobSources/sync.ts:179,195` replaces a source's published list on any `ok: true`; `server/jobCatalogRoutes.ts:264` labels any verified, non-empty source `complete`. There is no later check that could catch the shorter list.

D-1038 made the reader stop on the portal's own total and raised the ceiling from 60 to 400 pages. It repaired the 1,500-of-2,487 Deloitte case, but its test (`successFactors.test.ts:107-124`) only walks to the total. D-1059's changed-page test (`:126-146`) walks to the total after a repeated page; its byte-identical-page test (`:148-163`) is the remaining natural end. Neither covers the failed page, the page cap or the changed-page stop before the total. The rule is D-175's: never call an incomplete list complete.

## What is already in place

- D-1038's reader stops on `jobs.length >= total` and its guard is 400 pages; the test walks 2,487 rows in 100 pages.
- D-1059 keeps the byte-identical repeated page as a successful natural end: the test at `:148-163` returns `ok: true` with 2 jobs after two requests. Its changed-page test at `:126-146` reads a shifted, repeated page through to a known total of 75. Both must stay green.
- `server/jobSources/sync.ts:179` treats every reader failure as a failure; no publication replaces the list. The recovery rule for a failed source is unchanged.
- Greenhouse already has the fail-closed contract: its partial-page test (`server/jobSources/greenhouse.test.ts:728-739`) expects a failed read, and its result type has no successful partial flag.
- `FetchJobBoardResult` already has the failure union needed; no type change is required. `SUCCESS_FACTORS_MAX_PAGES` and the 25-row page size stay.

## What is missing

The three exits above return `ok: true`, and no test pins them. D-1059 "Registers no task" and fixed the shift truncation; it did not make the remaining stops complete. No existing row or PR covers this gap: `JOBS-catalog-sync-scale` is the hourly refresh's bulk-write performance, `JOBS-greenhouse-over-cap` is the 40 MB Greenhouse fallback, and `JOBS-careers-page-provider` is client-rendered careers pages. The twelve open bug issues and the one open incident (#4462, covered by open PR #4468) were audited by the review and are already covered; none is this gap.

## Fix

In `server/jobSources/successFactors.ts` only:

1. Return the existing failure for **any** failed page, not only page 0: `{ ok: false, reason: read.reason }`. Do not return the rows already read.
2. Track whether the loop ended naturally: the portal total was reached (`total !== null && jobs.length >= total`), or a byte-identical repeated page added no new rows (`read.text === repeatedPage`). After the loop, if it ended on the 400-page cap or on the two-changed-page stop (`stalePages >= 2`) without a natural end, return `{ ok: false, reason: "invalid_payload" }`. Keep the 400-page guard. Keep D-1059's changed-page tolerance: a repeated changed page may still be walked past while the portal total is reachable.
3. Do not change `sync.ts`, `jobCatalogRoutes.ts`, `greenhouse.ts`, the shared failure type, the page size, the total parser, the seed publisher, any UI, or any provider admission. The route's existing `partial`/`unavailable` handling is the correct visible result of a failure.

The success contract becomes: `ok: true` means the reader reached the portal's total or it saw the portal repeat a byte-identical page; every other exit that is not a complete read is `ok: false`. The existing 400-page guard remains the limit, so a board over 10,000 rows fails closed; raising that limit or segmenting such a board is a separate capacity decision, not this task.

## Done means

- A new test in `server/jobSources/successFactors.test.ts`: a board with a second page that answers 503 (or otherwise fails) returns `ok: false` with the failure reason and no partial `jobs`; it fails on the current code.
- A new test there: with `maxPages: 1`, a 25-row page whose portal total is 50 returns `ok: false, reason: "invalid_payload"`; it fails on the current code. The test uses `maxPages` rather than a 10,000-row fixture.
- A new test there: a board with total 100 whose pages at 25 and 50 repeat the first 25 postings with changed bytes returns `ok: false, reason: "invalid_payload"`; it fails on the current code.
- The 2,487-total test still passes with its 2,500 collected rows and 100 pages, D-1059's 75-total shifted-page test still passes, and the byte-identical-page test still passes with `ok: true` and 2 jobs. Do not turn either natural end into a failure.
- A publication-level assertion in the same test file (using `publishOneRead` and a fake `CatalogSyncStore`) proves the failure results do not call `applyFetch`; no `sync.ts`, `sync.test.ts` or store edit is allowed for it.
- The full gate passes (D-082). The row's `verification` is filled at completion with `{ proof: <the test names>, kind: "test", at: <ISO date> }` per D-1031; it is absent now because no proof exists yet.
- The build PR scores D-442 and carries the D-454 `Human:` and D-443 `Agent:` lines for the job-list truth. No UI is added; this is a correctness change, not a new feature. If the gate or the gauge cannot be met, report rather than widen the lane.

## Explicitly not goals

- No change to the page cap, page size, total parsing, or the stop-on-total rule.
- No change to D-1059's byte-identical natural end or to its changed-page tolerance while the total is reachable; only the changed-page stop before the total becomes a failure.
- No API, server, schema, migration, client, UI or new-provider change.
- No change to `sync.ts`, `jobCatalogRoutes.ts`, `greenhouse.ts` or the shared result type.
- No new completeness flag; the existing failure union is enough.

## File ownership

This packet owns `server/jobSources/successFactors.ts`, `server/jobSources/successFactors.test.ts`, `docs/plans/JOBS-successfactors-partial-completeness.md`, `docs/plans/tasks/1359-JOBS-successfactors-partial-completeness.json` and `docs/plans/assignments.json`. No other files are owned. No server, API shape, schema, migration, UI, client, shared-type, sync, route or provider file belongs to this task. If a correct change seems to need another file, stop and report instead of widening the lane.

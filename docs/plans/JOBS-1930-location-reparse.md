# JOBS-1930-location-reparse: re-parse stored catalog rows on a not-modified sync so fixed Location labels heal

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-reparse` / Tier 2 |
| Lane / branch | `jobs-1930-location-reparse` / `agent/queue/jobs-1930-location-reparse` |
| Depends on | none (uses the current `parseGreenhouseLocation`; complements `JOBS-1930-location-labels` and `JOBS-1930-location-fragments`) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) |
| Checked | main `7267b94bd`, D-593 |

## Why

`JOBS-1930-location-labels` (D-583, PR #3318, merged `9d22b5960` at 16:40 UTC on 18 Dec 2026) fixed
`parseGreenhouseLocation` so `Remote in the US` → `["US"]` and `Remote in the US, Canada` → `["US", "Canada"]`.
`JOBS-1930-location-fragments` (D-594) fixes the remaining parser fragments (`|`, `Remote-Friendly`,
parentheses). But the stored catalog rows keep their old parsed `locations` when the board answers
**304 Not Modified**:

- Live `GET https://skipwait.me/api/companies/stripe/jobs` on API `9d22b5960` reports
  `syncedAt: 2026-12-18T17:00:26.000Z` (after the parser fix merged) and still returns
  `facets.locations` with `"in the US": 12` and `"in the US, Canada": 2`; the job "AI Transformation Lead,
  Marketing" still carries `"in the US, Canada"` in `locations`.
- `server/jobSources/catalogSyncStore.ts` `applyFetch` wraps the re-parse and write in
  `if (!publication.notModified)`: on a 304 it only updates `lastFetchedAt`, `lastCount`, `etag` and
  `status`, so the stored `locations`, `workMode` and `dedupeKey` are never recomputed from `rawLocation`
  until the board's content changes. A board that stays unchanged keeps the old labels indefinitely, and
  issue #1930 cannot close on the live readback its acceptance requires.

## What to build (`owns`)

- **`server/jobSources/catalogSyncStore.ts`**: on a not-modified publication, re-parse the stored open rows'
  `rawLocation` with the current `parseGreenhouseLocation` (the same function the adapters use), and write
  only rows whose `locations` or `workMode` changed (recomputing `dedupeKey` with `computeJobDedupeKey` where
  the locations changed so dedupe stays consistent). Keep the 304 fast path (no board re-read, no close, no
  dedupe re-plan, no change to `lastCount`/`etag`/`status`), the existing write chunking and the transaction
  boundary. No schema, migration or new column.
- **`server/jobSources/catalogSyncStore.test.ts`** and **`server/jobSources/sync.test.ts`**: red-first cases —
  a not-modified sync re-parses a stored row whose `rawLocation` now yields different locations and writes
  it; an unchanged row is not written; a 304 with no stored rows writes nothing; the existing 304 behaviour
  (no close, count/etag/status unchanged) stays; a changed board still re-parses and writes as before.
- **`e2e/catalog-sync-scale.e2e.ts`**: make the synthetic `job()` fixture parser-consistent (`rawLocation: "Pune"`,
  `locations: ["Pune"]`, `workMode: "onsite"`, which is what `parseGreenhouseLocation("Pune")` yields) so the 270
  not-modified boards in the scale run really are unchanged and the existing "270 boards cost no job write at
  all" expectation holds under the new not-modified re-parse; the file's assertions are unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price, money,
login, identity, privacy, legal, matching, ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor** on `/jobs` and `/explore/:company` sees the fixed Location labels after the next sync of
  that board, without waiting for the board's content to change.
- **Truth:** the stored `locations`/`workMode`/`dedupeKey` match what the current parser produces from the
  stored `rawLocation`; no job is closed, added or re-ranked by the re-parse.
- **No new cost or block risk:** the re-parse runs only on a 304 for the board's stored rows, inside the
  existing transaction and write chunks; no new provider read or dependency.
- **Privacy:** no person, email or request field is read or written.

## Acceptance

- Red-first `server/jobSources/catalogSyncStore.test.ts` and `server/jobSources/sync.test.ts`; affected
  suites, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head.
- After deploy and the affected boards' next sync, live readback of
  `GET https://skipwait.me/api/companies/stripe/jobs` shows no `in the` label in `facets.locations`, with
  `US` and `Canada` present and `?location=US` finding the jobs; issue #1930 closes only on that matching
  live readback (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal,
  matching, ranking, filter or API-shape change.

## Sources

- Issue [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930); live reads 2026-12-18:
  `GET https://skipwait.me/api/companies/stripe/jobs` (`syncedAt` 17:00:26Z, `facets.locations` with
  `"in the US": 12`, `"in the US, Canada": 2`), `GET https://skipwait.me/api/health/ready` (`9d22b5960`).
- `server/jobSources/catalogSyncStore.ts` (`applyFetch`, `readStoredJobs`, `writeJobs`, `planCatalogPublication`),
  `server/jobSources/sync.ts`, `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`),
  `shared/jobDedupe.ts` (`computeJobDedupeKey`).
- D-583 (`JOBS-1930-location-labels`), D-594 (`JOBS-1930-location-fragments`), D-547, D-452 (8).

## Status

- JOBS-1930-location-reparse: done — 8431302ec — DeepSeek V4.1 Flash · 8698 — 2026-12-18 — branch agent/queue/jobs-1930-location-reparse — on a not-modified publication, `applyFetch` re-parses open stored rows' `rawLocation` with `parseGreenhouseLocation`, writes only rows whose places or work mode changed through the existing `writeJobs` chunks, recomputes `dedupeKey` with `computeJobDedupeKey` when places changed, keeps office-derived places when rawLocation names only a work mode, and leaves 304 close/count/etag/status behaviour unchanged; `e2e/catalog-sync-scale.e2e.ts` fixture made parser-consistent (`Pune`/`onsite`, 3/3 local MySQL); red-first 3 failing in `catalogSyncStore.test.ts` and `sync.test.ts`; focused 196 pass; full local vitest 24,010 passed/59 skipped with 7 unrelated flakes (3 known macOS temp-path scripts + 4 load/timing tests that pass alone); check/token audit/migration lint/deploy triggers/build/scope-check green; PR #3362, exact-head CI, landing and live readback follow.

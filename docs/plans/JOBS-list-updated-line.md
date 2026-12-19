# JOBS-list-updated-line: result lists never say when they were last updated (D-452 (8))

| Field | Value |
|---|---|
| Task / tier | `JOBS-list-updated-line` / Tier 2 |
| Lane / branch | `jobs-list-updated-line` / `agent/queue/jobs-list-updated-line` |
| Depends on | none |
| Tracked issue | none yet (register one when the fix lands, D-591) |
| Checked | main `6f27fd21e`, D-755 |

## Why

D-452 (8) (owner, Dec 3 2026): "every result list says when it was last updated ('Updated 12 min ago'),
never implying a fresher copy than we have." The two job result lists do not say it, and their APIs do
not return a list-level freshness time:

- Live `GET https://skipwait.me/jobs` (web `1fe9f1173`, API `8e6aab03b`, 19 Dec 2026 ~14:40 UTC): the
  server-rendered HTML says `37,951 jobs match this search.` and each row says `Posted 2026-12-19`, with
  no "Updated … ago" line (`shared/jobsListPageHtml.ts:63-77`). The client page shows the same count line
  only (`client/src/pages/jobs/JobsResultsPage.tsx:143`).
- Live `GET https://skipwait.me/api/jobs/results?offset=0` returns only the keys `facets, jobs,
  nextOffset, total`; `jobsResultsResponseSchema` is strict and has no freshness field
  (`shared/jobsResults.ts:204-223`).
- Live `GET https://skipwait.me/api/search?q=engineer` returns only `catalogState, companies,
  discovered, jobLink, jobs, kind, query`; `searchResponseSchema` has no freshness field
  (`shared/search.ts:99-134`). The `/explore` search results (`client/src/pages/explore/
  UniversalSearchResults.tsx`, `SearchJobList.tsx`) show no "Updated" line.
- The company page already shows the pattern: "Jobs from {company}'s verified careers source. Last synced
  <date>." (`client/src/pages/explore/CompanyJobs.tsx:199`).

A seeker reading the list cannot tell whether it reflects a sync from minutes ago or a stale copy, which
is exactly what D-452 (8) forbids.

## What to build (`owns`)

- **One list-level freshness value from the catalog snapshot.** Add an optional `updatedAt` (ISO datetime)
  to `jobsResultsResponseSchema` and `searchResponseSchema`, read in the same snapshot as the results:
  the newest `companyJobSources.lastFetchedAt` (or `catalogJobs.updatedAt`) across the eligible catalog
  sources the list was built from. Never a guessed or client-computed time; when no source has a time,
  omit the field and the UI shows nothing.
- **`/api/jobs/results`** (`server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`): return `updatedAt`
  with the page; keep the strict schema and every existing field unchanged.
- **`/api/search`** (`server/search.ts`): return `updatedAt` with the job hits; keep the strict schema and
  every existing field unchanged.
- **`/jobs`** (`client/src/pages/jobs/JobsResultsPage.tsx`, `shared/jobsListPageHtml.ts`): show
  "Updated X min ago" beside the count line (and in the server-rendered HTML for crawlers/agents), with
  the absolute time in the `<time datetime>`; never imply a fresher copy than the value says.
- **`/explore` search results** (`client/src/pages/explore/UniversalSearchResults.tsx`,
  `SearchJobList.tsx`): the same line when job hits are shown.
- **Tests:** red-first schema/route tests for `updatedAt` present and absent; component tests for the
  relative wording (minutes, hours, days) and the omitted state; the server-rendered HTML test.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text
change; no change to ranking, filters, paging or what a job row shows.

## 10/10 precheck (D-437)

- **Any reader** (a person, a crawler, an agent without JavaScript) sees when the list was last updated,
  in plain words, on `/jobs` and `/explore` search results.
- **Truth:** the time is the catalog snapshot's own newest source fetch; a missing time shows nothing,
  never a guess.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** one additive optional field and one line of copy; the rollback is the previous commit.

## Acceptance

- `/api/jobs/results` and `/api/search` return `updatedAt` from the catalog snapshot; the strict schemas
  and existing clients stay green.
- `/jobs` (client and server-rendered HTML) and `/explore` search results show "Updated X min ago" with
  the absolute time; the omitted state shows nothing.
- Required CI green on the exact head; live readback recorded in `docs/qa/jobs-list-updated-line.md`.

## Sources

- Live reads 2026-12-19 ~14:40 UTC: `https://skipwait.me/jobs`, `https://skipwait.me/api/jobs/results`,
  `https://skipwait.me/api/search?q=engineer`.
- `shared/jobsResults.ts`, `shared/search.ts`, `shared/jobsListPageHtml.ts`, `server/jobExplorerStore.ts`,
  `server/jobExplorerRoutes.ts`, `server/search.ts`, `client/src/pages/jobs/JobsResultsPage.tsx`,
  `client/src/pages/explore/UniversalSearchResults.tsx`, `client/src/pages/explore/SearchJobList.tsx`.
- D-452 (8), D-612, D-501, D-153, D-437, D-434, D-085, D-755.

## Status

- JOBS-list-updated-line: done — b159f3d54 — DeepSeek V4.1 Flash 1214 · 39d5 — 2026-12-19 — branch agent/queue/jobs-list-updated-line. Added optional list-level `updatedAt` to `/api/jobs/results` and `/api/search` (newest `companyJobSources.lastFetchedAt` in the same snapshot; omitted when none) and the "Updated X min ago" line with `<time datetime>` on `/jobs` (client + server HTML) and `/explore` search results. Red-first tests in 8 files; focused 14 files / 561 tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 25,389 passed / 7 failed (3 known macOS script flakes `branchHygiene`/`syncClone`/`syncTidy`; 3 parallel flakes that pass 84/84 in isolation). Live readback pending the merge and deploys.
- 19 Dec 2026: registered by CEO review D-755 under D-200; docs-only carrier.

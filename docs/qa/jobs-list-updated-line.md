# JOBS-list-updated-line: result-list freshness line (D-452 (8), D-755)

Task `JOBS-list-updated-line` (Tier 2). Packet: `docs/plans/JOBS-list-updated-line.md`.

## Live evidence before the fix (19 Dec 2026 ~14:40 UTC)

- `GET https://skipwait.me/jobs` rendered `37,951 jobs match this search.` and per-row `Posted 2026-12-19`
  with no "Updated … ago" line.
- `GET https://skipwait.me/api/jobs/results?offset=0` returned only `facets, jobs, nextOffset, total`.
- `GET https://skipwait.me/api/search?q=engineer` returned only `catalogState, companies, discovered,
  jobLink, jobs, kind, query`.
- `/explore` search results showed no "Updated" line.

## Fix

- `shared/search.ts` and `shared/jobsResults.ts`: optional `updatedAt` (ISO datetime) on
  `searchResponseSchema` and `jobsResultsResponseSchema`; `searchListUpdatedLabel` words it as
  "Updated 12 min ago" / "Updated 3 hours ago" / "Updated 2 days ago" / "Updated just now", and returns
  null when the time is absent or unreadable.
- `server/jobExplorerStore.ts`: the existing single summary scan adds `MAX(s.lastFetchedAt) AS updated_at`
  over the same eligible snapshot and filters; the value is cached with the aggregates and returned as
  `updatedAt` (omitted when no source has a time).
- `server/search.ts`: the catalog row read carries `MAX(s.lastFetchedAt) OVER ()` in the same statement;
  the paged count read adds `MAX(s.lastFetchedAt)`; an exact catalog job-link answer carries the source's
  `lastFetchedAt`; `updatedAt` is returned with the job hits and omitted when absent.
- `shared/jobsListPageHtml.ts`: the server-rendered `/jobs` count line adds
  `<time datetime="…">Updated X min ago</time>` when `updatedAt` is present.
- `client/src/pages/jobs/JobsResultsPage.tsx`: the same line beside the count.
- `client/src/pages/explore/SearchJobList.tsx` (`ListUpdatedLine`), `UniversalSearchResults.tsx` and
  `SearchJobsPaged.tsx`: the same line on `/explore` search results when job hits are shown.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text
change; no ranking, filter, paging or row change.

## Verification

- Red-first tests failed for the missing field/line before the implementation:
  `shared/jobsResults.test.ts`, `shared/jobsListPageHtml.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts`, `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx`,
  `client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/explore/companySearch.test.tsx`.
- Focused: 14 files / 561 tests pass; `pnpm check` 0; design-token audit OK; migration lint OK; deploy
  triggers OK; `pnpm build` 0.
- Full `LANG=en_US.UTF-8 pnpm vitest run` and the exact-head required CI: recorded in the PR.

## Live readback (after deploy)

Pending the merge and the API/Pages deploys. To verify signed out:

- `GET https://skipwait.me/api/jobs/results?offset=0` carries `updatedAt` (ISO datetime).
- `GET https://skipwait.me/api/search?q=engineer` carries `updatedAt`.
- `GET https://skipwait.me/jobs` shows `<time datetime="…">Updated … ago</time>` beside the count line.
- `/explore?q=engineer` shows the same line above the job hits; the paged list shows it from
  `/api/jobs/results`.

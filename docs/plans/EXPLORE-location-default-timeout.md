# EXPLORE-location-default-timeout: a timed-out optional country lookup must not log a query error

**Row:** ROADMAP · **Tier:** 2 · **Lane:** explore-location-default-timeout · **Synced to:** D-573 · **Refs:** #3227, #2555, #2551 (never a closing keyword; only the QA filer closes them on a matching live pass, D-409)

## Why

Signed-in live QA as the demo seeker on `/explore` at 1280px reported the console error `[API Query Error] TimeoutError: signal timed out` in #3227 (run 50263601313, release `2123125d`), after the same error closed as #2555 and #2551 on 13 Dec 2026. Each issue auto-closed when a later run happened not to hit the intermittent timeout, so no fix landed and the issue branch cannot pass the queue gate once its issue is closed. A normal row carries the fix, as `PERF-requests-usable` did for its recurring auto-closed issues (`docs/plans/PERF-requests-usable.md`).

Root cause: `/explore` mounts the optional country-default lookup (`useDefaultedPreferredLocation`, `client/src/lib/useLocationDefault.ts:15-21`), which fetches `/api/locations/default` bounded by `AbortSignal.timeout(LOCATION_DEFAULT_TIMEOUT_MS)` (2,500 ms, D-514). When the timeout fires (or the lookup answers non-ok or a malformed body), the query function throws, so React Query caches an error state; `client/src/main.tsx:97-100` subscribes to every query-cache error and logs `[API Query Error] …`. For this lookup the error state itself is the defect: its own contract says "A slow lookup never holds a page" and "Optional: a failed lookup leaves the box empty (jobs everywhere), never an error" (`client/src/lib/useLocationDefault.ts:12,42-43`).

## What

- `fetchLocationDefault` settles every optional-lookup failure — timeout, abort, failed HTTP response or malformed body — as `{ place: null }` (a successful query with no default), typed by `DefaultLocationResponse`. The 2,500 ms budget, `retry: false`, `staleTime`/`gcTime`, the `settling` flag and every caller stay unchanged; the page still shows jobs everywhere when the lookup cannot answer.
- No UI, copy, route, API, schema, env key, dependency or timeout change.
- Red first: two cases in `client/src/lib/useLocationDefault.test.tsx`: (1) fetch rejects with `DOMException("signal timed out", "TimeoutError")` (the live-QA failure) and (2) fetch answers 503; each must settle the query as `success` with no cache error event and leave the box empty. Both fail before the change (`expected 'error' to be 'success'`; reproduced twice), and pass after.

## Owns

- `client/src/lib/useLocationDefault.ts`
- `client/src/lib/useLocationDefault.test.tsx`
- `docs/plans/EXPLORE-location-default-timeout.md`
- `docs/plans/assignments.json`

## Done and evidence

- Focused tests `client/src/lib/useLocationDefault.test.tsx` (7/7), `client/src/pages/jobs/jobsLocationDefault.test.tsx` (4/4) and `client/src/pages/explore.test.tsx` (47/47); `pnpm check`; token audit; migration lint; deploy-trigger check; `pnpm build`; full `pnpm vitest run` and required CI on the exact merged head; land by merge commit (D-082, D-370).
- Report with `--report green|landed --task EXPLORE-location-default-timeout`. No closing keyword for any issue: #3227 remains closed by QA; a future live-QA occurrence is handled by its own issue and may point here.

## Status

- EXPLORE-location-default-timeout: done — cdcb712a8 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7c02, 2026-12-18 — branch agent/queue/explore-location-default-timeout. `fetchLocationDefault` settles timeout, abort, non-ok response and malformed body as `{ place: null }`, so the optional lookup is a successful query with no default and no `[API Query Error]` is logged; 2,500 ms timeout, query options and callers unchanged. Red first: 2 new tests failed with `expected 'error' to be 'success'` in `useLocationDefault.test.tsx`, then 7/7 pass; focused 58/58 (`useLocationDefault`, `jobsLocationDefault`, `explore`); `pnpm check`, token audit, migration lint, deploy triggers and build pass; full vitest 23,398 passed / 59 skipped with the 3 known macOS script flakes. Required CI, landing and live readback pending.

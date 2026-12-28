# P0-jobs-results-remote-503 QA (D-761)

Status: fix built on branch `agent/queue/p0-jobs-results-remote-503` (2026-12-19) — required CI, landing, the exact-release live readback and the 24 h Sentry watch follow the merge (D-497: the watch is monitoring, not a date gate). Packet: [P0-jobs-results-remote-503](../plans/P0-jobs-results-remote-503.md) (D-761, D-019, D-212, D-441, D-501).

## Why

Live 19 Dec 2026 (web/API `65f91bf0f`), `GET /api/jobs/results?location=India&workMode=remote&offset=0` answered **503** `{"error":"We could not load jobs right now. Please try again."}`. The `Remote roles` preset now opens `/jobs?workMode=remote` (D-758), which with the India country default requests that exact URL and shows "We could not load the job results. Please try again."

One Paytm remote level 2 Marketing catalog job stored **23** locations, over the 20-location cap in `jobsResultsJobSchema.shape.locations`; `pageRow` (`server/jobExplorerStore.ts`) failed the Zod parse and `server/jobExplorerRoutes.ts` mapped any thrown error to 503. The sync (`server/jobSources/sync.ts`, `server/jobSources/catalogSyncStore.ts`) stored the provider's location array without clamping it.

## What changed

| File | Change |
|---|---|
| `shared/jobCatalog.ts` | `JOB_CATALOG_MAX_LOCATIONS = 20` and `clampCatalogLocations` (keeps the first 20 places in board order) |
| `shared/jobsResults.ts` | `jobsResultsJobSchema.shape.locations` uses the shared cap; the public contract stays max 20 |
| `server/jobSources/sync.ts` | `toUpsert` clamps the places to 20 before storing and before the dedupe key |
| `server/jobSources/catalogSyncStore.ts` | `reparseStoredLocations` clamps an oversized stored row on a 304 (even when `rawLocation` yields no new places) and recomputes its dedupe key; a 200 publication rewrites the row because the clamped incoming list differs from the stored 23 |
| `server/jobExplorerStore.ts` | `pageRow` and the location facet row clamp a stored list over 20 before the contract parse, so one oversized row never fails the page |
| tests | `shared/jobCatalog.test.ts`, `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/jobSources/sync.test.ts`, `server/jobSources/catalogSyncStore.test.ts` |

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change.

## Red-first

Before the fix, the new tests failed for the expected reasons:

- `shared/jobCatalog.test.ts` — `JOB_CATALOG_MAX_LOCATIONS` / `clampCatalogLocations` missing.
- `shared/jobsResults.test.ts` — the contract cap was a literal 20, not the shared constant.
- `server/jobExplorerStore.test.ts` — `store.results` threw `Unexpected job search aggregate`/Zod parse on the 23-location row; `store.job` threw on the same row.
- `server/jobExplorerRoutes.test.ts` — the route answered 503 for the 23-location row (the store threw).
- `server/jobSources/sync.test.ts` — `toUpsert` stored all 23 places.
- `server/jobSources/catalogSyncStore.test.ts` — the 304 reparse left the 23-place row untouched, and `planCatalogPublication` treated the stored 23-place row as unchanged against the clamped incoming job.

After the fix all six test files pass: `shared/jobCatalog.test.ts`, `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts` (70 tests), `server/jobExplorerRoutes.test.ts` (51 tests), `server/jobSources/sync.test.ts` (62 tests), `server/jobSources/catalogSyncStore.test.ts` (86 tests).

## Local gate

- `pnpm check` — pass.
- `node scripts/design-token-audit.mjs` — pass (no client change).
- `bash scripts/lint-deploy-migrations.sh` — pass (no migration).
- `node scripts/check-deploy-triggers.mjs` — pass.
- `pnpm build` — pass.
- `node scripts/scope-check.mjs P0-jobs-results-remote-503` — 15 owned paths, every change inside them.
- `LANG=en_US.UTF-8 pnpm vitest run` — full suite run on the branch; see the PR checks for the exact-head CI result.

## Live readback (after deploy)

Pending the merge and exact-release deploy. Planned checks:

- `GET https://skipwait.me/api/jobs/results?location=India&workMode=remote&offset=0` → 200 with remote jobs.
- `GET https://skipwait.me/api/jobs/results?location=India&workMode=remote&level=2&function=Marketing&offset=0` → 200.
- `GET https://skipwait.me/api/jobs/results?company=paytm&workMode=remote&level=2&function=Marketing&offset=0` → 200 with the job carrying at most 20 locations.
- Signed-out `/jobs?workMode=remote` at 390 and 1280 shows the remote jobs list, no "We could not load the job results".

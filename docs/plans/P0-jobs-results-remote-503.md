# P0-jobs-results-remote-503: `/api/jobs/results` answers 503 for `location=India&workMode=remote` because one catalog job has 23 locations (D-761)

| Field | Value |
|---|---|
| Task / tier | `P0-jobs-results-remote-503` / Tier 2 |
| Lane / branch | `p0-jobs-results-remote-503` / `agent/queue/p0-jobs-results-remote-503` |
| Checked | main `26c4178b3`, D-761 |

## Why

Live 19 Dec 2026 (web/API `65f91bf0f`), the `Remote roles` preset now opens `/jobs?workMode=remote` (D-758). With the India country default the page requests `GET /api/jobs/results?location=India&workMode=remote&offset=0`, which answers **503** `{"error":"We could not load jobs right now. Please try again."}` and the page shows "We could not load the job results. Please try again."

Reproduced live:

- `GET /api/jobs/results?location=India&workMode=remote&offset=0` → 503 (2.3–2.8 s, repeated).
- `GET /api/jobs/results?location=Remote&workMode=remote&offset=0` → 503.
- `GET /api/jobs/results?location=Bengaluru&workMode=remote&offset=0` → 503.
- `GET /api/jobs/results?workMode=remote&level=2&function=Marketing&offset=0` → 503; `...&offset=50` → 200 with `total: 38`.
- `GET /api/jobs/results?workMode=remote&level=2&function=Marketing&company=paytm&offset=0` → 503; `...&offset=50` → 200 with `total: 1`.
- `GET /api/jobs/results?location=India&workMode=remote&level=2&function=Marketing&offset=0` → 503; `...&offset=50` → 200 with `total: 1`.
- Controls that answer 200: `location=India&offset=0`, `workMode=remote&offset=0`, `location=India&workMode=onsite|hybrid|unknown&offset=0`, `location=India&workMode=remote&q=engineer&offset=0`, `location=India&workMode=remote&level=5&offset=0`, `location=India&workMode=remote&function=Engineering&offset=0`, `location=India&workMode=remote&function=Marketing&posted=month&offset=0`, `location=India&workMode=remote&function=Marketing&employmentType=full_time&offset=0`, `location=United%20States&workMode=remote&offset=0`.

The failing query's aggregates parse (the `offset=50` answer returns the facets): for `company=paytm&workMode=remote&level=2&function=Marketing` the `locations` facet lists **23** India places each with count 1 while `total` is 1. The one Paytm remote level 2 Marketing job has 23 locations, over the 20-location cap in `jobsResultsJobSchema.shape.locations` (`shared/jobsResults.ts`, inherited from `catalogJobSchema` in `shared/jobCatalog.ts`). The page query returns that row, `pageRow` (`server/jobExplorerStore.ts`) fails the Zod parse, and `server/jobExplorerRoutes.ts` maps any thrown error to 503. The catalog sync (`server/jobSources/catalogSyncStore.ts`, `server/jobSources/sync.ts`) stores the provider's location array without clamping it to the contract maximum, so one oversized row breaks every page that contains it.

## What to build (`owns`)

1. **Clamp at the sync boundary:** cap `locations` to the contract maximum (20) when normalizing/syncing catalog jobs (`server/jobSources/catalogSyncStore.ts`, `server/jobSources/sync.ts`), and normalize existing stored rows (the sync's existing-row pass or a bounded repair) so the live row is fixed without a schema migration.
2. **Make the page parse resilient:** never let one oversized row 503 the whole page — e.g., clamp the selected `locations` array to the contract maximum before `pageRow` parsing (or reject only that row), while keeping the public contract (`jobsResultsJobSchema`/`catalogJobSchema` max 20) unchanged.
3. **Regression tests (red first):** a catalog job with 23 locations must not make `/api/jobs/results` answer 503; the page returns the job with at most 20 locations (or the row is excluded) and the facets stay truthful; the sync clamps stored locations to 20.
4. **Live readback:** after deploy, `GET /api/jobs/results?location=India&workMode=remote&offset=0` answers 200 with remote jobs; signed-out `/jobs?workMode=remote` at 390 and 1280 shows the remote jobs list (no "We could not load the job results"); `GET /api/jobs/results?location=India&workMode=remote&level=2&function=Marketing&offset=0` answers 200.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change.

Owns: `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.ts`, `server/jobExplorerRoutes.test.ts`, `shared/jobsResults.ts`, `shared/jobsResults.test.ts`, `shared/jobCatalog.ts`, `shared/jobCatalog.test.ts`, `server/jobSources/catalogSyncStore.ts`, `server/jobSources/catalogSyncStore.test.ts`, `server/jobSources/sync.ts`, `server/jobSources/sync.test.ts`, `docs/plans/P0-jobs-results-remote-503.md`, `docs/qa/p0-jobs-results-remote-503.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person tapping `Remote roles`** sees remote jobs at `/jobs?workMode=remote` instead of a 503 error, with the India default applied.
- **Truth:** the public contract stays max 20 locations; the page never invents or drops a job silently.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** one sync clamp and one page-parse guard; no schema or switch.

## Acceptance

- `GET /api/jobs/results?location=India&workMode=remote&offset=0` and the other failing queries answer 200 live; `/jobs?workMode=remote` at 390 and 1280 shows the remote jobs list.
- Focused tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy or legal-text change.

## Sources

- Live reads 19 Dec 2026 on web/API `65f91bf0f`; `server/jobExplorerStore.ts`; `server/jobExplorerRoutes.ts`; `shared/jobsResults.ts`; `shared/jobCatalog.ts`; `server/jobSources/catalogSyncStore.ts`; `server/jobSources/sync.ts`; D-758, D-441, D-501, D-019, D-212, D-200, D-085.

## Status

- 19 Dec 2026: registered by CEO review D-761 under D-200; docs-only carrier. The live 503 is a P0 on the `Remote roles` path; the fix clamps the stored locations and guards the page parse.
- P0-jobs-results-remote-503: in progress — new-provider-18/deepseekv4.1-flash-1214 · a675 — 2026-12-19 — branch agent/queue/p0-jobs-results-remote-503

# JOBS-1930-location-apac-uganda: the region code `APAC` resolves to a Ugandan town in the Location filter

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-apac-uganda` / Tier 2 |
| Lane / branch | `jobs-1930-location-apac-uganda` / `agent/queue/jobs-1930-location-apac-uganda` |
| Depends on | none (shares `server/jobSources/greenhouse.ts` with the completed location rows) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) (closed; follow-up) |
| Checked | main `09dadf689`, D-741 |

## Why

Live `GET https://skipwait.me/api/jobs/results` (36,905 jobs) shows the Location filter option
**`Apac, Northern Region, Uganda` (36 jobs)**. Filtering by it returns 36 jobs whose stored locations
contain the region code `APAC`:

- `["Bengaluru", "APAC"]` — 19 jobs
- `["APAC"]` — 16 jobs (e.g. Supabase "SecOps Engineer (New Zealand/Australia/Japan)", remote)
- `["Sydney", "New South Wales, Australia", "APAC"]` — 1 job

`server/jobPlaces.ts` folds `APAC` to `apac` and matches the gazetteer town **Apac, Northern Region,
Uganda**; the resolver's `parseLocation` has no region-code exclusion. `parseGreenhouseLocation` on main
`09dadf689` also keeps bare region codes as labels: `APAC`, `AMER` (117 jobs), `EMEA` (38), `NAMER` (5)
and `S.AMER` (1) are all stored as location labels, and live `GET /api/search?q=dev` returns raw
`AMER`, `APAC`, `Any, United States` and `Canada - Toronto` labels on job hits. A seeker filtering by
the Ugandan town gets Asia-Pacific jobs, and the Location filter shows a town the posting never named.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`): drop bare region codes (`AMER`,
  `EMEA`, `NAMER`, `S.AMER`, `APAC`, `LATAM`, case-insensitive) as labels that name no place; keep every
  current fixture unchanged (notably `Remote from the US` → `["US"]`, `Remote` → `["Remote"]`,
  `Chicago or Remote or Seattle` → the two cities, `Germany (Berlin or Hybrid); Remote` →
  `["Germany (Berlin)"]`, placeholders unchanged).
- **`server/jobPlaces.ts`**: never resolve a bare region code to a gazetteer place, so stored rows with
  `APAC` stop showing `Apac, Northern Region, Uganda`; a title-case `Apac` (the real Ugandan town) still
  resolves to the town. Keep every existing resolver fixture unchanged.
- **`server/jobSources/greenhouse.test.ts`**: red-first cases using the live strings (`APAC`, `AMER`,
  `EMEA`, `NAMER`, `S.AMER`, `["Bengaluru", "APAC"]`); assert no output label is a bare region code and
  the existing fixtures stay unchanged.
- **`server/jobPlaces.test.ts`**: red-first case — a stored `APAC` label resolves to no place and never
  to Apac, Uganda; `Apac` still resolves to the town; existing fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/jobSources/greenhouse.ts` and its test with the completed
location rows; no open location PR. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal, matching, ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor** on `/jobs`, `/explore` and `/explore/:company` sees whole place names in the Location
  filter; a seeker filtering by a Ugandan town no longer gets Asia-Pacific jobs.
- **Truth:** every label is a place the posting names; no invented place, no dropped job.
- **Failure stays honest:** a label the parser cannot normalize stays as the board wrote it, never guessed.
- **No new cost or risk:** a pure parser/resolver change with tests; no new provider, dependency or data
  collection.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and `server/jobPlaces.test.ts`; affected job-source,
  place-resolver and job-explorer suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head.
- After deploy (and the affected boards' next sync for stored rows), live `GET
  https://skipwait.me/api/jobs/results` facets show no `Apac, Northern Region, Uganda` option for `APAC`
  jobs and the `APAC`/`AMER`/`EMEA`/`NAMER`/`S.AMER` labels are gone from `/api/search` hits.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching, ranking, filter or API-shape change.

## Sources

- Live read 2026-12-19: `GET https://skipwait.me/api/jobs/results` (36,905 jobs; `Apac, Northern Region,
  Uganda` 36; `AMER` 117, `EMEA` 38, `NAMER` 5, `S.AMER` 1); `GET /api/jobs/results?location=Apac%2C%20Northern%20Region%2C%20Uganda`
  returns 36 jobs with `APAC` in their locations; `GET /api/search?q=dev` returns `AMER`, `APAC`,
  `Any, United States`, `Canada - Toronto`.
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`), `server/jobPlaces.ts`
  (`parseLocation`, `candidatesFor`, `resolveText`), `server/jobSources/greenhouse.test.ts`,
  `server/jobPlaces.test.ts`, `server/data/gazetteer.json`.
- D-625, D-632, D-726, D-628, D-583, D-594, D-595, D-547, D-452 (8).

## Status

- JOBS-1930-location-apac-uganda: registered — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-19 — row registered by D-741 (CEO review); live facets show `Apac, Northern Region, Uganda` 36 from `APAC` labels and bare region codes `AMER` 117, `EMEA` 38, `NAMER` 5, `S.AMER` 1; parser/resolver normalization, tests and live readback pending.
- JOBS-1930-location-apac-uganda: pr — Kimi k3.1 pro · 4000 — 2026-12-19 — branch agent/queue/jobs-1930-location-apac-uganda, [PR #3602](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3602). D-741: red-first parser and resolver tests (19 failed for the region-code reason), then bare region codes AMER, EMEA, NAMER, S.AMER, APAC and LATAM dropped in `parseGreenhouseLocation` and never resolved to a gazetteer place in `candidatesFor` of `server/jobPlaces.ts`, while the title-case town Apac still resolves to Apac, Northern Region, Uganda. `locationAliases.test.ts`'s three EMEA/AMER fixtures move with D-741 (outside this row's owns; allowed under the D-356/D-357/D-359 full-edit session rule). Gate on `e6e44e2dd` (merged with origin/main `ab0476d60`): `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; 822 affected job-source, place-resolver and search tests pass; the full local run's remaining failures are environment-only on this Mac (GitHub Desktop git templates missing, `/var` vs `/private/var` tmpdir in `syncTidy.test.ts`) and timing flakes that pass in isolation. Live readback of `/api/jobs/results` facets and `/api/search` hits after deploy.

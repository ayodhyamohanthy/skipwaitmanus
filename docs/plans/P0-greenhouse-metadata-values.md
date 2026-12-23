# P0-greenhouse-metadata-values: accept array and object Greenhouse metadata values so boards parse (issue #2912 follow-up)

| Field | Value |
|---|---|
| Task / tier | `P0-greenhouse-metadata-values` / Tier 2 |
| Lane / branch | `p0-greenhouse-metadata-values` / `agent/queue/p0-greenhouse-metadata-values` |
| Depends on | none |
| Tracked issue | [#2912](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2912) |
| Checked | main `ac792814e`, D-589 |

## Why

Live readback after `SEO-company-fresh-reread` (PR #3312, API `443e9dbf5` ready) showed all 12 company pages from issue #2912 still answering `503 state=unavailable` (`cloudflare, databricks, datadog, deliveroo, elastic, flexport, godaddy, hellofresh, helsing, jfrog, spacex, verkada`). The on-open re-read now runs `catalog.readFresh` for every provider, but for those boards it returns `null` because the guarded Greenhouse read fails with `invalid_payload`.

`server/jobSources/greenhouse.ts` `greenhouseBoardResponseSchema` allows only `string | number | null` for `metadata[].value`. The live Greenhouse board API returns array values and object values (currency `{ unit, amount }`, currency_range `{ unit, min_value, max_value }`) in `metadata[].value`. Measured 2026-12-18 from `https://boards-api.greenhouse.io/v1/boards/<token>/jobs`: every one of the 12 boards fails that schema (`cloudflare` 1,122 array values, `databricks` 750 arrays, `deliveroo` 508 objects, `datadog` 209 objects, `godaddy` 124, `verkada` 245); passing boards (`airbnb` 181 jobs, `stripe` 740, `figma` 156) have only scalar/null values. `parseGreenhouseJobs` reads only scalar metadata (employment type) and ignores the rest, so the schema is what rejects those boards, breaking both the hourly sync and the on-open read.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`**: accept any JSON value for `metadata[].value` (arrays and objects included) while keeping existing scalar parsing unchanged: `employmentType` is still read only from a string or number value, and every other metadata value is ignored. No other field, provider, route, scheduler, sync budget, credential, switch or response-contract change.
- **`server/jobSources/greenhouse.test.ts`**: red-first cases. A board whose jobs carry array and object `metadata[].value` parses (`fetchGreenhouseJobBoard` no longer returns `invalid_payload`, `parseGreenhouseJobs` no longer throws) and lists the same jobs, titles and apply links; scalar metadata values still parse as today (string employment type included); a malformed required field (missing title, bad `absolute_url`, missing `id`) is still rejected as `invalid_payload`.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row.

## 10/10 precheck (D-437)

- **Truth and freshness:** the 12 stale boards parse again, so the on-open re-read from `SEO-company-fresh-reread` publishes fresh evidence and the hourly sync can refresh those boards instead of leaving last-good copies to expire.
- **Failure stays honest:** boards with malformed required fields still fail closed (`invalid_payload`), and a failed read still answers the existing 503.
- **No new risk:** no new provider, host, credential, crawl path, schema, migration, switch, environment key or dependency; no personal data, copy, price, legal, login, identity or money rule changes.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and affected job-source/catalog tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head.
- After deploy, live `GET https://skipwait.me/api/company-seo/directory/<slug>` for the 12 affected slugs returns `200` with `state=ready` or `state=empty`, not `503`; issue #2912 closes only on that matching live readback (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## Sources

- Issue [#2912](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2912), PR [#3312](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3312).
- `server/jobSources/greenhouse.ts` (`greenhouseBoardResponseSchema`, `parseGreenhouseJobs`), `server/companySeoSources.ts`, `docs/plans/SEO-company-fresh-reread.md`.
- D-581, D-452 (8), D-547, D-200, D-503.

## Status

- P0-greenhouse-metadata-values: in progress — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-18 — branch agent/queue/p0-greenhouse-metadata-values — red-first tests written (array/object metadata failed on the old schema), schema accepts any JSON metadata value and scalar parsing is unchanged; full gate and live readback pending.
- P0-greenhouse-metadata-values: done (merged; live readback pending deployment) — DeepSeek V4.1 Flash · 098b unblock ruling (D-615) — 2026-12-19 — PR #3350 merged `24fc121df` from head `769d517b1` after all exact-head required CI passed (unit shards, e2e journeys, typecheck, production build, queue gate; the sticky-header block was fixed by D-599/PR #3374 `19d2af3fa`), so the block is cleared; live API `17bb8ddf0` at ruling predates the merge and the 12 slugs still answer 503. After the deploy includes `24fc121df`, verify `GET https://skipwait.me/api/company-seo/directory/<slug>` answers 200 `state=ready|empty` for cloudflare, databricks, datadog, deliveroo, elastic, flexport, godaddy, hellofresh, helsing, jfrog, spacex and verkada before issue #2912 closes.

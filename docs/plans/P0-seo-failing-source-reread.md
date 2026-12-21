# P0-seo-failing-source-reread: allow the one guarded on-open read for a failing catalog source (issue #2912)

| Field | Value |
|---|---|
| Task / tier | `P0-seo-failing-source-reread` / Tier 2 |
| Lane / branch | `p0-seo-failing-source-reread` / `agent/queue/p0-seo-failing-source-reread` |
| Depends on | none |
| Tracked issue | [#2912](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2912) |
| Checked | main `b16ad6a8f`, D-615 |

## Why

After `SEO-company-fresh-reread` (PR #3312, API `443e9dbf5`) and `P0-greenhouse-metadata-values` (PR #3350, deployed in API `f487c305d` ready), the 12 issue #2912 slugs still answer `503 state=unavailable` (measured 2026-12-18 ~21:17 UTC: cloudflare, databricks, datadog, deliveroo, elastic, flexport, godaddy, hellofresh, helsing, jfrog, spacex, verkada). Their public company-jobs payloads show `source.status: "failing"` with `syncedAt` 2026-12-17 06:00-07:00 UTC.

`server/companySeoSources.ts` `readDirectory` returns `{ status: "unavailable", reason: "source_failing" }` as soon as `source.status === "failing"`, before the stale-copy check that triggers the guarded `catalog.readFresh(source)` on page open. The sync marked those boards failing while the Greenhouse board schema rejected their metadata arrays/objects (`invalid_payload`); PR #3350 fixed the schema, but a failing source is retried by the hourly sync only 20 hours after it was marked failing, and no page open can heal it meanwhile. The D-452 (8) on-open read therefore never runs for exactly the pages issue #2912 reports.

## What to build (`owns`)

- **`server/companySeoSources.ts`**: when the selected source is `failing` for a supported provider, attempt the same single guarded `catalog.readFresh(source)` the stale-copy path uses (and Ashby already uses) on the page open, and answer from the fresh normalized jobs when it succeeds. When that read returns null or throws, keep the existing `{ status: "unavailable", reason: "source_failing" }` outcome. Keep the fresh-copy fast path and every other branch (unverified → empty, unsupported → unsupported, invalid name, stale-copy re-read, Ashby) unchanged; one bounded read per open; no sync-schedule, budget, provider, host, credential, crawl, visibility, publishability or response-contract change.
- **`server/companySeoSources.test.ts`**: red-first cases. A failing Greenhouse source with a fresh read returns healthy ready evidence from the fresh jobs and calls `readFresh` once; a failing source whose fresh read returns null or throws keeps `source_failing`; a resulting invalid board keeps `unsupported_source`; an unverified source stays healthy empty with no re-read; the existing stale-copy and Ashby cases stay.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row.

## 10/10 precheck (D-437)

- **Any visitor or crawler** on the 12 company doors gets the company page (or honest empty) on the first open once the deployed code includes this row, instead of waiting for the 20-hour failing retry; the hourly sync still retries failing sources on its own schedule.
- **Failure stays honest:** if the single guarded read fails, times out, is refused or returns null, the existing `503 unavailable` (`source_failing`) with `Retry-After`/`no-store` is unchanged; never an empty page or fabricated jobs.
- **No new cost or block risk:** reuses the existing guarded `readFresh` path (robots/terms, host pacing, conditional/cache rules, one bounded read on page open); no new provider, host, credential, crawl path, schedule or dependency.
- **Truth and privacy:** only already-public jobs are shown; no personal data, copy, price, legal, login, identity or money change.

## Acceptance

- Red-first `server/companySeoSources.test.ts` and affected SEO directory/source/service suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head.
- After deploy, live `GET https://skipwait.me/api/company-seo/directory/<slug>` for the 12 slugs returns `200` with `state=ready` or `state=empty`, not `503`; issue #2912 closes only on that matching live readback (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## Sources

- Issue [#2912](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2912); live reads 2026-12-18: `/api/company-seo/directory/<slug>` 503 for the 12; `/api/companies/{deliveroo,cloudflare,spacex}/jobs` `source.status: "failing"` and `syncedAt` 2026-12-17.
- `server/companySeoSources.ts` (`readDirectory`, `readFresh`), `server/companySeoService.ts`, `docs/plans/SEO-company-fresh-reread.md`, `docs/plans/P0-greenhouse-metadata-values.md`.
- D-581, D-615, D-452 (8), D-547, D-200.

## Status

- P0-seo-failing-source-reread: done — 80cf18cfc — Claude Code · ec9f — 2026-12-19 — branch agent/queue/p0-seo-failing-source-reread — `readDirectory` validates provider and board first, then for a `failing` source runs the same single guarded `readFresh` the stale-copy path uses (null/throw → `source_failing`, fresh jobs → `evidenceFromBoard` → healthy or `unsupported_source`); unverified, Ashby, stale-copy and unsupported-provider branches unchanged. Red-first 6 failing in `server/companySeoSources.test.ts` (confirmed red before the fix; off-board fresh job drops to healthy empty exactly as the stale-copy path does), then 7 SEO suites 218/218; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build`, scope-check (4 owned paths) green; full local vitest 24,136 passed / 59 skipped with 9 unrelated environment-only failing files (6 script/server suites break on this worktree's path with spaces, 2 known missing git-hook-dir tests, and one route test that passes alone; all 7 runnable files pass 159/159 in a no-space clone). Live readback of the 12 slugs follows after deploy.
- P0-seo-failing-source-reread: registered — DeepSeek V4.1 Flash · 8698 — 2026-12-19 — registered after live readback of API `f487c305d` showed the 12 slugs still 503 because their catalog source rows are `failing` and `readDirectory` returns `source_failing` before the on-open read; fix, tests and live readback pending.

## Independent measurement from the landing audit, 19 Dec 2026
Read one company at a time from `GET /api/companies/<slug>/jobs` over all 645 listed companies at 03:08 IST:
- 599 verified, 28 with no source, **18 failing**. All 18 are Greenhouse, and every one last succeeded on 17 Dec
  between 09:00 and 17:00 UTC, so all sit 1 to 3 days stale: none under 6 hours, none older than 3 days. No Lever
  or Ashby source was failing.
- The same read heals them. That route refreshes a source stale for over an hour, at most once a minute per source
  (`server/jobCatalogRoutes.ts:117-125`). The sweep recovered all 18 within three minutes (pinterest 21:38:12Z,
  elastic 21:36:42Z, turing 21:39:15Z), and a re-read of the full list at 03:10 IST showed 0 failing, 617 verified,
  with real job lists on the pages.
- What it means for this row: the boards are alive and answer a live read, so per-company source reselection is not
  the fix and the page path refusing before it reads is. It also shows that the 20-hour failing retry is what turns
  one bad sync into a multi-day 503 window.
- One line worth considering beside this row: have the page path trigger the same on-open refresh the jobs route
  already uses, so the stored status is repaired rather than only worked around on the page.
- Method note: the sweep itself changed the state it measured, by triggering those refreshes.

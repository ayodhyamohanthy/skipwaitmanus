# SEO-company-fresh-reread: re-read one stale board on page open (issue #2912)

| Field | Value |
|---|---|
| Task / tier | `SEO-company-fresh-reread` / Tier 2 |
| Lane / branch | `seo-company-fresh-reread` / `agent/queue/seo-company-fresh-reread` |
| Depends on | none (uses the existing SEO directory/source service) |
| Tracked issue | [#2912](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2912) |
| Checked | main `9c61be004`, D-579 |

## Why

Issue #2912 measured the live company pages on 2026-12-17 ~14:11 UTC by sweeping every slug from
`/api/companies` against `GET /api/company-seo/directory/:slug` with browser-shaped requests: 172 answered
`200 state=ready`, 70 `200 state=empty`, and **12 answered `503 state=unavailable`** (cloudflare, databricks,
datadog, deliveroo, elastic, flexport, godaddy, hellofresh, helsing, jfrog, spacex, verkada). A visitor or
crawler on `/explore/spacex` gets "Company pages are unavailable right now. Try again in a minute." instead
of the company page, and every such 503 fires the `skipwait.me error alert - 503` mail (one per 10-minute
window per route), paging the owner whenever a crawler reaches one of those URLs.

Root cause in `server/companySeoSources.ts` (`readDirectory`): when the stored catalog copy of a board is
older than `COMPANY_SEO_MAX_AGE_MS - COMPANY_SEO_MIN_REMAINING_MS` (5 h 55 m), the read fails closed with
`stale_source`. Only the Ashby branch (`provider.data === "ashby"`) calls the guarded `catalog.readFresh`
on the page open; every other provider only inspects the stored timestamp and answers 503. The hourly
`job-catalog-sync` reads one lane per provider inside a four-minute budget, so the Greenhouse lane's
rotation can be 6-8 hours behind and those pages cannot heal themselves.

D-452 (8) already sets the rule: a company page someone opens re-reads that one board when its copy is
older than 15 minutes, with the existing guarded, polite board read. This row applies it to every
supported provider, matching the direct fix in open PR #2915.

## What to build (`owns`)

- **`server/companySeoSources.ts`**: when the stored copy is too old to publish for any supported provider
  (not only Ashby), call the existing guarded per-source `catalog.readFresh(source)` once for that one
  company/board on the page open and answer from the fresh normalized jobs using the existing
  `evidenceFromBoard` and directory semantics. Keep the fresh-copy fast path with no `readFresh` call, and
  keep the existing `503 unavailable` / `stale_source` outcome when that one read fails, returns null or
  throws. One bounded re-read per stale open. No new provider, host, credential, crawl bypass, sync
  budget, scheduler, visibility/publishability rule or response contract change.
- **`server/companySeoSources.test.ts`**: red-first cases. A stale non-Ashby (Greenhouse) source with a
  fresh read returns ready evidence from the fresh jobs and calls `readFresh` once; a fresh stored copy
  does not call `readFresh`; a failed/null fresh read keeps the existing `stale_source` 503; the existing
  Ashby open-read path is unchanged; an unsupported source stays unsupported.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. The complete fix in open PR #2915 (`branch
agent/bug/2912-company-seo-stale-board-read`, head `60314c99`) touches exactly
`server/companySeoSources.ts` and `server/companySeoSources.test.ts`; its diff is input to this row, not a
landable carrier (it failed the D-166 queue gate on branch/issue eligibility and is not a queue row). Do not
land #2915; reuse its work on the new row branch.

## 10/10 precheck (D-437)

- **Any visitor or crawler** on any of the 254 company doors gets the company page (or the honest empty
  state) instead of a recoverable 503 whenever the stale board can be re-read. The twelve known affected
  pages and any board that falls behind are healed by the first open, and the resulting snapshot serves
  later opens without another provider read.
- **Failure stays honest:** if the single guarded read fails, times out or is refused, the existing 503
  `unavailable` state with `Retry-After`/`no-store` is unchanged, never an empty page or fabricated jobs.
- **No new cost or block risk:** the read uses the existing guarded `readFresh` path (robots/terms,
  per-host pacing and conditional/cache rules unchanged) for one board per stale open, not a sweep.
- **Truth and privacy:** only already-public jobs are shown; no personal data, copy, price, legal,
  login, identity or money rule changes.

## Acceptance

- Red-first `server/companySeoSources.test.ts` and affected SEO directory/source/service suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy, live readback of the affected URLs (for example
  `GET https://skipwait.me/api/company-seo/directory/deliveroo` and `/explore/spacex`) returns a 200
  ready/empty company document, not 503, and no new owner 503 alert fires for them. Issue #2912 closes only
  on a matching live readback (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Issue [#2912](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2912) and open PR
  [#2915](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2915).
- `server/companySeoSources.ts` (`readDirectory`, `readFresh`, `COMPANY_SEO_SOURCE_FAILURES`),
  `server/companySeoService.ts`, `server/companySeoDirectory.ts`, `shared/companySeo.ts`.
- D-452 (8), D-547, D-200, D-430, and `docs/plans/SEO-company-pages.md`.

## Status

- SEO-company-fresh-reread: done — 6262b64a9 — DeepSeek V4.1 Flash · 2f58 — 2026-12-18 — branch agent/queue/seo-company-fresh-reread — `readDirectory` re-reads one stale board for every supported provider via the guarded `catalog.readFresh(source)` (stale_source on null/throw; Ashby and unsupported paths unchanged); red-first 4 failing in `server/companySeoSources.test.ts`, focused 43/43 (`companySeoSources`, `companySeoService`), full local vitest 23,810 passed/59 skipped with 7 unrelated flakes (3 known macOS temp-path scripts + 4 server route files pass 144/144 alone), `pnpm check`/token audit/migration lint/deploy triggers/`pnpm build`/scope-check (4 owned paths) green; exact-head CI, landing and live readback follow.

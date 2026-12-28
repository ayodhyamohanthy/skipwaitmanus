# JOBS-full-read-pass-cursor: a forced full read drops Workday's pass cursor, so a big board's pass restarts at 0 every refresh and never reaches the cap

| Field | Value |
|---|---|
| Task / tier | `JOBS-full-read-pass-cursor` / Tier 2 |
| Lane / branch | `jobs-full-read-pass-cursor` / `agent/queue/jobs-full-read-pass-cursor` |
| Depends on | none |
| Tracked issue | none open (D-1801, found in the D-1800 unblock of `JOBS-workday-count-unobservable`; measured on main `081ab22f9`, 28 Dec 2026) |
| Checked | main `081ab22f9`, D-1800, D-1283, D-1336, D-1377, D-153 |

**Human:** A company page for a Workday board bigger than one sweep reads its listing and asks the server to refresh it; the server decides the board needs a full read and, in doing so, throws away where the last pass had reached. The pass restarts at the top and stops again after 120 postings, so a board like genpact's (2,023 postings) never walks to its 2,000 cap and never says `passEndedAt: "cap"`. A seeker's listing stays marked `partial`-style coverage at offset 120 indefinitely, and `JOBS-workday-count-unobservable`'s live readback cannot be met.

## Why

- `syncOneSource` (`server/jobSources/sync.ts:284-295`) computes `fullReadDue = source.fullReadDue || store.needsFullRead(source.id, now)` and calls `readOneSource(fullReadDue ? { ...source, fullReadDue } : source, ...)`.
- `readOneSource` (`server/jobSources/sync.ts:219-237`) sends `etag: source.fullReadDue ? undefined : expected.etag` (`:235`).
- `store.needsFullRead` (`server/jobSources/catalogSyncStore.ts:651-656`) returns `rows.some(row => !(row.at instanceof Date) || row.at.getTime() < cutoff)` where `cutoff = now - FULL_READ_REFRESH_MS` (`:655`): true while **any** open posting's `lastFullReadAt` is missing or older than `ABSENCE_RETIRE_AFTER_MS` (9h; `catalogSyncStore.ts:15`, `shared/jobPostingValidity.ts:9-10`). The sweep's own `loadSources` fullReadDue uses the **newest** `lastFullReadAt` across open postings (`catalogSyncStore.ts:625-636`) instead.
- On Workday, that `etag` is not an HTTP validator: it is our own pass state, `cursor:<offset>@pass:<iso>` (`server/jobSources/workday.ts:157,421-426,453-468`), and the search endpoint is a POST with no conditional request. With `etag: undefined`, `fetchWorkdayJobBoard` starts at offset 0 with a fresh `passStartedAt`, reads `WORKDAY_SWEEP_PAGE_BUDGET = 6` pages of `WORKDAY_PAGE_SIZE = 20` (`workday.ts:28,51,448`) and returns `boardCursorValue(120, ...)` (`:584`); the 2,000-cap branch (`:484-488`, `:55`) is only reached by `offset >= WORKDAY_TOTAL_CAP`.
- The public listing refreshes on open: `GET /api/companies/:slug/jobs` calls `maybeRefresh` when `lastFetchedAt` is older than `STALE_AFTER_MS = 60 * 60_000` (`server/jobCatalogRoutes.ts:225,282-292`), whose default refresher is `syncOneSource(source, store, new Date())` (`:933-940`, `:1109`).
- A forced read returns only the top 120 postings, so on genpact (~1,900 of 2,023 keep a missing or old `lastFullReadAt`) `needsFullRead` stays true: every stale-on-open refresh forces again, starts at 0, and ends at 120. Live `boardCoverage.resumesAt` on `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` (cache-busted) was **480** at 11:13Z 27 Dec (D-1336), then **120** at 13:20Z 27 Dec (D-1336), **120** at 18:59Z 27 Dec (D-1377), and **120** at 01:49Z 28 Dec (D-1800; `sync` at 01:28:15Z) — a cursor that cannot advance.
- `server/jobSources/fullReadForce.test.ts` pins the Greenhouse-style validator (`etag: 'W/"Stored"'`) being omitted on a forced read; no test gives a forced read a `cursor:` etag.

## What to build (`owns`)

`server/jobSources/sync.ts`, `server/jobSources/fullReadForce.test.ts`, this packet and its row file.

- **`server/jobSources/sync.ts`** — in `readOneSource` (`:219-237`), when `source.fullReadDue` is true, keep the stored `etag` whenever it carries a pass cursor (`boardCursorOffset(expected.etag) !== null`, imported from `./boardCursor`) and omit it as today otherwise: a forced read still sends no HTTP validator (`if-none-match` null for a Greenhouse-style `W/"..."` tag), while a Workday `cursor:<offset>@pass:<iso>` tag resumes from its offset instead of restarting at 0. Keep the locked snapshot `expected` and its original `etag` unchanged; leave `needsFullRead` and `loadSources`' `fullReadDue` predicates untouched.
- **Red-first tests in `server/jobSources/fullReadForce.test.ts`**: a Workday-style source carrying `cursor:120@pass:<iso>` with a stale open posting, read through `syncOneSource` with a fake fetch that records the POST body's `offset` and returns 6 pages of 20 postings, starts at offset 120 (fails before: 0) and stores the advanced cursor `cursor:240@...` (fails before: `cursor:120@...`); a pass-state etag with no cursor in flight (`cap:<epochMs>` / `done:<epochMs>`) still starts from the top; the existing validator cases stay green.
- **Acceptance**: focused tests pass, and a live cache-busted readback of `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` shows `boardCoverage.resumesAt` above 120 and climbing across reads; once a pass reaches the 2,000 cap, `passEndedAt: "cap"` appears there and closes `JOBS-workday-count-unobservable` (D-1800).
- **No other change**: no change to `WORKDAY_TOTAL_CAP`, the reader's paging, the sweep's writes, the jobs, their order or the facets; no schema, migration, route, API shape, panel copy, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** a forced read still sends no conditional request for a board with a validator, and a Workday pass resumes from its stored cursor instead of restarting at 0; the cursor advances and the listing's `boardCoverage.resumesAt` reflects a progressing pass.
- **Nothing else moves:** the Greenhouse/Lever/Ashby validator cases, the sweep's due ordering, `needsFullRead` and the cap are unchanged.
- **Any viewer and admin read:** pure sync/read tests; no UI, API shape, route, schema or migration change.
- **No new cost or risk:** no new query, dependency, switch or environment key; one condition on an existing etag pass-through.
- **Failure stays honest:** a failed read behaves as today; only a stored pass cursor is preserved on a forced read, never invented.

## Acceptance

- Red-first tests fail before (offset 0 / cursor 120) and pass after (offset 120 / cursor 240); `server/jobSources/fullReadForce.test.ts`, `server/jobSources/workday.test.ts` and existing catalog sync suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- Live cache-busted readback on genpact shows the cursor advancing, and `passEndedAt: "cap"` once a pass reaches the cap.
- No schema, migration, route, API shape, panel copy, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `081ab22f9`: `server/jobSources/sync.ts:219-237,284-295` (`readOneSource`, `syncOneSource`); `server/jobSources/catalogSyncStore.ts:15,247-250,617,625-636,651-656` (`FULL_READ_REFRESH_MS`, `capAt`, `fullReadDue`, `needsFullRead`); `server/jobSources/workday.ts:28,51,55,157,421-426,448,453-468,484-488,555,584` (pass cursor, budget, cap); `server/jobCatalogRoutes.ts:225,282-292,350,383,933-940,1109` (stale-on-open refresh, `passEndedAt`); `shared/jobPostingValidity.ts:9-10`; `server/jobSources/fullReadForce.test.ts` (validator-only forced-read pins).
- Decisions and live reads: D-1800 (unblock ruling; live reads 13:20Z/18:59Z 27 Dec, 01:49Z 28 Dec, `resumesAt: 120`); D-1377, D-1336, D-1283; commit `d6b6b2a59` (`JOBS-full-read`); `JOBS-accumulate` and `JOBS-absence-by-pass`; D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- JOBS-full-read-pass-cursor: done — 737c5dba2 — DeepSeek V4.1 Flash 1214 · a706 — 2026-12-28 — branch agent/queue/jobs-full-read-pass-cursor: `readOneSource` keeps a stored pass cursor (`boardCursorOffset(expected.etag) !== null`) on a forced full read and still omits every real validator; red-first `fullReadForce.test.ts` (Workday `cursor:120@pass` resumes at offset 120 and stores `cursor:240`; `cap:`/`done:` tags with no cursor still start at 0) 7/7, workday/sync/catalogSyncStore suites 258/258; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI running; live cache-busted genpact readback pending deploy (unverified).

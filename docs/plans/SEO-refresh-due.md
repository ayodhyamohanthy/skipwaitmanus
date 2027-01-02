# SEO-refresh-due: the company-SEO refresh's store fallback breaks at batch 180 (due-read cap 25; due-only adapter throws instead of falling back)

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999994.md) · `agent/queue/seo-refresh-due` · no dependencies. Implementation needs a separate assignment.

**Human:** an hourly job keeps every company's public SEO page current inside its six-hour validity window. PR #7991 raised the batch from 25 to 180 so the arithmetic fits. What it left behind: a store that only offers the old due-read method is asked for 180 rows while that method still refuses anything over 25, and a store built by the factory whose adapter has only the due scan fails the job with "storage unavailable" instead of using the due scan, although the refresher's own comment says a store without the wider scan falls back to the due order. Production's MySQL adapter has both scans, so nothing fails live today; this is the contract trap for the next adapter, fake or hand-written store.

## Evidence (2 Jan 2027; origin/main `5c8843898a`; code and tests read)

- **Batch is 180; due-read cap is still 25.** `server/companySeoRefresh.ts:28` `COMPANY_SEO_REFRESH_BATCH = 180` (PR #7991, commit `8fd3b357cc`, merged 1 Jan 2027 15:53Z; live `/api/health/ready` `commitSha` `8fd3b357cc861f976176acc39276f0c29bee9eb9` at 18:21Z; lease 25 m at `server/scheduledJobRegistry.ts`). `server/companySeoStore.ts:161-162` reads `z.number().int().min(1).max(25).safeParse(limit)` and throws `InvalidArguments` for a `limit` of 180. The test at `server/companySeoStore.test.ts:225-232` pins `26` invalid (`[0, 26, 1.5, NaN, Infinity]`).
- **The fallback branch is never taken by a factory store.** `server/companySeoRefresh.ts:107-109`:
  `const candidates = store.listRefreshCandidates ? await store.listRefreshCandidates(COMPANY_SEO_REFRESH_CANDIDATES, nowMs) : await store.listRefreshDue(COMPANY_SEO_REFRESH_BATCH, nowMs);`
  `createCompanySeoStore` (`server/companySeoStore.ts:111`) always returns both methods, so the ternary's else never runs for a store from the factory. `listRefreshCandidates` (`:180-183`) validates up to `COMPANY_SEO_REFRESH_CANDIDATE_MAX = 200` (`:236`) then `if (!adapter.scanRefreshCandidates) throw new CompanySeoStoreUnavailableError()`, although `CompanySeoRowAdapter.scanRefreshCandidates?` and `scanRefreshDue?` are optional (`:35`, `:40`). A hand-written store exposing only `listRefreshDue` (allowed: `listRefreshCandidates?` at `:62`) gets `listRefreshDue(180, nowMs)` → `InvalidArguments`. The comment at `server/companySeoRefresh.ts:103-106` ("A store without the wider scan ranks what it does have the same way - the demanded pages still lead, with the oldest-first order it returned as the tiebreak") describes neither path.
- **Measured on origin/main `5c8843898a`.** A temporary vitest file (two tests, deleted before this commit) built `createCompanySeoStore` from an adapter supplying `withLockedRow`, `read`, `scan` and `scanRefreshDue` only: `listRefreshDue(180, NOW)` rejected "Invalid company SEO store arguments"; `listRefreshCandidates(200, NOW)` rejected "Company SEO storage unavailable".
- **Production today is unaffected.** `createMysqlCompanySeoStore` (`server/companySeoStore.ts:242-283`) provides `scanRefreshDue` (`:261`) and `scanRefreshCandidates` (`:267`); the live hourly job uses the candidates branch. `server/companySeoStore.test.ts` has 0 matches for `listRefreshCandidates`; `server/companySeoRefresh.test.ts:23,34` uses a fake store with only `listRefreshDue` (a `vi.fn`, not the real store), so the batch-sized fallback is untested.
- **Not covered** (2 Jan 2027; rows, decisions and open pull-request files read): no row, decision or open PR names this. `COMPANY-seo-expired-named` (row `999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999920270101172500-COMPANY-seo-expired-named`, open PR #8018) owns both files and adds `scanRefreshExpired`/`listRefreshExpired` and run notes; its patch does not change `listRefreshDue`'s 25 cap or the candidates fallback — merge main and keep both (D-314).

## What to build (`owns`)

`server/companySeoStore.ts`, `server/companySeoRefresh.ts`, `server/companySeoStore.test.ts`, `server/companySeoRefresh.test.ts`, this packet and its row file.

- **`server/companySeoStore.ts` — the due-read bound.** Export one bound beside `COMPANY_SEO_REFRESH_CANDIDATE_MAX` (`:236`), e.g. `COMPANY_SEO_REFRESH_DUE_MAX = 200`, and validate `listRefreshDue`'s `limit` against it instead of `25` at `:162`. `COMPANY_SEO_REFRESH_BATCH` (180) must stay `<=` that bound; pin it in the test below.
- **`server/companySeoStore.ts` — the fallback.** In `listRefreshCandidates` (`:180-190`), replace the `if (!adapter.scanRefreshCandidates) throw` with `const scan = adapter.scanRefreshCandidates ?? adapter.scanRefreshDue; if (!scan) throw new CompanySeoStoreUnavailableError();` and call `scan(new Date(cutoff), limit)` through the existing sanitising path (same cutoff, ordering, oversized check and per-row `inspect` filter as today; `scanRefreshDue`'s SQL has no cap of its own). `InvalidArguments` still comes before any adapter access; no other method changes.
- **`server/companySeoStore.test.ts`** (red first): `createCompanySeoStore({ ...d.adapter, scanRefreshDue })` accepts `listRefreshDue(COMPANY_SEO_REFRESH_BATCH, NOW)` (spy sees 180, rows filtered as before) — fails before the change with "Invalid company SEO store arguments"; update the invalid-bounds loop at `:225-232` from `26` to `COMPANY_SEO_REFRESH_DUE_MAX + 1` keeping `0, 1.5, NaN, Infinity`; `COMPANY_SEO_REFRESH_BATCH <= COMPANY_SEO_REFRESH_DUE_MAX`; an adapter with `scanRefreshDue` but no `scanRefreshCandidates` answers `listRefreshCandidates(COMPANY_SEO_REFRESH_CANDIDATES, NOW)` through `scanRefreshDue` and filters rows like `listRefreshDue` — fails before the change with "Company SEO storage unavailable"; an adapter with neither scan still rejects `CompanySeoStoreUnavailableError`; an adapter with `scanRefreshCandidates` still uses it.
- **`server/companySeoRefresh.test.ts`** (red first): a store built by `createCompanySeoStore` from an adapter with only `scanRefreshDue` runs `createCompanySeoRefresh` over `COMPANY_SEO_REFRESH_BATCH` domains without rejecting — fails before the change with `CompanySeoStoreUnavailableError`; the existing fake-store tests stay green and the fallback fake still receives `COMPANY_SEO_REFRESH_BATCH`.
- **This packet** and its row file.

**Not in scope:** `createMysqlCompanySeoStore`'s SQL, `COMPANY_SEO_REFRESH_BATCH` (180), `COMPANY_SEO_REFRESH_CANDIDATES` (200), the hourly window or 25-minute lease, `listRefreshExpired` / `COMPANY-seo-expired-named`'s work, demand ordering, the refresh service and sources, snapshot payloads, routes, copy, schema, migration, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

On origin/main `5c8843898a`: `listRefreshDue(180, NOW)` rejects "Invalid company SEO store arguments"; an adapter with `scanRefreshDue` only makes `listRefreshCandidates(200, NOW)` and a `createCompanySeoRefresh` run reject "Company SEO storage unavailable". Both pins fail before and pass after; the candidates-present, neither-scan and existing fixtures stay green before and after.

## 10/10 precheck (D-437)

- **Any person on desk and phone:** server-only store contract; the public company pages, refresh job and UI are unchanged.
- **Truth (D-153):** the fallback comment at `server/companySeoRefresh.ts:103-106` becomes what the code does; the due read serves the same rows under the same ordering and filter as before.
- **Privacy and fairness:** no new data, field or log; no row, email or domain read changes.
- **No new cost or risk:** one exported bound, one fallback expression and their tests; no schema, migration, switch, dependency, provider call or capture change.

## Acceptance

- Red-first pins fail before the change and pass after; `server/companySeoStore.test.ts`, `server/companySeoRefresh.test.ts`, `server/companySeoRefreshDemand.test.ts`, `server/companySeoService.test.ts`, `server/companySeoStaleCopy.test.ts` and `server/companySeoRoutes.test.ts` pass; `pnpm check` and required CI on the exact head pass (D-082).
- A store built by `createCompanySeoStore` accepts `listRefreshDue(COMPANY_SEO_REFRESH_BATCH, NOW)`; a due-only adapter's `listRefreshCandidates` and a `createCompanySeoRefresh` run succeed through `scanRefreshDue`; neither-scan still rejects `CompanySeoStoreUnavailableError`.
- No change to the SQL adapter, batch, candidate window, lease, routes, copy, schema, migration, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `5c8843898a`: `server/companySeoRefresh.ts:28,47,103-109`; `server/companySeoStore.ts:35,40,60-62,111,161-190,236,242-283`; `server/scheduledJobRegistry.ts` (company-seo-refresh job window/lease).
- Tests: `server/companySeoStore.test.ts:225-232`; `server/companySeoRefresh.test.ts:23,34`.
- Decisions and PRs: PR #7991 `8fd3b357cc` (SEO-company-capacity); D-1329 (`SEO-company-stuck-backoff`); COMPANY-seo-expired-named (row `999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999920270101172500-COMPANY-seo-expired-named`, open PR #8018); D-430, D-537, D-452 (8), D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- SEO-refresh-due: todo — registered by CEO review (D-085, D-515) on origin/main `5c8843898a`, 2 Jan 2027; packet and row only, no runtime change yet.
- SEO-refresh-due: in progress — DeepSeek · d791 — 2027-01-02 — branch agent/queue/seo-refresh-due

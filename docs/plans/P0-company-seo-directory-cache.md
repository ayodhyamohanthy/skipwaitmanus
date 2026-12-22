# P0-company-seo-directory-cache: a newly listed company answers 404 on /explore/:slug for up to 60s

| Field | Value |
|---|---|
| Task / tier | `P0-company-seo-directory-cache` / Tier 2 |
| Lane / branch | `p0-company-seo-directory-cache` / `agent/queue/p0-company-seo-directory-cache` |
| Packet | `docs/plans/P0-company-seo-directory-cache.md` |
| Checked | main `015e028e7`, D-1071 |
| Depends on | none |

## Why

Main CI has been red on `e2e/referral-title.e2e.ts` at 390 (runs 50934998038, 50936076371,
50938910630, 50940397220): the test creates a listed company and immediately opens
`/explore/<slug>`, and the page shows "This door doesn't lead anywhere." even though
`GET /api/companies/<slug>` answers 200.

Trace from run 50938910630 (shard 3/4):

- `GET /api/company-seo/directory/title-journey-53fa3471bf30` → **404**
- `GET /api/companies/title-journey-53fa3471bf30` → **200**

`defaultCompanySeoService` (`server/companySeoRoutes.ts:189,206`) wraps the directory read in
`createCompanySeoDirectoryCache` with a 60 s TTL (`COMPANY_SEO_DIRECTORY_TTL_MS`). The 1280 case
of the same test populates that cache; the 390 case creates a new listed company inside the TTL,
so `lookup` resolves the slug against the stale cached view, finds no target and answers
`not_found` (404). The client (`client/src/pages/explore/CompanySeoDirectory.tsx:34,52`) treats
the SEO `not_found` as authoritative and renders the 404 page even though the directory detail
read succeeded.

The same happens to any newly listed company for up to 60 s after it is added.

## Fix

- **`server/companySeoService.ts`**: add an optional `loadDirectoryFresh` dep. In `lookup`, when
  the cached view resolves no target, re-read the directory fresh once and retry the resolution
  before answering `not_found`; a fresh miss still answers 404. Redirects and resolved targets
  behave as before.
- **`server/companySeoRoutes.ts`**: wire `loadDirectoryFresh: async () => loadCompanySeoDirectory(await resolveCompanySource())`
  in `defaultCompanySeoService` (the uncached read the cache wraps).
- **`server/companySeoService.test.ts`** (red first): a cached view missing a newly listed company
  re-reads fresh and resolves it (503 unavailable document, not 404); a fresh view that also
  lacks the company still answers 404.

No schema, migration, route, switch, environment key, dependency, price, money, login, identity,
privacy, legal-text or ranking-order change.

## Verification

- Red first: the two new tests failed (`expected +0 to be 1` — `loadDirectoryFresh` never called),
  then passed after the fix.
- `server/companySeoService.test.ts`, `server/companySeoRoutes.test.ts`,
  `server/companySeoRefresh.test.ts`: 56 tests pass; `pnpm check` passes.

## Status

- P0-company-seo-directory-cache: done — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/p0-company-seo-directory-cache.

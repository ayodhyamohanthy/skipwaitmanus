# P0-company-seo-still-current: fresh-directory refresh is superseded by the stale cache (red main e2e referral-title)

| Field | Value |
|---|---|
| Task / tier | `P0-company-seo-still-current` / Tier 2 |
| Lane / branch | `p0-company-seo-still-current` / `agent/queue/p0-company-seo-still-current` |
| Packet | `docs/plans/P0-company-seo-still-current.md` |
| Checked | main `3bbead268`, D-1071 |
| Depends on | `P0-company-seo-directory-cache` (landed, PR #4524) |

## Why

PR #4524 made `CompanySeoService.lookup` re-read the directory fresh when the 60 s cached view
misses a newly listed company. Main CI run 50942951709 (`e2e journeys shard 3/4`) still failed on
`e2e/referral-title.e2e.ts` at 390, now with a different symptom:

- `GET /api/companies/title-journey-5abb42f750f2` → **200**
- `GET /api/company-seo/directory/title-journey-5abb42f750f2` → **503**
- The page renders "We couldn’t check the careers sources. This does not mean there are no jobs."
  instead of the catalog job title the journey expects.

`lookup` resolves the target from the fresh view, then `answerFor` → `refresh` → `refreshOnce`
calls `stillCurrent(target)` (`server/companySeoService.ts:146`). `stillCurrent` re-resolves the
target against `deps.loadDirectory()` — the same stale cached view that missed the company — so it
returns false and the refresh ends `"superseded"`. Nothing is published and the lookup answers 503
`unavailable`.

## Fix

- **`server/companySeoService.ts`**: `stillCurrent` checks the cached view first (unchanged common
  path); when the cached view does not resolve the target and `loadDirectoryFresh` is wired, it
  re-reads the directory fresh once and re-checks. A fresh miss still returns false.
- **`server/companySeoService.test.ts`** (red first): the newly listed company resolved from the
  fresh view now publishes a 200 document instead of 503 `unavailable`; the fresh-miss 404 test is
  unchanged.

No schema, migration, route, switch, environment key, dependency, price, money, login, identity,
privacy, legal-text or ranking-order change.

## Verification

- Red first: the updated test failed with `expected { kind: 'document', status: 503, … } to match
  object { kind: 'document', status: 200 }`, then passed after the fix.
- `server/companySeoService.test.ts`, `server/companySeoRoutes.test.ts`,
  `server/companySeoRefresh.test.ts`: 56 tests pass; `pnpm check` passes.

## Status

- P0-company-seo-still-current: done — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/p0-company-seo-still-current.

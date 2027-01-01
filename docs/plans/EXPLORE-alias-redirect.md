# EXPLORE-alias-redirect: a retired /explore address answers 301 from the edge, not the home page

Status: done — 9c5098b5e. Registered 2026-12-11 by the SkipWait build session under D-200 (2), following
`EXPLORE-clean-slugs` (0149) and the live read of how `/explore/:slug` is actually served.

## What is wrong

0149 renames 102 company slugs and records each retired address in `companySlugAliases`, and the API answers
`/api/companies/<old-slug>` with the renamed company. But the public page is composed by the Pages Function
`functions/explore/[slug].ts`, not by the API server: the Function reads `/api/companies/<slug>`, and when the
slug it asked for is not the slug it got back it calls `context.next()`, which serves the SPA fallback (home
page title, canonical `https://skipwait.me/`). So an old hashed address still returns 200, but as a generic
page instead of the company.

Evidence, 2026-12-11 (before the deploy of 0149): `GET /explore/adyen-com-6783ba025766dad2` is the real Adyen
page with a self-canonical link, and `GET /explore/adyen` is the fallback with canonical `https://skipwait.me/`.

## Fix

- `GET /api/companies/:slug/alias` answers `{ slug: <current> }` for a retired address, 404 otherwise, cached
  like the other public company reads.
- The Pages Function asks for that alias when its company read does not match the requested slug, and answers
  `301` with `Location: /explore/<current>` instead of the fallback.
- The company read itself already resolves a retired slug to its company, so an old link reads as a real page
  in the window before the redirect is deployed.
- The edge (`src/companySeoEdge.ts`) serves `/explore/*` before the Pages Function: for a directory `not_found`
  it calls `checkUnlistedOpeningPage`, which rejects a renamed company read (`company.slug` ≠ requested slug)
  as `unavailable` and answers 503, so the Pages alias 301 never runs. The edge must answer the alias 301 (or
  pass the request through to the Pages alias 301) for a retired slug (D-1195 re-carrier).

## Acceptance

- `GET /explore/adyen-com-6783ba025766dad2` answers `301` with `Location: https://skipwait.me/explore/adyen`.
- `GET /explore/adyen` answers 200 with a self-canonical link and the Adyen title.
- `GET /api/companies/<retired>/alias` answers `{ slug }`; a current or unknown slug 404s.
- Route tests cover the alias read and the old-address company read.

## Explicitly not goals

- No further slug renames; the alias table is written only by migration 0149.
- No change to how a live company page renders.

## Status

- EXPLORE-alias-redirect: done — 9c5098b5e — verified 2026-12-25 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · d952 against main `16db0a40e` — [PR #5297](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5297) (head `agent/queue/explore-alias-redirect-edge`, merged 2026-12-24T08:27:17Z) is merged as `9c5098b5e`, an ancestor of main and of live web/API `15e0170d` (`GET /api/health` `commitSha`; `/build-info.json` `targetSha`). Passed live (09:12 UTC 25 Dec): `GET https://skipwait.me/explore/adyen-com-6783ba025766dad2` answers `301` with `location: https://skipwait.me/explore/adyen` (`cache-control: public, max-age=300`); `GET /explore/adyen` answers 200 with `<title>How to get a referral at Adyen</title>` and self-canonical `https://skipwait.me/explore/adyen`; `GET /api/companies/adyen-com-6783ba025766dad2/alias` answers 200 `{"slug":"adyen"}`; current slug `adyen` and an unknown slug answer 404. On merged branch `e18731765` (main `16db0a40e`), `server/companySeoEdge.test.ts` (61) + `server/companyDirectoryRoutes.test.ts` (67) = 128/128 pass under Node 22.21.1, covering the edge 301 and the old-address company read. Row set `done`. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- EXPLORE-alias-redirect: todo — verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · a117 — 2026-12-24 — against main `58482bf62` and live web/API `6473eda14` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`), both containing PR #2503 head `e93e58cf8` (merge `957676945`); `server/companyDirectoryRoutes.test.ts` passes 67/67 including the two tests for the alias read and the old-address company read. Passed live (06:24–06:30 UTC): `GET https://skipwait.me/explore/adyen` answers 200 with `<title>How to get a referral at Adyen</title>` and `<link rel="canonical" href="https://skipwait.me/explore/adyen">`; `GET /api/companies/adyen-com-6783ba025766dad2/alias` answers 200 `{"slug":"adyen"}`; the current slug and an unknown slug answer 404. Failed live: `GET /explore/adyen-com-6783ba025766dad2` answers 503 "Company information unavailable", not 301 — the edge worker (`src/worker.ts:116-133` → `src/companySeoEdge.ts` `handleCompanySeoEdge`) serves `/explore/*` itself: `/api/company-seo/directory/<retired>` answers `state: not_found`, then `checkUnlistedOpeningPage` reads `/api/companies/<retired>` (slug `adyen` ≠ requested slug) and answers `unavailable`, so the request never reaches the alias 301 in `functions/explore/[slug].ts`. Row stays `todo` with this redirect leg open. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- EXPLORE-alias-redirect: todo — verification re-sync (D-986) + re-carrier (D-1195) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 1e91 — 2026-12-24 — live web/API `c8702c18` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`) on main `f43fe1ecc`, both containing PR #2503 head `e93e58cf8` (merge `957676945`); `server/companyDirectoryRoutes.test.ts` 67/67 + `server/companySlugAliases.test.ts` 14/14 = 81/81. Passed live (07:30–07:43 UTC): `/explore/adyen` 200 with `<title>How to get a referral at Adyen</title>` and self-canonical `<link rel="canonical" href="https://skipwait.me/explore/adyen">`; `/api/companies/adyen-com-6783ba025766dad2/alias` 200 `{"slug":"adyen"}`; `/api/companies/adyen/alias` and an unknown slug 404; `/api/companies/adyen-com-6783ba025766dad2` 200 with `company.slug: "adyen"`. Failed live: `/explore/adyen-com-6783ba025766dad2` 503 `<title>Company information unavailable</title>` with no `Location`, not 301, because `src/worker.ts:116-131` sends `/explore/*` to `handleCompanySeoEdge` and `src/companySeoEdge.ts:148-151,181-210` turns the renamed company read into `unavailable` before `functions/explore/[slug].ts:71-75` can answer the 301. Row stays `todo`; D-1195 routes it to fresh build branch `agent/queue/explore-alias-redirect-edge` with `src/companySeoEdge.ts` and its tests in `owns`. No runtime change.
- EXPLORE-alias-redirect: todo — verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · aa13 — 2026-12-24 — independent re-check against main `19ba2c023` and live web/API `292adc272` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`), both containing PR #2503 head `e93e58cf8` (merge `957676945`); `server/companyDirectoryRoutes.test.ts` 67/67. Passed live (06:48–06:55 UTC): `GET https://skipwait.me/explore/adyen` 200 with `<title>How to get a referral at Adyen</title>` and `<link rel="canonical" href="https://skipwait.me/explore/adyen">`; `GET /api/companies/adyen-com-6783ba025766dad2/alias` 200 `{"slug":"adyen"}`; current and unknown slugs 404; `GET /api/companies/adyen-com-6783ba025766dad2` 200 `company.slug: "adyen"`. Still failed live: `GET /explore/adyen-com-6783ba025766dad2` 503 `<title>Company information unavailable</title>`, not 301 `Location: https://skipwait.me/explore/adyen`; root cause confirmed at `src/worker.ts:116-127` → `src/companySeoEdge.ts:149-151,181-210` (`checkUnlistedOpeningPage` rejects the renamed `company.slug` as `unavailable`), so `functions/explore/[slug].ts:71-75` never runs. Row stays `todo`; the edge 301 leg is the remaining build work. No runtime change.
- EXPLORE-alias-redirect: in progress — DeepSeek V4.1 Flash 1214 · aa13 — 2026-12-24 — branch `agent/queue/explore-alias-redirect-edge` — edge alias 301: `src/companySeoEdge.ts` now asks `/api/companies/<retired>/alias` when the directory answer is `not_found` and the company read is renamed, and answers `301` with `Location: https://skipwait.me/explore/<current>` (`cache-control: public, max-age=300`, only safe `open`/`post` context carried) instead of 503; 404/malformed/self/throwing alias reads keep the honest 503. Red-first `server/companySeoEdge.test.ts` 61/61 (new retired-slug cases fail before the change), related `companySeoRoutes`/`companyDirectoryRoutes`/`companySlugAliases`/`cloudflareOriginBoundary` suites pass (166 total), `server/companySeoEdge.smoke.ts` PASS including the retired slug, scoped `tsc` on the changed source/smoke exit 0, design-token audit, migration lint and deploy-trigger check pass. Full gate, required CI, deploy and live 301 verification remain pending; row stays `todo`.

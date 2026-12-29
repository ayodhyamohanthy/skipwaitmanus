# EXPLORE-slug-leftovers: the twenty companies that kept a hash suffix after the rename

Status: done — d9ae5f4f3. Registered 2026-12-11 by the SkipWait build session under D-200 (2).

## What is wrong

`EXPLORE-clean-slugs` (0149) renamed 102 company slugs and the deploy that followed switched new admissions
to readable slugs. Twenty companies were admitted in the window between those two events, while the old code
was still running, so they still carry the sha256 tail.

Evidence, 2026-12-11 after both deploys:

- `GET https://skipwait.me/api/companies` returns 204 companies; 20 slugs still match `-[0-9a-f]{16}$`,
  including `appsflyer-com-b4d196de0eaa2691`, `attentive-com-23e51bb8f4a23119` and `checkr-com-1fbb26373b837edb`.
- Each of their clean slugs is free in the directory, so no manual row owns the readable address.
- New admissions no longer produce hashed slugs, so the set is fixed at twenty and does not grow.

## Fix

Migration 0151 renames those twenty to their readable slug and records each retired address in
`companySlugAliases`, the same table the Pages Function reads to answer a 301. Renames keep 0149's guard: a
taken clean slug leaves that row untouched, and the alias insert only covers renames that happened.

## Acceptance

- No listed company slug matches `-[0-9a-f]{16}$`.
- `GET /explore/appsflyer-com-b4d196de0eaa2691` answers 301 to `/explore/appsflyer`.
- `GET /explore/appsflyer` answers 200 with a self-canonical link.

## Explicitly not goals

- No change to how companies are admitted (already fixed in `EXPLORE-clean-slugs`).
- No content, blurb or domain edits.

## Status

- EXPLORE-slug-leftovers: todo — verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · b1ee — 2026-12-24 — against main `e49fb8450` and live web/API `292adc272` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`), both containing PR #2508 head `d9ae5f4f3` (merge `d9ae5f4f3`); `drizzle/deploy/0151_explore_clean_slug_leftovers.sql` is on main. Passed live (06:43–06:46 UTC): `GET https://skipwait.me/api/companies` returns 875 rows, 0 slugs matching `-[0-9a-f]{16}$`, and all 20 clean slugs present; `GET https://skipwait.me/explore/<clean>` answers 200 with self-canonical `https://skipwait.me/explore/<clean>` for all 20; `GET https://skipwait.me/api/companies/<retired>/alias` answers 200 `{"slug":"<clean>"}` for all 20. Failed live: `GET /explore/appsflyer-com-b4d196de0eaa2691` answers 503 "Company information unavailable", not 301 to `/explore/appsflyer`; all 20 retired addresses answer 503 — the edge worker (`src/worker.ts:116-133` → `src/companySeoEdge.ts` `handleCompanySeoEdge`) serves `/explore/*` itself: `/api/company-seo/directory/<retired>` answers `state: not_found`, then `checkUnlistedOpeningPage` reads `/api/companies/<retired>` (slug `appsflyer` ≠ requested slug) and answers `unavailable`, so the request never reaches the alias 301 in `functions/explore/[slug].ts`. Same cause recorded by EXPLORE-alias-redirect's verification re-sync (`32b64a712`). Row stays `todo` with this redirect leg open. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- EXPLORE-slug-leftovers: done — d9ae5f4f3 — verified 2026-12-24 (verification re-sync, D-986) by new-provider-19/deepseekv4.1-flash-1214 · af77 against main `8ef30e749` — [PR #2508](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2508) (head `9c94f5b33`, merged 2026-12-11T08:35:52Z) is merged as `d9ae5f4f3`, an ancestor of main and of live API `21c4f7e71` (`GET /api/health` `commitSha`) and live web `21c4f7e71` (`build-info.json` `targetSha`), which also contains EXPLORE-alias-redirect (PR #5297, merge `9c5098b5e`). Live checks at 10:38–10:40 UTC: `GET https://skipwait.me/api/companies` returns 875 rows with 0 slugs matching `-[0-9a-f]{16}$` and all 20 clean slugs present; all 20 retired `GET /explore/<retired>` answer 301 to `https://skipwait.me/explore/<clean>`; all 20 clean `GET /explore/<clean>` answer 200 with self-canonical `https://skipwait.me/explore/<clean>`; all 20 `GET /api/companies/<retired>/alias` answer 200 `{"slug":"<clean>"}`. Every acceptance leg passes; row set `done`. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

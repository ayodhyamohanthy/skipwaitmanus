# EXPLORE-clean-slugs: /explore company pages carry clean slugs, and the hashed ones redirect

Status: todo. Registered 2026-12-11 by the SkipWait build session under D-200 (2), from the manicule SEO
pass that found machine hashes on the public company directory.

## What is wrong

102 of the 141 company pages under `https://skipwait.me/explore/` carry a machine hash on the slug. 39 are clean.

Evidence, 2026-12-11:

- `GET https://skipwait.me/api/companies` returns 141 companies; 102 slugs match `-[0-9a-f]{16}$`, 39 do not.
- Hashed: `/explore/adyen-com-6783ba025766dad2`. Clean: `/explore/accenture`.
- Both kinds of page are real, titled and self-canonical (`<link rel="canonical" href="https://skipwait.me/explore/...">`),
  so the defect is the address, not the page.

Cause: `server/discoveredCompanyAdd.ts:36`. `domainSlug(domain)` builds the slug as
`deriveCompanySlug(domain).slice(0, 31) + "-" + sha256(domain).hex.slice(0, 16)`. It is the only producer of
hashed slugs in the repo; every company added by the discovery path gets one.

## Fix

- A clean slug for a company is its name, slugified (`shared/companies.ts`), falling back to the domain's base
  label when the name slugifies empty, capped at 48 characters, with `-2`, `-3` appended only on a real collision.
- A new table `companySlugAliases` records each retired slug against its company, so old URLs keep working.
- One migration renames the 102 hashed slugs to their clean form and writes the 102 aliases. Renames are guarded
  per row: a target slug already taken leaves that row on its hashed slug rather than failing the migration.
- A GET on `/explore/<retired-slug>` answers `301` to `/explore/<current-slug>` for document requests only
  (`Accept` includes `text/html`); JSON/API requests are untouched.
- New companies from the discovery path use the clean derivation, with a uniqueness loop against existing slugs.

## Acceptance

- Every listed company slug matches `^[a-z0-9]+(-[a-z0-9]+)*$` with no 16-hex tail.
- `GET /explore/adyen-com-6783ba025766dad2` returns `301` with `Location: /explore/adyen`.
- `GET /explore/adyen` returns 200 with a self-canonical link.
- The sitemap lists only current slugs.
- Unit tests cover the derivation, the collision suffix, the empty-name fallback, and the alias redirect (including
  the non-document request that must not redirect).

## Explicitly not goals

- No change to company content, blurbs, industries or referral data.
- No new companies (that is `EXPLORE-big-employers`).
- No removal of the alias table later; retired slugs stay resolvable.

## Status

- EXPLORE-clean-slugs: todo — DeepSeek V4.1 Flash 1214 · abf6 — 2026-12-24 — D-986 verification re-sync on main `58482bf62` (PR #2499, head `af086d7c7`, merged as `6af1b7e20`, is an ancestor of main and of live web `922ef22b4` and live API `6473eda14`). Verified live 06:17–06:30 UTC: `GET https://skipwait.me/api/companies` 200, 875 companies, 0 slugs outside `^[a-z0-9]+(-[a-z0-9]+)*$` and 0 with a 16-hex tail; `GET https://skipwait.me/explore/adyen` 200, self-canonical `https://skipwait.me/explore/adyen`, title "How to get a referral at Adyen"; `sitemap-pages.xml` 272 `/explore/` locs (324 total) all current clean slugs and `sitemap-jobs.xml` 44,983 locs with 0 hashed `/explore/` URLs; branch tests `server/companySlugAliases.test.ts` (14) + `server/discoveredCompanyAdd.test.ts` (21) + `server/jobsIndex.test.ts` (37) = 72/72 pass and `pnpm check` exits 0. NOT met, so the row stays `todo`: `GET https://skipwait.me/explore/adyen-com-6783ba025766dad2` with `Accept: text/html` answers 503 "Company information unavailable" with no `Location` (same for `affirm-com-aa24b6d1867f4939`, `airbnb-com-53193994ec9a9c6b` and `airtable-com-2e8dead93dc024a9`, and with `Accept: application/json`). Cause on main: the Worker routes `/explore/:slug` to `handleCompanySeoEdge` (`src/worker.ts:116-131`), whose `/api/company-seo/directory/<slug>` read answers 404 `not_found` (`server/companySeoService.ts:297-321`, no alias lookup), then `/api/companies/<retired>` returns the renamed company (`server/companyDirectoryRoutes.ts:249,266`) so `checkUnlistedOpeningPage` treats it as `unavailable` and the edge renders 503; the Express 301 (`server/_core/index.ts:764`) is never reached on the public edge path. The open row `EXPLORE-alias-redirect` tracks the edge/alias 301 fix and needs re-scoping to `src/companySeoEdge.ts`. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

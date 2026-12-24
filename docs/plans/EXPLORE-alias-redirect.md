# EXPLORE-alias-redirect: a retired /explore address answers 301 from the edge, not the home page

Status: todo. Registered 2026-12-11 by the SkipWait build session under D-200 (2), following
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

## Acceptance

- `GET /explore/adyen-com-6783ba025766dad2` answers `301` with `Location: https://skipwait.me/explore/adyen`.
- `GET /explore/adyen` answers 200 with a self-canonical link and the Adyen title.
- `GET /api/companies/<retired>/alias` answers `{ slug }`; a current or unknown slug 404s.
- Route tests cover the alias read and the old-address company read.

## Explicitly not goals

- No further slug renames; the alias table is written only by migration 0149.
- No change to how a live company page renders.

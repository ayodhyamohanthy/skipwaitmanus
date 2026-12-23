# Public company page for openings at a domain without a listed company (D-536, D-481 §2.3)

Registered by `QA-final-employer` under D-536 (D-481 §2.3, D-200). Tier 2, `todo`, dependsOn `[]`.
Owns: `server/db.ts`, `server/companyDirectory.ts`, `server/companyDirectoryRoutes.ts`, `shared/companies.ts`,
`client/src/lib/companyDirectory.ts`, `client/src/pages/ExploreCompany.tsx`,
`client/src/components/opportunities/MyOpenings.tsx`,
`client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx`, `server/companyDirectoryRoutes.test.ts`,
`server/opportunityRoutes.test.ts`, `client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx`,
`docs/plans/EMPLOYER-opening-company-page.md`.
No switch, migration, price, legal, login, identity, payment or owner decision.

## 1. Defect and evidence (checked main `ca9a97e11`, Dec 16 2026)

The packet (`docs/plans/FINAL-open-all.md` §2.3) says the demo referrer publishes an opening on
`/post-opportunity`, sees it in My openings **and on the company page**, then closes it. The referrer demo
is the fixed D-393 account `referrer@reviewer.skipwait.me` (`shared/sandboxRequests.ts`,
`server/_core/reviewerLogin.ts`), whose verified work-email domain is `reviewer.skipwait.me`
(`saveVerifiedWorkEmail`, `server/db.ts`). Publishing stores `companyDomain: family.primaryDomain`
(`server/db.ts:2028`), and for an unlisted domain `resolveListedCompanyDomainFamily` returns a singleton
`{ primaryDomain: "reviewer.skipwait.me" }` (`server/companyDomainRouting.ts`).

The opening is therefore posted under `reviewer.skipwait.me`, but that domain has no directory company:
`GET /api/companies` (read live Dec 16) lists 254 companies and none has `reviewer.skipwait.me` as a
domain; `GET /api/companies/reviewer/opportunities` answers 404 and `/explore/reviewer` renders
`explore-company-not-found`. The public wall (`GET /api/opportunities` and `/wall`) does show the post, but
My openings tells the poster the opposite of what happens:

- `client/src/components/opportunities/MyOpenings.tsx:208` — "Each role stays live for 30 days on your
  company's page."
- `client/src/components/opportunities/MyOpenings.tsx:210` — "Share a role with candidates and it appears
  on your company's page for 30 days."
- `client/src/pages/ExploreCompany.tsx:73` — an unknown slug renders "This door doesn't lead anywhere."
- `server/companyDirectory.ts:87` (`listedSlug`) and `server/companyDirectoryRoutes.ts:173-197` only
  resolve listed directory companies; there is no unlisted-domain company page for live openings.

The `QA-final-employer` Live QA mode therefore reports `company_page_unlisted` and fails closed until this
row lands; `REFERRER-opening-company-page` is that missing acceptance. Every other part of the referral
opening flow (publish, My openings live/closed, wall, close) works.

## 2. What to build

A verified employee's live opening must have a real public company page at `/explore/:slug` even when
their company domain is not in the directory, without inventing directory facts (D-086) and without
shadowing a listed company (D-176/D-451).

1. **Opening slug.** Use `companySlugFromDomain(companyDomain)` (`server/db.ts:1557`) as the page slug for
   an unlisted posting domain (`reviewer.skipwait.me` → `reviewer`). A listed directory company's slug
   always wins: if any listed company already uses the slug, the unlisted domain resolves to no page (404),
   never that company's page.
2. **Opportunities read (`GET /api/companies/:slug/opportunities`).** Keep the existing listed-company
   path unchanged. When no listed company owns the slug, find live, unexpired, active openings whose
   `companyDomain` maps through `companySlugFromDomain` to that slug and whose domain is not one of a
   listed company's domains; return them with the same `companyOpportunitiesResponseSchema`, public cache
   headers, closed/expired filtered, and no owner ids, emails or work-email evidence (the existing public
   projection already enforces this). Unknown slug still answers 404; malformed slug still answers 400.
3. **Minimal company read (`GET /api/companies/:slug`).** For that same unlisted-domain slug with at least
   one live opening, answer the existing `companyDetailResponseSchema` with only factual values: `slug`,
   `name` = the posting domain (`reviewer.skipwait.me`), `initials` derived from the domain's labels (max
   4, e.g. `RS`), `domains: [companyDomain]`, and empty `industry`, `location`, `functions`, `blurb` —
   never an invented company name, industry, blurb or location. `referrerPresence` follows the existing
   verified-employee presence rule on that domain. With no live opening, keep the current 404.
4. **Company page (`/explore/:slug`).** `ExploreCompany` renders that unlisted company page with the honest
   domain name, the opening list/hrefs and the existing Ask entry, with no directory-only sections claiming
   facts that do not exist (no invented company details, no claim section). Listed company pages stay
   byte-for-byte the same experience. The live QA check `opening-company-page` must then find the QA post
   at `/explore/reviewer` and in the JSON.
5. **My openings.** The copy at `MyOpenings.tsx:208/210` links to the real company page (same slug rule)
   for every posting domain, and stays true when no page can be shown (the listed-slug collision case is
   refused or explained, never promised).

## 3. Failing tests first (red before implementation)

- `server/companyDirectoryRoutes.test.ts` / `server/opportunityRoutes.test.ts`: a live public post at
  `reviewer.skipwait.me` (no listed company) makes `GET /api/companies/reviewer/opportunities` answer 200
  `{ opportunities: [post] }` with `cache-control: public, max-age=60`, while `GET /api/companies/reviewer`
  answers the minimal factual `PublicCompany` (name = domain, empty invented facts). A listed company's
  slug always resolves its own listed company and opportunities, never the unlisted post; a domain-less
  unknown slug still 404s; a closed/expired post leaves 404; owner id/email never appear in the JSON.
- `client/src/pages/ExploreCompany` test (existing goal test file or a new focused one inside owns):
  `/explore/reviewer` with an unlisted live opening renders the domain, the role and the Ask control
  without inventing company facts; a listed company page renders unchanged.
- `client/src/components/opportunities/MyOpenings` test: the page links each post to its company page
  slug (`/explore/<companySlugFromDomain(domain)>`) and the copy no longer promises a page that cannot
  exist.
- Live proof after landing: Live QA `mode=employer` sees the demo referrer's opening at
  `/explore/reviewer` and on the API, captures 1280/390, closes it and passes `opening-company-page`.

## 4. Unchanged

No switch, migration, schema, price, money, legal, login, identity, owner or founder rule. No directory
company is created or auto-listed; no fake company facts (D-086). The fixed D-393 demo accounts, the Live QA
mode's manual-only dispatch, `/wall` and existing listed company pages are unchanged.

## Status

EMPLOYER-opening-company-page: done — DeepSeek V4.1 Flash · 0cd9, 2026-12-17 — built the unlisted-domain opening company page (shared slug/initials, live opening lookup by slug, minimal factual `GET /api/companies/:slug`, opening-only `/explore/:slug`, My openings page links with listed-slug collision explanation, employer QA slug fallback; 07ade1f6e); 189 focused tests, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; unverified: PR CI, canonical Live QA `opening-company-page` dispatch and 1280/390 captures.

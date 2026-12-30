# MONEY-free-card-claims-message-template: the /referral-request-message-template route description states free referral requests without the verified-card condition

Registered by CEO review D-650000 (D-085, D-515 stand-in, money and funnel numbers focus), 30 Dec 2026,
origin/main `1c0079a4fd`, live web/API `9efdcecad0`. Tier 2, `syncedTo: D-650000`, `dependsOn: []`.

**Human:** a job seeker who finds `/referral-request-message-template` from a search result, or an assistant
quoting that page's meta or JSON-LD description, is told "Free referral requests on skipwait.me." with no
mention that the allowance is 3 a month and unlocks only after a verified card (D-219 (3), D-079, D-1259).
The page body already says "You get 3 free referrals every month with a verified card, and the cost is shown
before you send."; only the route description still omits the condition.

## Evidence, 30 Dec 2026 (origin/main `1c0079a4fd`; live web/API `9efdcecad0`)

- **Production requires a verified card.** `wrangler.jsonc:130` sets
  `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` sets
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`; `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` =
  "3 free referrals a month at any level with a verified card; no carry-forward."; a Free seeker cycle
  without `cardValidatedAt` opens locked at 0 allowance (`server/billingSettings.ts:48-59`,
  `server/creditCycles.cardValidation.test.ts:36-41`).
- **The last unconditional route description.** `shared/publicRoutes.ts:65`:
  `{ route: "/referral-request-message-template", ..., description: "A short referral request message to copy for email or LinkedIn, why each line is there, and what to leave out. Free referral requests on skipwait.me.", ... }`.
  The comment at `:9-11` says descriptions are "the copy a search engine shows under the title" and "must
  stay true to what the page renders: no count, price, or outcome the product does not itself produce"; the
  comment at `:23` calls `VERIFIED_CARD` (`:24`, `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a verified card" : ""`)
  "the verified-card condition every free-allowance description carries while the production mirror requires
  it". The sibling descriptions already use it at `:56,58,59,60,61`. The other two descriptions containing
  "free" are `/for-employees` `:57` ("Free; referrers are never paid." — referring is free) and
  `/company/claim` `:123` ("Free to claim" — company claim is free), not seeker-allowance claims.
- **Live readback (`https://skipwait.me/referral-request-message-template`, 30 Dec 2026 10:21 UTC; API/web
  `9efdcecad0c2bc8b5e9eaeff919f76ba823e9eb1`; `/api/health/ready` commitSha the same, `/build-info.json`
  targetSha the same, builtAt `2026-12-30T09:21:49.025Z`):**
  - `<meta name="description">`, `<meta property="og:description">`, `<meta name="twitter:description">` and
    the JSON-LD `description` all carry "A short referral request message to copy for email or LinkedIn, why
    each line is there, and what to leave out. Free referral requests on skipwait.me." — 4 occurrences, none
    containing "verified card".
  - The body carries "You get 3 free referrals every month with a verified card, and the cost is shown before
    you send." — 1 "verified card" hit on the page.
- **Why D-150000's fix left it:** `shared/publicRoutes.test.ts:5-6` defines
  `const FREE_ALLOWANCE_DESCRIPTION = /3 free (?:referrals )?a month/i;` and `:11-29` filters
  `PUBLIC_ROUTES` by that regex, expects the six known routes (`:15-24`) and checks each matching description
  carries "with a verified card" and not "no card needed" (`:25-28`). "Free referral requests on skipwait.me."
  has no "3 free … a month", so `/referral-request-message-template` was never in `freeDescriptions`.
- **The description reaches every head surface:** `scripts/prerender-public-pages.tsx:13-15` takes titles,
  descriptions, canonical URLs and sitemap metadata from `@shared/publicRoutes` (`:35` imports it, `:327`
  defines the snapshot shape, `:446,683` copy `route.description` into the prerendered page).
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files
  checked): row 150000 (D-150000) and row 450000 (D-450000, PR #7116 merged `70cb9aaa0b`) are `done`; open PR
  #7066 (D-300001) registers `MONEY-public-mcp-free-card` for `shared/publicMcp.ts`; rows
  0114-AUDIT-message-builder, 1053-GUIDES-inline-page-links, 1054-PERF-prerender-remount-lcp,
  10600-GUIDES-inline-links-target, 12100-COPY-guides-ask-words, 5830-COPY-ask-words-live-pages and
  9996-PUBLIC-reading-targets mention the message-template page and are all `done`; row
  2411-PRIVACY-self-serve-account-deletion (owner) shares `shared/publicRoutes.ts` (D-314 overlap declared);
  no open PR touches `shared/publicRoutes.ts` or `shared/publicRoutes.test.ts`.

## What to build (`owns`)

`shared/publicRoutes.ts`, `shared/publicRoutes.test.ts`, this packet and its row file.

- **`shared/publicRoutes.ts:65`:** replace the final sentence of the `/referral-request-message-template`
  description so while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true it reads
  "3 free referrals a month with a verified card on skipwait.me." (using the existing `VERIFIED_CARD`
  constant, e.g. ``${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? `3 free referrals a month${VERIFIED_CARD}` : "Free referral requests"} on skipwait.me.``),
  and while the mirror is off it reverts byte-for-byte to "Free referral requests on skipwait.me." Keep the
  route, title, seoTitle, h1, changefreq, priority and every other description word unchanged.
- **`shared/publicRoutes.test.ts`:** widen `FREE_ALLOWANCE_DESCRIPTION` so the "Free referral requests"
  wording is matched (e.g. `/(?:3 free (?:referrals )?a month|free referral (?:request|referral)s?)/i`), add
  `/referral-request-message-template` to the expected routes array, and pin that while the mirror is on its
  description carries "3 free referrals a month" and "with a verified card" and no longer says
  "Free referral requests". Red-first: the widened test fails on today's description and passes after the
  change.

## Red-first test (fails before the change)

- `shared/publicRoutes.test.ts`: on origin/main `1c0079a4fd` the widened regex includes
  `/referral-request-message-template`, whose description lacks "with a verified card" and still says
  "Free referral requests", so the pin fails; after the change it passes, and the existing route assertions
  stay green.

## 10/10 precheck (D-437)

- **Truth (D-153):** the route description states the same allowance and condition the page body, `/pricing`
  and the production gate state; with the mirror off it reverts byte-for-byte to today's wording.
- **Any device and reader:** the meta description, Open Graph, Twitter and JSON-LD descriptions in the
  prerendered HTML carry the corrected sentence at every viewport; no layout, control or navigation change.
- **Accessibility and SEO:** the route, title, heading and structured-data shape are unchanged; the
  description stays a single readable sentence with no "no card needed" claim.

## Acceptance

- The red-first pin fails before and passes after; `shared/publicRoutes.test.ts`,
  `scripts/prerenderPublicPages.test.ts`, `scripts/llmsTxt.test.ts` and
  `client/src/pages/policyPages.test.tsx` are green; `pnpm check` and required CI on the exact head pass
  (D-082).
- Live readback after release: `GET https://skipwait.me/referral-request-message-template` serves
  "3 free referrals a month with a verified card on skipwait.me." in the meta description,
  `og:description`, `twitter:description` and JSON-LD description, and no "Free referral requests on
  skipwait.me." remains; the page body is unchanged.

## Out of scope

`client/src/content/guides.ts` (fixed by D-450000), `shared/moneyCopy.ts`, `shared/planFamily.ts`,
`wrangler.jsonc`, `scripts/prerender-public-pages.tsx`, `client/src/lib/seo.ts`, the llms files, other route
descriptions, the message-template page body, prices, plan contents, money rules, legal text, login,
identity, privacy, routes, API, server behaviour, schema, migrations, switches, environment keys,
dependencies and ranking order. The shared file `shared/publicRoutes.ts` is also owned by row
`2411-PRIVACY-self-serve-account-deletion` (owner); this row touches only the message-template description
and its test.

## Sources

- Code on origin/main `1c0079a4fd`: `shared/publicRoutes.ts:9-11,23-24,56-61,65,123`; `shared/publicRoutes.test.ts:5-29`;
  `wrangler.jsonc:130`; `shared/planFamily.ts:102`; `shared/moneyCopy.ts:28`;
  `scripts/prerender-public-pages.tsx:13-15,35,327,446,683`; `server/billingSettings.ts:48-59`;
  `server/creditCycles.cardValidation.test.ts:36-41`.
- Decisions: `D-219`, `D-079`, `D-1259`, `D-150000`, `D-450000`, `D-400000`, `D-160000`, `D-270000`, `D-90000`,
  `D-153`, `D-443`, `D-437`, `D-434`, `D-085`, `D-515`, `D-314`.
- Live probes, 30 Dec 2026 10:21 UTC: `GET https://skipwait.me/referral-request-message-template`;
  `GET https://skipwait.me/api/health/ready`; `GET https://skipwait.me/build-info.json`.

## Status

- MONEY-free-card-claims-message-template: todo — registered by CEO review (D-085, D-515 stand-in, money and
  funnel numbers focus), 30 Dec 2026, origin/main `1c0079a4fd080d9b4d6ab5b4e04de0ba249b39ec`.
- MONEY-free-card-claims-message-template: in progress — DeepSeek · 191c — 2026-12-30 — branch agent/queue/money-free-card-claims-message-template.
- MONEY-free-card-claims-message-template: done — fa185ee21 — DeepSeek · 191c — 2026-12-30 — branch agent/queue/money-free-card-claims-message-template — `shared/publicRoutes.ts:65` now derives the final sentence from `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` (mirror on: "3 free referrals a month with a verified card on skipwait.me."; mirror off: "Free referral requests on skipwait.me.") and trims the opening modifiers ("short", "to copy") so the description is 158 chars, within the 160-char cap `shared/publicRoutes.ts` documents and `scripts/prerenderPublicPages.test.ts:62` pins (the same trim-to-fit approach D-150000 used on the sibling descriptions); `shared/publicRoutes.test.ts` widens `FREE_ALLOWANCE_DESCRIPTION` to match "Free referral requests", adds `/referral-request-message-template` to the expected routes and pins the monthly count + verified-card condition, failing red-first on the old copy (2 failed) and passing after (2/2); acceptance tests `shared/publicRoutes.test.ts`, `scripts/prerenderPublicPages.test.ts`, `scripts/llmsTxt.test.ts`, `client/src/pages/policyPages.test.tsx` 180/180 pass on the branch merged with main `f62688191f`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full suite 1950/1960 files pass (7 server route files fail only under parallel load and pass serially; 3 script tests reproduce on unmodified main in this macOS checkout); exact-head required CI and post-release live readback pending (unverified).

# MONEY-free-card-claims-guides-remaining: three live English guide claims still state the free monthly allowance without the verified-card condition production requires

Registered by CEO review D-450000 (D-085, D-515 stand-in, money and funnel numbers focus), 30 Dec 2026,
origin/main `fffae7044`, live web/API `f3933543c8`. Tier 2, `syncedTo: D-450000`, `dependsOn: []`.

**Human:** a job seeker landing on `/how-to-apply-for-jobs` or `/job-applying-platforms` from search, or an
assistant quoting that page's FAQ structured data, is told there is "a free monthly allowance of requests"
with no mention that the allowance unlocks only after a verified card (D-219 (3), D-079, D-1259). On
production a Free seeker without a validated card opens locked at 0 allowance; the same pages' meta
descriptions already carry the condition, and the other claims on the same pages already say "with a
verified card".

## Evidence, 30 Dec 2026

- **Production requires a verified card.** `wrangler.jsonc:124` sets
  `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` sets
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`; `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` =
  "3 free referrals a month at any level with a verified card; no carry-forward."; a Free seeker cycle
  without `cardValidatedAt` opens locked at 0 allowance (`server/billingSettings.ts:48-59`,
  `server/creditCycles.cardValidation.test.ts:36-41`).
- **Live readbacks (`https://skipwait.me`, 30 Dec 2026, web/API `f3933543c8`; `/api/health/ready` commitSha
  `f3933543c8e20f7b7f1e97d4d7467d6d23ab7396`, `/build-info.json` targetSha the same):**
  - cache-busted `GET /how-to-apply-for-jobs`: "Many jobs shown come from companies' own careers sites.
    Sending a referral request needs a seeker account, and you get a free monthly allowance of requests."
    — 0 "verified card" hits on the page.
  - cache-busted `GET /job-applying-platforms`: "There is a free monthly allowance of requests." and the
    FAQ "Does it cost anything to ask for a referral? skipwait.me gives a free monthly allowance of
    referral requests, and paid plans add more. Referrers are never paid, and nobody can buy a referral.
    Current prices are on the pricing page." — 0 "verified card" hits on the page; the page's FAQPage
    `application/ld+json` block carries that answer (and no "verified card").
- **Code positions (`origin/main` `fffae7044`):** `client/src/content/guides.ts:31` is the existing
  `const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a verified card" : "";` added by
  D-150000. The unconditioned claims are at `:496` (in `HOW_TO_APPLY`, `:477`, route `/how-to-apply-for-jobs`
  `:478`), `:569` and `:577` (in `JOB_APPLYING_PLATFORMS`, `:533`, route `/job-applying-platforms` `:534`).
  Both guides are in `GUIDES` (`:1039`) and are prerendered by `scripts/prerender-public-pages.tsx:148`,
  with the FAQ wrapped in `faqJsonLd` at `:151`. The route meta descriptions already carry the condition
  (`shared/publicRoutes.ts:58-59`). `:165` ("whether a free monthly allowance is offered") is a generic
  category question, not a skipwait.me claim — leave it unchanged.
- **Why D-150000's fix left them:** commit `5b2d43ac4` appended `${VERIFIED_CARD}` to the "3 free referrals
  every month" claims listed in D-150000's packet; the three sentences at `:496,:569,:577` word it as "a
  free monthly allowance of requests" and were not in that list, so they remain unchanged on main and live.
- **Tests today:** no `client/src/content/guides.test.ts` exists. `client/src/pages/trustCluster.test.tsx:119-137`
  pins the spend rule, referral words and no `credits`; `shared/publicRoutes.test.ts:9,26` pins route
  descriptions; `client/src/content/guidesEs.test.ts:39-65`, `guidesPtBr.test.ts:41` and `guidesHi.test.ts:40`
  pin the translated condition; nothing pins the three English claims or a verified-card condition on
  English guide bodies.

## What to build (`owns`)

`client/src/content/guides.ts`, `client/src/content/guides.test.ts`, this packet and its row file.

- **`client/src/content/guides.ts:496,569,577`:** append the existing `${VERIFIED_CARD}` (`:31`) to the
  claim so, while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, the sentences read:
  - `:496` — "...and you get a free monthly allowance of requests with a verified card."
  - `:569` — "There is a free monthly allowance of requests with a verified card."
  - `:577` — "skipwait.me gives a free monthly allowance of referral requests with a verified card, and
    paid plans add more. ..."
  Keep the rest of each sentence, the FAQ question, the link and the answer unchanged; with the mirror off
  the copy reverts byte-for-byte to today's wording. Do not touch `:165`.
- **New `client/src/content/guides.test.ts`:** red-first pins that while
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true those three exact sentences carry "with a verified card"
  and the English `GUIDES` text contains no unconditional "free monthly allowance of …" claim; with the
  mirror mocked false (as in `guidesEs.test.ts:53-65`) the old sentences return and "verified card" is
  absent from those three.

## Red-first test (fails before the change)

- `client/src/content/guides.test.ts`: fails on today's text (the three sentences lack "with a verified
  card"); passes after the change; the mirror-off case proves the revert and that "verified card" is absent
  from those sentences.

## 10/10 precheck (D-437)

- **Truth (D-153):** every English guide claim about the free allowance states the verified-card condition
  the production switch enforces; with the mirror off nothing changes.
- **Any device and reader:** copy-only inside the existing guide paragraphs and FAQ answer; the prerendered
  HTML and FAQ JSON-LD carry the corrected sentence at 320, 390 and 1280; no layout or control change.
- **Accessibility and SEO:** the FAQPage structured data stays valid and keeps the same question; no
  heading, link, route or structured-data shape change.

## Acceptance

- The red-first pins fail before and pass after; `client/src/content/guides.test.ts`,
  `client/src/pages/trustCluster.test.tsx`, `shared/publicRoutes.test.ts`,
  `client/src/pages/policyPages.test.tsx` and `scripts/prerenderPublicPages.test.ts` are green; `pnpm check`
  and required CI on the exact head pass (D-082).
- Live readback after release: `GET https://skipwait.me/how-to-apply-for-jobs` and
  `GET https://skipwait.me/job-applying-platforms` state "with a verified card" in those three claims, and
  the FAQPage JSON-LD answer carries it too.

## Out of scope

`shared/moneyCopy.ts`, `shared/publicRoutes.ts`, `client/src/content/guidesEs.ts`, `guidesPtBr.ts`,
`guidesHi.ts` and their tests, the llms files, `scripts/prerender-public-pages.tsx`, `:165`, prices, plan
contents, money rules, legal text, login, identity, privacy, routes, API, server behaviour, schema,
migrations, switches, environment keys, dependencies and ranking order. The shared file
`client/src/content/guides.ts` is also owned by row `150000-MONEY-free-card-claims` (D-150000, todo), whose
merged fix (`a01d0dc15`, `5b2d43ac4`) left these three claims; this row touches only those three lines.

## Status

- MONEY-free-card-claims-guides-remaining: done — b8ec61c3ea — DeepSeek · 6d27 — 2026-12-30 — branch agent/queue/money-free-card-claims-guides-remaining — `client/src/content/guides.ts:496,569,577` now carry `${VERIFIED_CARD}` so the three English claims read "with a verified card" while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true and revert byte-for-byte when it is false; new `client/src/content/guides.test.ts` failed red-first on the old copy (2 failed | 1 passed) and passes on the branch (3/3); focused tests `guides.test.ts`, `guidesEs.test.ts`, `guidesPtBr.test.ts`, `guidesHi.test.ts`, `trustCluster.test.tsx`, `publicRoutes.test.ts`, `policyPages.test.tsx`, `prerenderPublicPages.test.ts` 99/99; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `ec850768d7`; exact-head required CI and post-release live readback pending (unverified).

# MONEY-free-card-claims-how-it-works: the live /how-it-works page and every live company page state the free allowance without production's verified-card condition

Registered by CEO review D-720000 (D-085, D-515 stand-in — the money and funnel numbers), 30 Dec 2026,
origin/main `f8d5df8d1d`, live web `c3b5a59d`, API `f3b692dbfe`. Tier 2, `syncedTo: D-720000`,
`dependsOn: []`.

**Human:** a job seeker reads `/how-it-works` ("02 Request with the cost up front ... then your monthly
free allowance, then one you purchased." and "04 ... Outside your plan's band, only your free allowance
applies.") or opens a company page from search ("... then your monthly free allowance, then one you
purchased.") and is told a free allowance applies with no condition — while `/pricing`, the Free card
and the request flow say it needs a verified card, which production enforces. The same truth should be
told everywhere it is said.

## Evidence, 30 Dec 2026

- **The rule (D-219 (3), D-079, D-1259).** The free allowance is 3 referrals a month at any level
  **with a verified card**, no carry-forward. `wrangler.jsonc:130` sets
  `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` sets
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`; `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` is
  "3 free referrals a month at any level with a verified card; no carry-forward." The module's own
  `VERIFIED_CARD` mirror (`shared/moneyCopy.ts:54`, `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a
  verified card" : ""`) gates the other strings D-150000 added it to (`FREE_ASKS_CHIP`,
  `ASK_COST_SENTENCE`, `MONEY_SENTENCE`, `MONEY_SENTENCE_SHORT`, `PRICING_PAGE_DESCRIPTION`).
- **The copy still missing the condition:** `shared/moneyCopy.ts:257-261` `LANDING_REFERRAL_COST`:
  - `stepBody` (`:258`): "See the cost before you send. Your request uses a referral at the role's
    level: included in your plan first, then your monthly free allowance, then one you purchased."
  - `fairRule` (`:260`): "A referral is used only when a verified employee can see your request;
    nothing while it waits. Outside your plan's band, only your free allowance applies."
- **Where it renders live.**
  - **`/how-it-works`** (prerendered while `MOBILE_LANDING_V2 = true`, `shared/landingMeta.ts:9`,
    `scripts/prerender-public-pages.tsx:145`): `client/src/pages/goal/how-it-works/LandingProofSections.tsx:12`
    builds `V9_STEPS = goalLandingSteps(COST_COPY)` (rendered at `:72`) and `FAIR_RULES` (rendered at
    `:134`, from `GoalLanding.tsx:37` `goalLandingFairRules(COST_COPY)` with `COST_COPY =
    LANDING_REFERRAL_COST` at `GoalLanding.tsx:23`). Cache-busted live `GET
    https://skipwait.me/how-it-works` (30 Dec 2026 12:42 UTC, web `c3b5a59d`, API `f3b692dbfe`) serves
    both sentences verbatim, with 0 "verified card" hits.
  - **Every live company page** (`COMPANY_SEO_ENABLED = true`, `shared/companySeo.ts:10`):
    `shared/companySeoHtml.ts:40` renders `LANDING_REFERRAL_COST.stepBody` in "Your next step" when
    `showCost` is true. Live cache-busted `GET /explore/razorpay` and `GET /explore/stripe` serve
    `stepBody` verbatim with 0 "verified card" hits.
  - The live `/` landing (headless Chromium at 1280 and 390, 30 Dec 2026) renders neither sentence,
    so `/how-it-works` and the company pages are the affected live surfaces. `shared/landingContent.ts:526`
    `LANDING_EN.costCopy` is the same object the `steps`/`fairRules` builders read, so there is no
    second copy to drift.
- **Why it matters (D-153, D-443, D-437).** Both surfaces are prerendered or edge HTML read without
  JavaScript: search results, crawlers and AI assistants quote them. D-400000 gated the same phrase
  ("free monthly allowance") on `/pricing`'s category summary and the public MCP; this is the remaining
  rendered pair in the shared cost copy.
- **Tests today:** `shared/moneyCopy.test.ts:105-113` pins `stepBody`
  `/cost before you send.*role.s level.*included.*monthly free.*purchased/i` and `fairRule`
  `/outside.*band.*only.*free allowance/i` — both pass without the condition;
  `shared/companySeoHtml.test.ts:69-70` asserts `toContain(LANDING_REFERRAL_COST.stepBody)` (computed
  value); `scripts/referralCopyPrep.test.ts:68-69,74` include `waitBody`/`fairRule` in the D-180 word
  checks and pass; `shared/landingContent.test.ts:102` asserts identity
  `LANDING_EN.costCopy === LANDING_REFERRAL_COST`. Nothing pins a card condition on these two.

## What to build (`owns`)

`shared/moneyCopy.ts`, `shared/moneyCopy.test.ts`, this packet and its row file.

- **`shared/moneyCopy.ts:257-261`:** take the condition from the existing `VERIFIED_CARD` mirror (`:54`)
  in the same file. `stepBody` renders
  ``See the cost before you send. Your request uses a referral at the role's level: included in your plan first, then your monthly free allowance${VERIFIED_CARD}, then one you purchased.``
  and `fairRule` renders
  ``A referral is used only when a verified employee can see your request; nothing while it waits. Outside your plan's band, only your free allowance applies${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? ", with a verified card" : ""}.``
  Keep every other sentence of both strings and `waitBody` byte-identical. While
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is false the two strings must be byte-identical to today's
  (the mirror is `""`), so the rollback is the flag.
- **Red-first pins in `shared/moneyCopy.test.ts`:** while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is
  true (main), `LANDING_REFERRAL_COST.stepBody` and `.fairRule` contain "with a verified card" and
  match no "no card needed" wording; pin the mirror-off form as today's sentences (for example through
  a small exported helper taking the flag defaulting to `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD`, as
  D-650000's packet does for the route description). Keep the existing regexes at `:106-108` and the
  D-180 word checks green.
- **Keep every existing pin green:** `shared/moneyCopy.test.ts`, `shared/companySeoHtml.test.ts`,
  `shared/landingContent.test.ts`, `scripts/referralCopyPrep.test.ts`,
  `scripts/prerenderPublicPages.test.ts`, and required CI on the exact head (D-082).

## Red-first test (fails before the change)

- New `shared/moneyCopy.test.ts` cases fail on today's `shared/moneyCopy.ts` (no "with a verified
  card" in `stepBody` or `fairRule`); they pass after the change, and the false branch proves the
  mirror-off copy stays byte-identical.

## 10/10 precheck (D-437)

- **Truth (D-153):** `/how-it-works` and the company pages state the same condition as `/pricing`, the
  Free card and the production mirror; with the mirror off, nothing changes.
- **Any device and reader:** copy-only in two shared sentences; both prerendered/edge surfaces carry
  the corrected sentence at 320, 390 and 1280; no layout or control change.
- **Accessibility and SEO:** page structure, links and metadata unchanged; the sentence is already in
  the no-JavaScript HTML and stays there.

## Acceptance

- The red-first pins fail before and pass after; `shared/moneyCopy.test.ts`,
  `shared/companySeoHtml.test.ts`, `shared/landingContent.test.ts` and
  `scripts/referralCopyPrep.test.ts` are green; `pnpm check` and required CI on the exact head pass
  (D-082).
- Live readback after release: cache-busted `GET https://skipwait.me/how-it-works` and `GET
  https://skipwait.me/explore/razorpay` carry "with a verified card" in the two sentences
  (`stepBody`, `fairRule` on `/how-it-works`; `stepBody` on company pages).

## Out of scope

`shared/companySeoHtml.ts`, `shared/landingContent.ts`, `client/src/pages/**`,
`client/src/content/guides*.ts`, `shared/publicRoutes.ts`, `wrangler.jsonc`, `shared/planFamily.ts`,
the llms files, `waitBody`, any route, API, server, schema, migration, switch, environment key,
dependency, price, plan contents, money rule, login, identity, privacy, legal text or ranking order.

## Status

- MONEY-free-card-claims-how-it-works: done — 32ae428148 — DeepSeek · 61ec — 2026-12-30 — branch agent/queue/money-free-card-claims-how-it-works — `shared/moneyCopy.ts:261` `landingReferralCostCopy` (defaulting to `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD`) now builds `LANDING_REFERRAL_COST.stepBody` ("...then your monthly free allowance with a verified card, then one you purchased.") and `.fairRule` ("Outside your plan's band, only your free allowance applies, with a verified card."), with the flag false both sentences revert byte-identically to the earlier words and `waitBody` is unchanged; red-first `shared/moneyCopy.test.ts` failed 2 on the old copy and passes 19/19 after; focused `moneyCopy`, `companySeoHtml`, `landingContent`, `referralCopyPrep`, `prerenderPublicPages` 5 files 100/100 on the branch merged with main `0b284f405c`; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local suite 36,346 passed with 11 unrelated env/parallel failures (the 8 server files pass in isolation 257/257; the 3 scripts process tests fail in isolation on this machine); live readback pending deploy (unverified: `/how-it-works` stepBody + fairRule and `/explore/razorpay` stepBody must carry "with a verified card"); `/privacy` and every other surface unchanged.

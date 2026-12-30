# PLANS-snapshot-verified-card: the /plans snapshot states the verified-card free-allowance condition

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything ...
Because mobile is one thing which most of the things break." The money rule the snapshot omits is
D-219 (3) and D-079; the read pass it serves is D-443; the writing rule is D-153.

## Measured, 30 Dec 2026 (origin/main `6a18af4ef9`; live `GET https://skipwait.me/plans` and `/pricing`)

- `wrangler.jsonc:121` sets `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102`
  sets `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` (mirror pinned by `shared/planFamily.test.ts`);
  `server/billingSettings.ts:48-59` documents the D-219 (3) rule restored live by D-1259: a Free
  job_seeker cycle without `cardValidatedAt` opens locked (allowance 0, no `plan_grant` row) until
  the card is validated. `server/creditCycles.cardValidation.test.ts:36-41` pins that.
- `scripts/prerender-public-pages.tsx:372` (production branch, `CREDIT_PACKS_ON_SALE` false) renders
  the `/plans` snapshot body:

  > Plans and prices. 3 referral requests are free every month, and up to 3 can be open at once.
  > Compare plans and pricing for job referrals. Referrers are never paid and never ask you for
  > money.

  (`${FREE_PLAN.creditsPerMonth}` = 3, `${FREE_PLAN.openRequests}` = 3, `shared/planCatalog.ts:123-126`.)
  It states neither the verified-card condition nor no carry-forward. Live
  `GET https://skipwait.me/plans` serves exactly that sentence.
- Every other money surface states it: `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` =
  `3 free referrals a month at any level with a verified card; no carry-forward.`
  (`client/src/pages/goal/pricing/GoalPricing.tsx:96`; live `GET https://skipwait.me/pricing`:
  "Free 3 free referrals a month at any level with a verified card; no carry-forward.";
  `client/src/pages/About.tsx:23`), and `shared/moneyCopy.ts:30` `FREE_ALLOWANCE_EVERY_MONTH`
  (`client/src/pages/PlansV2.tsx:200`: "Every account starts with 3 free referrals every month at
  any level, with a verified card."; the free card at `:113` says "verified card required").
- `scripts/prerenderPublicPages.test.ts` pins the `/plans` title, the no-credit rule (D-588) and
  the retired-plan names, but has no assertion on this sentence.

## The change

- `scripts/prerender-public-pages.tsx:372`: build the `/plans` snapshot body from the same mirror
  `shared/moneyCopy.ts` reads — import `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` from
  `../shared/planFamily` and render:

  ```
  <main data-skipwait-snapshot="plans"><h1>Plans and prices.</h1><p>${FREE_PLAN.creditsPerMonth} referral requests are free every month at any level${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? ", with a verified card" : ""}; no carry-forward, and up to ${FREE_PLAN.openRequests} can be open at once. Compare plans and pricing for job referrals. ${REFERRER_MONEY_SENTENCE}</p>...
  ```

  Keep the `CREDIT_PACKS_ON_SALE` branch (`:371`) and every other snapshot sentence unchanged.
- Red-first pins in `scripts/prerenderPublicPages.test.ts`: the `/plans` snapshot markup contains
  `with a verified card` while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, never contains
  `no card needed` while it is true, contains `no carry-forward` and `up to 3 can be open at once`,
  and contains no `credit`/`credits` (D-588). The card assertion fails before (the sentence has no
  card condition) and passes after.

Rules:

- No other colour, token, copy, layout, route, API, server, schema, migration, switch, environment
  key, dependency, price, plan contents, money, login rule, identity, privacy, legal text or
  ranking-order change.
- Do not touch `shared/moneyCopy.ts`, `shared/planFamily.ts`, `client/src/pages/Plans.tsx`,
  `client/src/pages/pricingConsistency.test.tsx` or `docs/qa/firstvisit-pricing-consistency.md`
  (open PR #6437 owns those for the legacy page and the stale comment).

## Acceptance

- Red-first test fails before and passes after; the existing `scripts/prerenderPublicPages.test.ts`
  assertions stay green.
- Built `/plans` HTML (and live `GET https://skipwait.me/plans` after deploy) reads
  "3 referral requests are free every month at any level with a verified card; no carry-forward,
  and up to 3 can be open at once." with the rest of its sentence and links unchanged.

## Out of scope

The rendered `/plans`, `/pricing` and `/about` pages, the `/premium` snapshot, the legacy
`client/src/pages/Plans.tsx`, the free-card entry point, the card-validation switch and every other
public page.

## Status

- PLANS-snapshot-verified-card: registered by the CEO review (D-90000), 30 Dec 2026 — row
  `docs/plans/rows/90000-PLANS-snapshot-verified-card.json`, `status: todo`, `syncedTo: D-90000`.
- PLANS-snapshot-verified-card: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 2135 — 2026-12-30 — branch agent/queue/plans-snapshot-verified-card
- PLANS-snapshot-verified-card: done — eb8fd6b9ab — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 2135 — 2026-12-30 — branch agent/queue/plans-snapshot-verified-card — /plans snapshot now states the verified-card condition and no carry-forward from `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` (shared/planFamily.ts) and `FREE_PLAN`; red-first pin failed on `with a verified card` before and 45/45 pass after; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 35,665 passed (only the known macOS `/private/var` helper tests and load flakes, all pass in isolation); live readback pending deploy.

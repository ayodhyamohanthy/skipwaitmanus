# COPY-about-plans-on-sale: /about says extra referrals are paused while banded plans and extra referrals are on sale (D-153, D-219)

| Field | Value |
|---|---|
| Task / tier | `COPY-about-plans-on-sale` / Tier 2 |
| Lane / branch | `copy-about-plans-on-sale` / `agent/queue/copy-about-plans-on-sale` |
| Depends on | none (shares `About.tsx` and `policyPages.test.tsx` with the in-progress `COPY-credit-words-public`) |
| Tracked issue | none open |
| Checked | main `c50a3563e` (live web and API `3665fafca`, 2026-12-19), D-732 |

## Why

D-153 (writing rule, frozen) says names, CTAs and benefit wording state the actual action, outcome and cost
plainly, and promise only what works today. D-219 (owner freeze) and `BANDED_SALES_ENABLED=true` put the
banded plans on sale and let a seeker buy extra referrals for the levels a plan covers; `shared/moneyCopy.ts`
holds the one on-sale sentence every pricing surface renders.

Live `/about` §02 (web `3665fafca`, 19 Dec 2026) still says:

> "Job seekers get 3 free referrals a month; extra referrals are included with monthly plans (one-off extra
> referral requests are currently paused)."

while the same live site says the opposite on the money pages:

| Live page | Live text |
|---|---|
| `/pricing` | "Plans are on sale: Early to Mid and Mid to Senior can be bought, and Senior to Executive is by application. Extra referrals can be bought for the referral levels your plan covers, with volume discounts. Legacy referral packs are paused, and referral requests already bought still work." |
| `/premium` | "Extra referrals come with a plan." · "Choose a plan, then get extra referrals for the referral levels it covers on the plans page." |
| `/plans` | "Beta early bird · Early to Mid · ₹229 / $4.49", "Beta early bird · Mid to Senior · ₹899 / $17.99", "Claim Mid to Senior", "EXTRA REFERRALS" |

Code facts on `c50a3563e`:

- `client/src/pages/About.tsx:26` branches on `CREDIT_PACKS_ON_SALE` (false, `shared/planCatalog.ts:98`) and
  renders the off-sale sentence "…(one-off extra referral requests are currently paused)." The on-sale branch
  is never shown while banded sales are live; the page does not read `BANDED_SALES_ON` or the shared
  `ON_SALE_SENTENCE` (`shared/moneyCopy.ts:36-41`).
- `client/src/pages/policyPages.test.tsx:322` pins the stale sentence
  `expect(text).toContain("one-off extra referral requests are currently paused")`.
- The in-progress `COPY-credit-words-public` row (D-588, `docs/plans/COPY-credit-words-public.md`) owns
  `About.tsx` and `policyPages.test.tsx` and plans to change "one-off credit packs are currently paused" to
  "one-off extra referral requests are currently paused" — it keeps the false paused claim. No open PR or
  branch for it is on origin; this row must keep its referral words (no "credit"/"credits") and its
  `/plans` title and footer changes while replacing the paused sentence with the live on-sale truth.

What a visitor hits: `/about` says extra referrals are paused, then `/pricing` and `/plans` sell plans and
extra referrals. A seeker deciding whether to pay is told two different things about what is on sale.

## What to build (`owns`)

- **`client/src/pages/About.tsx`**: make §02 render the live money truth from `shared/moneyCopy.ts` instead
  of the legacy `CREDIT_PACKS_ON_SALE` branch — the free allowance (`FREE_ALLOWANCE_LINE` or the same
  "3 free referrals a month" wording) and the on-sale sentence (`ON_SALE_SENTENCE`, or
  `PLANS_ON_SALE_LINE` + `EXTRA_REFERRALS_SALE_LINE` + `LEGACY_PACKS_PAUSED_LINE`) so `/about` cannot drift
  from `/pricing`, `/premium` and `/plans`. Keep `REFERRER_MONEY_SENTENCE` and the rest of the page
  unchanged; no price, plan content, legal text, route or layout change.
- **`client/src/pages/policyPages.test.tsx`**: update the `/about` pins red-first — the old
  "one-off extra referral requests are currently paused" pin must fail and be replaced by the on-sale truth
  (plans on sale, extra referrals can be bought for the plan's levels, legacy packs paused) and the
  no-"credit"/"credits" assertion must stay.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price, money,
login, identity, privacy or legal-text change. If `COPY-credit-words-public` lands first, merge current
`main` and keep its referral words; if this row lands first, `COPY-credit-words-public` must not
reintroduce "paused".

## 10/10 precheck (D-437)

- **Any visitor** on `/about` reads the same on-sale truth as `/pricing`, `/premium` and `/plans`; the
  free allowance and "Referrers are never paid" sentences stay.
- **Truth:** every sentence matches the live banded catalog (`BANDED_SALES_ENABLED=true`) and the paused
  legacy packs; no price is invented or changed.
- **Failure stays honest:** static copy, no loading or error state; the page still renders without
  JavaScript through the existing prerender.
- **Privacy and legal:** no legal body changes; `/terms`, `/refunds` and `/cancellations` are the separate
  owner row `LEGAL-banded-plans-copy`.

## Acceptance

- Red-first `client/src/pages/policyPages.test.tsx` fails on the old paused sentence and passes after;
  the affected public-page suites (`policyPages`, `prerenderPublicPages`, `About` neighbours) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current `main`.
- Required CI green on the exact head; after deploy, live `/about` §02 says plans are on sale and extra
  referrals can be bought for the plan's levels, legacy packs are paused, and no "paused" claim remains
  for extra referrals.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Live reads 2026-12-19 (web `3665fafca`): `GET https://skipwait.me/about`, `/pricing`, `/premium`, `/plans`.
- `client/src/pages/About.tsx:26`; `client/src/pages/policyPages.test.tsx:322`;
  `shared/moneyCopy.ts:36-41`; `shared/planCatalog.ts:98`; `shared/planFamily.ts` (`BANDED_SALES_ON`);
  `docs/plans/COPY-credit-words-public.md`.
- D-153, D-219, D-370 (6), D-588, D-173, D-180, D-434, D-085.

## Status

- COPY-about-plans-on-sale: todo — registered by CEO review (D-732), 2026-12-19.
- COPY-about-plans-on-sale: done — 254639cb9 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 5dea — 2026-12-19 — branch agent/queue/copy-about-plans-on-sale (D-153, D-219, D-732). `client/src/pages/About.tsx` §02 renders the live money truth from `shared/moneyCopy.ts` (`FREE_ALLOWANCE_LINE` + `ON_SALE_SENTENCE`, the same strings `/pricing` and `/premium` render), keeping `REFERRER_MONEY_SENTENCE` and the rest of the page unchanged; the legacy `CREDIT_PACKS_ON_SALE` branch and the stale "one-off extra referral requests are currently paused" sentence are removed. `client/src/pages/policyPages.test.tsx`: the `/about` pin is red-first updated to the on-sale truth (3 free referrals a month at any level; plans on sale; extra referrals can be bought for the plan's levels; legacy referral packs paused) and keeps the no-credit/credits assertion. No price, plan content, legal text, route, layout, schema, migration, switch, environment key, dependency, money, login, identity or privacy change. Proof: the updated About test failed on the stale paused sentence (1 failed / 17 passed) and passes after (18/18); `policyPages`, `aboutAttribution`, `pricingConsistency`, `prerenderPublicPages`, `prerenderOutput` 100/100; `pnpm check` 0, `pnpm build` 0, token audit OK, migration lint OK, deploy triggers OK, scope-check 4 owned paths. Live `/about` readback pending deploy.

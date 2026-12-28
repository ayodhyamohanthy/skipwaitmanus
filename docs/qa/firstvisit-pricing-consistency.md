# FIRSTVISIT-pricing-consistency evidence — Refs packet §2.13

Status: in [PR #2965](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2965) on branch `agent/queue/firstvisit-pricing-consistency`. No price changes (D-219).

## What was false and what is true now

| Surface | Before | Now (one source) |
| --- | --- | --- |
| `/pricing` | did not say banded plans are on sale; free line said "with a verified card" | `ON_SALE_SENTENCE` from `shared/moneyCopy.ts`: plans are on sale (Early to Mid and Mid to Senior can be bought, Senior to Executive by application), extra referrals can be bought for the levels your plan covers with volume discounts, legacy packs are paused; free line `FREE_ALLOWANCE_LINE` says "3 free referrals a month at any level; no carry-forward." with no card claim |
| `/premium` | "Extra referral requests are paused.", next step back to a request | "Extra referrals come with a plan.", the reason names the plans page, and the one commit goes to `/plans`; search description and the no-JavaScript snapshot read the same constants |
| `/plans` free card | "verified card required" while `FREE_CREDITS_REQUIRE_CARD_VALIDATION` is on | `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` (mirror of the switch, on since `wrangler.jsonc:121`): "₹0 / month · verified card required" and the introduction agree |
| `/developers`, `/developer-console` | named retired Land and Concierge plans | status "Open to every account"; assistant access needs no plan (agent access is the Skippy switch and allow-list, never a plan) |
| Billing | plan and usage figures with no per-request history | `client/src/components/plans/BillingHistory.tsx` lists the caller's own `GET /api/credits/ledger?role=job_seeker&limit=25` rows: date, referral-only label, referral request id, signed count; a failed history read shows its own line and never fails the plan and balance load |

## The one source

- `shared/planFamily.ts`: `BANDED_SALES_ON = true` mirrors `BANDED_SALES_ENABLED` (`wrangler.jsonc` `"true"`); `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` mirrors `FREE_CREDITS_REQUIRE_CARD_VALIDATION` (`wrangler.jsonc:121` `"true"`, `.env.example:331` `true`).
- `shared/planFamily.test.ts` reads `wrangler.jsonc` and `.env.example` and fails if either mirror disagrees with the deployment.
- `shared/moneyCopy.ts` builds every sentence from those two constants; `shared/publicRoutes.ts`, `scripts/prerender-public-pages.tsx`, `PlansV2.tsx`, `GoalPricing.tsx`, `GoalPremium.tsx` render them instead of retyping.
- Live read at 17 Dec 2026, 16:00 UTC: `GET https://skipwait.me/api/chargebee/banded/offer` returned `{"onSale":true,"memberPlan":null,"plans":[{"planId":"early_to_mid","byApplication":false,"foundingPlacesLeft":500},{"planId":"mid_to_senior","byApplication":false,"foundingPlacesLeft":250},{"planId":"senior_to_executive","byApplication":true,"foundingPlacesLeft":100}]}`.

## Evidence

- Red first: `shared/planFamily.test.ts`, `client/src/components/plans/BillingHistory.test.tsx`, `client/src/pages/pricingConsistency.test.tsx`, `client/src/pages/pricingGoal.test.tsx`, `client/src/pages/PlansV2.test.tsx`, `client/src/pages/plansGoal.test.tsx`, `client/src/pages/goal/developers/developersGoal.test.tsx`, `client/src/pages/premiumGoal.test.tsx`, `client/src/pages/premiumRetirement.test.tsx`, `client/src/pages/creditPacksOnSale.test.tsx`, `scripts/premiumPrerender.test.ts` failed before the change (5 files / 7 tests in the first red run, then the premium and billing cases).
- Green: 26 files / 404 tests on the branch merged with main; full local run 1,383 files, 1,373 passed / 7 skipped, 3 failures only in the macOS `/private/var` path tests (`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts`) which fail the same on main here.
- Gate: `tsc --noEmit` 0 · `node scripts/design-token-audit.mjs` OK · `bash scripts/lint-deploy-migrations.sh` 0 · `node scripts/check-deploy-triggers.mjs` OK · `node scripts/scope-check.mjs FIRSTVISIT-pricing-consistency` 0 · production build + prerender OK.
- Prerendered text: `/premium` carries "Extra referrals come with a plan. Choose a plan, then get extra referrals for the referral levels it covers on the plans page. Referral requests already in your account still work." with the next step linking to `/plans`; `/plans` description reads "Plans are on sale: Early to Mid and Mid to Senior at founding prices, Senior to Executive by application; extra referrals within your plan's band."

## Left out

- Legal policy pages' own wording (owner-controlled) and `shared/assistant.ts`'s unused `LAND_NOT_ON_SALE_LINE`.
- Live captures at 1280/390 of the deployed pages: the copy changes reach production on the next web release.

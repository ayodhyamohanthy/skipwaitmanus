# PRICING-live-catalog

The row's premise was that a provider price change shows on /plans immediately and on /pricing only after a
redeploy. A source read on 2 Jan 2027 disproved it, so nothing is built on the page and the money URLs stay
as they are. This packet records why, so the next person does not reopen it from the same premise.

## What the two pages read

- /pricing -> `client/src/pages/Pricing.tsx` -> `goal/pricing/GoalPricing.tsx` -> `planFeeMinor`
  (`shared/planFamily.ts:236`) -> `bookAmountsBoth` (`shared/priceBooks.ts:119`) -> `USD_PRICE_BOOK` /
  `INR_PRICE_BOOK`.
- /plans -> `client/src/pages/Plans.tsx` -> `usePlansCatalog` (`client/src/components/plans/plansCatalogApi.ts`)
  -> `GET /api/plans/catalog` -> `planCatalogResponse` (`shared/billingCatalog.ts`) -> `catalogPlanById(...).prices`
  (`shared/planCatalog.ts`), which imports `bookAmounts` and `bookAmountsBoth` from the same
  `shared/priceBooks.ts` (`:29`, `:77`).

Both read one price book, and `shared/priceBooks.ts` says so in its own header: the catalog reads its amounts
from there "so a price is stated once, per currency, and the catalog can never disagree with itself", with a
test pinning each number. The amounts cannot drift between the two pages, and neither page reads an amount
from the provider at runtime.

What the live catalog adds is availability, not price: `server/plansCatalogRoutes.ts` takes the same
constants and probes Chargebee for whether that item price exists at the catalog amount, with a 5s response
deadline, a 300s cache, a last-known-good fallback, and a 503 only when a server has never resolved a round.

## Why the approved page change was not built

The page lists `PLAN_FAMILY`: `early_to_mid`, `mid_to_senior`, `senior_to_executive` (`shared/planFamily.ts:26`).
The catalog lists `CATALOG_PLAN_IDS`: `keep_warm`, `start`, `momentum`, `land_focus`, `land_sprint`,
`land_concierge` (`shared/planCatalog.ts:34`). Two different sets: the banded ids appear nowhere in
`shared/billingCatalog.ts` or `server/billingAvailability.ts`.

So a live catalog read on /pricing would have had nothing to say about any of the three cards. The banded
plans are sold by their own path, `server/bandedCheckout.ts`, behind `BANDED_SALES_ENABLED`, and that path
does check the provider's item price against the frozen book (`bandedPlanCatalogPrice` in
`shared/bandedCatalog` plus `retrieveItemPrice`), but nothing publishes that verdict where a page can read it.

Publishing it would mean probing three banded monthly item prices and exposing the switch state, which needs a
fact the repo does not hold: whether those item prices exist in the owner's Chargebee at the book amounts. A
negative answer for the wrong reason would let the page claim "not on sale" falsely.

## Decision (owner, 2 Jan 2027)

No page change and no server change. /pricing stays the price list it is, and "can I buy this right now" is
/plans' question, which is where the page's one black commit already sends people. The prerender cannot carry
live values either: the web deploy job holds no Chargebee or database credentials
(`.github/workflows/deploy-pages.yml` passes `GITHUB_TOKEN`, `VITE_SENTRY_DSN`, `VITE_CLARITY_PROJECT_ID` and
`CLOUDFLARE_*` only), so a build step could only fetch the public endpoint, which would bake build-time
availability into a page whose purpose is freshness.

## The /premium sitemap change was built, then abandoned

The plan was: `/premium` loses its sitemap entry in `shared/sitemap.ts`, keeps its route, keeps its prerendered
snapshot, and `shared/publicRoutes.ts` stays untouched. It was built and it does not work, because the repo
enforces that the sitemap and the public routes name the same set, in three places:

- `server/sitemapCoverage.test.ts` - the two lists must be equal; with `/premium` removed from one side it
  fails "expected [...] to deeply equal [...]", naming `"/premium"` as the difference.
- `server/sitemapRoutes.test.ts` - the served sitemap must include `/premium`; it fails "to include '/premium'".
- `scripts/seoRouteCoverage.test.ts` - the prerendered `<loc>` count must match; 53 against 54.

Measured on the branch at `1e8375a80`: 3 failed, 45 passed across those three files. Dropping `/premium` from
`publicRoutes.ts` as well would satisfy all three and cost the prerendered HTML of a live money page, so the
invariant is worth more than the entry and the whole change was abandoned. No code change ships.

The lesson is worth keeping beside the finding, because it is the same one as the `!important` injection that
hid the landing cascade fault: the two files the change edited passed 32/32, and the three files that enforce
the rule the change broke were not in that run. A suite answers the question you ask it, and the question that
matters is the cross-file one.

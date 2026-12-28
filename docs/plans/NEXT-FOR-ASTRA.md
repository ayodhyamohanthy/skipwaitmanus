# NEXT-FOR-ASTRA: build rows, P0 first

Astra's access goes into writing missing code, never into verification. Every row below is a slice
of something the owner has already asked for, and every file it names is absent from main
`037648f4f`. Take the highest row that is free; never a P1 while a free P0 is unclaimed.

Each row's check is one line. Run it before you write: `MISSING` means the row is still free.

## P0

### 1. `EMPLOYER-urgent-posting` — lane `employer-urgent-posting`, branch `agent/queue/employer-urgent-posting`

Outcome: employer portal, login plus urgent job posting.

The slice: the urgent-window contract and nothing else. An opportunity may be marked urgent with a
deadline; the default window is 72 hours; a deadline already past or a window over 30 days is
refused; `isUrgentAt(opportunity, now)` is pure so the list and any badge share one answer.

Boundary: `shared/urgentPosting.ts` and its test only. Another lane is building the posting path
itself, so do not touch the opportunity store, the routes or the employer pages.

Files that must exist: `shared/urgentPosting.ts`, `shared/urgentPosting.test.ts`.

    [ -e shared/urgentPosting.ts ] || echo MISSING

Why P0: urgency is what the employer portal sells and there is no code for it. `shared/companyOpportunities.ts` is the opportunity model today; nothing in it or in `client/src/pages/EmployerOpportunities.tsx` handles urgency.

## P1

### 2. `PRICING-ppp-region-book` — lane `pricing-ppp`, branch `agent/queue/pricing-ppp`

Outcome: PPP regional pricing, USD and INR price books.

The slice: the region-to-book selector, nothing else. `shared/pppPricing.ts` plus its test answers
which price book a visitor gets: the INR book for India, the USD book everywhere else, from an
explicit supported-country list, and it falls back to USD for an unknown or missing country rather
than guessing. It selects a book that already exists; it never sets a price.

Files that must exist: `shared/pppPricing.ts`, `shared/pppPricing.test.ts`.

    [ -e shared/pppPricing.ts ] || echo MISSING

Verified unbuilt: `shared/bandedCatalog.ts` lists `BANDED_CATALOG_CURRENCIES = ["INR", "USD"]`, but
nothing in `shared/` maps a country to a currency, and no `pppPricing` or `regionalPricing` file
exists. Do not change any price value or band in this row.

### 3. `CREDITS-card-conversion` — lane `credits-card-conversion`, branch `agent/queue/credits-card-conversion`

Outcome: card-for-credits conversion flow.

The slice: the conversion contract only, charging nothing. `shared/cardToCredits.ts` plus its test
maps a recorded completed card payment (pack id, amount, currency) to a credit grant intent against
the existing pack catalog, refusing an unknown pack, an amount that does not match the pack, and an
unsupported currency. The ledger it feeds already exists (`server/creditLedger.ts`).

Files that must exist: `shared/cardToCredits.ts`, `shared/cardToCredits.test.ts`.

    [ -e shared/cardToCredits.ts ] || echo MISSING

Verified unbuilt: nothing in `server/`, `shared/` or `client/src/` matches `cardToCredit`,
`card_for_credits` or `creditsFromCard`. This row takes no money and touches no live Chargebee
charge. It computes and refuses; the charging leg is a separate row.

### 4. `PRICING-purchase-gate` — lane `pricing-gate`, branch `agent/queue/pricing-gate`

Outcome: pricing go-live, make plans and packs purchasable.

The slice: the buyer-facing purchasability decision, nothing else. `shared/purchaseGate.ts` plus its
test takes the catalog entry for a plan or pack and the availability the server already probes
(`server/billingAvailability.ts`, `priceAvailability` → `available` / `missing` / `unknown`) and
answers one of three states with a copy key: purchasable, coming soon, unavailable. `unknown` never
reads as purchasable.

Files that must exist: `shared/purchaseGate.ts`, `shared/purchaseGate.test.ts`.

    [ -e shared/purchaseGate.ts ] || echo MISSING

Verified unbuilt: nothing in `shared/`, `server/` or `client/src/` matches `purchaseGate`,
`canPurchase` or `comingSoon`. This row decides and words the state; it turns nothing on by itself
and changes no price.

## The row board has no free build row left

Checked every `todo` row (157), its `owns` list and its packet against main: no owned code file is
missing. The rows that look open are held:

- `PAYFORWARD-contracts-backend` — `agent/heartbeat/payforward-contracts-backend`.
- `PUBLIC-chrome-touch-targets` — `agent/queue/public-chrome-touch-targets` @ `4c4d7ada1`, "Takeover PUBLIC-chrome-touch-targets: GPT-6.3 Astra".
- `LOC-typeahead` — `agent/architect/loc-typeahead` @ `b922c1177`.
- `PITCH-*` — `agent/heartbeat/pitch-release`, `agent/queue/payforward-ui-release`.
- `REFERRER-reward-badge` — `agent/queue/referrer-rewards` @ `5c5331af3`: `shared/referrerReward.ts`, `shared/referrerReward.test.ts`, `client/src/components/referrer-home/ReferrerRewardBadge.tsx`, `client/src/components/referrer-home/referrerRewardBadge.test.tsx`, mounted in `GoalReferrerHome.tsx`.

Do not invent a registry row to fill this space. The work now comes from the product outcomes above.

## Verified built — do not pick

- `P0-container-capacity` — built by another lane (`agent/queue/p0-container-capacity`, `c34e941`).
- `P0-company-seo-resolver-cpu` — `createCompanySeoResolverCache` in `shared/companySeo.ts`, used by `server/companySeoService.ts`.
- `P0-api-slowdown-no-deploy` — `server/companyDirectory.ts` `list()` reads only the two directory tables with `NO_OPEN_COMPANIES`.
- `JOBS-india-readable-boards` — the three Indian boards are first in `server/jobsIndexSeedBoards.ts`; `server/jobsIndexSweep.ts` snapshots `laneThrottledBefore`.
- `JOBS-country-default-ranked` — D-1029 handling in `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/lib/useLocationDefault.ts`.
- `TRUST-scoring-ui` — card mounted on `/referrer-home`, `/requests` and `/ask`; its own test landed on `agent/queue/trust-scoring-ui`.
- `AGENT-ACT-quote` — `quoteCost` is wired in `server/seekerAgentRoutes.ts` (line 3034).
- `PRIVACY-azure-processor` — `client/src/pages/TrustPrivacy.tsx` line 57 names Microsoft Azure as the database processor, and `client/src/pages/trustPrivacy.test.tsx` pins the sentence.
- `SEARCH-job-pages` — `functions/jobs/[id].ts` is in the tree on main.
- `EXPLORE-alias-redirect` — `functions/explore/[slug].ts` is in the tree on main.

Rules that still hold: work on the row's own branch, keep the row's required checks, run the row's
own tests locally before pushing, and report the branch head. Nothing goes to main while the push
freeze stands.

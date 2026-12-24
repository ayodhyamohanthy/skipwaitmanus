# OFFER-early-bird-release — pre-flip proof (18 Dec 2026)

Session: `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 564b` · row `OFFER-early-bird-release` (D-474, D-555, D-497) · rollback: set `EARLY_BIRD_OFFER_ENABLED = false` in `shared/earlyBirdOffer.ts`.

## What ran

Local production build (`pnpm build`) served by the real test server (`node scripts/e2e-server.mjs start`, `NODE_ENV=test`, real local MySQL `skipwait`, seeded seeker/referrer sessions) with `BANDED_SALES_ENABLED=true` in that local process only (so `/api/chargebee/banded/offer` answered `onSale:true` with `foundingPlacesLeft` 500/250/100). Browser: Chromium via Playwright at 1280×900, 390×844 and 320×568. The raw rows are in [`results.json`](./results.json); every screenshot is in this folder.

Local-server note: `results.json`'s `consoleErrors` lists the local test server's strict-CSP messages (inline script/style notices on every page, identical across pages and unrelated to this change; the deployed Pages/API origins do not send that local header).

## Forbidden-state matrix

| State / route | Widths | Horizontal overflow | WCAG 2.2 AA axe | Claim offer pill | Early-bird heading / callout / Claim CTA |
| --- | --- | --- | --- | --- | --- |
| visitor `/` (landing) | 1280, 390, 320 | 0 px | 0 violations | visible, `href="/plans?offer=early-bird"` (desktop bottom-left 187×42; phone 159×44) | n/a |
| visitor `/explore` | 1280, 390, 320 | 0 px | 0 violations (1 bottom-bar `target-size` cleared by the repo's `remeasureBottomBarTargets`) | visible: desktop sidebar 215×42; phone top bar 160×44 (`x=218` at 390, `x=152` at 320 — fits inside 320 with 0 px overflow) | n/a |
| visitor `/pricing` | 1280, 390, 320 | 0 px | 0 violations | not mounted (static public page) | `BETA · Early bird pricing` heading present |
| visitor `/plans?offer=early-bird` | 1280, 390, 320 | 0 px | 0 violations | hidden on `/plans` by design | heading + `Beta early bird offer` disclosure + `Claim Early to Mid` / `Claim Mid to Senior` |
| signed-in free seeker `/plans?offer=early-bird` | 1280, 390, 320 | 0 px | 0 violations | hidden on `/plans` | same as above |
| signed-in free seeker `/explore` | 1280 | 0 px | 0 violations | visible, desktop sidebar | n/a |
| signed-in referrer `/queue` | 1280, 390 | 0 px | 0 violations | **hidden (suppressed)** | n/a |
| signed-in referrer `/referrer-home` | 1280, 390 | 0 px | 0 violations | **hidden (suppressed)** | n/a |

Screenshots: `visitor/landing-{1280,390,320}.png`, `visitor/explore-{1280,390,320}.png`, `visitor/pricing-{1280,390,320}.png`, `visitor/plans-offer-{1280,390,320}.png`, `seeker/plans-offer-{1280,390,320}.png`, `seeker/explore-1280.png`, `referrer/queue-{1280,390}.png`, `referrer/referrer-home-1280.png`.

## Checkout initiation (local, provider response stubbed, no payment)

1. Signed-in free seeker on `/explore` clicks the bottom-left `Claim offer` pill → lands on `/plans?offer=early-bird`.
2. The offer callout (`BETA · Early bird pricing — terms`) and the elevated `Mid to Senior` card are present; the action reads **`Claim Mid to Senior`**.
3. Clicking it sends `POST /api/chargebee/banded/plan-checkout` with `{"planId":"mid_to_senior","billingCountry":"INTL","idempotencyKey":"<fresh UUID>"}` (the existing checkout contract and key; the test intercepted the POST and returned a synthetic `checkoutUrl` on `skipwait-test.chargebee.com`).
4. The browser follows that URL to the hosted page (`finalUrl: https://skipwait-test.chargebee.com/pages/v4/synthetic/offer`); capture `checkout/hosted-checkout-stub-1280.png`.

`client/src/components/plans/bandedSales.test.tsx` proves the same flow against the real client code: clicking the on-sale button posts the plan checkout with a fresh key and calls `openChargebeeCheckout(hostedPage)`; its plan-CTA selectors now accept both `Buy <Plan>` and the released `Claim <Plan>` label, as does `scripts/bandedTestCardQa.ts`'s live handshake.

## Automated checks on this head

- `shared/earlyBirdOffer.test.ts` (true value, example/source match), `goalClaimOfferButton.test.tsx`, `PlansV2.test.tsx`, `PlansV2Connected.test.tsx`, `pricingGoal.test.tsx`, `bandedSales.test.tsx`, `policyPages.test.tsx`, `scripts/bandedTestCardQa.test.ts`: **8 files, 187 tests pass**.
- `server/db.creditLedger.test.ts` + `server/paymentWalletConcurrency.test.ts`: **26 tests pass** (includes the red-first concurrent first-wallet test: before the fix both parallel `ensureTokenWallet` calls raced on `token_balances_user_role_unique` and one threw `ER_DUP_ENTRY`; now the loser reads the winner's row).
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `node scripts/queueJsonCanonical.mjs --check`: pass.
- `pnpm build`: pass.
- Local `e2e`: `mobile-app-shell-release.e2e.ts` **7/7 pass** and `reasons-coach.e2e.ts` **5/5 pass** after the wallet race fix and the fixture's `{ onSale: false }` answer for the released offer read; `banded-checkout.e2e.ts` + `plans.e2e.ts`: 7 passed, 1 local isolated legacy-bundle Vite build error unrelated to this change (CI e2e is the confirming run). The first CI run failed exactly here: `mobile-app-shell-release` hit `500 GET /api/credits/summary?role=job_seeker` on a brand-new dev seeker's first page (two parallel summary readers), and `reasons-coach` counted `GET /api/chargebee/banded/offer` as unmocked; both are fixed on this head.

## Follows after landing (not claimed here)

- Exact-head required CI and merge.
- Canonical deployment verification: `/` and `/explore` show the `Claim offer` pill for a signed-out visitor/free seeker; `/queue` and `/referrer-home` do not; `/plans?offer=early-bird` shows the early-bird presentation and `Claim Mid to Senior`.
- Live checkout handshake on the canonical origin with the real Chargebee hosted page without paying (`Banded TEST-card QA` workflow `handshake` mode, updated to accept `Claim <Plan>`), and the 24 h Sentry watch as monitoring after activation (D-497).

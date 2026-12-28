# ADMIN-revenue-legacy-site: the admin revenue panel's legacy credit-pack totals count TEST-site pack payments in live revenue

| Field | Value |
|---|---|
| Task / tier | `ADMIN-revenue-legacy-site` / Tier 2 |
| Lane / branch | `admin-revenue-legacy-site` / `agent/queue/admin-revenue-legacy-site` |
| Depends on | none |
| Tracked issue | none open (D-1550; measured on main `5c5611b52`, 28 Dec 2026) |
| Checked | main `5c5611b52`, D-393 (4), D-604, D-1307, D-641, D-018, D-153 |

**Human:** The admin flow-health "Plan and credit-pack payments" panel shows the live banded sale beside legacy credit-pack payments, and its banded block excludes TEST-site purchases (D-393 (4)). Its legacy "Legacy credit-pack payments" settled and refunded totals sum every `paymentFulfillments` row with no billing-site filter, so a legacy pack credited on the TEST site is added to the live settled revenue in the same panel.

## Why

- `getRevenueSummary` (`server/db.ts:7279-7296`) reads the legacy credited and refunded totals with only a status predicate:
  - credited: `.where(eq(paymentFulfillments.status, "credited"))` (`:7282`);
  - refunded: `.where(eq(paymentFulfillments.status, "refunded"))` (`:7283`).
- The banded block in the same function filters `and(eq(bandedCheckoutIntents.status, "fulfilled"), eq(bandedCheckoutIntents.site, resolveBillingEnvironment()))` (`:7289`), under the comment "D-393 (4): only intents on this process's billing site count as real revenue; a TEST-site purchase (the reviewer demo account's) never reaches the live totals." (`:7287-7288`). `server/adminRevenueBanded.test.ts:96-107` pins that a fulfilled TEST-site banded intent is excluded in live mode and counted when `BILLING_ENV=test`.
- `paymentFulfillments.billingSite` (`drizzle/schema.ts:2269`) is stamped when the checkout starts: `server/chargebeeRoutes.ts:142` passes `started.billingSite` for the kit pack and `:181` passes `runtime?.environment ?? resolveBillingEnvironment()` for the legacy pack, both written by `createChargebeePaymentIntent` (`server/db.ts:6954`).
- The daily money check already treats the stamp as authoritative: `listReceiptsPaidSince` skips a pack row stamped with the other site and reports it as `provider_recon_site_mismatch` (`server/dailyMoneyCheck.ts:641-649,677-680`; D-1307).
- The revenue panel is the D-018 instrument beside the banded block (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, "Plan and credit-pack payments": "Legacy credit-pack payments" settled totals and a legacy-only refund line). One block applies the site rule and the other does not.

**Measured, 28 Dec 2026, main `5c5611b52`, temporary vitest probe (`createInMemoryDrizzle`, same setup as `server/adminRevenueBanded.test.ts`, 1/1, deleted):** `BILLING_ENV=live`, two credited `paymentFulfillments` rows — id 11 `billingSite: "live"` 39600 INR and id 14 `billingSite: "test"` 9900 INR → `getRevenueSummary()`:

- `totalsByCurrency`: `[{"currency":"INR","totalAmount":49500,"count":2}]`
- `byProvider`: `[{"provider":"chargebee","currency":"INR","totalAmount":49500,"count":2}]`

The test-stamped row is added to the live legacy totals.

**Existing tests seed legacy rows without a stamp.** `server/adminRevenueBanded.test.ts:27-33,48-52` builds `fulfillment()` rows with no `billingSite`; the test at `:66-94` pins "legacy credit-pack totals and refunds keep their exact existing meaning". An unstamped row must keep counting in either environment.

**Not covered** (checked 28 Dec 2026, main `5c5611b52`; `docs/plans/rows/` through 1700 and every open pull request's files): no row, packet, decision or open pull request names the legacy revenue site filter. `ADMIN-revenue-banded` (D-604) added the banded block and site filter; `MONEY-check-billing-site-stamp` (D-1307) stamped pack rows and scoped the money check; `QA-demo-test-billing-parts` (D-641) scoped banded revenue and `loadSubscriberWallets`; open PRs #6316, #6311, #6305, #6304, #6281 and #6287 cover other funnel and money-check items.

## What to build (`owns`)

`server/db.ts`, `server/adminRevenueBanded.test.ts`, this packet and its row file.

- **`server/db.ts` `getRevenueSummary` (`:7279-7296`)** — add site scope to both legacy queries:
  - credited rows: `status = "credited"` AND `(billingSite IS NULL OR billingSite = resolveBillingEnvironment())`;
  - refunded rows: `status = "refunded"` AND the same site predicate.
  Use the existing `and`, `eq`, `isNull`, `or` helpers from `drizzle-orm` already imported in the file. Keep `byProvider`, `totalsByCurrency`, `refundedTotalByCurrency`, `banded`, `recordedAt`, their shapes and their order unchanged. An unstamped row (older data) keeps counting in either environment; a row stamped with the other site is excluded.
- **Red-first tests in `server/adminRevenueBanded.test.ts`** (using the existing in-memory `store` and `BILLING_ENV` stubbing):
  - live mode (`BILLING_ENV=live`) with a live-stamped credited row and a test-stamped credited row → `byProvider` and `totalsByCurrency` count only the live row (fails before: both counted), and the existing unstamped-row expectations stay green;
  - `BILLING_ENV=test` with the same rows → only the test-stamped credited row is counted and the live-stamped one is excluded;
  - a test-stamped refunded row is excluded from `refundedTotalByCurrency` in live mode and counted when `BILLING_ENV=test`; an unstamped refunded row keeps counting in both;
  - keep the existing tests green (unstamped legacy rows, banded site exclusion, aggregate-only keys, admin route gate).

## 10/10 precheck (D-437)

- **Truth (D-153):** the live legacy "settled" totals and refund totals contain no row explicitly stamped with the other billing site; unstamped legacy rows keep counting as today; the banded and legacy blocks now apply one site rule.
- **Any admin and any environment:** works for `BILLING_ENV=live`, `BILLING_ENV=test` and the default; the admin-gated `/api/admin/revenue` response shape is unchanged.
- **No new cost or risk:** one predicate on two existing aggregate queries; no schema, migration, route, switch, environment key or dependency.
- **Failure stays honest:** a database-less server keeps the empty summary; nothing is estimated or filled in.

## Acceptance

- Red-first tests fail before (the test-stamped row is counted in live mode) and pass after; `server/adminRevenueBanded.test.ts` and all existing revenue/refund suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- No schema, migration, route, API shape, panel copy, switch, environment key, dependency, price, money-movement, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `5c5611b52`: `server/db.ts:7279-7296` (`getRevenueSummary`, credited/refunded queries, banded site filter and comment), `:6954` (`createChargebeePaymentIntent` writes `billingSite`); `drizzle/schema.ts:2269` (`paymentFulfillments.billingSite`); `server/chargebeeRoutes.ts:142,181` (stamp values); `server/dailyMoneyCheck.ts:641-649,677-680` (D-1307 pack stamp handling); `server/adminRevenueBanded.test.ts:27-33,48-52,66-94,96-107`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx` ("Plan and credit-pack payments").
- Decisions and packets: D-393 (4) rows; `ADMIN-revenue-banded` (D-604, `docs/plans/ADMIN-revenue-banded.md`); `MONEY-check-billing-site-stamp` (D-1307, `docs/plans/MONEY-check-billing-site-stamp.md`); `QA-demo-test-billing-parts` (D-641, `docs/plans/QA-demo-test-billing-parts.md`); D-018, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-revenue-legacy-site: done — a41ddc8ff — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · b79c — 2026-12-28 — branch agent/queue/admin-revenue-legacy-site: `getRevenueSummary` now scopes the legacy credited and refunded totals with `(billingSite IS NULL OR billingSite = resolveBillingEnvironment())` beside the banded block's site filter; red-first `server/adminRevenueBanded.test.ts` 2 failed (test-stamped row counted: INR 49500 / count 2) then 7/7; revenue/refund/admin-flow-health suites 11 files / 176 tests; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 34,465 passed / 70 skipped with 7 unrelated failures (3 known macOS script flakes branchHygiene/syncClone/syncTidy; 4 parallel server flakes adminOtpSends/pushNotificationRoutes/seekerAgentDeveloperApps/seekerAgentPreferences that pass 68/68 isolated); live admin readback needs an admin session.

# MONEY-check-billing-site-stamp: pack checkout rows do not record which Chargebee site created them, so "site isolation is unverified"

| Field | Value |
|---|---|
| Task / tier | `MONEY-check-billing-site-stamp` / Tier 2 |
| Lane / branch | `money-check-billing-site-stamp` / `agent/queue/money-check-billing-site-stamp` |
| Packet | `docs/plans/MONEY-check-billing-site-stamp.md` |
| Tracked issue | [#5840](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5840) |
| Depends on | none |
| Checked | main `f65fbc957`, D-065 |

**Human:** The owner's daily money check cannot say whether an older pending pack payment was created on the live site or the test site, so a reconciliation question has to go to the Chargebee dashboard instead of being answerable from our own data. The check already admits it: "Pack records have no billing-site stamp; site isolation is unverified".

## Why

Issue #5840 (27 Dec 2026 01:34Z): a pack (credit) checkout row in `paymentFulfillments` records `provider`, a hosted-page id, an amount and a currency, but nothing that says whether the page was created on the live Chargebee site or the test site. On 27 Dec the question whether any of the 1,267 aged-out checkout pages (older than seven days, provider status unverified) had actually been paid could only be answered by reading the live site's books in the Chargebee dashboard; from our own data it was unknowable because a row cannot say which site it belongs to.

Code facts on main `f65fbc957`:

- **`paymentFulfillments` has no site column** (`drizzle/schema.ts:2257-2273`): `provider`, `providerEventId`, `providerInvoiceId`, `providerHostedPageId`, `checkoutIntentId`, `userId`, `role`, `tokenCount`, `amount`, `currency`, `status`, `reconciliationReason`, `lastCheckedAt`, `creditedAt`, `createdAt`.
- **Banded rows do carry theirs.** `bandedCheckoutIntents.site: mysqlEnum("site", ["test", "live"]).notNull()` (`drizzle/schema.ts:2941-2943`); demo TEST-site money is marked only through the `demo-test:` ledger reference prefix (`server/demoTestBilling.ts:49-58`). `BILLING_ENV` is `"live"` (`wrangler.jsonc:96`), the TEST site is `CHARGEBEE_SITE: skipwait-test` (`wrangler.jsonc:105`), demo TEST billing is on (`DEMO_TEST_BILLING_ENABLED: "true"`, `wrangler.jsonc:120`; `resolveBillingRuntimeForAccount`, `server/demoTestBilling.ts:41-48`). `resolveChargebeeRuntime` returns `{ environment: "test" | "live", site, apiKey }` (`server/chargebeeEnvironment.ts:45-56`).
- **Pack creation drops the environment.** `server/chargebeeRoutes.ts:142` (kit pack path through `startKitPackCheckout`) and `:181` (legacy per-credit path) call `deps.createPaymentIntent(...)` with no site; `createChargebeePaymentIntent` (`server/db.ts:6901-6906`) inserts the row without one. The legacy branch resolves `runtime` at `:169` only for the provider call; the kit path resolves credentials inside `credentialsFor` (`server/kitCheckout.ts:47-55`).
- **The daily money check states the gap.** `server/dailyMoneyCheck.ts:1299` coverage line: "Banded records carry the checkout site. Pack records have no billing-site stamp; site isolation is unverified" (pinned at `server/dailyMoneyCheck.test.ts:1283`; comment at `server/dailyMoneyCheck.ts:576`).
- **Pending reconciliation asks only the configured site.** `server/chargebeePendingReconcile.ts:76-79` `retrieveFromConfiguredSite` calls `resolveChargebeeRuntime(undefined)` — the process runtime — for every pending row. A pending row created on the other site cannot be verified or told apart. `server/abandonedCheckouts.ts:7-13,24` closes rows pending past seven days as `abandoned_checkout_expired` with no site knowledge, and the row stays pending so a late webhook can still credit it.

## What to build (`owns`)

- **`drizzle/schema.ts` + `drizzle/deploy/0192_payment_fulfillment_billing_site.sql`:** add a nullable `billingSite` (`test` / `live`) column to `paymentFulfillments`. Additive only; no default and no rewrite of existing rows. Rollback: see "Rollback" below; dropping the additive column loses only the stamps written since it shipped, and unknown rows stay unknown.
- **`server/db.ts` `createChargebeePaymentIntent`:** accept the site and store it on the new row.
- **`server/chargebeeRoutes.ts` + `server/kitCheckout.ts`:** pass the `environment` of the Chargebee runtime that created the hosted page into `createPaymentIntent` on both pack-checkout branches. It must be the runtime bound to that checkout (the kit path returns or exposes it instead of resolving a second runtime independently).
- **`server/dailyMoneyCheck.ts`:** report the site stamp honestly in the coverage line — stamped `test` and `live` counts and the count of unstamped (unknown) rows; compare a known row against the matching site; keep the "site isolation is unverified" wording for unknown rows instead of a false claim. Do not infer a site from amount, account or date.
- **`server/chargebeePendingReconcile.ts`:** retrieve a pending row's hosted page from that row's own stamped site when the stamp is known; leave an unknown-stamp row unverifiable (the existing path) rather than querying the wrong site.
- **Backfill:** only where evidence exists; where a row predates the field and nothing names its site, leave it NULL and report it unknown.
- **Tests, red first:** migration/schema contract; `createChargebeePaymentIntent` stores the runtime environment; both pack-checkout route branches pass the runtime's environment; the coverage line counts stamped and unknown rows with the honest wording; pending reconciliation uses the stamped site; backfill never invents a site. Suggested new focused file `server/paymentBillingSite.test.ts` plus the existing `server/dailyMoneyCheck.test.ts`, `server/chargebeePendingReconcile.test.ts`, `server/chargebeeRoutes.test.ts`.
- **This packet:** Status line and evidence.
- **`docs/plans/assignments.json`:** row state only.

## Acceptance

- A new pack checkout row records which billing site created its hosted page (the runtime's `environment`), on both the kit-pack and legacy per-credit paths.
- Existing rows with no evidence of their site stay NULL; the daily money check coverage line reports stamped vs unknown pack rows and never claims site isolation is verified while unknown rows exist.
- Pending reconciliation asks the row's own site when known and never queries a different site for a row; unknown rows stay explicitly unverifiable.
- Focused suites plus the migration lint and deploy-trigger checks pass, with the full gate on the branch merged with latest main.

## Out of scope

No change to prices, money rules, refunds, checkout behaviour, login, identity, privacy, legal text, switches or dependencies; no new environment name; no inference of an old row's site from its amount, account or date. No reporting of real money figures in docs.

## Sources

- Issue [#5840](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5840), read 27 Dec 2026.
- Code on main `f65fbc957`: `drizzle/schema.ts:2257-2273,2941-2943`; `server/chargebeeEnvironment.ts:45-56`; `server/demoTestBilling.ts:41-58`; `server/chargebeeRoutes.ts:142,169,181`; `server/kitCheckout.ts:47-55`; `server/db.ts:6901-6906`; `server/dailyMoneyCheck.ts:576,1299`; `server/dailyMoneyCheck.test.ts:1283`; `server/chargebeePendingReconcile.ts:76-79`; `server/abandonedCheckouts.ts:7-13,24`; `wrangler.jsonc:96,105,120`.
- D-065, D-018, D-054, D-516, D-1255, D-085.

## Rollback

The column is additive and nullable. The rollback is a plain `ALTER TABLE paymentFulfillments DROP COLUMN billingSite` (or a revert pull request of the additive migration) — no data outside the stamp is touched and every existing row keeps its amount, status and identity. Code reads the column only through the additive query changes, so reverting the code first and the column after is safe in either order.

## Status

- MONEY-check-billing-site-stamp: in progress — take over by DeepSeek V4.1 Flash 1214 · fdaf (from DeepSeek V4.1 Flash · d253, claim only) — 2026-12-27 — branch agent/queue/money-check-billing-site-stamp.
- Evidence — MONEY-check-billing-site-stamp — DeepSeek V4.1 Flash 1214 · fdaf — 2026-12-27: branch agent/queue/money-check-billing-site-stamp, merged origin/main; red first 19 failing across 6 suites; focused vitest 6 files / 194 passed; check 0 · token audit OK · migration lint OK · deploy triggers OK · build 0 · full vitest 33,566 passed / 70 skipped, remaining 6 = 4 known macOS/decisionIdAssign env tests + 2 agent-scan load flakes (144 pass alone). Live readback pending release.

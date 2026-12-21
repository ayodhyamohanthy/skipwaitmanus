# MONEY-check-unmatched-refund-scan: the daily money check misreads matched refunds as unmatched and stops seeing new ones after 500 rows

| Field | Value |
|---|---|
| Task / tier | `MONEY-check-unmatched-refund-scan` / Tier 2 |
| Lane / branch | `money-check-unmatched-refund-scan` / `agent/queue/money-check-unmatched-refund-scan` |
| Depends on | none |
| Tracked issue | none (measured on main `307cb63f2`, 20 Dec 2026; D-065, D-212) |
| Checked | main `307cb63f2`, D-803 |

## Why

The daily money check (D-065) reports "unmatched refund" findings from `billing.refund_needs_review` rows whose metadata has no `paymentId` (`server/dailyMoneyCheck.ts:182-198`). Two defects make that finding wrong in both directions:

1. **Matched refunds are reported as unmatched.** The invoice-level row written by the Chargebee webhook carries `metadata.paymentId` (`server/chargebeeRoutes.ts:666`: `{ eventId, reason, paymentId: settled.paymentId ?? null }`, `resourceType: "chargebee_invoice"`). But the matched-refund paths write the same action with `resourceType: "payment_fulfillment"`, `resourceId: String(paymentId)` and metadata **without** a `paymentId` field: `park()` in `applyChargebeePaymentRefund` (`server/db.ts:6979`: `{ reason, eventId, invoiceId, refundAmount, refundCurrency, amount, currency, tokenCount }`) and `recordRefundTx` (`server/paymentRefundEvents.ts:116-117`: `{ reason, eventId, refundAmount, refundCurrency, invoiceId, ...details, amount, currency, tokenCount }`). `listUnmatchedRefunds` reads only `metadata.paymentId` and treats `undefined` as unmatched, so every matched refund parked for review by those two paths is reported as an "unmatched refund" finding beside its own "parked payment" finding.
2. **New unmatched refunds stop being seen after 500 rows.** The query reads only the oldest 500 `billing.refund_needs_review` rows (`orderBy(asc(id)).limit(500)`), so once the table holds more than 500 such rows, an unmatched refund written later (the one place it surfaces — the comment at `:184-186` says it never reaches Admin > Payments requiring review) is never reported.

The existing test mocks `listUnmatchedRefunds` (`server/dailyMoneyCheck.test.ts:146-158`), so neither the query nor the classification is exercised.

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`**:
  - select `resourceType` beside `id`, `resourceId`, `metadata`, `createdAt` in `listUnmatchedRefunds`; treat a row as unmatched only when it is not a payment-level row (`resourceType !== "payment_fulfillment"`) and its metadata has no positive `paymentId` (the invoice-level unmatched marker `resourceType: "chargebee_invoice"`, `paymentId: null` from `server/chargebeeRoutes.ts:666`); a `payment_fulfillment` row names its payment in `resourceId` and is already reported as a parked payment, so it is never an unmatched refund;
  - page through all `billing.refund_needs_review` rows by id (the same bounded loop `listCreditedPayments` uses at `:1046-1059`) instead of reading only the oldest 500, collecting unmatched rows up to `limit`; keep the finding text (`unmatched refund: log #<id> (<resourceId>, <createdAt>)`) and every other check unchanged;
  - export `listUnmatchedRefunds` (or keep it reachable through `defaultMoneyCheckDeps`) so the real query is testable.
- **`server/dailyMoneyCheck.test.ts`** (red first, using `createInMemoryDrizzle` like `server/dailyMoneyCheck.webhookAuth.test.ts`): a matched refund row (`resourceType: "payment_fulfillment"`, metadata without `paymentId`) is not reported as unmatched; an invoice-level unmatched row (`resourceType: "chargebee_invoice"`, metadata `{ paymentId: null }`) is reported; an invoice-level matched row (`paymentId: 7`) is not reported; an unmatched row after 500 matched rows is still reported; keep every existing fixture and expectation unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/dailyMoneyCheck.ts` and `server/dailyMoneyCheck.test.ts` with the open `MONEY-check-housekeeping` and `GROUP-recovery` rows; whoever lands second merges current `main` and keeps both changes. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Owner reading the daily money check:** every unmatched refund is listed once, and a matched refund parked for review appears only as its parked-payment finding, never as a false "unmatched refund".
- **Truth:** the unmatched marker is the invoice-level row with no payment id; a payment-level row names its payment row in `resourceId`; no finding is invented or dropped.
- **No silent miss:** the scan pages through every `billing.refund_needs_review` row, so a new unmatched refund after 500 rows is still reported.
- **Read-only:** the check still writes nothing but its own run record and alert activity row; no money moves.
- **Reversible:** one query and one predicate change with no schema or data change.

## Acceptance

- Red-first `server/dailyMoneyCheck.test.ts` (in-memory drizzle) proving the four cases above; `server/dailyMoneyCheck.*.test.ts` and `server/dailyMoneyCheck.test.ts` pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

## Sources

- Main `307cb63f2`: `server/dailyMoneyCheck.ts:182-198` (`listUnmatchedRefunds`, `orderBy(asc(id)).limit(500)`, `paymentId === null || paymentId === undefined`), `:1046-1059` (`listCreditedPayments` paging loop), `:1066-1067` (finding text); `server/chargebeeRoutes.ts:666` (`resourceType: "chargebee_invoice"`, `metadata.paymentId: settled.paymentId ?? null`); `server/db.ts:6979` (`resourceType: "payment_fulfillment"`, metadata without `paymentId`); `server/paymentRefundEvents.ts:116-117` (`resourceType: "payment_fulfillment"`, metadata without `paymentId`); `server/dailyMoneyCheck.test.ts:146-158` (mocked `listUnmatchedRefunds`); `server/dailyMoneyCheck.webhookAuth.test.ts` (in-memory drizzle pattern).
- D-065, D-212, D-393 (4), D-019, D-153, D-437, D-434, D-200, D-085.

## Status

- MONEY-check-unmatched-refund-scan: done — c39134b01 — new-provider-18/deepseekv4.1-flash-1214 · a081 — 2026-12-20 — branch agent/queue/money-check-unmatched-refund-scan. `server/dailyMoneyCheck.ts` `listUnmatchedRefunds` now selects `resourceType`, treats a row as unmatched only when it is not a `payment_fulfillment` row and its metadata has no positive `paymentId`, and pages through every `billing.refund_needs_review` row by id (batches of `MONEY_CHECK_BATCH`) instead of the oldest 500; the finding text and every other check are unchanged. Red-first `server/dailyMoneyCheck.test.ts` over `createInMemoryDrizzle` (2 new tests: a matched parked refund is not reported, an invoice-level unmatched row is reported, an invoice-level matched row is not reported, an unmatched row after 500 matched rows is still reported; 102 pass) and the other dailyMoneyCheck suites (21 pass); `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 26,165 passed / 70 skipped with 5 unrelated flakes (3 pre-existing macOS script tests failing on main too, 2 parallel-load server tests passing alone). Live readback pending the merge and deploy.

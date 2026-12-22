# MONEY-check-banded-group-scan: the daily money check's banded and group-plan scans stop at a fixed first page, so a duplicate grant or balance mismatch beyond it is never reported

| Field | Value |
|---|---|
| Task / tier | `MONEY-check-banded-group-scan` / Tier 2 |
| Lane / branch | `money-check-banded-group-scan` / `agent/queue/money-check-banded-group-scan` |
| Depends on | none |
| Tracked issue | none (measured on main `0d3961778`, 22 Dec 2026; D-065, D-212) |
| Checked | main `0d3961778`, D-1083 |

## Why

The daily money check (D-065) is the owner's only automated money-safety net. Its banded and group-plan checks read only a fixed first page of rows with no pagination, so a duplicate grant or a balance mismatch beyond those rows is never reported:

1. **Banded duplicate invoice grants** (`server/dailyMoneyCheck.ts:780-787`): the purchases query (`referenceType = "chargebee_invoice"`, `kind = "purchase"`) has no `orderBy` and `.limit(limit * 2)` — `limit` is `FINDINGS_PREVIEW_LIMIT = 50` (`:51`), so only 100 rows are read, in arbitrary order. A duplicate purchase row beyond them is never seen.
2. **Banded duplicate term grants** (`:801-809`): the terms query (`referenceType = "subscription_term"`, `kind = "plan_grant"`) has no `orderBy` and `.limit(limit * 2)` — 100 rows.
3. **Banded per-level balances** (`:823`): `bandedReferralBalances` is read with `.limit(MONEY_CHECK_BATCH)` — 200 rows, no `orderBy`, no pagination. A user's balance beyond the first 200 is never reconciled.
4. **Group-plan orders** (`:893-894`): `groupPlanOrders` is read `.orderBy(asc(updatedAt), asc(id)).limit(MONEY_CHECK_BATCH * 2)` — 400 rows. With more than 400 orders the newest orders (highest `updatedAt`) are the ones never checked.
5. **Group-plan grant receipts** (`:942-943`): `groupPlanGrantReceipts` is read `.orderBy(asc(id)).limit(MONEY_CHECK_BATCH * 2)` — 400 rows; receipts beyond the first 400 are never checked.
6. **Referred-deadline asks** (`:449-476`): `listReferredPastDeadline` reads approved asks with `.limit(MONEY_CHECK_BATCH)` — 200 rows, no `orderBy`, no pagination.

This is the same class as D-803 (`MONEY-check-unmatched-refund-scan`, rated 8/10), which fixed `listUnmatchedRefunds` to page through every `billing.refund_needs_review` row by id (`server/dailyMoneyCheck.ts:182-211`). The banded sale is live (`BANDED_SALES_ENABLED=true`, `wrangler.jsonc`), and every sale writes purchase/term ledger rows and a `bandedReferralBalances` row, so these scans grow past their caps.

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`**:
  - page each of the six scans through every row by id, the `listUnmatchedRefunds` pattern (`gt(id, afterId)`, `orderBy(asc(id))`, `limit(MONEY_CHECK_BATCH)`, stop on a short batch), collecting findings up to `limit`; keep each finding's text and every other check unchanged;
  - for the banded purchases and terms duplicate checks, count per key across all pages (a duplicate may sit on a later page);
  - for the group-plan orders and receipts checks, keep the per-order/per-receipt logic unchanged and page by id (orders by id, receipts by id);
  - keep the existing exports (`listBandedMoneyCheckFindings`, `listGroupPlanMoneyCheckFindings`, `listReferredPastDeadline`) so the real queries stay testable.
- **`server/dailyMoneyCheck.banded.test.ts`**, **`server/dailyMoneyCheck.group.test.ts`** (red first, in-memory drizzle like `server/dailyMoneyCheck.test.ts:1436-1475`): a duplicate invoice grant, a duplicate term grant and a balance mismatch past the first page are reported; a group-plan order mismatch and a receipt mismatch past the first page are reported; a referred-deadline ask past the first page is reported; keep every existing fixture and expectation unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/dailyMoneyCheck.ts` with the open `GROUP-recovery` row; whoever lands second merges current `main` and keeps both changes. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Owner reading the daily money check:** every banded and group-plan row is checked, not only the first page; a duplicate grant or balance mismatch is reported wherever it sits.
- **Truth:** each finding's text is unchanged; the scan reads every row; no finding is invented or dropped.
- **No silent miss:** the scans page through every row by id, so a row written after the cap is still reported.
- **Read-only:** the check still writes nothing but its own run record and alert activity row; no money moves.
- **Reversible:** query changes only, no schema or data change.

## Acceptance

- Red-first `server/dailyMoneyCheck.banded.test.ts`, `server/dailyMoneyCheck.group.test.ts` and `server/dailyMoneyCheck.test.ts` (in-memory drizzle) proving the cases above; `server/dailyMoneyCheck.*.test.ts` pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

## Sources

- Main `0d3961778`: `server/dailyMoneyCheck.ts:51` (`FINDINGS_PREVIEW_LIMIT = 50`), `:182-211` (`listUnmatchedRefunds` paging loop), `:449-476` (`listReferredPastDeadline`), `:736-887` (`listBandedMoneyCheckFindings`: purchases `:780-787`, terms `:801-809`, balances `:823`), `:889-999` (`listGroupPlanMoneyCheckFindings`: orders `:893-894`, receipts `:942-943`); `server/dailyMoneyCheck.banded.test.ts`; `server/dailyMoneyCheck.group.test.ts`; `server/dailyMoneyCheck.test.ts:1436-1475` (in-memory drizzle pattern); `wrangler.jsonc` (`BANDED_SALES_ENABLED=true`).
- D-065, D-212, D-803, D-019, D-153, D-437, D-434, D-200, D-085.

## Status

- MONEY-check-banded-group-scan: todo — registered by CEO review (D-1083), 22 Dec 2026.

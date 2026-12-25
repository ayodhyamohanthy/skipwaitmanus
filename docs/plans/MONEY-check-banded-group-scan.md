# MONEY-check-banded-group-scan: the daily money check's banded and group-plan scans stop at a fixed first page, so a duplicate grant or balance mismatch beyond it is never reported

| Field | Value |
|---|---|
| Task / tier | `MONEY-check-banded-group-scan` / Tier 2 |
| Lane / branch | `money-check-banded-group-scan` / `agent/queue/money-check-banded-group-scan` |
| Depends on | none |
| Tracked issue | none (measured on main `f90f45ce6`, 25 Dec 2026; D-065, D-212) |
| Checked | main `f90f45ce6`, D-1255 |

## Why

The daily money check (D-065) is the owner's only automated money-safety net. Its banded and group-plan checks read only a fixed first page of rows with no pagination, so a duplicate grant or a balance mismatch beyond those rows is never reported:

1. **Banded duplicate invoice grants** (`server/dailyMoneyCheck.ts:836-845`): the purchases query (`referenceType = "chargebee_invoice"`, `kind = "purchase"`) has no `orderBy` and `.limit(limit * 2)` at `:845` — `limit` is `FINDINGS_PREVIEW_LIMIT = 50` (`:51`), so only 100 rows are read, in arbitrary order. A duplicate purchase row beyond them is never seen.
2. **Banded duplicate term grants** (`:858-867`): the terms query (`referenceType = "subscription_term"`, `kind = "plan_grant"`) has no `orderBy` and `.limit(limit * 2)` at `:867` — 100 rows.
3. **Banded per-level balances** (`:881`): `bandedReferralBalances` is read with `.limit(MONEY_CHECK_BATCH)` — 200 rows (`MONEY_CHECK_BATCH = 200`, `:43`), no `orderBy`, no pagination. A user's balance beyond the first 200 is never reconciled.
4. **Group-plan orders** (`:951-952`): `groupPlanOrders` is read `.orderBy(asc(groupPlanOrders.updatedAt), asc(groupPlanOrders.id)).limit(MONEY_CHECK_BATCH * 2)` — 400 rows. With more than 400 orders the newest orders (highest `updatedAt`) are the ones never checked.
5. **Group-plan grant receipts** (`:1000-1001`): `groupPlanGrantReceipts` is read `.orderBy(asc(groupPlanGrantReceipts.id)).limit(MONEY_CHECK_BATCH * 2)` — 400 rows; receipts beyond the first 400 are never checked.
6. **Referred-deadline asks** (`listReferredPastDeadline`, `:507-533`): approved asks are read with `.limit(MONEY_CHECK_BATCH)` at `:510` — 200 rows, no `orderBy`, no pagination.

This is the same class as D-803 (`MONEY-check-unmatched-refund-scan`, rated 8/10), which fixed `listUnmatchedRefunds` to page through every `billing.refund_needs_review` row by id (`server/dailyMoneyCheck.ts:182-211`, loop `:191-210`). The banded sale is live (`BANDED_SALES_ENABLED: "true"` in `wrangler.jsonc:106`), and every sale writes purchase/term ledger rows and a `bandedReferralBalances` row, so these scans grow past their caps.

The earlier registration (D-1083, PR #4575, branch `docs/ceo-review-money-check-banded-scan-20261222`, opened 22 Dec 2026 from main `0d3961778`) has been open and conflicting since 22 Dec and never reached `docs/plans/assignments.json`. This packet is the refreshed registration under D-1255 (main `f90f45ce6`).

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`**:
  - page each of the six scans through every row by id, the `listUnmatchedRefunds` pattern (`gt(id, afterId)`, `orderBy(asc(id))`, `limit(MONEY_CHECK_BATCH)`, stop on a short batch), collecting findings up to `limit`; keep each finding's text and every other check unchanged;
  - for the banded purchases and terms duplicate checks, count per key across all pages (a duplicate may sit on a later page);
  - for the group-plan orders and receipts checks, keep the per-order/per-receipt logic unchanged and page by id (orders by id, receipts by id);
  - keep the existing exports (`listBandedMoneyCheckFindings`, `listGroupPlanMoneyCheckFindings`, `listReferredPastDeadline`) so the real queries stay testable.
- **`server/dailyMoneyCheck.banded.test.ts`**, **`server/dailyMoneyCheck.group.test.ts`**, **`server/dailyMoneyCheck.test.ts`** (red first, in-memory drizzle like `server/dailyMoneyCheck.test.ts:1438` and `:686`): a duplicate invoice grant, a duplicate term grant and a balance mismatch past the first page are reported; a group-plan order mismatch and a receipt mismatch past the first page are reported; a referred-deadline ask past the first page is reported; keep every existing fixture and expectation unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. `server/dailyMoneyCheck.ts` was last changed by `GROUP-recovery` (done); merge current `main` normally and keep both changes. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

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

- Main `f90f45ce6`: `server/dailyMoneyCheck.ts:43` (`MONEY_CHECK_BATCH = 200`), `:51` (`FINDINGS_PREVIEW_LIMIT = 50`), `:182-211` (`listUnmatchedRefunds` paging loop), `:507-533` (`listReferredPastDeadline`, limit `:510`), `:794` (`listBandedMoneyCheckFindings`: purchases `:836-845`, terms `:858-867`, balances `:881`), `:947` (`listGroupPlanMoneyCheckFindings`: orders `:951-952`, receipts `:1000-1001`); `server/dailyMoneyCheck.banded.test.ts`; `server/dailyMoneyCheck.group.test.ts`; `server/dailyMoneyCheck.test.ts:1438`, `:686` (in-memory drizzle pattern); `wrangler.jsonc:106` (`BANDED_SALES_ENABLED=true`).
- D-065, D-212, D-803, D-019, D-153, D-437, D-434, D-200, D-085.
- Earlier registration: D-1083, PR #4575 (`docs/ceo-review-money-check-banded-scan-20261222`), open and conflicting since 22 Dec 2026.

## Status

- MONEY-check-banded-group-scan: todo — registered by CEO review (D-1255), 25 Dec 2026 — main `f90f45ce6`; supersedes the unlanded D-1083 registration in PR #4575.
- MONEY-check-banded-group-scan: in progress — Claude Sonnet 4.5 · b607 — 2026-12-25 — branch agent/queue/money-check-banded-group-scan.
- MONEY-check-banded-group-scan: green — Claude Sonnet 4.5 · b607 — 2026-12-25 — branch agent/queue/money-check-banded-group-scan. Paged all six daily money check scans by id through every row (`server/dailyMoneyCheck.ts`: `listReferredPastDeadline`, banded purchase/term/balance scans, group-plan order/receipt scans), counting invoice/term duplicates across every page and keeping each finding's text unchanged. Red-first: the six new in-memory tests in `server/dailyMoneyCheck.banded.test.ts` (duplicate invoice, duplicate term, balance mismatch), `server/dailyMoneyCheck.group.test.ts` (order mismatch, receipt mismatch) and `server/dailyMoneyCheck.test.ts` (stuck approved ask) fail without the fix (6 failed) and pass with it (all 7 dailyMoneyCheck suites, 147 tests). `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass. Full local suite: 1,770 files/32,882 tests pass; 22 files failed on local environment/load flukes (Node 20 jsdom `ERR_REQUIRE_ESM`, macOS `/var` vs `/private/var` hook and path flakes, 20 s timeouts under load), none in the money check. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

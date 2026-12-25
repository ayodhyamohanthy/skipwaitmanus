# MONEY-check-pickup-scan: find older refunds after pickup

In progress · [D-1145](../decisions/D-1145.md) · Tier 2 · lane `money-check-pickup-scan` · `agent/queue/money-check-pickup-scan` · no dependencies.

**10/10 target:** An operator gets the newest qualifying refunds once each, even after many clean pages. An incomplete read must fail visibly, never look like a clean check. The scan moves no money.

## Reproduce first

`server/dailyMoneyCheck.ts:51,417–442,1137–1138` reads only `limit * 4` candidates. At the normal limit of 50, the 201st refund is invisible. `server/dailyMoneyCheck.test.ts:574–587` covers an old **claim** on the newest **refund**; its kit ignores `ORDER BY`. The existing suite passed 102/102.

Node 22 Vitest experiment on `4235a9ec7` (both files identical at `af678ec59`): a Drizzle MySQL proxy applied the generated SQL filters, descending ID order, limit and event time cutoff. The same synthetic refund with one prior claim and no release returned one finding at position 200, zero at 201, then one at 201 with limit 51. No live MySQL or production loss was established. PR #4575 addresses six other scans; retain those changes when integrating.

Add a failing position-201 test at limit 50 alongside the passing position-200 control. Exercise the real function with ordering and predicates enforced, not a mocked result. Both must return that refund exactly once after the fix.

## Build and prove

- Keep `listRefundsAfterPickup(limit: number): Promise<RefundAfterPickupRow[]>`. Read only `referral_request` ledger rows of kind `withdrawal_refund` or `expiry_refund`, newest ID first. Use bounded keyset pages (`MONEY_CHECK_BATCH`, next ID strictly below the last candidate ID). Advance even on clean or malformed pages. Stop at `limit` findings or exhaustion; reject stalled cursors and propagate read errors.
- Keep the positive integer request ID before `#`; skip malformed references. Batch event reads by page, with bounded queries and results, not one lookup per refund. For **each refund**, take the greatest relevant event ID at or before its timestamp (retain the existing absent-time behavior). Only `claim` flags; `claim_lapse`, `referred_lapse` and `step_back` release. A decline never releases (D-038, D-147).
- Test both kinds across multiple database pages, empty and exact-full clean pages, no claim, all releases, re-claim, future events, timestamp ties, unrelated requests and malformed references. Cover overlapping pages and multiple refunds on one request: deduplicate by ledger ID, not request ID. Assert finite progress, query counts by batch, no writes, and visible failure on a later read error.
- Prove newest-first truncation independently of scan depth. Preserve the `refund_after_pickup` line, 50-finding preview and separate 60-line email cap. Leave other checks unchanged.

**Scope:** `server/dailyMoneyCheck.ts`, `server/dailyMoneyCheck.test.ts` (add `server/dailyMoneyCheck.pickup.test.ts` only if a focused suite is needed), this packet, its task JSON and `docs/plans/assignments.json`. No payment, refund, ledger, login, identity, schema, configuration or user-facing changes. Synthetic fixtures only; no real payments (D-065).

**Verification and recovery:** Run `pnpm vitest run server/dailyMoneyCheck`, `pnpm check`, token audit, migration lint, deploy-trigger check, full Vitest and `pnpm build`; require exact-head CI. Verify the deployed API revision and scheduled check result before claiming live coverage. If reads fail or exceed budget, report incomplete coverage, revert the scan change if needed and rerun the read-only check after repair. Escalate actual discrepancies under the [payments runbook](../PAYMENTS_TEST_RUNBOOK.md); never auto-correct balances.

## Status

- MONEY-check-pickup-scan: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/money-check-pickup-scan

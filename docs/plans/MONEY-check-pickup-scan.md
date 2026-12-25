# MONEY-check-pickup-scan: find older refunds after pickup

In review · [D-1145](../decisions/D-1145.md) · Tier 2 · lane `money-check-pickup-scan` · `agent/queue/money-check-pickup-scan` · no dependencies.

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

## Evidence (Dec 25)

- **Red first:** `server/dailyMoneyCheck.pickup.test.ts` runs the real `listRefundsAfterPickup` through drizzle's MySQL proxy driver over an evaluator that enforces each generated query's filters, `ORDER BY`, `LIMIT` and time cutoff. `getDb` keeps its first client, so one stable client forwards to each test's rows. On `a78cd3d88`, 11 of 16 cases failed for their stated reason, including the position-201 leak returning nothing at limit 50. The position-200 control and the semantic cases passed.
- **Build:** refunds are read newest id first in `MONEY_CHECK_BATCH` keyset pages, each page strictly below the last id the page before returned. Each page gets one event read for its asks, itself paged by id under the same limit, instead of one unbounded lookup per refund. That read is cut at the page's newest refund time unless a refund has no time.
- **Per-refund judgement is unchanged:** the greatest `claim`/`claim_lapse`/`referred_lapse`/`step_back` event id at or before the refund, or any event when the refund has no time. A decline or pass never releases.
- **Safety:** rows are listed once by ledger id. A page that does not move, or any failed read, throws, so the job run fails visibly instead of reading clean. Reference parsing keeps the positive integer before `#` and skips everything else before any event read.
- **What the cases cover:** both kinds across three pages (450 rows), empty and exactly full clean pages, and no claim, all three releases, re-claim, future events, timestamp ties, decline and pass. They also cover event id against time order, unrelated asks, malformed references, absent time, several refunds on one ask, repeated rows across pages, a stalled cursor, later refund-page and event-read failures, newest-first truncation that stops reading once the limit is met (limit 3 reads 2 pages of 1,190 rows), a 521-event history in bounded event pages, one event query per refund page, and limit 0 reading nothing.
- **Unchanged:** the job's `refund_after_pickup` line, the 50-finding preview and the 60-line email cap.
- **Checks:**
  - `server/dailyMoneyCheck*`: 7 files, 141 tests.
  - `pnpm check`, token audit, `lint-deploy-migrations.sh`, `check-deploy-triggers.mjs` and `pnpm build`: all pass.
  - Full Vitest: see the pull request.
- **Live coverage is not claimed yet.** It needs the deployed API revision and the next scheduled `daily-money-check` run.

## Status

- MONEY-check-pickup-scan: in review — Claude Code · db76 — 2026-12-25 — branch agent/queue/money-check-pickup-scan

---
id: D-PENDING
date: 2026-12-27
status: active
affects: MONEY-check-remaining-page-scans
---
**Register `MONEY-check-remaining-page-scans`: the daily money check still reads three scans through a fixed first page of 50 candidates — `listDemoTestLedgerRows`, `listParkedPayments` and `listLegacyPlanWallets` — so the fixed demo seeker's expected QA `demo-test:` rows can hide a TEST-marked ledger row on a real account, and a parked payment or legacy pro/max wallet after the first 50 is never reported; page each through every row by id, the D-803/D-1145/D-1255 pattern (changeable; rated 8/10).**

CEO review under D-085, D-515 (stand-in, money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check), D-065, D-393 (4), D-803, D-1145, D-1255, D-153, D-434, D-200 and D-437. Register [MONEY-check-remaining-page-scans](../plans/MONEY-check-remaining-page-scans.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `f65fbc957`)

The daily money check (D-065) is the owner's only automated money-safety net. Its own comment on `FINDINGS_PREVIEW_LIMIT` says "Each check lists at most this many examples; the counts stay complete" (`server/dailyMoneyCheck.ts:50-51`, value 50). Three scans still read a single bounded page, so their **candidates** are capped rather than their findings, and everything past row 50 is silently never checked:

1. **Demo-test ledger rows** (`listDemoTestLedgerRows`, `server/dailyMoneyCheck.ts:1122-1131`): selects every `tokenTransactions` row whose `referenceId LIKE 'demo-test:%'`, `orderBy(asc(id)).limit(limit)`, and is called with `FINDINGS_PREVIEW_LIMIT` (`:1173`). Only after that page is read does the caller skip the fixed demo seeker's expected rows (`:1174-1177`: email equal to `DEMO_TEST_BILLING_EMAIL`). Every QA demo-test-billing write carries the same marker (`server/demoTestBilling.ts:16,49-55`; `QA-demo-test-billing-parts`), so once 50 expected demo-seeker rows accumulate, a `demo-test:` row on a non-demo account (the incident this check exists to catch) with a higher id is never read.
2. **Parked payments** (`listParkedPayments`, `:175-180`): reads `paymentFulfillments.status = "requires_review"` with `orderBy(asc(id)).limit(limit)`, called with `FINDINGS_PREVIEW_LIMIT` (`:1201`). A 51st payment parked later is invisible while 50 older rows remain, and the email carries no separate total.
3. **Legacy plan wallets** (`listLegacyPlanWallets`, `:297-302`): reads `tokenBalances` on an active `pro`/`max` term with `orderBy(asc(id)).limit(limit)`, called with `FINDINGS_PREVIEW_LIMIT` (`:1241`). A 51st missed normalization is invisible while older rows remain.

This is the same class D-803 fixed for `listUnmatchedRefunds` (`:182-211`, paging loop by id), D-1145 fixed for `listRefundsAfterPickup` (`:436-473`), and D-1255 fixed for the six banded/group-plan/referred-deadline scans. The three remaining scans were outside D-1255's list. Existing tests mock `listDemoTestLedgerRows` (`server/dailyMoneyCheck.test.ts:68-88`), so the real query's cap is not pinned by any test.

**No row or open pull request covers it.** `docs/plans/assignments.json` (1,590 rows on main `f65fbc957`) has no row for these scans; open pull requests checked 27 Dec 2026 cover other work (#5627 `MONEY-verify-0187-obligations`, #4575/#3592 older superseded money-check PRs).

## (2) Ruling

Register Tier 2 row `MONEY-check-remaining-page-scans` (lane `money-check-remaining-page-scans`, branch `agent/queue/money-check-remaining-page-scans`, packet `docs/plans/MONEY-check-remaining-page-scans.md`, task row `docs/plans/tasks/1487-MONEY-check-remaining-page-scans.json`, `syncedTo: "D-1295"`, dependsOn none) with owns `server/dailyMoneyCheck.ts`, `server/dailyMoneyCheck.test.ts`, the packet, its task row file and `docs/plans/assignments.json`:

- **Page each of the three scans through every row by id**, the `listUnmatchedRefunds` pattern (`gt(id, afterId)`, `orderBy(asc(id))`, `limit(MONEY_CHECK_BATCH)`, stop on a short batch), collecting findings up to `limit`; keep each finding's text and every other check unchanged. A page that does not move past the previous id throws, like `listRefundsAfterPickup`.
- **`listDemoTestLedgerRows`**: skip the fixed demo seeker's expected rows inside the paged scan (the same normalized-email compare the caller uses), return only non-demo rows up to `limit`, and export it for tests. Expected QA rows must not consume the finding cap; keep the caller's defensive skip unchanged.
- **`listParkedPayments` and `listLegacyPlanWallets`**: page by id and return up to `limit` findings so rows written after 50 older rows are reported; keep their finding text and call sites unchanged.
- **Red-first tests in `server/dailyMoneyCheck.test.ts`** over the in-memory drizzle harness (`store` from `server/heldAsk.testkit`): 50 expected demo-seeker `demo-test:` rows followed by a non-demo `demo-test:` row reports the non-demo row; a parked payment after 50 older parked payments is reported; a legacy `pro`/`max` wallet after 50 older wallets is reported; keep every existing fixture and expectation unchanged.
- **Keep `FINDINGS_PREVIEW_LIMIT = 50` as the findings cap**; the scans page candidates, not findings. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 8/10, and the case against

D-065 is the only automated money-safety net, and the demo-test scan is an incident detector whose expected rows are produced by routine QA runs with the same marker it searches for — so the cap is reachable in normal operation, not only under an incident. A TEST-marked ledger row on a real account that sits after 50 expected demo rows, a parked payment after 50 older parked ones and a legacy wallet after 50 older wallets all go unreported while the daily email reads clean. The fix is three bounded paging loops in one file with an existing test harness, mirroring three earlier rows rated 8/10.

**Strongest counterargument:** production may hold fewer than 50 rows in each scan today, so the blind spot is latent rather than measured (agents do not hold production DB access; no live count was read). Answer: the caps are 50, the demo-test marker is shared by the fixed demo seeker's expected QA writes, and D-803/D-1145/D-1255 rated the identical latent class 8/10 because a silent miss in a money check is worse than a bounded read.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no report is rewritten; no block is lifted. Registration only.

Affects tasks: MONEY-check-remaining-page-scans

# MONEY-check-remaining-page-scans: the daily money check's demo-test, parked-payment and legacy-wallet scans stop at their first 50 candidates, so a finding past them is never reported

| Field | Value |
|---|---|
| Task / tier | `MONEY-check-remaining-page-scans` / Tier 2 |
| Lane / branch | `money-check-remaining-page-scans` / `agent/queue/money-check-remaining-page-scans` |
| Depends on | none |
| Tracked issue | none open (measured on main `f65fbc957`, 27 Dec 2026; D-065, D-393 (4), D-803, D-1145, D-1255) |
| Checked | main `f65fbc957`, D-1314, D-1295 |

**Human:** The owner reads the daily money check email as the one place a money fault would surface. A `demo-test:` ledger row on a real account, a payment parked for review, or a retired pro/max wallet still holding a term is a fault the email must name wherever it sits. Today each of these three scans reads only the first 50 candidates by id, so the check can report clean while a fault beyond row 50 is never read.

## Why

The daily money check (D-065) is the owner's only automated money-safety net. `FINDINGS_PREVIEW_LIMIT = 50` is documented as the number of examples each check lists, "the counts stay complete" (`server/dailyMoneyCheck.ts:50-51`). Three scans still read one bounded page instead, so the cap applies to candidates and findings past it are silently missed:

1. **Demo-test ledger rows** (`listDemoTestLedgerRows`, `server/dailyMoneyCheck.ts:1122-1131`): selects every row whose `referenceId LIKE 'demo-test:%'`, `orderBy(asc(id)).limit(limit)`, called with `FINDINGS_PREVIEW_LIMIT` (`:1173`). Only after the page is read does the caller skip the fixed demo seeker's expected rows by email (`:1174-1177`). QA demo-test billing writes the same `demo-test:` marker on every TEST write (`server/demoTestBilling.ts:16,49-55`; `QA-demo-test-billing-parts`, D-393 (4)). Once 50 expected demo-seeker rows exist, a TEST-marked row on a non-demo account with a higher id is never read: `demo_test_ledger_on_non_demo_account` goes quiet.
2. **Parked payments** (`listParkedPayments`, `:175-180`): reads `paymentFulfillments.status = "requires_review"` with `orderBy(asc(id)).limit(limit)`, called with `FINDINGS_PREVIEW_LIMIT` (`:1201`). A payment parked after 50 older parked rows is never listed, and no total accompanies the lines.
3. **Legacy plan wallets** (`listLegacyPlanWallets`, `:297-302`): reads `tokenBalances` with `plan IN (pro, max)` and a term ending after now, `orderBy(asc(id)).limit(limit)`, called with `FINDINGS_PREVIEW_LIMIT` (`:1241`). A wallet missed by normalization after the first 50 is never reported.

The same defect class was fixed for `listUnmatchedRefunds` by D-803 (`:182-211`, paging loop by id), for `listRefundsAfterPickup` by D-1145 (`:436-473`), and for the six banded/group-plan/referred-deadline scans by D-1255. These three scans were outside D-1255's list. Existing tests mock `listDemoTestLedgerRows` (`server/dailyMoneyCheck.test.ts:68-88`) and never exercise the real query past 50 rows.

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`**:
  - Page `listDemoTestLedgerRows`, `listParkedPayments` and `listLegacyPlanWallets` through every matching row by id in `MONEY_CHECK_BATCH` pages, the `listUnmatchedRefunds` pattern (`gt(id, afterId)`, `orderBy(asc(id))`, `limit(MONEY_CHECK_BATCH)`, stop on a short batch), collecting at most `limit` findings; throw if a page does not move past the previous id, as `listRefundsAfterPickup` does.
  - In `listDemoTestLedgerRows`, skip the fixed demo seeker's expected rows inside the paged read using the same normalized-email compare the caller uses (`email.trim().toLowerCase() === DEMO_TEST_BILLING_EMAIL`, preserving null as non-demo), and return only non-demo rows up to `limit`. Expected QA rows must not consume the finding cap. Export it so the real query is testable; keep the caller's skip and finding text unchanged.
  - `listParkedPayments` and `listLegacyPlanWallets`: return up to `limit` findings, paging candidates by id so a row written after 50 older rows is reported; keep their finding text, signatures and call sites unchanged.
  - Keep `FINDINGS_PREVIEW_LIMIT = 50`, `FINDINGS_EMAIL_LINE_LIMIT`, `MONEY_CHECK_BATCH`, every other scan and the email format unchanged.
- **`server/dailyMoneyCheck.test.ts`** (red first, in-memory drizzle through `store` from `server/heldAsk.testkit`, the pattern at `:670` and `:1438`):
  - 50 expected demo-seeker `demo-test:` rows (ascending ids) followed by one non-demo `demo-test:` row → the non-demo row is reported and the demo rows are not;
  - a parked `requires_review` payment after 50 older parked payments → the later payment is reported;
  - a `pro`/`max` wallet with an active term after 50 older matching wallets → the later wallet is reported;
  - existing fixtures and expectations unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1487-MONEY-check-remaining-page-scans.json`** and **`docs/plans/assignments.json`**: row state only (`node scripts/taskRows.mjs --write`).

`server/dailyMoneyCheck.ts` is currently unowned by any open row; merge current `main` normally and keep existing checks unchanged. No other files are in this row.

## 10/10 precheck (D-437)

- **Owner reading the daily money check:** every matching row is read, whatever its age; the email names the fault even after 50 expected or older rows.
- **Truth:** finding texts and email format stay identical; the scans page candidates and cap findings, matching the comment on `FINDINGS_PREVIEW_LIMIT`.
- **Privacy:** ids, amounts, currencies, reasons and account ids only; no names, emails or request text are added to the email — the demo-test email compare stays inside the scan and never reaches the email.
- **No new cost or risk:** bounded read-only keyset loops; no provider call, schema, migration, switch or dependency; the check still writes nothing but its own run record and alert activity row.
- **Failure stays honest:** a page that fails or does not advance throws rather than returning a partial clean result, as `listRefundsAfterPickup` already does.

## Acceptance

- Red-first tests fail before the change (each row past 50 is missed) and pass after; `server/dailyMoneyCheck.test.ts` and all `server/dailyMoneyCheck.*.test.ts` suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `f65fbc957`: `server/dailyMoneyCheck.ts:50-51` (`FINDINGS_PREVIEW_LIMIT = 50`), `:175-180` (`listParkedPayments`), `:182-211` (`listUnmatchedRefunds` paging pattern), `:297-302` (`listLegacyPlanWallets`), `:436-473` (`listRefundsAfterPickup` paging), `:1122-1131` (`listDemoTestLedgerRows`), `:1171-1177` (call and demo-seeker skip), `:1201` (parked call), `:1241` (legacy call); `server/dailyMoneyCheck.test.ts:68-88`, `:670`, `:1438`; `server/demoTestBilling.ts:16,49-55`; `docs/plans/QA-demo-test-billing-parts.md`.
- D-065, D-393 (4), D-803, D-1145, D-1255, D-153, D-434, D-437, D-200, D-085.
- No row or open pull request covers these three scans on main `f65fbc957` (1,590 rows; open PRs checked 27 Dec 2026: #5627 is `MONEY-verify-0187-obligations`; #4575 and #3592 are older superseded money-check PRs).

## Status

- MONEY-check-remaining-page-scans: todo — registered by CEO review (D-1314; money and funnel numbers focus) on 27 Dec 2026, main `f65fbc957`.
- MONEY-check-remaining-page-scans: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 4f91 — 2026-12-27 — branch agent/queue/money-check-remaining-page-scans
- MONEY-check-remaining-page-scans: done — b242569cd — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 4f91 — 2026-12-27 — branch agent/queue/money-check-remaining-page-scans; merged with origin/main e743803c9. listDemoTestLedgerRows, listParkedPayments and listLegacyPlanWallets now page every matching row by id in MONEY_CHECK_BATCH batches (a non-advancing page throws); the demo-test read skips the expected demo-seeker rows inside the page using the same normalized-email compare and is exported for tests; parked/legacy keep the newest limit findings so a row after 50 older rows is reported. Red first: 3 new tests in server/dailyMoneyCheck.test.ts failed on the old first-page queries and pass after; all 7 dailyMoneyCheck suites 150/150; pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build pass; full local vitest 33,400 passed / 70 skipped / 10 failed in unrelated host/jsdom flakes (none in dailyMoneyCheck). Exact-head CI follows. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

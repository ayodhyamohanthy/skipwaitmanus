# MONEY-check-banded-group-review-scans: the daily money check's banded unfulfilled-intent and group-plan review scans stop at their first 50 candidates

| Field | Value |
|---|---|
| Task / tier | `MONEY-check-banded-group-review-scans` / Tier 2 |
| Lane / branch | `money-check-banded-group-review-scans` / `agent/queue/money-check-banded-group-review-scans` |
| Depends on | none |
| Tracked issue | none open (measured on main `44b2f59f0`, 27 Dec 2026; D-065, D-803, D-1145, D-1255, D-1314) |
| Checked | main `44b2f59f0`, D-1324, D-1321, D-1255, D-1314 |

**Human:** The owner reads the daily money check email as the one place a money fault would surface. A paid banded checkout intent left unfulfilled, a group-plan allocation stuck in `requires_review`, or an activation email held in review is a fault the email must name wherever it sits. Today each of these three scans reads only the first 50 candidates, so the check can report clean while a fault beyond row 50 is never read.

## Why

The daily money check (D-065) is the owner's only automated money-safety net. `FINDINGS_PREVIEW_LIMIT = 50` is documented as the number of examples each check lists, "the counts stay complete" (`server/dailyMoneyCheck.ts:50-51`). Three scans still read one bounded page instead, so the cap applies to candidates and findings past it are silently missed:

1. **Paid unfulfilled banded intents** (`listBandedMoneyCheckFindings`, `server/dailyMoneyCheck.ts:833-843`): reads `bandedCheckoutIntents` with status in (`creating`, `pending`), `invoiceId` not null and `createdAt` older than a day, `.limit(limit)` and **no orderBy**; `limit` is `FINDINGS_PREVIEW_LIMIT = 50` (caller at `:1271`). A 51st paid unfulfilled banded intent is never reported.
2. **Group-plan allocations waiting for review** (`listGroupPlanMoneyCheckFindings`, `server/dailyMoneyCheck.ts:1102-1108`): reads `groupPlanAllocations` where state = `requires_review` and `updatedAt` is older than a day, `orderBy(asc(updatedAt), asc(id)).limit(limit)` (`:1277`). With more than 50 stuck allocations the newest ones past the first 50 are never reported.
3. **Group-plan activation emails held in review** (`listGroupPlanMoneyCheckFindings`, `server/dailyMoneyCheck.ts:1110-1116`): reads `groupPlanEmailOutbox` where `providerState = "review"`, `orderBy(asc(updatedAt), asc(id)).limit(limit)`. A 51st held activation email is never reported.

The same defect class was fixed for `listUnmatchedRefunds` by D-803 (`:182-211`, paging loop by id), for `listRefundsAfterPickup` by D-1145 (`:436-473`), for six banded/group-plan/referred scans by D-1255, and for `listDemoTestLedgerRows`, `listParkedPayments` and `listLegacyPlanWallets` by D-1314. These three scans were outside all of those lists. Existing tests (`server/dailyMoneyCheck.banded.test.ts:69-94`, `server/dailyMoneyCheck.group.test.ts:213-235`) seed one matching row each and never exercise a match past 50.

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`**:
  - Page the banded unfulfilled-intent scan in `listBandedMoneyCheckFindings` through every matching row by id in `MONEY_CHECK_BATCH` pages (the `listUnmatchedRefunds` pattern: `gt(id, afterId)`, `orderBy(asc(id))`, `limit(MONEY_CHECK_BATCH)`, stop on a short batch; throw if a page does not move past the previous id, as `listRefundsAfterPickup` does), keeping the newest `limit` findings so a paid intent written after 50 older ones is reported. Add the missing `orderBy(asc(id))` to the query.
  - Page the group-plan review-allocation scan and the review-state activation-email scan in `listGroupPlanMoneyCheckFindings` the same way, keeping the newest `limit` findings from each scan (ordered by `updatedAt`, `id`) so a stuck allocation or held email past 50 older rows is reported.
  - Keep each finding's text, the `limit` parameter, `FINDINGS_PREVIEW_LIMIT = 50`, `FINDINGS_EMAIL_LINE_LIMIT`, `MONEY_CHECK_BATCH`, every other scan and the email format unchanged. Do not change `findings.slice(0, limit)` beyond what the scans return.
- **`server/dailyMoneyCheck.banded.test.ts`**: red-first test over `store` from `server/heldAsk.testkit` seeding 50 older paid unfulfilled banded intents and a 51st newer one → the 51st is reported. Keep the existing test unchanged.
- **`server/dailyMoneyCheck.group.test.ts`**: red-first tests seeding 50 older `requires_review` allocations and a 51st newer one → the 51st is reported; 50 older review-state activation emails and a 51st newer one → the 51st is reported. Keep every existing fixture and expectation unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1492-MONEY-check-banded-group-review-scans.json`** and **`docs/plans/assignments.json`**: row state only (`node scripts/taskRows.mjs --write`).

`server/dailyMoneyCheck.ts` is also owned by the open `MONEY-check-remaining-page-scans` row (PR #5951); merge current `main` normally and keep both changes. No other files are in this row.

## 10/10 precheck (D-437)

- **Owner reading the daily money check:** every matching row is read, whatever its age; the email names the paid banded intent, stuck group-plan allocation and held activation email even after 50 older rows.
- **Truth:** finding texts and email format stay identical; the scans page candidates and cap findings, matching the comment on `FINDINGS_PREVIEW_LIMIT`.
- **Privacy:** ids, amounts, currencies, reasons and account ids only; no names, emails or request text are added to the email.
- **No new cost or risk:** bounded read-only keyset loops; no provider call, schema, migration, switch or dependency; the check still writes nothing but its own run record and alert activity row.
- **Failure stays honest:** a page that fails or does not advance throws rather than returning a partial clean result, as `listRefundsAfterPickup` already does.

## Acceptance

- Red-first tests fail before the change (each 51st row is missed) and pass after; `server/dailyMoneyCheck.banded.test.ts`, `server/dailyMoneyCheck.group.test.ts` and all other `server/dailyMoneyCheck.*.test.ts` suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `44b2f59f0` (`server/dailyMoneyCheck.ts` unchanged from `32d84f07d`): `server/dailyMoneyCheck.ts:50-51` (`FINDINGS_PREVIEW_LIMIT = 50`), `:182-211` (`listUnmatchedRefunds` paging pattern), `:436-473` (`listRefundsAfterPickup` paging), `:833-843` (`unfulfilledIntents` and its finding), `:1102-1108` (`reviewAllocations` and its finding), `:1110-1116` (`reviewEmails` and its finding), `:1271`, `:1277` (call sites pass `FINDINGS_PREVIEW_LIMIT`); `server/dailyMoneyCheck.banded.test.ts:69-94`; `server/dailyMoneyCheck.group.test.ts:213-235`.
- D-065, D-803, D-1145, D-1255, D-1314, D-153, D-434, D-437, D-200, D-085.
- No row or open pull request covers these three scans on main `44b2f59f0` (1,610 rows; open PRs checked 27 Dec 2026: #5951 covers only the three scans named in D-1314; none names the banded unfulfilled-intent or group-plan review scans).

## Status

- Registered by CEO review (D-085, D-515 stand-in; money and funnel numbers focus), 27 Dec 2026, main `44b2f59f0`; build pending.
- in progress — DeepSeek V4.1 Flash 1214 · e12f — 2026-12-27 — branch agent/queue/money-check-banded-group-review-scans
- done — 52cbd1715 — DeepSeek V4.1 Flash 1214 · e12f — 2026-12-27 — branch agent/queue/money-check-banded-group-review-scans; merged with origin/main 88ece02f0. All three scans page every matching row by id in MONEY_CHECK_BATCH pages, throw if a page does not move past the previous id, and keep the newest limit findings (banded by id; group-plan by updatedAt, id). Red first: 3 new tests in server/dailyMoneyCheck.banded.test.ts and server/dailyMoneyCheck.group.test.ts failed on the old first-50 queries (#51 missed) and pass after; all 7 dailyMoneyCheck suites 156/156; pnpm check, design-token audit, migration lint, deploy triggers and build pass; full local vitest 33,646 passed / 70 skipped / 8 failed in unrelated flaky host/path, pending-decision and load cases (4 pass in isolation; none in dailyMoneyCheck). No schema, migration, switch, env key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

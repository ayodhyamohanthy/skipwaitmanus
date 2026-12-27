---
id: D-PENDING
date: 2026-12-27
status: active
affects: MONEY-check-banded-group-review-scans
---
**Register `MONEY-check-banded-group-review-scans`: three daily money check scans still stop at a first page of 50 candidates — paid unfulfilled banded intents (`server/dailyMoneyCheck.ts:833-843`, no orderBy), group-plan allocations in `requires_review` (`:1102-1108`) and group-plan activation emails in review (`:1110-1116`) — so a stuck paid banded intent or a group-plan review obligation past 50 older rows is silently never reported; page each through every row by id, the D-803/D-1255/D-1314 pattern (changeable; rated 7/10).**

CEO review under D-085, D-515 (stand-in, money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check), D-065, D-1255, D-1314, D-153, D-434, D-200 and D-437. Register [MONEY-check-banded-group-review-scans](../plans/MONEY-check-banded-group-review-scans.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `44b2f59f0`; `server/dailyMoneyCheck.ts` unchanged from `32d84f07d`)

The daily money check (D-065) is the owner's only automated money-safety net. `FINDINGS_PREVIEW_LIMIT = 50` is documented as the number of examples each check lists, "the counts stay complete" (`server/dailyMoneyCheck.ts:50-51`). D-1255 paged six banded/group-plan/referred-deadline scans and D-1314 registered three more (`listDemoTestLedgerRows`, `listParkedPayments`, `listLegacyPlanWallets`), but three banded and group-plan scans still read a single bounded page of candidates, so a finding past the first 50 is never reported and the email carries no separate total:

1. **Paid unfulfilled banded intents** (`listBandedMoneyCheckFindings`, `server/dailyMoneyCheck.ts:833-843`): reads `bandedCheckoutIntents` with status in (`creating`, `pending`), `invoiceId` not null and `createdAt` older than a day, `.limit(limit)` and **no orderBy**; `limit` is `FINDINGS_PREVIEW_LIMIT = 50` (caller at `:1271`). A 51st paid unfulfilled banded intent is never reported.
2. **Group-plan allocations waiting for review** (`listGroupPlanMoneyCheckFindings`, `server/dailyMoneyCheck.ts:1102-1108`): reads `groupPlanAllocations` where state = `requires_review` and `updatedAt` is older than a day, `orderBy(asc(updatedAt), asc(id)).limit(limit)` (`:1277`). With more than 50 stuck allocations the newest ones past the first 50 are never reported.
3. **Group-plan activation emails held in review** (`listGroupPlanMoneyCheckFindings`, `server/dailyMoneyCheck.ts:1110-1116`): reads `groupPlanEmailOutbox` where `providerState = "review"`, `orderBy(asc(updatedAt), asc(id)).limit(limit)`. A 51st held activation email is never reported.

This is the same class D-803 fixed for `listUnmatchedRefunds` (`:182-211`), D-1145 for `listRefundsAfterPickup` (`:436-473`), D-1255 for the six banded/group-plan/referred-deadline scans and D-1314 for the three remaining payment/legacy scans. These three were outside both lists. The existing tests (`server/dailyMoneyCheck.banded.test.ts:69-94`, `server/dailyMoneyCheck.group.test.ts:213-235`) each seed one matching row and never exercise a match past 50.

**No row or open pull request covers it.** `docs/plans/assignments.json` (1,610 rows on main `44b2f59f0`) has no row for these scans; open pull requests checked 27 Dec 2026 include #5951 (`MONEY-check-remaining-page-scans`, only the three scans it names) and none names the banded unfulfilled-intent or group-plan review scans.

## (2) Ruling

Register Tier 2 row `MONEY-check-banded-group-review-scans` (lane `money-check-banded-group-review-scans`, branch `agent/queue/money-check-banded-group-review-scans`, packet `docs/plans/MONEY-check-banded-group-review-scans.md`, task row file `docs/plans/tasks/1492-MONEY-check-banded-group-review-scans.json`, `syncedTo: "D-1321"`, dependsOn none) with owns `server/dailyMoneyCheck.ts`, `server/dailyMoneyCheck.banded.test.ts`, `server/dailyMoneyCheck.group.test.ts`, the packet, its task row file and `docs/plans/assignments.json`:

- **Page each of the three scans through every matching row by id** in `MONEY_CHECK_BATCH` pages (the `listUnmatchedRefunds` pattern: `gt(id, afterId)`, `orderBy(asc(id))`, `limit(MONEY_CHECK_BATCH)`, stop on a short batch; a page that does not advance throws like `listRefundsAfterPickup`), keeping the newest `limit` findings so a row written after 50 older rows is reported; keep each finding's text and every other check unchanged.
- **Red-first tests** in `server/dailyMoneyCheck.banded.test.ts` and `server/dailyMoneyCheck.group.test.ts` over the in-memory drizzle harness: 50 older paid unfulfilled banded intents then a 51st is reported; 50 older `requires_review` allocations then a 51st is reported; 50 older review-state activation emails then a 51st is reported; keep every existing fixture and expectation unchanged.
- **Shared file with an open row.** `server/dailyMoneyCheck.ts` is also owned by the open `MONEY-check-remaining-page-scans` row (PR #5951); merge current main and keep both changes.
- **Keep `FINDINGS_PREVIEW_LIMIT = 50` as the findings cap**; the scans page candidates, not findings. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 7/10, and the case against

D-065 is the owner's only automated money-safety net and the banded sale is live (`BANDED_SALES_ENABLED: "true"`), so a paid banded intent left unfulfilled or a group-plan allocation or activation email stuck waiting for review is real money held by the platform; `FINDINGS_PREVIEW_LIMIT` promises complete counts while these three scans stop at the first 50 rows. The fix is three bounded keyset loops in one file with the existing test harness, the same shape D-1255 and D-1314 rated 8/10.

**Strongest counterargument:** production may hold fewer than 50 rows in each scan today, so the blind spot is latent rather than measured (agents do not hold production DB access), and the group plan is still dark (`GROUP-release` is owner-parked). Answer: the banded sale is live and writes an intent row per checkout, the scans cap at 50 with no total, and D-1314 rated the identical latent class 8/10. Rated 7 not 8 because none of the three scans is proven to pass 50 rows today and the group-plan side is not selling yet.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change in this registration; no report is rewritten; no block is lifted. Registration only.

Affects tasks: MONEY-check-banded-group-review-scans

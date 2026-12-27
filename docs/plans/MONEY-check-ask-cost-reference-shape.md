# MONEY-check-ask-cost-reference-shape: the daily money check's ask-cost scan looks up spend rows by the wrong referenceId shape and can never fire

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1355.md) · `agent/queue/money-check-ask-cost-reference-shape` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder relies on the daily money check (D-065) as the payments bar's guard. The D-132 audit item 6 check promises that an ask whose stored price and the credits actually spent disagree is mailed to him every day. In production the spend lookup asks for a ledger `referenceId` of `802` while every real spend row is `802#1` (or `802#2`… when a second bucket is drawn), so the lookup returns nothing and a real divergence is never reported. A money guard that cannot fire is a silent failure: the panel says nothing is wrong because it never looked.

## Evidence (27 Dec 2026; main `5bc45c8f3210cb03c626a65ed54483868ded3c7c`)

- **Requirement.** `docs/plans/D-132-pricing-v2.md:34` (audit item 6): "The daily money check (D-065, `server/dailyMoneyCheck.ts`) flags an ask whose spend differs from its stored cost, finding spends by their real `<id>#<n>` key as D-065-C does."
- **The scan.** `server/dailyMoneyCheck.ts:356-382` (`listAskCostMismatches`, wired at `:1320`): pages `askCosts` rows (`:361-362`), then for each page reads `tokenTransactions` at `:364-366` with `inArray(tokenTransactions.referenceId, costs.map(row => String(row.requestId)))` — `referenceId IN ("802", …)`. Line `:369` parses the returned id with `.split("#")[0]`, expecting the `#n` suffix the query never asked for.
- **The production shape.** `server/creditLedger.ts:164` (`spendCreditsTx`) writes `referenceId: `${meta.referenceId}#${position + 1}``; `server/bandedSpend.ts:112` writes the banded path as `${input.meta.referenceId}#1` (banded sales is on: `wrangler.jsonc:106` `"BANDED_SALES_ENABLED": "true"`; ask create at `server/db.ts:3473` spends through `spendBandedReferralTx`). Both rows are `kind: "credit_spend"`, `referenceType: "referral_request"`. The sibling readers use the real shape: `server/db.ts:4155` (refund path) reads `${requestId}#${n + 1}` for `n` 0..31; `server/dailyMoneyCheck.ts:324-333` (D-065-C) reads delivery spends as `${id}#${n + 1}` and records the same defect class at `:325-326`: "The old lookup asked for the bare id, a shape production never writes, so this finding could never fire."
- **The rows are live.** `server/db.ts:3483` inserts an `askCosts` row on every ask creation while `bandedSalesEnabled() || askLevelCostEnabled()`, with `creditCost: 1` under banded sales. The scan therefore has rows to compare and never compares them.
- **Probe.** A temporary vitest probe (27 Dec 2026, main `5bc45c8f3`, 2/2 passed, probe deleted): `listAskCostMismatches(50)` with `askCosts` (`referralRequestId: 802, creditCost: 5`) and a production-shaped spend (`referenceId: "802#1"`, `kind: "credit_spend"`, `referenceType: "referral_request"`, `tokenCount: -2`) returns `[]`; the same spend with the bare `referenceId: "802"` returns `[{ requestId: 802, storedCost: 5, spent: 2 }]`.
- **Why the test stays green.** `server/dailyMoneyCheck.askCost.test.ts:12`'s `spend()` helper overrides the shared `spendRow` — whose default at `server/heldAsk.testkit.ts:40` is the production `${REQUEST_ID}#1` — with `referenceId: String(requestId)`, the shape production never writes. No test pins the production key for this scan.
- **Not covered.** On main `5bc45c8f3` the 1,638 rows in `docs/plans/rows/` and 110 open pull requests checked 27 Dec 2026 name no ask-cost reference-shape gap. `D-132-audit-item6` (PR #487) added the check; `D-065-C-delivery-spend-key` fixed only the delivery-spend lookup; open PR #5951 (`MONEY-check-remaining-page-scans`) edits three other scans in `server/dailyMoneyCheck.ts`, not `listAskCostMismatches`.

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`** — in `listAskCostMismatches` (`:356-382`), replace the bare-id `inArray` (`:366`) with the real keys: for each page of cost rows build `${requestId}#1`..`${requestId}#32` (the `server/db.ts:4155` bound; keep it as a named constant beside the function) and query `and(eq(tokenTransactions.referenceType, "referral_request"), inArray(tokenTransactions.kind, ["credit_spend", "promo_spend"]), inArray(tokenTransactions.referenceId, referenceKeys))`. Keep the parse at `:369`, the per-request sum, the paging on `askCosts.id`, the limit, the read-only behaviour and the `ask_cost_mismatch` wording at `:1321` unchanged.
- **`server/dailyMoneyCheck.askCost.test.ts`** (red first) — change the `spend()` helper (`:12`) to the production shape (`referenceId: `${requestId}#1`` by default, overridable), and add a case where a stored cost 5 and a spend of 2 on `802#1` is flagged (it fails before the fix) plus a second-bucket case (`801#1` + `801#2` summing to the stored cost, not flagged) and a row of another `referenceType` with the same numeric key not counted.
- **`docs/plans/MONEY-check-ask-cost-reference-shape.md`** and its row file **`docs/plans/rows/1625-MONEY-check-ask-cost-reference-shape.json`** — row state only.

**Not in scope:** no price, money, schema, migration, switch, environment key, dependency, login, identity, privacy, legal-text or ranking-order change; no change to the other daily money check scans (open PR #5951 owns three of them); no change to the `ask_cost_mismatch` email wording.

## 10/10 precheck (D-437)

- **Truth (D-153):** the daily money check finds spends by the shape production writes; a stored cost that disagrees with the credits spent is reported once in the owner's email, with ids and numbers only.
- **Any row shape:** one-bucket (`802#1`), multi-bucket (`802#1` + `802#2`), legacy `ask_level_cost` costs and the default banded cost are all compared correctly; a row of another `referenceType` with the same numeric prefix is never counted.
- **Failures stay honest:** the existing paging, limit and read-only contract remain; no new writes or provider calls.

## Acceptance

- Red-first `server/dailyMoneyCheck.askCost.test.ts` fails before the change on the production-shaped fixture and passes after; existing `server/dailyMoneyCheck*.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused Vitest files and `pnpm build` pass on the branch merged with current main; exact-head CI green.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `5bc45c8f3`: `server/dailyMoneyCheck.ts:324-333,356-382,1320-1321`; `server/creditLedger.ts:164`; `server/bandedSpend.ts:112`; `server/db.ts:3473,3483,4155`; `wrangler.jsonc:106`; `server/heldAsk.testkit.ts:40`; `server/dailyMoneyCheck.askCost.test.ts:12`.
- Decisions and packets: `docs/plans/D-132-pricing-v2.md:34` (audit item 6); `docs/plans/D-065-C-delivery-spend-key.md:18`; D-132, D-065-C, D-065, D-153, D-437, D-434, D-085, D-515, D-200.
- Checks: `docs/plans/rows/` (1,638 rows) and 110 open pull requests, 27 Dec 2026; open PR #5951 touches other scans only.

## Status

- MONEY-check-ask-cost-reference-shape: done — 7247bae0d — DeepSeek V4.1 Flash · 8743 — 2026-12-27 — branch agent/queue/money-check-ask-cost-reference-shape. Built: `listAskCostMismatches` queries `referenceType: "referral_request"`, kinds `credit_spend`/`promo_spend`, and the real `${requestId}#1`..`#32` keys (`ASK_COST_SPEND_REFERENCE_BOUND = 32`, the refund-path bound), keeping the parse, sum, paging, limit and `ask_cost_mismatch` wording unchanged.
- Evidence — MONEY-check-ask-cost-reference-shape — DeepSeek V4.1 Flash · 8743 — 2026-12-27: Branch `agent/queue/money-check-ask-cost-reference-shape` @ 7247bae0d, merged with origin/main 55bee457d. Red first: 3 failing before the fix in `server/dailyMoneyCheck.askCost.test.ts` (802#1 store 5 / spend 2 returned []). Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest dailyMoneyCheck 7 files / 159 tests passed; full run 1825 files / 33932 tests passed, 9 pre-existing unrelated failures on main (branchHygiene, decisionIdAssign, syncClone, syncTidy, workosAuth, agentGrantAuth, documentAccessLifecycle, seekerAgentLandedJourney, employerBillingPrefetch) · build 0. Live: readback pending deploy. Left out / follow-ups: none.

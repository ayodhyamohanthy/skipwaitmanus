# MONEY-check-purchased-plan-ids: purchased-lot ids contaminate historical plan-grant reconciliation

**Registration only · 3 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-money-funnel-361c.md) · `agent/queue/money-check-purchased-plan-ids` · no dependencies. Implementation and release verification remain unperformed.

**Human:** the D-065 daily money check should tell the owner when a wallet disagrees with its ledger. Its historical plan-grant audit treats `creditGrantId` as a plan-grant id even on banded purchased-unit rows, where the number means a purchase transaction id. The tables allocate ids independently. When one wallet holds both with the same number, an ordinary purchased-unit spend reduces the plan grant's expected balance. A healthy grant raises a false finding; a genuinely missing unit can then appear clean.

## Evidence (3 Jan 2027; code baseline `09bff72660`; synthetic fixtures only)

- **The audit crosses namespaces.** `auditLedgerWallets` (`server/db.ts:5387–5402`) reads the wallet's ledger and all its `planCreditGrants` with `readGrantsTx`, then sums rows whose `creditGrantId === grant.id`. Its only foreign-source exclusion is `banded:supply_reward` (`:5400–5402`). It therefore includes `banded:purchased:<band>` debits and `banded:refund:<band>` revocations when the purchase id equals a plan grant id.
- **The banded writer means a purchase transaction id.** `spendBandedReferralTx` (`server/bandedSpend.ts:90–114`) selects purchase rows from `tokenTransactions`, assigns `creditGrantId = purchase.id`, then writes the purchased-unit debit with that id. Provider revocations (`server/bandedGrants.ts:355,385–386`) and Group Plan purchased revocations (`server/groupPlanGrantStore.ts:282–285`) also link their `banded:refund:<band>` row to the purchase transaction id. `tokenTransactions` (`drizzle/schema.ts:2173`) and `planCreditGrants` (`:2270`) are independent tables; `creditGrantId` is an integer (`:2193`), not a foreign key selecting one namespace.
- **Genuine plan rows must still reconcile.** Plan spends write `source: BUCKET_SOURCES[allocation.bucket]` and the plan grant id (`server/creditLedger.ts:164,178`); carryover creation (`server/creditCycles.ts:55`) and expiry (`:191`) retain the corresponding `carryover_grant`, `welcome_grant` or `trial_grant` source.
- **Both readouts share the defect.** Admin `getCreditLedgerAudit` (`server/db.ts:5413–5418`) and every paged non-sandbox wallet in `getFullCreditLedgerAudit` (`:5433–5451`) call the same helper. The daily job forwards each mismatch as `wallet mismatch: {...}` (`server/dailyMoneyCheck.ts:2040–2042`).
- **Both directions reproduced.** One synthetic wallet has zero purchased/monthly balance; historical welcome grant #20 has its own `+3` ledger row and `creditsRemaining: 3`; a banded purchased lot is transaction #20 with `+1`; its spend has `tokenCount: -1`, `source: banded:purchased:mid`, `creditGrantId: 20`. The real `getCreditLedgerAudit()` returns `grant:welcome`, expected 2, actual 3, delta 1 although the plan grant is healthy. Changing only its remaining units to 2 returns `mismatches: []`, hiding a real one-unit shortfall against the grant's own +3 row. These are synthetic accounting states, not measured production customer losses.
- **Instrument and source identity.** Temporary Vitest calls the real audit through the repo's `createLedgerFixture` MySQL stand-in. Command: `./node_modules/.bin/vitest run --config /tmp/skipwait-money-read-audit/vitest.config.mts --maxWorkers=1`; 1 test, 2 failing desired assertions, 11.93 seconds. Probe checkout head was `9d07dbcc50`; `git diff 09bff72660 9d07dbcc50 -- server/db.ts server/bandedSpend.ts server/bandedGrants.ts server/groupPlanGrantStore.ts server/db.creditLedger.test.ts` was empty. Thus the cited source is identical to baseline `09bff72660`. Temporary paths are reproduction notes, not durable proof artifacts; the builder adds the permanent regression. No provider call or production write occurred.
- **Existing coverage.** `server/db.creditLedger.test.ts:284–292` explicitly supports historical welcome-grant reconciliation; `:313–327` pins the numeric-id collision for supply rewards only. A complete scan of every row JSON, every decision Markdown file and every top-level plan Markdown file found only `MONEY-check-supply-reward` covering foreign-id collisions; its exclusion does not cover purchased-lot sources. PR #8357 (`MONEY-check-refund-bucket`) and #8221 (`MONEY-check-invite-rewards`) overlap `server/db.ts` and `server/db.creditLedger.test.ts` for other purchased-balance source rules; preserve their changes during integration.

Independent confirmation at `a6202ffacd` used the same fixture from a temporary repository test, `pnpm exec vitest run server/__ceoMoney361c.test.ts --maxWorkers=1`: the healthy grant again returned expected 2 / actual 3, and the one-unit loss again returned zero mismatches; both desired assertions failed. An external `/tmp` configuration attempt failed module mocking and was discarded, so it supplies no product evidence. Both temporary repository probes were preserved under `/tmp` and removed before committing this registration. The cited runtime files have zero diff from the original baseline to `a6202ffacd`.

## What to build (`owns`)

`server/db.ts` (only the plan-grant expected sum inside `auditLedgerWallets`), `server/db.creditLedger.test.ts`, this packet and `docs/plans/rows/202701030027-MONEY-check-purchased-plan-ids.json`.

1. **Exclude only the known foreign namespaces.** Extend the existing source exclusion when summing a plan grant to omit rows beginning `banded:purchased:` or `banded:refund:`. Match the complete namespace prefix including its colon. Keep the existing supply-reward exclusion, same-wallet/same-role query, signed arithmetic, finding shape and negative-grant check.
2. **Keep anomaly detection.** Genuine plan-grant debit, refund, expiry and revocation rows still affect the expectation. Preserve the existing treatment of null-source and other anomalous rows. Do not substitute a transaction-kind, positive-only or exact-plan-source allowlist that silently discards existing evidence. Do not change the banded purchased-balance reconciliation or any writer.
3. **Permanent red-first fixtures.** For a purchased spend and, separately, a purchased-lot provider/Group Plan revocation sharing a plan grant's id, a healthy plan grant produces zero findings and a one-unit shortfall produces one mismatch with its own correct expected amount. Retain a no-collision control, real plan spend/refund/expiry/revocation controls, a missing plan effect, unrelated anomalous-source evidence and the negative-grant check. Keep the existing supply collision pin. Assert no wallet, grant or ledger row changes during the audit.
4. **Integrate and validate.** Preserve invite-reward/refund-bucket changes in the shared files. Run the permanent regression, adjacent ledger guards/payment-review/sandbox/full-audit and daily-money-check suites, `pnpm check`, `pnpm build`, normal repository gates and required CI on the exact integrated head. Record before and after with the same fixture instrument. This slice adds no UI and makes no BrowserStack screen claim.

**Not in scope:** changing `creditGrantId` values, purchase attribution, grant/spend/refund/revocation writers, transaction kinds, source names, balances, entitlement or refund rules, other daily-check slices, credits-ledger bucket display, API shape, schema, migration, switch, environment key, dependency, prices, money rules, login, identity, privacy, legal text or ranking order. A separate writer defect needs its own evidence and carrier.

## 10/10 precheck (D-437)

- **Owner trust:** a legitimate purchased spend raises zero false plan findings; a one-unit plan loss raises one correct finding with the existing ids and arithmetic.
- **Historical data:** active, exhausted, expired and revoked plan grants retain signed reconciliation and negative-grant detection. No old grant is removed or reclassified.
- **Failure and privacy:** failed reads retain the current error path; findings retain ids, bucket and amounts only. No provider request, money movement or user notification is introduced.
- **Measured target:** on the two synthetic states above, false findings go from 1 to 0 and missed one-unit losses from 1 to 0 with the same audit/fixture instrument. Production incidence and named-peer performance are unmeasured; no comparative claim is made.

## Acceptance

- Healthy-collision and lost-unit pins fail before the change and pass after for purchased debits and purchased revocations. No-collision, genuine plan-effect, anomalous-source, negative-grant and existing supply controls stay green.
- Admin and full daily audits use the corrected shared helper; audit table mutations remain zero and true findings still reach the daily job.
- Focused checks and required exact-head CI pass after current-main integration. Record the source head and actual results; registration and inspection do not prove live acceptance.
- The change stays within the owned files and bounded read-rule correction.

## Rating and strongest counterargument

**7/10.** The real audit reproduces both a false positive and a masked one-unit loss in the D-065 payments bar using one wallet and one independent-id collision. The repair is a bounded read predicate with regression controls and no money movement.

**Strongest counterargument:** this needs a historical plan grant and a purchased lot with matching numeric ids on the same wallet; no production incidence or customer loss is measured. That limits demonstrated reach, but historical grants remain supported and an unrelated purchased debit must not become evidence about their balance.

## Sources

- Baseline `09bff72660`, cited files unchanged through probe head `9d07dbcc50`: `server/db.ts:5387–5402,5413–5418,5433–5451`; `server/dailyMoneyCheck.ts:2040–2042`; `server/bandedSpend.ts:90–114`; `server/bandedGrants.ts:355,385–386`; `server/groupPlanGrantStore.ts:282–285`; `server/creditLedger.ts:164,178`; `server/creditCycles.ts:55,191`; `drizzle/schema.ts:2173,2193,2270`; `shared/creditLedger.ts:71–78`; `server/db.creditLedger.test.ts:284–292,313–327`. Resolve named functions on the build head because line numbers move.
- D-065, D-367, D-153, D-437, D-434, D-200, D-085, D-515 and the linked registration decision; packets `MONEY-check-supply-reward`, `MONEY-check-refund-bucket`, `MONEY-check-invite-rewards`.

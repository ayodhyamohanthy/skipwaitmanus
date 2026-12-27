# ADMIN-baseline-paid-subscribers: the D-018 baseline counts cancelled and lapsed banded-plan wallets as paying subscribers forever

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-paid-subscribers` / Tier 2 |
| Lane / branch | `admin-baseline-paid-subscribers` / `agent/queue/admin-baseline-paid-subscribers` |
| Depends on | none |
| Tracked issue | none (code read 27 Dec 2026, main `91dc60d58`; D-018, D-153, D-437) |
| Checked | main `91dc60d58`, D-1293 |

## Why

The D-018 baseline's "Paying subscribers" block on `/admin/flow-health` counts every wallet whose `plan` is not `free`:

- `server/flowBaseline.ts:233` — `const paidWallets = wallets.filter(wallet => wallet.plan !== "free");`, reported as `subscribers.paid` (`:242`) and `subscribers.byPlan` (`:235`).
- `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:76-78` — title "Paying subscribers", subtitle "Wallets on a paid plan.", metric "Paid plans — Any plan other than Free.".
- `server/flowBaselineSource.ts:18,64` — `BaselineWalletRow` / `loadSubscriberWallets` select only `plan`, `trialEndsAt` and `subscriptionCurrentTermEnd`; `subscriptionStatus` and `subscriptionCurrentTermStart` are not read.

A banded-plan wallet never leaves its plan when the paid term ends:

- **Cancellation keeps the plan.** The banded cancel branch of `applySubscriptionEvent` writes `plan: expectedPlan, subscriptionId: null, subscriptionStatus: "cancelled"` and keeps the term dates (`server/db.ts:7571-7592`; PAY-cancel-keeps-term, owner 22 Dec 2026: "what he paid for runs out with the term, and activeBand stops the spend at the term end").
- **Term end never resets the plan.** `reconcileSeekerWalletTx` returns from its banded branch (`server/creditCycles.ts:182-193`) after rolling the Free calendar month, and the cycle patch it writes carries only the allowance, credits and cycle key (`server/creditLedger.ts:30` `CyclePatch`), never `plan`. The `paidPlanLapsed` reset to `plan: "free"` (`server/creditCycles.ts:211-215`) is only reached for non-banded (kit catalog) plans. The only banded reset to `free` (`server/bandedGrants.ts:456-459`) sits in `cancelBandedSubscriptionTx`, which has no production caller (`server/bandedGrants.test.ts:377`, `e2e/banded-grants.e2e.ts:228` only). So after a banded term ends — cancelled or lapsed — `tokenBalances.plan` stays `early_to_mid`, `mid_to_senior` or `senior_to_executive`.
- **Entitlements already treat the plan as ended.** `activeBand` (`server/bandedSpend.ts:14-24`) requires `subscriptionCurrentTermEnd > now`; `isPaidPlanActive` (`shared/planEntitlements.ts:133-137`) does the same for catalog plans. The wallet reads Free in its own surfaces; only the raw `plan` column and this baseline count still call it paid.
- The data-quality row `paid_wallet_without_term` (`server/flowBaseline.ts:258`) does not catch it, because `subscriptionCurrentTermEnd` is present (in the past).

With the banded sale live (`BANDED_SALES_ENABLED: "true"`, `wrangler.jsonc:106`), the first cancelled or lapsed banded subscriber turns "Paying subscribers" and the plan mix into an all-time tally that can only ratchet up. The owner's measurement rule (23 Dec 2026) and D-153 require a number to state what it claims. Reproduced 27 Dec 2026 in a Vitest run against `buildFlowBaseline`: an active `mid_to_senior` wallet plus an `early_to_mid` wallet whose term ended 5 days earlier report `{"paid":2,"trialing":0,"byPlan":[{"plan":"early_to_mid","count":1},{"plan":"mid_to_senior","count":1}]}`.

**This packet supersedes the earlier registration.** PR [#5631](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5631) (branch `docs/ceo-review-paid-subscribers-20261225-a116`, opened 25 Dec 2026) carried the same finding and packet, but sat `CONFLICTING` with its required `queue checks (no two pull requests claim the same decision id)` failing because it added `docs/decisions/D-1271.md` after main's D-1271 was taken by another decision; the row never reached `docs/plans/assignments.json` (1,587 rows on `91dc60d58`). PR #5631 can be closed once this registration lands.

## What to build (`owns`)

- **`server/flowBaselineSource.ts`**: add `subscriptionStatus: string | null` and `subscriptionCurrentTermStart: Date | null` to `BaselineWalletRow` (`:18`) and select both in `loadSubscriberWallets` (`:64`), beside `subscriptionCurrentTermEnd`.
- **`shared/flowBaseline.ts`**: add one exported predicate for a wallet whose paid plan is in force:
  - a banded plan (`isBandedPlan` from `shared/acceptedAskCost.ts`) counts while the `activeBand` rule holds (`server/bandedSpend.ts:14-24`): `subscriptionStatus` is `active`, `non_renewing` or `cancelled`, `subscriptionCurrentTermStart !== null && <= now`, `subscriptionCurrentTermEnd !== null && > now`;
  - a catalog plan counts while `isPaidPlanActive` (`shared/planEntitlements.ts:133-137`) is true;
  - any other stored plan counts as not paid.
- **`server/flowBaseline.ts`**: compute `paidWallets` from that predicate (with `nowMs`) instead of `wallet.plan !== "free"`; keep `byPlan` built from the same paid set. Keep `paid_wallet_without_term` (`:258`) computed over every stored wallet with `plan !== "free"` and `subscriptionCurrentTermEnd === null`, before the active filter, so a paid plan missing its clock is still flagged and is not counted as active.
- **`server/flowBaseline.test.ts`** (red first): a cancelled banded wallet past its term end is not counted in `paid` or `byPlan`; a cancelled banded wallet inside its term is counted; an active banded wallet is counted; a lapsed catalog wallet is not counted; a stored non-free plan with null term end stays flagged by `paid_wallet_without_term` and is not counted. Update the existing subscribers test (`:493-508`) to pass `subscriptionStatus` (and term start) on its fixtures.
- **`server/flowBaselineSource.test.ts`**: the subscriber-wallet query selects `subscriptionStatus` and `subscriptionCurrentTermStart`.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. The panel copy and `shared/flowBaseline.ts`'s `subscribers` schema shape stay unchanged. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Owner reading the money panel:** "Paying subscribers" counts plans actually in force (active banded including cancelled-inside-term, and active kit plans), not former subscribers; the plan mix matches.
- **Truth:** a cancelled or lapsed banded wallet is not counted after its term end; a paid wallet missing its clock is still flagged in data quality and not counted as active.
- **No regression:** active subscribers are counted exactly as before; the trial count is untouched.
- **Read-only:** one projection on an existing query and a pure predicate; no write, schema, money movement or new dependency.
- **Reversible:** query and pure-math change only.

## Acceptance

- Red-first `server/flowBaseline.test.ts` and `server/flowBaselineSource.test.ts`; `server/flowBaseline*.test.ts` pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

## Sources

- Main `91dc60d58`: `server/flowBaseline.ts:233,235,242,258`; `server/flowBaselineSource.ts:18,64`; `server/db.ts:7571-7592`; `server/creditCycles.ts:182-193,211-215`; `server/creditLedger.ts:30`; `server/bandedGrants.ts:456-459`; `server/bandedSpend.ts:14-24`; `shared/planEntitlements.ts:133-137`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:76-78`; `server/flowBaseline.test.ts:493-508`; `shared/planFamily.ts:26`; `wrangler.jsonc:106`.
- PR [#5631](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5631) (earlier unlanded registration, superseded).
- D-018, D-019, D-153, D-437, D-434, D-200, D-085.

## Status

- ADMIN-baseline-paid-subscribers: in progress — DeepSeek V4.1 Flash 1214 Free · 312e — 2026-12-27 — branch agent/queue/admin-baseline-paid-subscribers — red-first tests 7a40176e8 (3 failed: 3 vs 2, 9 vs 3, projection missing status/term start), fix db36b7c9e (isPaidWalletInForce in shared/flowBaseline.ts; source selects subscriptionStatus + subscriptionCurrentTermStart; paid/byPlan filtered; paid_wallet_without_term over stored non-free wallets), merged origin/main c5e01efdb; focused flowBaseline tests 67/67 green; `pnpm check` clean; design-token-audit, lint-deploy-migrations, check-deploy-triggers pass; `pnpm build` exit 0; full vitest 33,422 passed / 70 skipped / 9 failed (4 scripts env: git hook templates, /var vs /private/var, origin/main pending decision file; 5 server files pass alone 56/56, none touch flowBaseline).

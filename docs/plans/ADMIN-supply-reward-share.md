# ADMIN-supply-reward-share: the admin flow-health page never shows the D-457 10% monthly supply-reward review trigger

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2027010199999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999.md) · `agent/queue/admin-supply-reward-share` · no dependencies. Implementation needs a separate assignment.

**Human:** the owner approved the supply reward (3 extra referral requests per brought-in verified employee, D-457) on one monetization guardrail: "if requests sent with rewards ever exceed 10% of paid extra-referral sends in a month, the switch goes back for review". D-473 (e) makes that observable on admin flow-health: "Admin flow-health / ledger readouts expose monthly `supply_reward` debits vs `purchased` debits so the 10% review trigger is observable." The function that computes exactly that, `readMonthlySupplyRewardShare`, exists and is unit-tested, but nothing calls it; `/admin/flow-health` shows no supply-reward number, so the owner cannot see the trigger or whether it has been met.

## Evidence (1 Jan 2027; origin/main `a5f4bb034e`; code and live probes read)

- **The guardrail and its requirement.** D-457 (3)(c): "if requests sent with rewards ever exceed 10% of paid extra-referral sends in a month, the switch goes back for review". D-473 (e): "Admin flow-health / ledger readouts expose monthly `supply_reward` debits vs `purchased` debits so the 10% review trigger is observable." `SUPPLY_REWARD_V2_ENABLED = true` (`shared/supplyReward.ts:6`) makes the slice live.
- **The reader exists and is uncalled.** `readMonthlySupplyRewardShare(db, monthKey)` (`server/supplyReward.ts:307-335`) counts `credit_spend` rows with `source` `banded:supply_reward:<band>` vs `banded:purchased:<band>` in the UTC month and returns `{ supplyRewardSends, paidExtraSends, ratio, exceedsTenPercent }`, with `exceedsTenPercent = supplyRewardSends > 0 && supplyRewardSends * 10 > paidExtraSends` (strictly over 10%, and supply sends with zero paid sends count as over). A repository-wide search (`server/`, `shared/`, `client/src/`, `scripts/`) finds only the definition and `server/supplyReward.test.ts:373-385`: no scheduled job, route, admin panel or release check calls it.
- **Flow-health has no supply-reward block.** `getReferralFlowHealth` (`server/db.ts:5072-5148`) returns `funnel`, `coverageGaps`, `coverageGapsAll`, `coverageGapsSummary`, `instrumentation`, `signInCodes` and `activationFunnel`; no supply-reward share. `/api/admin/flow-health` (`server/privateReferralRoutes.ts:2616-2631`) returns `{ health, baseline }`. `flowHealthSchema` (`client/src/pages/goal/admin-ops/adminOpsApi.ts:135-148`) has no supply-reward field, and `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx` renders no supply-reward panel (the panels are the funnel, activation funnel, sign-in code step, signup attribution, unmatched domains, baseline, company demand, response time, revenue, coverage gaps, instrumentation and reach). Nothing in `client/src/pages/goal/admin-ops/` or `client/src/components/admin/` matches `supplyReward` / `supply_reward` / `Supply reward`.
- **Live probe, 1 Jan 2027, `https://skipwait.me`** (`/api/health/ready` commitSha `9683ebdb8a2249b41038e9b2af068dfae974668c`): `GET /api/admin/flow-health` → `403 {"error":"Administrator access is required"}` (route mounted, admin-guarded); `GET /api/supply-rewards/me` → `401 {"error":"Sign in to view your referral rewards"}` (the live supply-reward slice).
- **Not covered** (1 Jan 2027, origin/main `a5f4bb034e`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): no row, packet, decision or open pull request names an admin flow-health supply-reward readout. `FLYWHEEL-supply-reward` (0256, done) is the release row; `AGENT-ACT-supply-rewards` (1428) is the agent summary route; `SUPPLY-kit-door-reward-truth` (18000) is copy; no open PR mentions supply reward. The daily money-check slice is registered as its own row `MONEY-check-supply-reward`.

## What to build (`owns`)

`server/db.ts` (only `getReferralFlowHealth` and its return shape), `server/flowHealth.test.ts`, `client/src/pages/goal/admin-ops/adminOpsApi.ts`, `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- **`server/db.ts` — add `supplyRewardShare` to `getReferralFlowHealth`.** After the existing reads, compute `readMonthlySupplyRewardShare(db, supplyRewardMonthKey(new Date(nowMs)))` (`server/supplyReward.ts:316`, `shared/supplyReward.ts`: `supplyRewardMonthKey`) for the current UTC month and return `supplyRewardShare: { monthKey, supplyRewardSends, paidExtraSends, ratio: Number.isFinite(ratio) ? ratio : null, exceedsTenPercent }`. A failed read must not fail the whole flow-health answer: fall back to `supplyRewardShare: null` (absent means not measured, never zero). Keep counts only — no person, domain or id. `getReferralFlowHealth`'s database-less default (`server/db.ts:5074`) returns `supplyRewardShare: null`.
- **`client/src/pages/goal/admin-ops/adminOpsApi.ts`** — add an optional `supplyRewardShare` block to `flowHealthSchema` (`:135-148`): `{ monthKey: z.string(), supplyRewardSends: z.number().int().nonnegative(), paidExtraSends: z.number().int().nonnegative(), ratio: z.number().nonnegative().nullable(), exceedsTenPercent: z.boolean() }.nullable().optional()`. Optional so older API answers still parse; absent or null reads as not measured.
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — a small panel (goal tokens, `OpsPanel`/`OpsMetric`, no new component library) stating for the current UTC month: supply-reward sends (extra referrals paid with a reward), paid extra-referral sends, the share when it can be computed, and the D-457 (3)(c) state: when `exceedsTenPercent` is true say that reward sends exceeded 10% of paid extra-referral sends and the switch goes back for review; when false say it is inside the 10% guardrail; when the block is absent or null say it is not measured, never zero. Include the sentence "Counts are sends, from the ledger; a month with no paid extra-referral sends with a reward send counts as over." Keep the existing panels unchanged.
- **`server/flowHealth.test.ts`** — pin that `getReferralFlowHealth` returns `supplyRewardShare` with the current UTC month's counts from a seeded store (or a `readMonthlySupplyRewardShare` stub/fixture pattern the file already uses), that a zero/zero month returns `exceedsTenPercent: false`, a reward send with zero paid sends returns `exceedsTenPercent: true`, and `ratio` is `null` when not finite; and that a failure in the share read yields `supplyRewardShare: null` without failing the rest of the health answer.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** — red-first pins: with a `supplyRewardShare` block over 10% the panel shows the review-trigger copy; at or under 10% it shows the inside-guardrail copy; with the block absent or null it shows not measured and never a zero; with the block present the existing panels stay unchanged.
- **This packet** and its row file.

**Not in scope:** `server/supplyReward.ts` (the reader exists; `getReferralFlowHealth` can import it), `server/dailyMoneyCheck.ts` and the daily check slice (row `MONEY-check-supply-reward`), the grant/unlock/spend/refund paths, `/api/admin/money-check/status`, the admin money-check page, the revenue panel, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

With `flowHealth.goal.test.tsx` seeded with a `supplyRewardShare` block over 10%, the panel renders no review-trigger text before the change; it renders it after. With the block absent or null the not-measured copy appears (and never "0" as a measured value); the existing panels stay green. The `server/flowHealth.test.ts` pins fail before `getReferralFlowHealth` returns the block and pass after.

## 10/10 precheck (D-437)

- **Any owner on the admin phone or desk:** `/admin/flow-health` states the month's supply-reward sends against paid extra-referral sends and whether the D-457 guardrail is met; older/malformed answers read as not measured, never as zero.
- **Truth (D-153):** the numbers come from the ledger (`tokenTransactions`) through the existing reader; the wording states the strict-over-10% rule and the zero-paid-send case.
- **Privacy and fairness:** counts only; no person, domain or id; no ranking, money, price or spend-rule change.
- **No new cost or risk:** one extra aggregate read in the existing admin-only health call, made optional and failure-tolerant; no schema, migration, switch, dependency or provider call.

## Acceptance

- Red-first pins fail before the change and pass after; `server/flowHealth.test.ts` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` are green together with the adjacent admin-ops tests; `pnpm check` and required CI on the exact head pass (D-082).
- `/api/admin/flow-health` returns `supplyRewardShare` for the current UTC month (or null when unreadable); the panel renders over-10%, inside-guardrail and not-measured states and never invents a zero.
- No change to supply-reward writes, the daily money check, any other admin panel, API field outside the additive `supplyRewardShare`, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `a5f4bb034e`: `shared/supplyReward.ts:6,45-47`; `server/supplyReward.ts:307-335`; `server/db.ts:5072-5148`; `server/privateReferralRoutes.ts:2616-2631`; `client/src/pages/goal/admin-ops/adminOpsApi.ts:135-148`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`.
- Tests: `server/supplyReward.test.ts:373-385`, `server/flowHealth.test.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`.
- Decisions and plans: D-457, D-473, D-065, D-437, D-153, D-434, D-200, D-085, D-515; `docs/plans/FLYWHEEL.md` §8.4.
- Live probe, 1 Jan 2027: https://skipwait.me `/api/health/ready` (`9683ebdb8a2249b41038e9b2af068dfae974668c`), `/api/admin/flow-health` `403`, `/api/supply-rewards/me` `401`.

## Status

- ADMIN-supply-reward-share: todo — registered 1 Jan 2027 by CEO review D-2027010199999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999 (D-085, D-515 stand-in). No build yet.

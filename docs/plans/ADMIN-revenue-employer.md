# ADMIN-revenue-employer: the admin revenue panel includes the live Razorpay employer unlock-credit payments

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-z27ghpq0iqzv2z7tca8gyhbdxmurmgv7yl0kd03s4dm1z7lu8385s4zbvh877havdg5oqn7bxnvxxhgb4npvee84ddcizrc2n5jhu6ezxzym79r4zr5si0d3hs6kcivfqa3qtlwpp8thzyizakwxq1d6cldxbdyg289lzb8xxd8ws8wbzoo401qk6z1rcgm4dfumcewuykgn5vhu1afh87391r7v4qngmfzb0z6gh27bv18kf7g8hraps0.md) · `agent/queue/admin-revenue-employer` · no dependencies.

**Human:** an administrator opens `/admin/flow-health` to read the revenue the product took in ("Plan and credit-pack payments", D-018). Real money from the live employer unlock-credit slice (Razorpay orders for the starter, growth and scale packs) is captured and refunded into `employerPaymentFulfillments`, but the panel reads only the legacy credit-pack rows and the banded plan rows. An honest revenue panel (D-153) shows every settled stream; when employer payments are the only revenue, today it says "No revenue recorded yet".

## Evidence

The full evidence is in the decision, recorded on origin/main `933b9e8730` (2 Jan 2027):

- **The employer slice is live money.** `POST /api/employer/unlock-credits/purchase` (`server/employerRoutes.ts:163`, mounted at `server/_core/index.ts:641`) opens a Razorpay order for `UNLOCK_CREDIT_PACKS` (`server/db.ts:8537-8541`: starter 2900 paise, growth 12900, scale 39900); live probe on 2 Jan 2027: HTTP 401 `{"error":"Sign in to use the employer tools"}`. `fulfillUnlockCreditPurchase` (`server/db.ts:9077-9115`) sets the `employerPaymentFulfillments` row `credited` with `creditedAt` and keeps `amount`/`currency` (`drizzle/schema.ts:2296-2318`); `applyEmployerUnlockRefund` (`server/db.ts:9130-9141`) adds to `refundedAmount`/`refundedCredits` and records `employerPaymentRefunds` rows.
- **The revenue summary reads only legacy packs and banded intents.** `getRevenueSummary` (`server/db.ts:7664-7682`) sums `paymentFulfillments` (credited/refunded, `:7669-7671`) and `bandedCheckoutIntents` (fulfilled, `:7677`); it reads no `employerPaymentFulfillments` or `employerPaymentRefunds` row and returns `byProvider`, `totalsByCurrency`, `refundedTotalByCurrency`, `banded`, `recordedAt`.
- **The route passes it through.** `GET /api/admin/revenue` (`server/privateReferralRoutes.ts:2659-2674`) returns `{ ...summary, banded: summary.banded ?? empty }`; live probe on 2 Jan 2027: HTTP 403 `{"error":"Administrator access is required"}` (mounted).
- **The D-018 panel shows only those fields.** `GoalAdminFlowHealth.tsx:240-297`: the panel renders banded blocks and legacy credit-pack blocks; its content shows only when `hasBanded || revenue.totalsByCurrency.length > 0 || revenue.byProvider.length > 0` (`:241`), otherwise `No revenue recorded yet` (`:287`). The subtitle (`:240`) and refunds note (`:290`) name only banded and legacy payments.
- **The client schema omits the block.** `adminApi.ts:58-63` (`bandedRevenueSchema`); `adminOpsApi.ts:158-166` (`EMPTY_BANDED_REVENUE`, `revenueSummarySchema`, `RevenueSummary`); `loadFlowHealth` (`:172-189`).
- **Tests pin the current shape.** `server/adminRevenueBanded.test.ts:111` pins the summary's exact keys; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:112-130,183,515,647,699-719` pins the panel's sections and its empty state.
- Not covered (2 Jan 2027, origin/main `933b9e8730`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `ADMIN-revenue-banded` (D-604) added only the banded block; `ADMIN-revenue-legacy-site` (D-1550) fixed only the legacy billing-site filter; `MONEY-check-employer-unlock-payments` (D-64300000000, done) and `MONEY-check-employer-credit-spend` (D-9000000000000001, done) added daily-money-check findings only; no row, packet, decision or open pull request names `employerPaymentFulfillments` in the admin revenue summary or panel.

## What to do (`owns`)

`server/db.ts`, `server/privateReferralRoutes.ts`, `server/adminRevenueBanded.test.ts`, `client/src/components/admin/adminApi.ts`, `client/src/pages/goal/admin-ops/adminOpsApi.ts`, `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

1. **`getRevenueSummary` (`server/db.ts:7664-7682`)**: add an additive `employer` block beside `banded`:
   - `totalsByCurrency`: credited `employerPaymentFulfillments` (`status = "credited"`), `sum(amount)` and `count()` by currency;
   - `byPack`: the same rows grouped by `pack` and `currency` (`sum(amount)`, count);
   - `refundedTotalByCurrency`: over the credited rows, `sum(refundedAmount)` and count of rows with `refundedAmount > 0`, by currency;
   - rows in `creating`, `provider_create_in_progress`, `pending`, `processing`, `requires_review`, `expired` or `canceled` never count; aggregate only (currency, pack, total, count — no user, order, receipt or payment id);
   - empty-database return (`:7666`) and the return (`:7682`) carry the empty block; add an exported `summarizeEmployerRevenue` beside `summarizeBandedRevenue` (`:7691`) with a stable sort (currency, then pack order starter, growth, scale).
2. **`server/privateReferralRoutes.ts` (`:2659-2674`, dep type at `:305`)**: pass the additive `employer` block through like `banded` (`employer: summary.employer ?? { totalsByCurrency: [], byPack: [], refundedTotalByCurrency: [] }`), and give the empty fallback the same block.
3. **Client**: `employerRevenueSchema` beside `bandedRevenueSchema` (`adminApi.ts:58-63`); `EMPTY_EMPLOYER_REVENUE` and `employer: employerRevenueSchema.default(EMPTY_EMPLOYER_REVENUE)` in `revenueSummarySchema` (`adminOpsApi.ts:159-166`); an "Employer unlock-credit payments" block inside the panel (`GoalAdminFlowHealth.tsx:240-297`) showing per-pack totals, currency totals and recorded employer refunds, with a `hasEmployer` check in the render condition (`:241`) so employer-only revenue is shown (never "No revenue recorded yet"), and the subtitle/refunds note (`:240`, `:290`) updated to state what is included and that parked/queued employer refunds are reconciled in the daily money check. Use `UNLOCK_PACKS` (`client/src/pages/goal/employer-billing/unlockPacks.ts:12-16`) or plain pack ids for labels; never retype a price.
4. **Red-first tests**:
   - `server/adminRevenueBanded.test.ts` (or a new `server/adminRevenueEmployer.test.ts`): credited starter/growth/scale rows and a `refundedAmount` row produce the expected `employer` block; a `pending` row and a `requires_review` row do not count; the legacy and banded assertions stand; key pin at `:111` updated;
   - `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`: `REVENUE` fixture carries an `employer` block; the panel shows employer totals and refunds; employer-only revenue shows the panel and never "No revenue recorded yet"; an older answer without `employer` still parses; a malformed `employer` fails the read.
5. **Validate.** `pnpm check`, the focused Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `server/employerRoutes.ts`, `fulfillUnlockCreditPurchase`, `applyEmployerUnlockRefund`, `server/paymentWebhooks.ts`, `server/dailyMoneyCheck.ts` (its employer findings already exist), `/api/admin/billing/ledger`, any write path in `server/db.ts`.
- Any change to schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order, or to the summary's existing fields.

## 10/10 precheck (D-437)

- **Truth (D-153):** the panel's title, subtitle, totals and empty state name exactly what is included; an employer-only revenue answer is shown as revenue, not "No revenue recorded yet".
- **Any device and entry path:** the employer block is a section inside the existing panel, same responsive grid/table patterns as the banded and legacy blocks at 390 and 1280; no layout, control or focus change.
- **No surprise:** the block is additive and aggregate-only (no person, order or payment id); existing admin response fields are unchanged; an older API answer without `employer` reads as an empty block.
- **Trust:** the daily money check keeps reconciling employer payments, refunds and credit debt; parked `requires_review` rows are not shown as revenue.

## Acceptance

- Red-first tests prove each finding: credited rows counted with and without refunds, non-credited rows excluded, employer-only revenue renders the panel, legacy/banded/empty-state pins stay green, an older and a malformed `employer` answer behave as specified; they fail before and pass after.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- ADMIN-revenue-employer: done — 77a9df265f (PR #8185 merged 2027-01-02) — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · ca55 — branch agent/queue/admin-revenue-employer. Registered by CEO review (D-085, D-515 stand-in, the money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check) in decision D-202701021300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.

# PLANS-cancelled-return-notice: the banded /plans page says nothing after a cancelled hosted checkout

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1357.md) · `agent/queue/plans-cancelled-return-notice` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/plans` taps **Claim Mid to Senior** (or buys extra referrals), lands on the secure hosted checkout, then cancels or backs out. Chargebee returns them to `/plans?payment=cancelled`. Production renders the banded plans page ("Choose your referrers.") with no notice at all — so they cannot tell from the page whether the checkout was cancelled, whether they were charged, or whether a plan started. The legacy page (only reachable with the `VITE_PLAN_FAMILY_V2=false` rollback) says "Checkout was cancelled. Nothing was charged."; the page production mounts does not.

## Evidence (27 Dec 2026; main `b9ce9197a`; live web and API `d0864f95fe3a79e9b2b1f7f32f2d60e2d9daae24`, read ~15:15Z)

- **Live readback, 390×844 and 1280×840, signed out,** `https://skipwait.me/plans?payment=cancelled`: h1 `Choose your referrers.`, zero `role="status"` elements, zero `role="alert"` elements, and no text matching "cancelled" or "Nothing was charged". On the same build and widths, `https://skipwait.me/plans?payment=pending` renders the pending recovery sentence ("We're confirming your payment…").
- **The server sends the seeker to that URL.** `server/bandedCheckoutRoutes.ts:166-168` `urlsFor()` returns `cancelUrl: ${origin}/plans?payment=cancelled` beside `redirectUrl: ${origin}/plans?payment=pending`. The plan checkout (`server/bandedCheckoutRoutes.ts:237` → `server/bandedCheckout.ts:210-211`) and the extra-referral checkout (`server/bandedCheckoutRoutes.ts:276` → `server/bandedCheckout.ts:313-314`) pass `urlsFor(req)` into the hosted page, and `server/bandedCheckoutProvider.ts:32` sets `cancel_url` on the Chargebee hosted page.
- **The default `/plans` route never reads `payment=cancelled`.** `client/src/App.tsx:79` imports `PlansV2Connected` as `PlansV2`; `:355` renders `<AppShell>{PLAN_FAMILY_V2_CLIENT ? <PlansV2 /> : <Plans />}</AppShell>`. `PLAN_FAMILY_V2_CLIENT` is true unless `VITE_PLAN_FAMILY_V2=false` (`client/src/lib/planFamilyFlag.ts:11`; `client/src/planFamilyFlagsOff.test.ts` pins true when unset).
- **`PlansV2Connected` handles only `payment=pending`.** `client/src/pages/PlansV2Connected.tsx:65-71`: `if (payment === "pending") return <Plans />;` else `<PlansV2ConnectedContent />` → `PlansV2`, which has no `payment` or `cancelled` branch (`client/src/pages/PlansV2.tsx`; its only `cancelled` text is the founding-terms line "a cancelled membership does not reopen its spot").
- **The notice exists only on the rollback page.** `client/src/pages/Plans.tsx:113` renders `<p role="status" …>Checkout was cancelled. Nothing was charged.</p>` in the legacy body, mounted only when `VITE_PLAN_FAMILY_V2=false`.
- **The test pins the legacy body directly.** `client/src/pages/plans.kit.test.tsx:228-234` renders `<Plans />` at `/plans?role=job_seeker&payment=cancelled` and asserts the status text. The default-route suite `client/src/pages/plans.paymentRecovery.test.tsx:43-44` renders `PlansV2Connected` and covers only `payment=pending`.
- **No row or open pull request covers it** (27 Dec 2026, main `b9ce9197a`; `docs/plans/rows/` and 100 open pull requests checked): `PLANS-claim-signin-return` (D-776) is the signed-out Claim return; `plans.paymentRecovery` covers `pending` only; `OFFER-early-bird-pricing-ui` is the owner-parked pricing UI; no open PR touches `PlansV2Connected.tsx` (draft PR #4111 touches `PlansV2.tsx` for the parked free-credits-card release).

## What to build (`owns`)

- **`client/src/pages/PlansV2Connected.tsx`** — read the existing `payment` query value (`:66`) and, when it is `"cancelled"`, render the honest status line on the banded page (either by passing a `paymentCancelled` flag into `<PlansV2 />` or by rendering the notice beside it — whichever keeps the page's layout intact). Keep the `payment === "pending"` → `<Plans />` swap and everything else on the component unchanged.
- **`client/src/pages/PlansV2.tsx`** — if the notice is rendered here, show it in the content column above the heading: `<p role="status" …>Checkout was cancelled. Nothing was charged.</p>`, the same sentence and `role="status"` as `Plans.tsx:113` (reuse its class recipe so it matches the page's surfaces at 390 and 1280). No new query handling beyond a boolean prop, no change to plan cards, prices, offer, claim or extra-referral logic.
- **`client/src/pages/PlansV2Connected.test.tsx`** — red-first tests: at `/plans?payment=cancelled` (signed-in and signed-out) the banded page renders heading `Choose your referrers.` and one `role="status"` with `Checkout was cancelled. Nothing was charged.` (fails before: no status today); at `/plans` and `/plans?payment=pending` no such status renders; existing tests in `plans.paymentRecovery.test.tsx` and `plans.kit.test.tsx:228-234` stay green unchanged.
- **`docs/plans/PLANS-cancelled-return-notice.md`**, **`docs/plans/rows/1623-PLANS-cancelled-return-notice.json`** — row state only.

**Not in scope:** no login rule, API, server route, schema, migration, switch, environment key, dependency, price, money, copy outside the notice, identity, privacy, legal text or ranking-order change; `Plans.tsx`'s legacy notice, the `pending` recovery swap and the rollback path are untouched. Draft PR #4111 also touches `PlansV2.tsx` (owner-parked free-credits-card release): whoever lands second merges current main and keeps the other's change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the page states exactly what happened — the checkout was cancelled and nothing was charged — in the words the product already uses for it.
- **Any entry path:** a direct visit to `/plans?payment=cancelled`, a back-button return and a cancelled or expired hosted page all show it once; `/plans` and `/plans?payment=pending` behave exactly as today.
- **Any device:** the notice sits in the page content at 390 and 1280 (no toast, no blocking dialog, no target-size rule involved); no new control is introduced.
- **Trust:** a seeker who just left a payment page gets the one fact they need on the page the provider returns them to.

## Acceptance

- Red-first tests in `client/src/pages/PlansV2Connected.test.tsx` fail before the change and pass after; existing tests in `client/src/pages/plans.paymentRecovery.test.tsx` and `client/src/pages/plans.kit.test.tsx` stay green.
- `pnpm check`, focused vitest (`client/src/pages/PlansV2Connected.test.tsx client/src/pages/plans.paymentRecovery.test.tsx client/src/pages/plans.kit.test.tsx`), `node scripts/design-token-audit.mjs`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390, signed out and signed in: `/plans?payment=cancelled` shows `Checkout was cancelled. Nothing was charged.` as `role="status"` with heading `Choose your referrers.`; `/plans` and `/plans?payment=pending` are unchanged.
- No login, API, schema, migration, switch, environment key, dependency, price, money, outside-the-notice copy, identity, privacy, legal-text or ranking-order change.

## Sources

- Live read 27 Dec 2026 ~15:15Z at 390×844 and 1280×840, signed out, `https://skipwait.me/plans?payment=cancelled` and `/plans?payment=pending` (web and API `d0864f95fe3a79e9b2b1f7f32f2d60e2d9daae24`).
- Code on main `b9ce9197a`: `client/src/App.tsx:79,355`; `client/src/lib/planFamilyFlag.ts:11`; `client/src/pages/PlansV2Connected.tsx:65-71`; `client/src/pages/PlansV2.tsx`; `client/src/pages/Plans.tsx:113`; `server/bandedCheckoutRoutes.ts:166-168,237,276`; `server/bandedCheckout.ts:210-211,313-314`; `server/bandedCheckoutProvider.ts:32`; `client/src/components/plans/bandedSales.ts:202`.
- Tests: `client/src/pages/plans.kit.test.tsx:228-234`; `client/src/pages/plans.paymentRecovery.test.tsx:43-44`; `client/src/planFamilyFlagsOff.test.ts`.
- D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- PLANS-cancelled-return-notice: done — 6315be94b — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · d273 — 2026-12-27 — branch agent/queue/plans-cancelled-return-notice. `PlansV2Connected` passes `paymentCancelled={payment === "cancelled"}` to `PlansV2`, which renders `<p role="status" data-testid="plans-cancelled-return">Checkout was cancelled. Nothing was charged.</p>` after the heading; the `payment=pending` legacy swap and `Plans.tsx:113` notice are unchanged. Red-first tests in `PlansV2Connected.test.tsx` (the two cancelled-return cases failed before and pass after; 65 tests across the four plans suites pass); `pnpm check`, `design-token-audit`, `check-deploy-triggers` and `pnpm build` pass; live readback after release.

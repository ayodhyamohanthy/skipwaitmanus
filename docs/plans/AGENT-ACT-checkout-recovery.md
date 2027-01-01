# AGENT-ACT-checkout-recovery: an agent that prepared a hosted checkout cannot confirm or read back the payment the person completed

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999992027010201.md) · `agent/queue/agent-act-checkout-recovery` · no dependencies.

**Human:** An agent acting for a signed-in person prepares a hosted Chargebee checkout (`POST /api/agent/v1/checkout-intent`) and the person completes it on the provider's page. The person's own browser, on return, confirms the payment immediately and activates the pass or credits through `/api/chargebee/subscription-recovery` or `/api/chargebee/credit-recovery` even when the webhook has not landed. The agent that prepared the checkout has no such route and cannot read its proposal's status: as far as it can tell, `awaiting_human_checkout` never changes until the webhook or the hourly reconcile job settles it.

## Evidence (2 Jan 2027; origin/main `1df2aea7d1`; code read)

- **The agent half that exists.** `POST /api/agent/v1/checkout-intent` (`server/seekerAgentRoutes.ts:7124`) prepares a hosted Chargebee checkout for a banded plan or extra referrals. Result contract `shared/agentPaymentGrants.ts:82-88`: `{ status: "awaiting_human_checkout", approvalId, hostedPageId, checkoutUrl }` (`server/agentPaymentGrants.ts:472-477` `clientResult`). `docs/AGENT_READY.md:51` documents this path and that the person completes payment on the hosted page themselves.
- **The person's confirmation on return.** `client/src/components/plans/PendingCheckoutReturn.tsx:21-44` posts `{ hostedPageId, role }` to `/api/chargebee/subscription-recovery` up to three times after a plan checkout, then shows "still confirming". `client/src/pages/goal/premium/usePremiumPayment.ts:71-80` posts `{ hostedPageId, role }` to `/api/chargebee/credit-recovery` for credit purchases. On the server, `server/chargebeeRoutes.ts:352` (`subscription-recovery`) and `:291` (`credit-recovery`) resolve the signed-in identity, prove ownership (`getSubscriptionCheckoutIntent(hostedPageId)` intent.userId; `getPaymentRecovery(identity.account.id, role, hostedPageId)`), re-read the provider's hosted page and activate/credit only a succeeded page that matches the intent, answering `activated`/`credited`, `pending`, `cancelled` or `requires_review`.
- **The agent has no confirmation, recovery or status route.** Across every `/api/agent/v1/*` route the payment family is `GET /api/agent/v1/payment-grant` (`server/seekerAgentRoutes.ts:2318`), `POST /api/agent/v1/checkout-intent` (`:7124`), `GET /api/agent/v1/credits` (`:10967`), `GET /api/agent/v1/credits/ledger` (`:10994`) and `GET /api/agent/v1/billing/receipts`; no route contains `recovery`, no confirm route exists, and no route reads `agentCheckoutProposals.status`. Replaying the same `checkout-intent` returns the same awaiting proposal (`server/agentPaymentGrants.ts:525-530`). Its only signal is `/api/agent/v1/credits` or the plan state after the webhook, or after `chargebeePendingReconcile` (its own comment: the app credits early only when the buyer came back via `credit-recovery`, `server/chargebeePendingReconcile.ts:5-13`).
- **Not covered** (2 Jan 2027, origin/main `1df2aea7d1`; rows, decisions and every open pull request's files checked): no row, decision or open PR names an agent checkout confirmation/recovery route or proposal status read. `AGENT-PAY-contracts`, `AGENT-PAY-migration`, `AGENT-PAY-backend`, `AGENT-PAY-ui` are done and `AGENT-PAY-release` is owner; the open agent-readiness PRs cover other gaps and none of this one.

## What to build (`owns`)

`server/seekerAgentRoutes.ts`, `server/agentPaymentGrants.ts`, `shared/agentPaymentGrants.ts`, `server/chargebeeRoutes.ts` (only to extract the shared recovery helper), `server/seekerAgentCheckoutRecovery.test.ts` (new), this packet and its row file.

1. **One shared owner-scoped recovery helper.** Extract the provider-page recovery logic from `server/chargebeeRoutes.ts` (`subscription-recovery` at `:352`, `credit-recovery` at `:291`) into a shared helper that takes the already-resolved `userId` and the `hostedPageId`/`approvalId`, proves ownership, re-reads the provider page and applies the same activation/crediting (`hosted_page:<id>` event id, `fulfillPayment`/`applySubscriptionEvent`, mismatch → `requires_review` + alert). Do not duplicate or reorder money logic; both person routes and the new agent route call the helper.
2. **The agent route(s).** Add an agent confirmation route (for example `POST /api/agent/v1/checkout-intent/confirm` taking the `approvalId` or `hostedPageId` from the agent's own `checkout-intent` result; `send` scope required) and, if small, a read of the grant owner's own proposal status (`GET /api/agent/v1/checkout-intent/:approvalId`). Act only on the grant owner's own proposal (`agentCheckoutProposals.userId = grant.userId` and the same grant); another user's or grant's id answers 404 and never reads or credits it. Return a typed status (`activated`/`credited`, `pending`, `cancelled`, `requires_review`); replay is idempotent and never credits twice; never return card data.
3. **Red-first tests** in `server/seekerAgentCheckoutRecovery.test.ts`: paid owned page → `credited`/`activated` once (replay no double credit); pending/cancelled → `pending`/`cancelled`; mismatch → `requires_review` + alert, no credit; another owner's `approvalId`/`hostedPageId` → 404; missing `send` scope → refused; disabled/signed-out behaves like the other agent routes; the person's two routes and the existing agent payment tests stay green.
4. **Validate.** `pnpm check`, the new test and payment/chargebee suites, `pnpm build`, and required CI on the exact head.

**Not in scope:** the person's two recovery routes' contracts, money rules (D-457), prices or checkout amounts, the webhook or pending-reconcile job, schema, migrations, switches, environment keys, dependencies, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any agent and any person:** an agent that prepared a checkout confirms the completed payment and reads the typed outcome immediately, exactly as the person's own return page does; an abandoned or failed page reads `pending`/`cancelled`; a mismatched page is `requires_review`, never credited.
- **No new money path:** only the grant owner's own proposal, only the same provider-page proof, same event id and one-time crediting, `send` scope for confirmation, no card data.
- **Truth (D-153):** the status names what the provider page says, never "paid" from an unpaid page.
- **Exact-head proof:** red-first tests fail before and pass after; required CI on the exact head (D-082).

## Acceptance

- Red-first pins fail on `origin/main` and pass after; the new suite and existing agent payment and chargebee suites pass; `pnpm check` and required CI on the exact head pass (D-082).
- An agent grant confirms its own hosted checkout and gets the same `credited`/`activated`/`pending`/`cancelled`/`requires_review` answer the person's return gets, with no double credit and no access to another owner's proposal.
- No change to money rules, prices, the person's recovery routes, webhook/reconcile, schema, migrations, switches, env keys, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `1df2aea7d1`: `server/seekerAgentRoutes.ts:2318,7124,10967,10994`; `server/agentPaymentGrants.ts:472-477,525-530`; `shared/agentPaymentGrants.ts:82-88`; `server/chargebeeRoutes.ts:291,352`; `server/chargebeePendingReconcile.ts:5-13`; `client/src/components/plans/PendingCheckoutReturn.tsx:21-44`; `client/src/pages/goal/premium/usePremiumPayment.ts:71-80`; `docs/AGENT_READY.md:51`.
- Decisions: D-443, D-178, D-141, D-475, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- AGENT-ACT-checkout-recovery: todo — registered by CEO review (D-085, D-515 stand-in) on origin/main `1df2aea7d1`, 2 Jan 2027; packet and row only, no runtime change yet.
- AGENT-ACT-checkout-recovery: in progress — DeepSeek V4 Flash · 45c8 — 2027-01-02 — branch agent/queue/agent-act-checkout-recovery.

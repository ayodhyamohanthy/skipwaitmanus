# AGENT-ACT-billing-receipts: an agent acting for a seeker cannot read the person's payment receipts (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-billing-receipts` / Tier 2 |
| Lane / branch | `agent-act-billing-receipts` / `agent/queue/agent-act-billing-receipts` |
| Packet | `docs/plans/AGENT-ACT-billing-receipts.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `a9e91d0e1`, D-1200 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
released `/billing` page (`client/src/pages/goal/plans/GoalBilling.tsx:80`) reads the person's own
settled payment receipts through `GET /api/billing/receipts?role=job_seeker` and renders the
`Receipts` section (`client/src/pages/goal/plans/GoalBillingPanels.tsx:86-115`): each settled payment
with its date, "N referral requests", provider name, provider invoice id, a `Refunded` status and
the amount (`client/src/components/plans/billingApi.ts:33-43` `receiptSchema`;
`client/src/components/plans/format.ts:17-24` `money` divides minor units by 100).

The person route (`server/privateReferralRoutes.ts:1313-1322`) is session-only: `resolveIdentity`
answers `401 {"error":"Sign in to view your receipts"}`, then role is
`req.query.role === "referrer" ? "referrer" : "job_seeker"`, it calls
`listMyPaymentReceipts(identity.account.id, role)`, sets `Cache-Control: private, no-store` and
answers `200 { receipts }`; a read failure answers `500 {"error":"We could not load your receipts"}`.
The store (`server/db.ts:4837-4842`, `listMyPaymentReceipts(userId, role = "job_seeker", limit = 50)`)
selects `{ id, provider, amount, currency, tokenCount, status, providerInvoiceId, createdAt }` from
`paymentFulfillments` (`drizzle/schema.ts:2247-2263`: `provider` varchar(32), `amount` int in minor
units, `currency` varchar(3), `tokenCount` int, `status` enum
`["pending","credited","requires_review","rejected","refunded"]`, `providerInvoiceId` varchar(255)
nullable) where `userId` is the caller, `role` is the role and `status` is in
`["credited","refunded"]`, newest first, limit clamped 1..100.

Live evidence, 24 Dec 2026 (main `a9e91d0e1`, live web `c8702c18a`, live API `83e303ed2`), with a
well-formed unusable `swa_…` grant Bearer (the API's unknown-key control
`GET /api/agent/v1/credits/ledger` answers `401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/billing/receipts` (grant Bearer) | `401 {"error":"Sign in to view your receipts"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/agent/v1/billing/receipts` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/receipts` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/credits/ledger` (control) | `401 {"error":"This agent key is not valid"}` |

The grant surface has no receipts route: `server/seekerAgentRoutes.ts` has
`/api/agent/v1/credits` (`:5265`), `/api/agent/v1/credits/ledger` (`:5285`),
`/api/agent/v1/quote` (`:3064`), `/api/agent/v1/checkout-intent` (`:3235`) and
`/api/agent/v1/subscription-cancel` (`:5382`), and no receipts route;
`shared/seekerAgents.ts:730-750` has `agentCreditsSummarySchema`/`agentCreditsResponseSchema` and
`AGENT_ERROR` (`:896-1042`) has no receipts sentence; `server/seekerAgentDeps.ts:848-858` has the
`credits` dep and no receipts dep; `client/public/llms.txt:66` lists the agent paths without a
receipts route and says "`role=referrer`, payment receipts and every purchase, checkout and refund
stay person-only"; `scripts/llmsTxt.test.ts:751` pins that sentence.

At registration (main `a9e91d0e1`), an assistant could read the seeker's balance, plan usage and
credit history (`AGENT-ACT-credits`) and cancel the renewal (`AGENT-ACT-subscription-cancel`), but
could not answer "what did I pay for and was it refunded?" — the person had to open `/billing` and
read the Receipts section by hand. No open row or pull request covers it (board and open PRs checked
24 Dec 2026): `AGENT-ACT-credits` (done), `AGENT-ACT-subscription-cancel` (done, D-1097),
`AGENT-ACT-privacy-requests` (done) and `AGENT-ACT-data-export` (done) cover other reads; open PR
#4568 registers employer tools and open PR #4319 registers resume autofill; none covers payment
receipts.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `agentBillingReceiptSchema` (strict: `id` positive int,
  `provider` string 1..32, `amount` int >= 0 in minor units, `currency` 3-letter string,
  `tokenCount` int >= 0, `status` `z.enum(["credited","refunded"])`, `providerInvoiceId`
  `z.string().max(255).nullable()`, `createdAt` ISO datetime string) and
  `agentBillingReceiptsResponseSchema = z.strictObject({ receipts: z.array(agentBillingReceiptSchema) })`
  with its inferred `AgentBillingReceiptsResponse` beside the credits schemas (`:730-750`); add
  `AGENT_ERROR.billingReceiptsUnavailable` (e.g. `"Your payment receipts are unavailable right now.
  Try again in a moment."`) beside the other store-unavailable sentences (`:1041`).
- **`server/seekerAgentRoutes.ts`**: add `GET /api/agent/v1/billing/receipts` beside the credits
  routes (`:5265-5310`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch
  is off), `agentGuard(req, res, "agent.billing_receipts_read")` and a route-level `rateLimit`
  limiter (60/min, `paymentLimit` 429 handler):
  - **any live grant** (read-only own list, like the credits and privacy-request reads; no `send`
    scope needed);
  - call `deps.billingReceipts.list(grant.userId)`; missing dep or store failure → `503 { error:
    AGENT_ERROR.billingReceiptsUnavailable }`; success → `200` no-store with
    `agentBillingReceiptsResponseSchema.parse({ receipts })` (the same rows the person's route
    returns for `role=job_seeker`, dates as ISO strings; never another account's receipt, never a
    `role=referrer` receipt, never a pending/requires_review/rejected row);
  - record an agent event (`action: "agent.billing_receipts_read"`, success/failure) with outcome
    only — never a receipt id, amount, currency, provider, invoice id or count;
  - add the `billingReceipts` dep (`{ list: (userId: number) => Promise<...> }`) to
    `SeekerAgentRouteDeps` beside `credits` (`:794-797`), documented as the same store the person
    route uses.
- **`server/seekerAgentDeps.ts`**: import `listMyPaymentReceipts` from `./db` and wire
  `billingReceipts: { list: (userId: number) => listMyPaymentReceipts(userId, "job_seeker", 50) }` in
  `createSeekerAgentSourceDeps()` beside `credits` (`:848-858`); never a second query or a second
  status rule.
- **`server/seekerAgentBillingReceipts.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCredits.test.ts`): agent switch off → 404; missing/invalid/revoked key → 401;
  lookup-only, draft-only and send grants each read the same own list; response is `{ receipts }`
  parsed by the strict shared schema with only `id`, `provider`, `amount`, `currency`, `tokenCount`,
  `status`, `providerInvoiceId`, `createdAt`; an empty list answers `{ receipts: [] }`; the store is
  always called with `grant.userId` and `job_seeker` (never another account, never `referrer`);
  store failure and missing dep → 503 `AGENT_ERROR.billingReceiptsUnavailable`; audit event carries
  no receipt id, amount, currency, provider, invoice id or count; rate limit 429; no-store header;
  no POST/PUT/DELETE route exists (buying, checkout and refunds stay person-only, D-141).
- **`client/public/llms.txt`**: change the person-only sentence at `:66` from "`role=referrer`,
  payment receipts and every purchase, checkout and refund stay person-only" to "`role=referrer`
  and every purchase, checkout and refund stay person-only", add `/billing/receipts` to the
  `/api/agent/v1/*` path list with its rules (any live grant reads the grant owner's own job-seeker
  payment receipts, newest first, read-only, no charge or credit movement), and make the acting
  sentence (`:51`) truthful: an assistant also reads that person's own payment receipts through the
  grant surface.
- **`scripts/llmsTxt.test.ts`**: update the pin at `:751` for the new person-only sentence and add a
  pin test beside the credits route pins for the new path, its rules and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1435-AGENT-ACT-billing-receipts.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's `/api/billing/receipts`
route, `listMyPaymentReceipts`, the `paymentFulfillments` table and the `/billing` Receipts section
stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker acting through an assistant:** with any live grant the assistant reads the same
  settled receipts the `/billing` Receipts section shows; without a live grant, 401; with the agent
  switch off, 404; a store error returns a typed 503 with a next step.
- **Privacy and truth:** only the grant owner's own job-seeker rows leave the route, in the same
  strict schema; no other account's receipt, no referrer receipt, no pending/rejected row and no
  user id is exposed; the audit event carries no receipt id, amount, currency, provider, invoice id
  or count; `Cache-Control: private, no-store`.
- **Person route unchanged:** `/api/billing/receipts`, `listMyPaymentReceipts`, the table and the
  `/billing` Receipts section behave exactly as today; no public response gains a field.
- **Failure stays honest:** agent switch off → 404; missing dep or store failure → 503 typed
  sentence; no silent drop and no invented receipt.

## Out of scope

Buying credits or plans, checkout, refunds, `role=referrer` receipts, the referrer wallet, the
person UI, any MCP tool, any new scope, any schema/migration, any switch or environment key, and any
change to the person route or contracts.

## Status

- Registered by CEO review (D-085; D-515 stand-in), 24 Dec 2026, main `a9e91d0e1`, live web
  `c8702c18a`, live API `83e303ed2`; build pending.
- AGENT-ACT-billing-receipts: done — 1cff6ec1b — DeepSeek V4.1 Flash 1214 · da27 — 2026-12-24 —
  branch `agent/queue/agent-act-billing-receipts`. Added `GET /api/agent/v1/billing/receipts`
  (any live grant, 60/min, no-store, `agent.billing_receipts_read` event with outcome only) reading
  the grant owner's own job-seeker receipts through `listMyPaymentReceipts(userId, "job_seeker", 50)`;
  `agentBillingReceiptSchema`/`agentBillingReceiptsResponseSchema` and
  `AGENT_ERROR.billingReceiptsUnavailable` in `shared/seekerAgents.ts`; `billingReceipts` dep wired in
  `server/seekerAgentDeps.ts` with the no-database guard; `client/public/llms.txt` lines 51 and 66
  updated (person-only sentence now "`role=referrer` and every purchase, checkout and refund stay
  person-only") and pinned in `scripts/llmsTxt.test.ts`. Red-first
  `server/seekerAgentBillingReceipts.test.ts` 13/13; related agent route suites 47/47; scoped `tsc`
  clean. Live check on the deployed release is unverified (pending deploy).

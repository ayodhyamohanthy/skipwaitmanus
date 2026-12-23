# AGENT-ACT-subscription-cancel: an agent acting for a seeker cannot cancel the person's paid plan renewal (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-subscription-cancel` / Tier 2 |
| Lane / branch | `agent-act-subscription-cancel` / `agent/queue/agent-act-subscription-cancel` |
| Packet | `docs/plans/AGENT-ACT-subscription-cancel.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `486792855`, live API `ed5a98ad1`, 22 Dec 2026, D-1097 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
person's plan is one of those money-management actions: on `/plans` (`client/src/pages/Plans.tsx:77-95,
129`; `client/src/components/plans/PlanCards.tsx:48`, **Cancel renewal**) and on `/billing`
(`client/src/pages/goal/plans/GoalBilling.tsx:109`) a signed-in seeker on an active banded plan
schedules the cancellation of the renewal they are paying for (`POST /api/chargebee/subscription-cancel`).
An agent acting for that seeker under a live grant can read their plan and credits (`AGENT-ACT-credits`)
and prepare a checkout (`checkout-intent`, AGENT-PAY), but it cannot stop the renewal — the person must
open `/plans` and press Cancel renewal by hand.

Live evidence, 22 Dec 2026 (main `486792855`, live API `ed5a98ad1`), with a well-formed unusable
`swa_` grant Bearer:

| Call | Answer |
|---|---|
| `POST https://skipwait.me/api/chargebee/subscription-cancel` (grant Bearer, body `{"role":"job_seeker"}`) | `401 {"error":"Sign in to manage your plan"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/agent/v1/subscription-cancel` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/subscription-cancel` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/credits` (control) | `401 {"error":"This agent key is not valid"}` |

The person route (`server/chargebeeRoutes.ts:271-289`): checks `deps.resolveIdentity(req)` only
(`:274` → `401 {"error":"Sign in to manage your plan"}`), calls
`deps.getUserSubscription(identity.account.id, role)` (`server/db.ts:6674-6678`, which returns only an
active or non-renewing paid wallet that carries a subscription id), answers `200 { status:
"non_renewing", currentTermEnd }` when it is already non-renewing, otherwise cancels at Chargebee
(`scheduleChargebeeSubscriptionCancellation`) and calls `deps.markSubscriptionNonRenewing`
(`server/db.ts:6680-6685`) to set non-renewing with the term end. It records the activity row
`billing.subscription_cancellation_scheduled`, and answers `404 {"error":"No active subscription was
found for this account"}`, `503 {"error":"Chargebee is not configured"}` or `502 {"error":"We could not
schedule your cancellation. Please try again."}`.

The grant surface (`server/seekerAgentRoutes.ts`, the `/api/agent/v1/*` routes) has no cancel route;
`shared/seekerAgents.ts:660-679` (`agentCreditsSummarySchema`, `agentCreditsResponseSchema`) has no
cancellation contract or sentence; `server/seekerAgentDeps.ts:757-767` reads only the grant owner's own
`job_seeker` wallet (`getTokenWallet(userId, "job_seeker")`) with no cancel dep; and
`client/public/llms.txt:66` lists the agent paths without `/subscription-cancel` and says "checkout,
refund or plan change stay person-only. " No open row or pull request covers it (open PRs checked
22 Dec 2026; the agent rows cover other actions such as `AGENT-ACT-credits`,
`AGENT-ACT-account-sessions` and `AGENT-ACT-safety-reports`, and the D-1049/D-1050/D-1060 rows give a
banded member their "Free plan" label and a Cancel renewal control on `/billing`).

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add
  `agentSubscriptionCancelResponseSchema = z.strictObject({ status: z.literal("non_renewing"),
  currentTermEnd: z.iso.datetime().nullable() })` with its inferred type beside
  `agentCreditsResponseSchema` (`:679`), and add to `AGENT_ERROR` (`:763`),
  `subscriptionCancelScope: "This agent cannot cancel your plan"` and
  `subscriptionCancelUnavailable: "Plan cancellation is unavailable right now. Try again in a moment."`
  — plain sentences with a next step, matching the credits sentences.
- **`server/seekerAgentDeps.ts`**: import `getUserSubscription`, `markSubscriptionNonRenewing` from
  `./db` (`:7`) and `scheduleChargebeeSubscriptionCancellation` from `./chargebee` (or the module the
  route imports it from), and wire a `subscription` dep in `createSeekerAgentSourceDeps()` (`:252`)
  beside `credits` (`:757`): `get: (userId) => getUserSubscription(userId, "job_seeker")`,
  `cancel: (subscriptionId) => scheduleChargebeeSubscriptionCancellation({ subscriptionId, ...runtime })`,
  `markNonRenewing: (userId, subscriptionId, currentTermEnd) => markSubscriptionNonRenewing(userId,
  "job_seeker", subscriptionId, currentTermEnd)`. Never a second store, provider call or money rule.
- **`server/seekerAgentRoutes.ts`**: add `POST /api/agent/v1/subscription-cancel` beside the credits
  routes (`:4617-4668`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch is
  off) and a route-level `rateLimit` limiter (60/min, the same `paymentLimit` handler as
  `creditsLimit`):
  - `agentGuard(req, res, "agent.subscription_cancel")`; cancelling a renewal is a money-changing step
    for the person, so it needs the existing `send` scope: `!grant.canSend` → `403 { error:
    AGENT_ERROR.subscriptionCancelScope }`.
  - call `deps.subscription.get(grant.userId)` — always the grant owner's own `job_seeker` wallet, the
    same store the person's route uses; no active subscription → `404 { error: "No active subscription
    was found for this account" }` (the store's own sentence); already `non_renewing` → `200` no-store
    with the current state and no provider call (a retry changes nothing);
  - otherwise cancel at Chargebee with the same `scheduleChargebeeSubscriptionCancellation`, mark the
    wallet with the same `markSubscriptionNonRenewing`, and answer `200` no-store
    `agentSubscriptionCancelResponseSchema.parse({ status: "non_renewing", currentTermEnd })` (the date
    as an ISO string, or null); a missing dep or provider failure answers `503 { error:
    AGENT_ERROR.subscriptionCancelUnavailable }` and nothing is charged or changed;
  - record an agent event (`action: "agent.subscription_cancel"`, success/denied/failure) whose detail
    is the resulting status only — never a card, price, term amount, subscription id or provider id.
- **`server/seekerAgentSubscriptionCancel.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCredits.test.ts`): agent switch off → 404; missing/invalid/revoked key → 401;
  lookup-only and draft-only grants → `403 AGENT_ERROR.subscriptionCancelScope`; a `send` grant
  succeeds and the store is called with `grant.userId` only (never another account's id); the response
  is no-store `{ status: "non_renewing", currentTermEnd }` with the term end as ISO or null; already
  non-renewing answers `200` with no provider call; no active subscription → 404; missing dep and
  provider failure → `503 AGENT_ERROR.subscriptionCancelUnavailable`; the audit event carries outcome
  and status only, no id, card or price.
- **`client/public/llms.txt:66`**: change "checkout, refund or plan change stay person-only" to
  "checkout and refund stay person-only", add `/subscription-cancel` to the `/api/agent/v1/*` path list,
  and state its rules in the same paragraph: `POST /api/agent/v1/subscription-cancel` needs the `send`
  scope, acts on the grant owner's own seeker plan, follows the same active-plan and once-only rules as
  the person's route, answers `{ status: "non_renewing", currentTermEnd }`, a retry changes nothing,
  404 with no active subscription, and 503 when the provider is unavailable.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the credits route pins for the path, the `send`
  scope and the truthful person-only sentence (no "plan change stay person-only").
- **This packet**: Status line and evidence.
- **`docs/decisions/D-1097.md`**: the decision file (the register's table is frozen for appends).
- **`docs/plans/tasks/1377-AGENT-ACT-subscription-cancel.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, person route, UI, switch, environment key, dependency, price, money-rule, credit
rule, legal-text, login, identity or privacy change. The person's `/plans`, `/billing`,
`POST /api/chargebee/subscription-cancel`, `getUserSubscription`, `markSubscriptionNonRenewing`, the
Chargebee call, the `/billing` banded-plan label row (`BILLING-banded-plan-label`) and every existing
agent route stay unchanged.

## 10/10 precheck (D-437)

- **Any person acting through an assistant:** with a `send` grant the assistant cancels the grant owner's
  own paid plan renewal and answers with the resulting state; with a lookup or draft grant, 403; without
  a live grant, 401; with the agent switch off, 404; a repeat call changes nothing and never cancels
  twice at the provider.
- **Privacy and truth:** the route reads and writes only the grant owner's own `job_seeker` wallet; no
  other account's plan, no card, invoice, price, payment or provider id leaves the route; the audit event
  names only the resulting status; `Cache-Control: private, no-store`.
- **Person routes unchanged:** `/plans`, `/billing`, `POST /api/chargebee/subscription-cancel`,
  `getUserSubscription`, `markSubscriptionNonRenewing` and the Chargebee call behave exactly as today;
  no public response gains a field and no money rule changes.
- **Failure stays honest:** missing dep or provider failure → 503 typed sentence with a next step and
  nothing changed; no fake "cancelled" answer and no invented term end.

## Out of scope

Resuming or undoing a cancellation, plan upgrades or downgrades, checkout, refunds, passes, gift
claims, any person UI, any new scope, any schema or migration, any switch or environment key, and any
price, credit rule or legal-text change.

## Status

- AGENT-ACT-subscription-cancel: done — 9e01ea992 — new-provider-19/deepseekv4.1-flash-1214 · 11ae — 2026-12-22 — branch agent/queue/agent-act-subscription-cancel (D-443 (2), D-1097). Adds `POST /api/agent/v1/subscription-cancel` behind `deps.enabled()` (404 `Not found`), `agentGuard` and a 60/min limiter: cancelling a renewal needs the `send` scope (403 `AGENT_ERROR.subscriptionCancelScope`), reads the grant owner's own `job_seeker` wallet through `deps.subscription.get(grant.userId)` wired to `getUserSubscription`, answers 404 `No active subscription was found for this account` when there is none, answers 200 no-store `{ status: "non_renewing", currentTermEnd }` with no provider call when already non-renewing, otherwise cancels at Chargebee through the same `scheduleChargebeeSubscriptionCancellation` and marks the wallet with the same `markSubscriptionNonRenewing`, answering 200 no-store `{ status: "non_renewing", currentTermEnd }` (ISO date or null); a missing dep or provider/store failure answers 503 `AGENT_ERROR.subscriptionCancelUnavailable` and changes nothing. One audit event per call (`agent.subscription_cancel`) names only the resulting status (`non_renewing`) or the missing-scope sentence, never a card, price, term amount, subscription id or provider id. `shared/seekerAgents.ts` adds `agentSubscriptionCancelResponseSchema` and the two `AGENT_ERROR` sentences; `server/seekerAgentDeps.ts` wires the `subscription` dep; `client/public/llms.txt` changes the sentence to "checkout and refund stay person-only", adds `/subscription-cancel` and its rules, and `scripts/llmsTxt.test.ts` pins them. No schema, migration, person route, UI, switch, environment key, dependency, price, money-rule, credit-rule, legal-text, login, identity or privacy change. Proof: 11 red-first tests in `server/seekerAgentSubscriptionCancel.test.ts` failed before the route then pass (11/11); focused `seekerAgentCredits` 10/10 and `scripts/llmsTxt` 53/53; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 30,874 passed / 70 skipped with 10 failures that are the pre-existing macOS script flakes (3, also failing on main) and load flakes that pass alone (7/7). Unverified until deploy: live `POST /api/agent/v1/subscription-cancel` with an unknown valid-shaped key answers 401 (not 404) and live `/llms.txt` names the route.
- Registered by CEO review (D-085; D-515 stand-in), 22 Dec 2026, main `486792855`, live API
  `ed5a98ad1`; build pending.

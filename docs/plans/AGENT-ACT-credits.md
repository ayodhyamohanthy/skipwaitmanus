# AGENT-ACT-credits: an agent acting for a seeker cannot read the person's referral balance, plan usage or credit history (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-credits` / Tier 2 |
| Lane / branch | `agent-act-credits` / `agent/queue/agent-act-credits` |
| Packet | `docs/plans/AGENT-ACT-credits.md` |
| Depends on | none (shares `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `client/public/llms.txt` and `scripts/llmsTxt.test.ts` with the open agent rows; whoever lands second merges current main and keeps both changes) |
| Checked | main `4ab702cff` (live API `29163acb2`, web `194643ed1`), 20 Dec 2026, D-904 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
A seeker's referral balance, plan usage and credit history are live signed-in reads: the goal
shell's balance pill reads `GET /api/credits/summary?role=job_seeker` (D-048 phase 3), Plans and a
referral request read the same summary, and the plans Billing history reads
`GET /api/credits/ledger` (`shared/creditLedger.ts`). Both routes check the session only, and the
grant API has no credits or ledger route, so an assistant acting for the person cannot answer
"how many referrals do I have left?", read the plan use or show the person's own referral history
— even though it can draft and request sends against that same wallet.

Live evidence, 20 Dec 2026 (API `29163acb2`, web `194643ed1`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/credits/summary?role=job_seeker` | `401 {"error":"Sign in to view your referral credits"}` (route ignores the grant bearer; session only) |
| `GET https://skipwait.me/api/credits/ledger` | `401 {"error":"Sign in to view your credit history"}` |
| `GET https://skipwait.me/api/billing/receipts` | `401 {"error":"Sign in to view your receipts"}` |
| `GET https://skipwait.me/api/agent/v1/credits` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/credits/summary` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/credits/ledger` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (same Bearer) | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |

Code facts on main `4ab702cff`:

- `server/privateReferralRoutes.ts:1220` — `GET /api/credits/summary`: session-only
  `deps.resolveIdentity`; reads `role` (`job_seeker` unless `referrer`); calls
  `deps.reconcileCardValidation` for `job_seeker` (a Chargebee provider re-read that fails open);
  calls `deps.getCreditSummary?.(id, role)` (wired at `server/_core/index.ts:419` to
  `db.getTokenWallet`) and, fail-open for `job_seeker`, `deps.getOpenAskSlots(id, Date.now())`
  (`shared/openAskSlots.ts` `openAskSlotsSchema`: plan, planLabel, open, cap, full, nextPlan);
  answers `private, no-store` `{ summary }` with `slots` merged in when present.
- `:1251` — `GET /api/credits/ledger`: session-only; `creditLedgerQuerySchema`
  (`shared/creditLedger.ts:132-135`: role default `job_seeker`, limit default 50, 1 to 100);
  calls `deps.listCreditLedger ?? listCreditLedger` and answers
  `creditLedgerResponseSchema.parse({ entries })` (`shared/creditLedger.ts:127`; each entry has
  id, kind, signed credits, bucket, reference `{ type, id }` or null and createdAt; hidden
  invite-reward-pending rows never appear).
- `server/db.ts:6467` `getTokenWallet(userId, role)` ensures/reconciles the wallet in one
  transaction and returns `CreditSummary` (`:5897`: plan, monthlyAllowance,
  monthlyCreditsRemaining, purchasedCreditsRemaining, promoCreditsRemaining, promoExpiresAt,
  promoStatus, promoOfferActive, totalAvailable, cycleKey, subscriptionStatus,
  subscriptionCurrentTermEnd, optional ledger block, cardValidated, freeCreditsLocked);
  `:6481` `listCreditLedger(userId, role, limit)` returns the caller's own rows newest first,
  limit 1 to 100. `shared/creditLedger.ts:60-128` holds `creditsLedgerSchema`,
  `creditLedgerEntrySchema` and `creditLedgerResponseSchema`.
- The person's UI reads these routes: `client/src/hooks/useCreditBalance.ts:38` (balance pill),
  `client/src/pages/Plans.tsx:63`, `client/src/pages/ReferralRequest.tsx:183`,
  `client/src/components/plans/BillingHistory.tsx:2` and
  `client/src/components/plans/billingApi.ts:55`.
- `server/seekerAgentRoutes.ts` has 68 `/api/agent/v1/*` routes and none for credits or the
  ledger; `shared/seekerAgents.ts` has no credits schema; `client/public/llms.txt` mentions
  `/credits` 0 times. The existing `POST /api/agent/v1/checkout-intent` (AGENT-PAY-backend,
  behind `AGENT_PAYMENT_GRANTS_ENABLED = false`) starts a purchase proposal and cannot read the
  balance; `AGENT-PAY-*` rows cover payment grants, not this read.
- No open row or pull request covers it: D-869 (`AGENT-ACT-alert-channels`), D-874
  (`AGENT-ACT-company-suggestions`), D-878/PR #3700 (notifications), D-867 (DMs), D-885 (landed
  journey), D-889 (referral proof), D-895 (invite links), D-863 (ATS consent), D-899/PR #4037
  (account preferences), D-898/ENTRY-circles and the open `AGENT-PAY-*` rows cover other
  surfaces; the board and open pull requests were checked 20 Dec 2026.

What a seeker hits: the person asks their assistant "how many referrals do I have left?", "why
was a referral used?" or "show my referral history". The assistant can draft and request a send
but cannot read the wallet summary or the person's own ledger rows, so the person must open the
account menu or Plans to check. D-836 (saved roles), D-846 (resume upload), D-847 (circles), D-858
(verified employers), D-863 (ATS consent), D-869 (alert channels), D-874 (company suggestions),
D-878 (notifications), D-889 (referral proof), D-895 (invite links) and D-899 (account
preferences) registered or are registering the other missing agent actions; this is the parallel
missing read for the wallet and credit history.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add two read-only routes on the existing grant surface, each
  behind the existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit
  route-level `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call
  caps:
  - `GET /api/agent/v1/credits`: any live grant (no scope); calls
    `deps.credits.summary(grant.userId)` and answers `200 { summary }` parsed with the shared
    strict schema. The wallet is always the grant owner's `job_seeker` wallet: no `role` query is
    accepted and a `role=referrer` query never reaches the store (an agent never acts as a
    referrer). The view carries the person's `CreditSummary` fields listed above (dates as ISO
    strings) plus the optional fail-open `slots` object when `getOpenAskSlots` succeeds; the
    agent route does not call `reconcileCardValidation` (no Chargebee provider call) and moves no
    credits.
  - `GET /api/agent/v1/credits/ledger`: any live grant; accepts an optional `limit` query only
    (integer 1 to 100, default 50; an unknown query parameter such as `role` is rejected) and
    calls `deps.credits.ledger(grant.userId, limit)`, fixed `job_seeker`, returning
    `200 { entries }` parsed with `creditLedgerResponseSchema` (the grant owner's own rows,
    newest first, hidden rows excluded). An invalid limit answers 400
    `"Choose a page size of 1 to 100"`.
  - Map a missing dep or any store failure to 503 with the person's plain fallback messages
    (`"We could not load your referral credits"` / `"We could not load your credit history"`).
    Do not re-implement wallet reconciliation, the ledger query, its hidden-kind filter or its
    schemas.
  - Record one audit event per call (`agent.credits_summary`, `agent.credits_ledger`) with
    outcome `success` / `denied` / `failure`; the detail names only the ledger `limit` on a
    successful ledger read and never a balance, amount, plan, reference id, provider id or
    another account's data.
- **`server/seekerAgentDeps.ts`**: add an optional `credits` dep
  (`summary(userId)`, `ledger(userId, limit)`) to `SeekerAgentRouteDeps` in
  `server/seekerAgentRoutes.ts`; wire it in `createSeekerAgentSourceDeps()` to
  `getTokenWallet(userId, "job_seeker")` plus the fail-open `getOpenAskSlots(userId, Date.now())`
  and to `listCreditLedger(userId, "job_seeker", limit)` (the same functions the person's routes
  use; an `getOpenAskSlots` failure omits `slots`, never fails the summary), and add `"credits"`
  to the function's return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add strict `agentCreditsSummarySchema` and
  `agentCreditsResponseSchema` (the whitelisted `CreditSummary` view and `{ summary }`; dates as
  ISO strings, optional `slots` matching `openAskSlotsSchema`; never a user id, provider id,
  card or payment field) so the agent view is one contract. The ledger reuses
  `creditLedgerResponseSchema` from `shared/creditLedger.ts` unchanged.
- **`server/seekerAgentCredits.test.ts`**: red-first route tests — any live grant reads its own
  summary (`getTokenWallet` called with the grant owner and `job_seeker`, `slots` merged when
  available and omitted when `getOpenAskSlots` fails); any live grant reads the own ledger with
  default limit 50 and explicit limits 1 to 100 (`listCreditLedger` called with the grant owner,
  `job_seeker` and the limit); `role=referrer` or another role query never changes the wallet
  role and/or is rejected; an invalid limit answers 400 with the plain message; the agent switch
  off answers 404 before identity or store work; revoked, expired, paused grants and calls over
  the per-grant cap are refused as the existing routes refuse them; an unavailable store answers
  503; no Chargebee reconcile call is made; each success, denial and failure records its audit
  event with only the ledger limit on a successful ledger read and no balance, amount or
  reference.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/credits` and `GET
  /api/agent/v1/credits/ledger` on the grant REST surface (any live grant reads the grant owner's
  own referral balance, plan usage and credit history; the wallet is always the person's
  job-seeker wallet; the read is read-only and moves no credits), and make line 51 truthful: an
  assistant also reads that person's own referral balance, plan usage and credit history through
  the grant surface; buying credits or plans, checkout, refunds, payment receipts and the
  referrer wallet stay outside the agent surface (the existing agent-pay switch governs payment
  proposals).
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Buying credits or plans, checkout, spend grants, refunds, payment
receipts (`/api/billing/receipts`), the referrer wallet (`role=referrer`), MCP tools, schema,
migration, new scope, switch, environment key, dependency, price, money, login, identity, privacy
or legal-text change. The person's own credit-summary, ledger and receipt routes and the wallet
store stay unchanged; agents still never buy credits or plans (D-141).

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can read the same balance, plan use and ledger the person sees in the shell pill and
  Plans, with the same strict rows and plain errors.
- **Truth:** the agent gets the store's own wallet summary and ledger rows through the same
  functions the person's routes call; `totalAvailable` and the ledger reconcile; a failed ledger
  request is an error with a next step, never a 0 balance.
- **Money and consent:** strictly read-only; no purchase, checkout, plan change, refund, spend
  cap or credit movement; no Chargebee provider call from the agent route; the existing
  agent-pay proposal path is untouched and still behind its switch.
- **Failures stay honest:** invalid limit, the agent switch off, a revoked/expired/paused grant,
  a rate limit and an unavailable store each answer a typed error with the next step; a missing
  `slots` count omits the field instead of failing the summary.
- **Privacy:** only the grant owner's own job-seeker summary and ledger entries leave the API;
  no other user, referrer wallet, payment receipt, invoice id, card state or personal data is
  returned; the audit detail carries no balance, amount, plan or reference.

## Acceptance

- Red-first `server/seekerAgentCredits.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentCredits`, `seekerAgentRequests`, `seekerAgentAlerts`,
  `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`, `seekerAgentAlertChannels`,
  `seekerAgentCompanySuggestions`), `server/creditLedgerRoutes.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/credits` and `GET
  https://skipwait.me/api/agent/v1/credits/ledger` with an unknown valid-shaped key answer 401
  (routes exist, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant reads the summary balance, reads the ledger with default and
  bounded limits, sees an invalid limit refused, and sees another user's wallet and
  `role=referrer` refused (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, refund,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `29163acb2`, web `194643ed1`): `GET
  https://skipwait.me/api/credits/summary?role=job_seeker` and `GET
  https://skipwait.me/api/credits/ledger` with a well-formed `swa_` bearer (401 session-only
  messages); `GET /api/agent/v1/credits`, `/credits/summary` and `/credits/ledger` (404 each);
  `GET https://skipwait.me/api/agent/v1/requests` with the same bearer (401 `This agent key is
  not valid`); `GET https://skipwait.me/llms.txt`.
- `server/privateReferralRoutes.ts:1220,1251,1262`; `server/db.ts:5897,6467,6481`;
  `shared/creditLedger.ts:60-135`; `shared/openAskSlots.ts`; `server/_core/index.ts:419`;
  `server/seekerAgentRoutes.ts`; `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts`;
  `client/src/hooks/useCreditBalance.ts:38`; `client/src/pages/Plans.tsx:63`;
  `client/src/pages/ReferralRequest.tsx:183`;
  `client/src/components/plans/BillingHistory.tsx:2`;
  `client/src/components/plans/billingApi.ts:55`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-048, D-079, D-219, D-367, D-475, D-620, D-627,
  D-629, D-630, D-634, D-635, D-640, D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847,
  D-858, D-863, D-867, D-869, D-874, D-878, D-885, D-889, D-895, D-899, D-085.

## Status

- AGENT-ACT-credits: done — 675c2f1bc — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6ff0 — 2026-12-20 — branch agent/queue/agent-act-credits. `GET /api/agent/v1/credits` (any live grant: the grant owner's own job-seeker `CreditSummary` view including the optional fail-open open-ask `slots`, through `getTokenWallet(userId, "job_seeker")` and `getOpenAskSlots`, no `role` query, no Chargebee `reconcileCardValidation` call and no credit movement) and `GET /api/agent/v1/credits/ledger` (any live grant: optional `limit` 1 to 100 default 50, fixed `job_seeker`, unknown query parameters rejected with 400 `Choose a page size of 1 to 100`, through `listCreditLedger(userId, "job_seeker", limit)` and `creditLedgerResponseSchema`) act for the grant owner through the existing agent switch, `agentGuard` and a 30/min rate limiter; strict `agentCreditsSummarySchema`/`agentCreditsResponseSchema` live in `shared/seekerAgents.ts`; the signals `agent.credits_summary`/`agent.credits_ledger` name only the ledger limit (never balances, amounts, plans or references); `client/public/llms.txt` lists both routes and truthful rules. No schema, migration, new scope, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change.
- Evidence: red-first `server/seekerAgentCredits.test.ts` failed before the routes existed (9 failed / 1 passed; both routes answered 404); 10 tests pass after. Focused suites (`seekerAgentCredits`, `seekerAgentRequests`, `seekerAgentAlerts`, `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`, `seekerAgentAlertChannels`, `seekerAgentCompanySuggestions`, `seekerAgentPreferences`, `creditLedgerRoutes`, `llmsTxt`) 11 files / 290 tests pass; `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` pass on the branch merged with main `d218554fa`. Full local vitest on the branch merged with main `984f03826`: 27,848 passed, 70 skipped, 11 failed — the three known macOS path/temp-hook script tests (`branchHygiene`, `syncClone`, `syncTidy`) and eight load flakes that all pass in isolation (`groupPlanDelegationRoutes`, `jobCatalogRoutes`, `jobExplorerRoutes`, `referralCircles`, `referralDrives`, `seekerAgentPreferences`, `seekerAgentRequests`, `reviewerLogin`; 8 files / 331 tests pass). Real-server/MySQL proof on the local e2e database: a signed-in `POST /api/seeker/agents` grant reads `/api/agent/v1/credits` (summary totalAvailable 7 matching `getTokenWallet`, plan free, slots present, no identity fields), reads `/api/agent/v1/credits/ledger?limit=10` (the owner's two rows newest first, under the limit, the other user's ledger row absent), reads the default ledger (limit 50), gets 400 `Choose a page size of 1 to 100` for limit 0, limit 101, `role=referrer` and `limit=10&role=referrer`, and the audit rows name only `limit 10`/`limit 50` with no balance, amount or reference; all fictional rows removed. Live post-deploy readback (`GET /api/agent/v1/credits` and `/credits/ledger` with an unknown valid-shaped key answer 401 and `/llms.txt` names the routes) is reported after deploy.

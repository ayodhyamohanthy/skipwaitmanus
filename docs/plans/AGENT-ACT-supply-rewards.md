# AGENT-ACT-supply-rewards: an agent acting for a seeker cannot read the person's referral-reward summary (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-supply-rewards` / Tier 2 |
| Lane / branch | `agent-act-supply-rewards` / `agent/queue/agent-act-supply-rewards` |
| Packet | `docs/plans/AGENT-ACT-supply-rewards.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `cb809797e`, D-1044 (see Re-sync) |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
released `/share` page (`GoalShareHub`, D-450/D-561) shows a signed-in person **"People you brought
in"**: the person's own referral-reward summary fetched from `GET /api/supply-rewards/me`
(`client/src/pages/goal/seeker-small/GoalShareHub.tsx:27`), rendering Verified referrers, People
helped by them, Extra referral requests remaining, Companies unlocked this month (UTC), pending
first-decision count and next reward expiry (`:57-66`), with "Private totals only. No employee
names or individual activity are shown." The section is on while `SUPPLY_REWARD_V2_ENABLED = true`
(`shared/supplyReward.ts:6`, D-450/D-457/D-473; `GoalShareHub.tsx:121,162`).

The person route (`server/privateReferralRoutes.ts:1282-1291`) answers `404 {"error":"Supply rewards
are not available yet"}` before identity or any read while `SUPPLY_REWARD_V2_ENABLED` is false;
otherwise it checks the session identity only (`deps.resolveIdentity(req)` → `401 {"error":"Sign
in to view your referral rewards"}`), calls `deps.getSupplyRewardSummary ?? db.getSupplyRewardSummary`
(`server/db.ts:6121`), and answers `200` no-store with `supplyRewardSummarySchema.parse(summary)`
(`:1289`); any read failure answers `500 {"error":"We could not load your referral rewards"}`. The
strict contract (`shared/supplyReward.ts:31-44`) is an aggregate-only snapshot:
`verifiedReferrersBroughtIn`, `pendingFirstDecisionCount`, `peopleHelpedByThem`,
`activeRewardRequestsRemaining`, `nextExpiresAt`, `monthlyCompaniesUnlocked`,
`monthlyCompaniesCap` — "Private aggregate snapshot only; no invitation, employee or per-grant
fields." The reward rules are `requestsPerCompany: 3`, `monthlyCompaniesCap: 3`, `expiryDays: 90`,
no cash value, non-refundable, non-transferable, non-convertible (`:7-14`).

Live evidence, 21 Dec 2026, with a well-formed unusable `swa_…` grant Bearer (the API's unknown-key
control `GET /api/agent/v1/requests` answers `401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/supply-rewards/me` (grant Bearer) | `401 {"error":"Sign in to view your referral rewards"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/agent/v1/supply-rewards` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/supply-reward` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

The grant surface (`server/seekerAgentRoutes.ts`, 102 `/api/agent/v1/*` routes on main) has no
supply-rewards route; `shared/seekerAgents.ts` has no supply-reward error or response wrapper
(`AGENT_ERROR` starts at `:679`); `server/seekerAgentDeps.ts` has no supply-reward dep (its
`credits` dep at `:696-706` reads the wallet and ledger only); `client/public/llms.txt:51` and `:66`
never mention supply rewards (0 matches). No open row or pull request covers it (board and open PRs
checked 21 Dec 2026; the other agent rows cover other actions such as `AGENT-ACT-credits`,
`AGENT-ACT-personal-invite`, `AGENT-ACT-company-claim`, `AGENT-ACT-trust-score`,
`AGENT-ACT-best-bets`), and no decision keeps the summary person-only.

What a person hits: they ask their assistant "how many verified referrers did my invitations bring
in?" or "how many extra referral requests do I have left from company invitations?", and the
assistant can read their wallet and credit ledger through the grant API but cannot read the
supply-reward summary the `/share` page shows; the person must open `/share` and read it by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: import `supplyRewardSummarySchema` from `@shared/supplyReward`
  (never copy its fields into a second schema) and add
  `agentSupplyRewardsResponseSchema = z.strictObject({ summary: supplyRewardSummarySchema })` with
  its inferred `AgentSupplyRewardsResponse` beside the credits schemas (`agentCreditsResponseSchema`
  at `:125`); add `AGENT_ERROR.supplyRewardsUnavailable` beside the other store-unavailable
  sentences (e.g. `"We could not load your referral rewards right now. Try again in a moment."`).
- **`server/seekerAgentRoutes.ts`**: add `GET /api/agent/v1/supply-rewards` beside the credits read
  routes (`:4617-4636`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch
  is off), the supply-reward switch (`deps.supplyRewards?.enabled()` false → `404 { error: "Supply
  rewards are not available yet" }`, the person route's gate before identity) and
  `agentGuard(req, res, "agent.supply_rewards_read")` with a route-level `rateLimit` limiter
  (60/min, `paymentLimit` 429 handler, like `creditsLimit`):
  - **any live grant** (read-only aggregate summary of the grant owner's own invitations; no scope
    check beyond a live grant, matching the person route and the credits read);
  - call `deps.supplyRewards.summary(grant.userId)`; missing dep or store error → `503 { error:
    AGENT_ERROR.supplyRewardsUnavailable }`; success → `200` no-store with
    `agentSupplyRewardsResponseSchema.parse({ summary })` (the exact aggregate-only shape the person
    route returns, wrapped like `/api/agent/v1/credits` answers `{ summary }`; never invitation,
    employee, per-grant or ledger fields);
  - record an agent event (`action: "agent.supply_rewards_read"`, success/failure) with outcome only
    — never a count, invitation, employee or per-grant detail.
  - add the `supplyRewards` dep (`{ enabled: () => boolean; summary: (userId: number) =>
    Promise<SupplyRewardSummary> }`) to `SeekerAgentRouteDeps` beside `credits`, documented as the
    same store and switch the person route uses.
- **`server/seekerAgentDeps.ts`**: import `getSupplyRewardSummary` from `./db` (`:5-12` import list)
  and `SUPPLY_REWARD_V2_ENABLED` from `../shared/supplyReward`, and wire `supplyRewards: { enabled:
  () => SUPPLY_REWARD_V2_ENABLED, summary: (userId: number) => getSupplyRewardSummary(userId) }` in
  `createSeekerAgentSourceDeps()` (list at `:244`); never a second summary query or reward rule.
- **`server/seekerAgentSupplyRewards.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCredits.test.ts`): agent switch off → 404; supply-reward switch off → 404 before
  any store call; missing/invalid/revoked key → 401; lookup-only, draft-only and send grants each
  read the same own summary; response is `{ summary }` parsed by the strict shared schema with only
  the seven aggregate fields; store failure and missing dep → 503
  `AGENT_ERROR.supplyRewardsUnavailable`; the store is always called with `grant.userId` (never
  another account); audit event carries no count, invitation or employee detail; rate limit 429;
  no-store header.
- **`client/public/llms.txt`**: add reading the grant owner's own referral-reward summary to the
  acting sentence (`:51`) and list `/supply-rewards` in the `/api/agent/v1/*` path list and rules
  (`:66`) with its exact rules: any live grant, returns `{ summary }` with the same seven
  aggregate-only fields and the same three-per-company / three-companies-a-month / 90-day rules,
  no invitation, employee or per-grant identity, no cash value, not refundable, transferable or
  convertible, 404 when the supply-reward switch is off, and it is a read only — claiming or
  changing rewards stays in the person's own signed-in session.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the credits route pins for the new path, its
  aggregate-only rules and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1360-AGENT-ACT-supply-rewards.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's `/api/supply-rewards/me`
route, `getSupplyRewardSummary`, `supplyRewardSummarySchema`, the reward rules, the wallet/credits
routes, MCP tools and the `/share` UI stay unchanged.

## 10/10 precheck (D-437)

- **Any person acting through an assistant:** with any live grant the assistant reads the same
  aggregate-only reward summary the person sees on `/share`; without a live grant, 401; with the
  feature or agent switch off, 404; a store error returns a typed 503 with a next step.
- **Privacy and truth:** only the grant owner's own aggregate counts leave the route, in the same
  strict seven-field schema; no invitation, employee, per-grant or ledger row is exposed; the
  summary states no cash value and cannot be spent, transferred or converted; the audit event
  carries no counts or identities; `Cache-Control: private, no-store`.
- **Person route unchanged:** `/api/supply-rewards/me`, `getSupplyRewardSummary`,
  `supplyRewardSummarySchema`, the reward rules and the `/share` page behave exactly as today; no
  public response gains a field.
- **Failure stays honest:** agent switch off → 404; supply-reward switch off → 404; missing dep or
  store failure → 503 typed sentence; no silent drop and no invented number.

## Out of scope

Changing or claiming rewards (person-only wallet/ledger paths), the credit ledger and balance
routes (`AGENT-ACT-credits`), company invitation creation/revocation, any MCP tool, any new scope,
any schema/migration, any switch or environment key, and any change to the person UI or reward
rules.

## Re-sync (D-202)

Re-synced by Freebuff · d9de on 22 Dec 2026 against main `cb809797e`, D-1044 (the kept row; the duplicate D-1051 was dropped by PR #4480). Newer decisions checked:

- D-1044 registers this row and is its governing ruling; the packet already matches it (no scope change).
- D-1040, D-1043, D-1045, D-1046, D-1047, D-1048 and D-1051 (dropped duplicate of D-1044) concern the referrer queue pass dialog, the stale pass pick, the conversation accept-step focus and the `REFER-queue-phone-decision` block. None touches this packet, the agent API, the supply-reward summary or `client/public/llms.txt`.
- D-1049 and D-1050 register `BILLING-banded-plan-label`; D-1039 parks unapplied Chargebee events and matches cancellations to the granted term; D-1041 rules on stored bare location codes; D-1042 makes a registration landing not count as a row landing. None changes this packet.
- `syncedTo` is D-1044 in `docs/plans/assignments.json` and this row's task file.

## Status

- Registered by CEO review (D-1044), 21 Dec 2026, main `fcaa46f28`; build pending.
- Re-synced 22 Dec 2026 by Freebuff · d9de: D-1040 to D-1051 checked; only D-1044 governs this row and the packet matches it; `syncedTo` D-1044 (docs only; D-1051 was a dropped duplicate of D-1044, PR #4480).
- `syncedTo` fix — Kimi k3.1 pro · 4000 — 22 Dec 2026 — branch `agent/queue/assignments-syncedto-supply-rewards`: the picker refused every claim with `docs/plans/assignments.json is invalid: task AGENT-ACT-supply-rewards: syncedTo D-1051 is not an entry in docs/DECISIONS.md`, because D-1037 (PR #4480) dropped the duplicate D-1051 after this row landed with `syncedTo` D-1051. D-1044 registers this row, so `syncedTo` is D-1044 in `docs/plans/assignments.json` and `docs/plans/tasks/1360-AGENT-ACT-supply-rewards.json`, and this packet's Checked row and Re-sync note read D-1044. Docs only: no row status, scope, code, switch or decision text changed.
- `AGENT-ACT-supply-rewards`: done — 13eb96461 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 2ec7 — 2026-12-22 — branch agent/queue/agent-act-supply-rewards. `GET /api/agent/v1/supply-rewards` answers any live grant with the grant owner's own aggregate referral-reward summary (`{ summary }` parsed by `agentSupplyRewardsResponseSchema`, reusing `supplyRewardSummarySchema`; the seven aggregate fields only) through the same `getSupplyRewardSummary` store and `SUPPLY_REWARD_V2_ENABLED` switch the person route uses, behind `deps.enabled()`, `agentGuard` and a 60/min limiter; 404 when either switch is off (the supply-reward gate before identity), 401/403/429 as the existing routes, 503 `AGENT_ERROR.supplyRewardsUnavailable` on a missing dep or store failure, no-store on every reply, and an `agent.supply_rewards_read` audit event with an outcome only. `client/public/llms.txt` lists the route and truthful rules and `scripts/llmsTxt.test.ts` pins them. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change; the person route, store, reward rules and `/share` UI are unchanged.
- Evidence: red-first `server/seekerAgentSupplyRewards.test.ts` failed before the route existed (12 failed; the route answered 404 and the shared exports were missing); 12 tests pass after, with `seekerAgentCredits`, `seekerAgents`, `supplyReward` (76 tests) and `scripts/llmsTxt.test.ts` (50 tests) green. `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` pass on the branch merged with main `622ec2dbe`; full local Vitest on that merge: 29,495 passed, 70 skipped, 8 failed — the three known macOS path/temp-hook script tests (`branchHygiene`, `syncClone`, `syncTidy`), four load flakes that pass in isolation (`passRecovery`, `requestShareRoutes`, `installBar`, `goalPostOpportunity`) and one pre-existing main-side failure (`client/src/pages/explore/jobAsk.test.tsx`, BUG-3729, reproduced on origin/main `aa2490204`). Exact-head CI, landing and the live post-deploy readback remain for the landing.

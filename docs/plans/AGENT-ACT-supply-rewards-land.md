# AGENT-ACT-supply-rewards-land: the AGENT-ACT-supply-rewards row is done on main, but its build PR #4493 never landed and the agent route is not live (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-supply-rewards-land` / Tier 2 |
| Lane / branch | `agent-act-supply-rewards-land` / `agent/queue/agent-act-supply-rewards-land` |
| Packet | `docs/plans/AGENT-ACT-supply-rewards-land.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `f27a30229`, D-1100 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
person's `/share` page shows **"People you brought in"** from `GET /api/supply-rewards/me`
(`client/src/pages/goal/seeker-small/GoalShareHub.tsx:27`), and the row `AGENT-ACT-supply-rewards`
was registered to add the agent read `GET /api/agent/v1/supply-rewards` (packet
`docs/plans/AGENT-ACT-supply-rewards.md`).

The build exists in PR #4493 (`agent/queue/agent-act-supply-rewards`, head `c75ddca099`): commits
`8503ce4e2` (route `/api/agent/v1/supply-rewards` in `server/seekerAgentRoutes.ts`, the dep in
`server/seekerAgentDeps.ts`, the schema and error in `shared/seekerAgents.ts`, the test
`server/seekerAgentSupplyRewards.test.ts`) and `368afa64b` (llms.txt). All checks on its head were
green on 21 Dec 2026. But the branch is 588 commits behind main and `mergeable_state: dirty`, and
the row was marked `done` on main by the resync PRs #4478 and #4484 (reports `930082368`,
`58b385aaf`) — not by a build landing — so the picker treats the row as done and never lands the PR.

Live evidence, 22 Dec 2026, with a well-formed unusable `swa_…` grant Bearer (the API's unknown-key
control `GET /api/agent/v1/requests` answers `401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/supply-rewards/me` (grant Bearer) | `401 {"error":"Sign in to view your referral rewards"}` (person route live; flag on) |
| `GET https://skipwait.me/api/agent/v1/supply-rewards` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

Code read main `f27a30229`: `server/seekerAgentRoutes.ts` has no supply-rewards route
(`git grep supplyRewards` finds nothing); `docs/plans/assignments.json` row
`AGENT-ACT-supply-rewards` is `status: done` (`syncedTo: D-1044`); PR #4493 is OPEN with
`mergeable_state: dirty`.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: the `GET /api/agent/v1/supply-rewards` route from `8503ce4e2`
  (any live grant reads the grant owner's own summary; behind `deps.enabled()` → 404 when off,
  `deps.supplyRewards.enabled()` → 404 `Supply rewards are not available yet` when the flag is off,
  `agentGuard`, 60/min limiter, `503 AGENT_ERROR.supplyRewardsUnavailable` when the dep is missing or
  the read fails, audit event `agent.supply_rewards_read` with outcome only).
- **`server/seekerAgentDeps.ts`**: the `supplyRewards` dep wired to `getSupplyRewardSummary` and
  `SUPPLY_REWARD_V2_ENABLED` (same store and switch as `/api/supply-rewards/me`).
- **`shared/seekerAgents.ts`**: `agentSupplyRewardsResponseSchema` and
  `AGENT_ERROR.supplyRewardsUnavailable` from `8503ce4e2`.
- **`server/seekerAgentSupplyRewards.test.ts`**: the focused tests from `8503ce4e2`.
- **`client/public/llms.txt`** and **`scripts/llmsTxt.test.ts`**: the route documentation from
  `368afa64b`.
- **`docs/plans/AGENT-ACT-supply-rewards-land.md`**, **`docs/plans/tasks/1377-AGENT-ACT-supply-rewards-land.json`**,
  **`docs/plans/assignments.json`**.

Either path is allowed: cherry-pick `8503ce4e2` and `368afa64b` onto a fresh branch from main, or
merge main into PR #4493's branch and land it. Resolve conflicts; never weaken the tests.

## What not to change

No new scope, switch, environment key, schema, migration, dependency, price, money, login, identity,
privacy or legal-text change; the person route `/api/supply-rewards/me`, the store
`getSupplyRewardSummary` and the `SUPPLY_REWARD_V2_ENABLED` switch stay unchanged.

## Proof

- Focused tests: `server/seekerAgentSupplyRewards.test.ts` and `scripts/llmsTxt.test.ts` pass;
  `pnpm check` passes.
- Live readback after the release: `GET https://skipwait.me/api/agent/v1/supply-rewards` with an
  unknown grant bearer answers `401 {"error":"This agent key is not valid"}` (the route exists and
  the guard runs), not `404`.

## Status

- AGENT-ACT-supply-rewards-land: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/agent-act-supply-rewards-land.
- Implementation: cherry-picked `8503ce4e2` and `368afa64b` from PR #4493 onto the branch merged with latest main, resolving conflicts by keeping main's newer agent routes/deps and adding the supply-rewards pieces: `GET /api/agent/v1/supply-rewards` in `server/seekerAgentRoutes.ts` (any live grant reads the grant owner's own summary; 404 when the agent or supply-reward switch is off, `agentGuard`, 60/min limiter, 503 `AGENT_ERROR.supplyRewardsUnavailable`, audit event `agent.supply_rewards_read` outcome only), the `supplyRewards` dep in `server/seekerAgentDeps.ts` wired to `getSupplyRewardSummary` and `SUPPLY_REWARD_V2_ENABLED`, `agentSupplyRewardsResponseSchema` and `AGENT_ERROR.supplyRewardsUnavailable` in `shared/seekerAgents.ts`, the focused tests in `server/seekerAgentSupplyRewards.test.ts`, and the `llms.txt` documentation plus `scripts/llmsTxt.test.ts` test.
- Tests: `server/seekerAgentSupplyRewards.test.ts` and `scripts/llmsTxt.test.ts` pass 65/65; all 36 `server/seekerAgent*.test.ts` suites pass 711/711; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass.
- Full local vitest: 30,803 passed / 70 skipped with 14 failed tests in 12 files that are the 4 known macOS script flakes (`branchHygiene`, `classifyCiChange`, `syncClone`, `syncTidy`) and 8 load flakes that pass alone (`jobAsk`, `groupPlanCheckoutRoutes`, `jobDescriptionRoutes`, `privateReferralRoutes.integration`, `referralOperatingSystemRoutes`, `seekerAgentFeedback`, `seekerAgentRequests`, `seekerAgents`).
- Live readback after deploy: `GET https://skipwait.me/api/agent/v1/supply-rewards` with an unknown grant bearer answers `401 {"error":"This agent key is not valid"}`, not `404` (pending deploy).

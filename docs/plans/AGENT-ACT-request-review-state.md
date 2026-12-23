# AGENT-ACT-request-review-state: Has someone picked up my request?

**AGENT-ACT-request-review-state: in progress — DeepSeek V4.1 Flash 1214 · e3ce (takeover from GPT-6.3 Astra (ZCode) · 8e83) — 2026-12-23 — branch `agent/queue/agent-act-request-review-state`.** [D-1157](../decisions/D-1157.md) · ROADMAP · Tier 1 (privacy, like `D-178.read`) · L6 saved progress · no dependencies.

**Human:** A returning seeker wants to know if someone picked up a pending request. Keep the employee anonymous. Reduce uncertainty ([Hirsh, Mar & Peterson, 2012](../PSYCHOLOGY.md)) without pressuring the employee. **10/10:** one authorized list read answers when the facts support it, admits uncertainty otherwise and never implies acceptance, submission or permission to withdraw.

## Reproduce the baseline

Local `c81901947`, 23 Dec 2026, Node 22.21.1, Vitest 4.1.12 and Supertest. In an isolated copy of `server/seekerAgentRequests.test.ts`, reuse unchanged `sourceRow` and `makeApp`. For each pair below pass `rows: [sourceRow({ heldForReferrer, unclaimedAssignment })]` to a fresh app. Keep the same pending row, positive `referrerId` and `queueStatus: "available_for_review"`. Use the suite's fictional grant for `GET /api/agent/v1/requests`. Compare response bytes and call `askView(row).label` from `client/src/components/requests/askView.ts:14–20`. Repeat each case three times.

| Fixture | Held / unclaimed | Helper | Target with independent store proof |
|---|---|---|---|
| Personal-link hold | true / true | Waiting | `waiting` |
| Queue allocation | false / true | Waiting | `waiting` |
| Pickup | false / false | Under review | `under_review` |

**REST:** 9/9 HTTP 200, **one distinct 413-byte body**, zero referrer identity hits. 124 unchanged controls and 3 probes passed.

**Private MCP helper:** In an inline `node --import tsx` probe, import `callMcpTool` from `server/mcpServer.ts` and call `callMcpTool('list_my_requests', {}, ctx, deps)` with a synthetic grant context. Have `deps.listRequests` record the owner argument and return one fictional row per case. Repeat the three cases three times. Compare the serialized results and check for fixture identity and private-content markers. **Nine owner reads, one distinct successful response, zero identity or private-content hits.**

The probes compare list projections. Current pickup still needs independent claim evidence. There is no standalone agent request-detail read. MCP HTTP authentication, database reads, devices, live users and production behavior remain unverified.

## Contract for the assigned build

1. In `shared/seekerAgents.ts` define strict Zod list projections with optional `reviewState: "waiting" | "under_review" | null`, preserving old payloads. Validate the allow-listed outputs in `server/seekerAgentRoutes.ts` and `server/mcpServer.ts`. Keep existing `status`, `queueStatus`, ordering and transport-specific fields. Never include referrer identity, even after acceptance, or expose assignment flags, actors, event IDs, claim times or evidence sources in responses, errors or audit detail.
2. REST stays uncapped. `server/seekerAgentDeps.ts:395` uses `listJobSeekerCompanyReferrals(grant.userId)`. Private `POST /api/mcp` already distinguishes grants via `server/mcpRoutes.ts:62`. Wire only the grant-backed `list_my_requests` branch through `server/_core/index.ts:582`, preserving `listReferralRequests(userId)` filtered to `jobSeekerId === userId`, `jobTitle` and `company`. Filter visible rows **before** taking 25 and computing `truncated` from visible count alone. Keep legacy `sw_` output and public MCP unchanged.
3. Share a small read-only `server/agentRequestReviewState.ts` between these adapters. Derive owner only from the verified grant. Require consistent owner, current assignment and two-way block evidence at least as strict as `/api/company-referrals/mine` (`server/privateReferralRoutes.ts:386–392,1645`; `server/blocksRoutes.ts:100`). Omit foreign and blocked rows entirely. If visibility cannot be established, fail closed with the existing sanitized unavailable response, never a partial list. Preserve grant gates, caps, no-store and audit behavior.
4. Batch owner-scoped request and transition reads in bounded chunks. Use a consistent snapshot or revalidate against changed rows. Select each request's latest applicable claim or release by **event ID** so tied timestamps and unordered rows are safe (`server/preAcceptQuestionStore.ts:129–146`). Account for pass/reopen, handoff, employment change, allocation/claim/referred lapse and step-back. A later valid claim starts a new review.
   - `under_review` requires a pending request, latest effective `claim` resulting in pending, a positive actor matching the current assignee and a valid `claimedAt <= now < claimLapseAtMs(claimedAt)` using one JS clock (`shared/referral.ts:115`, D-038). At 48 h, even before a sweep, the old claim cannot qualify.
   - `waiting` requires a proven pending, unclaimed state, including a confirmed unassigned request, hold, allocation or released request. `null` for non-pending, legacy, partial, contradictory or stale evidence. A failed history read cannot establish either state; return `null` only if visibility is independently proven, otherwise fail closed.
   - Never infer pickup from assignment, negated flags, an old notification or any historical claim. `server/db.ts:4261–4287` has a flag fallback; `server/heldAsk.ts:27–44,119–130` treats older history specially and checks for **any** claim. Neither decides current review.

## Acceptance and limits

- Red first in `server/agentRequestReviewState.test.ts`, `server/seekerAgentRequests.test.ts` and `server/mcpRoutes.test.ts`. Prove the table with independent histories, absent/invalid actors, shuffled events and tied timestamps, release then reassignment and reclaim, 48 h ±1 ms and equality, stale/failed reads, every non-pending state, empty lists and strict old/new schemas. Require 9/9 correct answers per grant transport on the proven fixtures, zero false pickups and zero identity hits.
- Cover other owners, attempted owner overrides, both block directions, unavailable visibility, off/invalid/expired/revoked/paused/capped grants, unchanged legacy output, MCP 24/25/26 visible rows interleaved with hidden rows, uncapped REST and multi-chunk query bounds. Document the field and its limits in `client/public/llms.txt`, pin in `scripts/llmsTxt.test.ts`, and update `docs/SYSTEM_MAP.md`.
- Run `pnpm vitest run` on the focused suites plus `server/agentGrantAuth.test.ts`, `server/blocksRoutes.queryCoverage.test.ts`, `server/heldAsk.test.ts` and `server/db.referralPassReopen.test.ts`, then `pnpm check` and `pnpm build`.
- Prepare isolated local MySQL with `node scripts/e2e-server.mjs prepare`. Run `pnpm e2e e2e/agent-request-review-state.e2e.ts` with disposable fictional grants and the built server. Read back both real transports through hold, pickup, release and reclaim; verify exclusions, unchanged lifecycle and ledger, and cleanup in `finally`. No live keys, production writes or mocked read under test.
- Record the spec's measured seconds in `e2e/shard-times.json`. Generate `e2e/shard-plan.json` with `node scripts/e2eShardPlan.mjs --write`, then run `node scripts/e2eShardPlan.mjs --check` to verify coverage in exactly one shard. Keep CI configuration unchanged. Require exact-head CI and record sanitized counts, SHA and unverified gaps separately.

No new tool, route, grant, scope, dependency, table or migration. No UI, sign-in, policy, messaging, payment, withdrawal or lifecycle changes. Rollback: omit the optional field on both grant lists, keeping visibility checks.

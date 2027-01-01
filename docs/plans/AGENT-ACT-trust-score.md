# AGENT-ACT-trust-score: an agent acting for a seeker cannot read the person's private referral score summary (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-trust-score` / Tier 2 |
| Lane / branch | `agent-act-trust-score` / `agent/queue/agent-act-trust-score` |
| Packet | `docs/plans/AGENT-ACT-trust-score.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `379cf475d`, D-998 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." D-434
also makes coaching seekers into referral-worthy profiles and requests part of the compass. The
private referral score card (`TRUST-scoring-ui`, D-478) is live: `TRUST_SCORING_ENABLED = true`
(`shared/twoSidedScoring.ts:10`), and `TrustScoreCard` reads
`GET /api/trust/score-summary` with the session token
(`client/src/components/goal/TrustScoreCard.tsx:29`) and renders "Your private referral score" /
"Private to you. Never ranked, never public." (`:39-40`). It shows on `/ask`
(`client/src/pages/Ask.tsx:212`, `role="seeker"`) and `/requests`
(`client/src/pages/MyRequests.tsx:461`, `role="seeker"`) and on `/referrer-home`
(`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:367`, `role="referrer"`).

The person route (`server/twoSidedScoringRoutes.ts:52-70`, registered at
`server/_core/index.ts:426` with the session `resolveIdentity`) is session-only:

- `enabled()` false → `404 {"error":"Not found"}` before identity or storage work.
- `deps.resolveIdentity(req)` → `401 {"error":"Sign in to view your private score summary"}`.
- `getScoreSummary(identity.account.id)` (`server/twoSidedScoringService.ts:463-471`) returns
  `{ ok: true, summary: { referrer, seeker } }` or `{ ok: false, error: "not_available" }` when the
  account has no canonical person; `not_available` answers `404 {"error":"Your private score summary
  is not available"}`.
- Success is parsed through the strict `twoSidedScoreSummaryResponseSchema`
  (`shared/twoSidedScoring.ts:156-161`: `{ enabled, referrer: referrerQualityResultSchema.nullable(),
  seeker: seekerSignalResultSchema.nullable() }`) and answers `200` with
  `Cache-Control: private, no-store`. The seeker block (`shared/twoSidedScoring.ts:134-149`) carries
  `decidedRequests`, `waitingRequests`, `confirmedReferrals`, `corroboratedInterviews`,
  `interviewYieldPct`, `requestsPerInterview`, `referralAcceptancePct`, `ratioLabel`, `score` (0-100
  or `null`), `band`, `checks` (`low_interview_yield` or `weak_pitch_readiness`) and `summary`.
- Storage failure answers `503` with `Retry-After: 60` (`setRetryAfter(res, 60)`) and
  `"Your private score summary is unavailable right now. Try again in a minute."`.

With a well-formed unusable `swa_…` grant Bearer (the API's documented error for an unknown key is
`401 {"error":"This agent key is not valid"}` on the control `GET /api/agent/v1/credits`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/trust/score-summary` (grant Bearer) | `401 {"error":"Sign in to view your private score summary"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/agent/v1/trust-score` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/trust/score-summary` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/score-summary` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/trust-score-summary` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/credits` (control) | `401 {"error":"This agent key is not valid"}` |
| `GET https://skipwait.me/ask`, `/requests`, `/referrer-home` | `200` (pages live) |

The grant surface (`server/seekerAgentRoutes.ts`, 98 `/api/agent/v1/*` routes on main) has no
trust-score route. Its closest read is `GET /api/agent/v1/credits` (`:4381`, the referral balance and
credit history) — a different record, not the private score. `shared/seekerAgents.ts` has no
trust-score response schema or `AGENT_ERROR` entry (scope errors sit at `:741-749`);
`server/seekerAgentDeps.ts:246` `createSeekerAgentSourceDeps()` has no scoring dep;
`client/public/llms.txt:51` and `:66` describe acting and the grant REST surface without a referral
score read; `server/mcpServer.ts:35-59` tools stay `search_jobs`, `list_my_requests`,
`list_my_alerts`, `list_my_resumes` and `propose_ask`. No open row or pull request covers it (board
and open PRs checked 21 Dec 2026; agent rows today cover smart-pitch #4178, feedback #4145, personal
invite link #4211, account sessions #4228 and resume clear #4231). D-478 keeps the score strictly
private by default and never public or ranked (D-019(e), D-104) — private to the person, which the
person's own grant represents (D-178), like credits and preferences. No decision rules it person-only
(unlike safety reports and account deletion, which D-722 and D-774 keep person-only).

What a seeker hits: they ask their assistant "how strong is my referral record, and what should I
improve before I send another request?", and the assistant can read requests, credits, alerts and
drafts but cannot read the person's private score, ratio label or review prompts; the person must
open `/ask` or `/requests` and read the card themselves.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `agentTrustScoreResponseSchema = z.strictObject({ enabled:
  z.boolean(), seeker: seekerSignalResultSchema.nullable() })` and its inferred
  `AgentTrustScoreResponse` beside the block list schema (`:308-311`), importing
  `seekerSignalResultSchema` from `./twoSidedScoring`; add `AGENT_ERROR.trustScoreNotAvailable`
  (`"Your private referral score is not available."`) and `AGENT_ERROR.trustScoreUnavailable`
  (`"Your private referral score is unavailable right now. Try again in a minute."`) beside the
  other agent messages (`:741-749`). Never copy score values, ratio labels, checks or summary text
  into an error or audit detail. The schema deliberately carries no `referrer` key (see Never).
- **`server/seekerAgentRoutes.ts`**: add `GET /api/agent/v1/trust-score` on the existing grant
  surface beside the credits read route (`:4381`), behind `deps.enabled()` (404 when off) and
  `agentGuard(req, res, "agent.trust_score_read")` with a route-level 30/min `rateLimit` limiter
  (`paymentLimit` 429 handler, like `creditsLimit` `:4349`):
  - **any live grant** (no `send`/`draft` scope check): the score is the grant owner's own private
    read, nothing is sent, spent or changed, and the score is never recomputed in the route;
  - when `deps.trustScoreEnabled()` (same `TRUST_SCORING_ENABLED` source) is false, answer `404
    {"error":"Not found"}` before `agentGuard` or any read, mirroring the person's route;
  - call `deps.trustScore.getScoreSummary(grant.userId)` — the same service the person's route
    uses; `{ ok: false, error: "not_available" }` → `404 { error: AGENT_ERROR.trustScoreNotAvailable }`;
    missing dep or thrown error → `503 { error: AGENT_ERROR.trustScoreUnavailable }` with
    `Retry-After: 60`;
  - success → `200` no-store with `agentTrustScoreResponseSchema.parse({ enabled: true, seeker:
    result.summary.seeker })` (the same seeker block the `/ask` and `/requests` card shows, never
    the `referrer` block);
  - record an agent event (`action: "agent.trust_score_read"`, success/denied/failure) that never
    records the score, ratio label, checks or summary text.
  - add the `trustScore` and `trustScoreEnabled` deps to `SeekerAgentRouteDeps` (beside `credits`
    `:656`), documented as the same single-sourced service the person's route uses.
- **`server/seekerAgentDeps.ts`**: import `createTwoSidedScoringService` from
  `./twoSidedScoringService` and `TRUST_SCORING_ENABLED` from `../shared/twoSidedScoring`, and wire
  `trustScore: { getScoreSummary: (userId: number) => createTwoSidedScoringService().getScoreSummary(userId) }`
  (or a cached service instance) and `trustScoreEnabled: () => TRUST_SCORING_ENABLED` in
  `createSeekerAgentSourceDeps()` (`:246`); never a second copy of the scoring formula, bands or
  checks.
- **`server/seekerAgentTrustScore.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCompanySuggestions.test.ts`): feature off → 404; bad/revoked key → 401; a live
  lookup-only grant and a `send`-scope grant both read the same call; the response is exactly
  `{ enabled: true, seeker }` with the grant owner's own seeker block (score, band, ratioLabel,
  checks, summary, decidedRequests, waitingRequests, confirmedReferrals, corroboratedInterviews,
  interviewYieldPct, requestsPerInterview, referralAcceptancePct) and never a `referrer` key even
  when the service returns one; never another person's summary; `TRUST_SCORING_ENABLED` false → 404
  before auth or read; `not_available` → 404 `AGENT_ERROR.trustScoreNotAvailable`; missing dep or
  store failure → 503 `AGENT_ERROR.trustScoreUnavailable` with `Retry-After`; audit event carries no
  score, ratio label, checks or summary; rate limit 429; `Cache-Control: private, no-store`.
- **`client/public/llms.txt`**: add reading the grant owner's own private referral score to the
  acting sentence (`:51`) and document `GET /api/agent/v1/trust-score` in the `/api/agent/v1/*` path
  list (`:66`) with its rules: any live grant, returns the grant owner's own seeker score block
  `{ enabled, seeker }` (the same fields the `/ask` and `/requests` card shows), no-store, never the
  referrer score block, never another person's score, read-only (no send or spend).
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the company-suggestions one (`:513-523`) for
  the new path, its honest rules and the updated acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1336-AGENT-ACT-trust-score.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. MCP tools stay unchanged; the person's
`/api/trust/score-summary` route, `TrustScoreCard`, the readiness-tag route, supply rewards, safety
reports and account deletion stay as they are.

## Never

- Change `/api/trust/score-summary`, `TrustScoreCard`, the scoring formulas, thresholds, bands,
  checks, `server/twoSidedScoringService.ts` or the readiness-tag route.
- Return the `referrer` block (`referrerQualityResultSchema`), any referrer's score, or any other
  person's score; expose a score publicly, in a ranking, or with a sort key.
- Add a schema, migration, switch, environment key, dependency, MCP tool, new scope, or any price,
  money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any agent acting for a person:** with any live grant the assistant reads the person's own
  private referral score and review prompts to coach them; without a live grant, 401; switch off,
  404; an unavailable store returns a typed 503 with a next step; no other person's score is ever
  returned.
- **Privacy and trust:** only the grant owner's own seeker block leaves the route; the referrer
  block stays in the person's own signed-in session; the audit event never records score values;
  `Cache-Control: private, no-store`; nothing is public or ranked.
- **Person route unchanged:** `/api/trust/score-summary`, `TrustScoreCard`, the score formula and
  every band/check behave exactly as today; no public response gains a field.
- **Failure stays honest:** agent switch off → 404; scoring switch off → 404; store unavailable → 503
  typed sentence; no partial write, no silent drop, no promise beyond what the code does.

## Out of scope

`GET /api/company-referrals/:requestId/readiness-tag` (the referrer-side pre-accept readiness read;
an agent never acts as a referrer), the `referrer` block of the same score summary,
`GET /api/supply-rewards/me`, MCP tools, any new scope, any schema/migration, any switch or
environment key, and any change to the person UI, the scoring formula or the person route.

## Status

- `AGENT-ACT-trust-score`: done — e23b06ab5 — DeepSeek V4.1 Flash 1214 · f2bd — 2026-12-22 — branch agent/queue/agent-act-trust-score. Merged origin/main (`e23b06ab5`) and resolved the shared-file conflicts in `client/public/llms.txt`, `server/seekerAgentDeps.ts`, `server/seekerAgentRoutes.ts` and `shared/seekerAgents.ts` keeping main's routes plus the trust-score route, schema and deps; focused `server/seekerAgentTrustScore.test.ts`, `server/seekerAgents.test.ts`, `server/seekerAgentCredits.test.ts`, `server/seekerAgentBestBets.test.ts` and `scripts/llmsTxt.test.ts` pass 115/115; `pnpm check` clean; PR #4354.

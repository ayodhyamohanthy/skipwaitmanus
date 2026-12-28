# AGENT-ACT-landed-journey: an agent acting for a seeker cannot send the landed thank-you, share it on the referrer's wall or answer pay-it-forward (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-landed-journey` / Tier 2 |
| Lane / branch | `agent-act-landed-journey` / `agent/queue/agent-act-landed-journey` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `8a883cd0e` (live reads 2026-12-20), D-885 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The landed journey is the seeker's own milestone action after a hire: on `/landed` a signed-in
seeker whose referrer marked the ask as hired writes a thank-you (up to 600 characters), chooses
whether the referrer may keep it on their private thank-you wall, and answers pay-it-forward
("yes" or "later"). The route checks the session only, and the grant API has no landed-journey
route, so an assistant acting for the person cannot send the thank-you, share it on the wall or
record the pay-it-forward choice.

Live evidence, 20 Dec 2026 (API `47fb0d200`, web `cb156940c`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/landed/journey` with `{}` (same Bearer) | `401 {"error":"Sign in to send your thank-you"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/agent/v1/landed/journey` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/landed` | `200` (the page is live) |

Code facts on `8a883cd0e`:

- `shared/landedJourney.ts:7` is `PAY_FORWARD_CHOICES = ["yes", "later"]`, `:11`
  `THANK_YOU_MAX_LENGTH = 600`, `:18-27` `landedJourneyRequestSchema` (strict
  `{ referralRequestId, message?, shareOnWall?, payForward? }`, with at least one of `message`,
  `shareOnWall` or `payForward`), `:31-38` `landedJourneyStateSchema` (`{ referralRequestId,
  thankYouMessage, shareOnWall, payForward, delivered }`).
- `server/privateReferralRoutes.ts:1962` is `POST /api/landed/journey`: it authenticates with
  `deps.resolveIdentity(req)` only (session), parses `landedJourneyRequestSchema`, checks the
  block pair, calls `deps.recordLandedJourney(actorUserId, parsed.data)` (`:1972` answers 503
  "Thank-yous are not available yet" when the dep is absent, `:1973` calls it), records
  `landed.thanks_recorded` and `landed.pay_forward_chosen`, and answers `{ state }`.
- `server/db.ts:5622` `recordLandedJourney(userId, input)`: owner-only (`ask.jobSeekerId ===
  userId`, else "This thank-you is not available to you"); hired-only (`ask.status === "closed"`
  and a referrer, else "A thank-you opens once your referrer marks the ask as hired"); creates
  the row if absent; trims the message to 600 characters; keeps `shareOnWall` and `payForward`;
  delivers the note to the referrer's conversation exactly once through a transaction that claims
  the row (`deliveredAt`) and writes the conversation message together, so a retry never sends a
  second message; returns `delivered: false` when the note is saved but not delivered.
- `client/src/pages/goal/seeker-small/GoalLanded.tsx:33,40,48` is the `/landed` page: the send
  thanks mutation (`{ referralRequestId, message, shareOnWall }`) and the pay-forward mutation
  (`{ referralRequestId, payForward }`); `client/src/components/landed/landedModel.ts:40-44`
  `sendLandedJourney` posts `/api/landed/journey`; `client/src/App.tsx:247` is the `/landed`
  route.
- `server/seekerAgentRoutes.ts` has `/requests/:requestId/outcomes` (`:936`, `:969`) and
  `/requests/:requestId/conversation` (`:711`, `:769`) but no landed-journey route;
  `server/seekerAgentDeps.ts:236` `createSeekerAgentSourceDeps` does not carry
  `recordLandedJourney`; `shared/seekerAgents.ts:437-503` `AGENT_ERROR` has no landed-journey
  scope message; `client/public/llms.txt:51,66` lists the grant surface and never names the
  landed thank-you.

What a seeker hits: the person tells their assistant "send my thank-you to the referrer and keep
it on their wall". The assistant can report the outcome and reply in the conversation, but cannot
send the landed thank-you, share it on the referrer's private wall or record pay-it-forward; the
person must open `/landed` and type it by hand. D-836 (saved roles), D-846 (resume upload), D-847
(circles), D-858 (verified employers), D-863 (ATS consent), D-867 (DMs), D-869 (alert channels)
and D-874 (company suggestions) registered the other missing agent actions; this is the parallel
missing path for the landed thank-you.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add one route on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, the existing 429 handler) beside the per-grant call caps:
  - `POST /api/agent/v1/requests/:requestId/landed-journey`: needs the existing `send` scope
    (`grant.canSend`); without it answers `403 { error: AGENT_ERROR.landedJourneyScope }` and
    never touches the store. Parse the request id (`/^\d+$/`, else 404) and the body with
    `landedJourneyRequestSchema` (strict `{ referralRequestId?, message?, shareOnWall?,
    payForward? }` — accept the body's `referralRequestId` only when it equals the path id, or
    omit it from the body and use the path id; invalid input answers 400 with the schema's plain
    message). Call `deps.landedJourney.record(grant.userId, { ...parsed, referralRequestId })` and
    answer `200 landedJourneyStateSchema`. Map the store's own errors to their status and plain
    message: another user's request or a missing request answers 404 "This thank-you is not
    available to you"; a request not yet hired (`closed` with a referrer) answers 409 "A
    thank-you opens once your referrer marks the ask as hired"; a missing dep or any other
    failure answers 503 with the plain fallback message. Do not re-implement the ownership,
    hired-only, 600-character, wall or deliver-once rules; the same `recordLandedJourney` store
    is the single source.
  - Record one audit event per call (`agent.landed_journey`) with outcome `success` / `denied` /
    `failure`; the detail names only the request id — never the thank-you message, referrer name
    or any personal data.
- **`server/seekerAgentDeps.ts`**: add an optional `landedJourney` dep (`record(userId, input)`)
  to `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to `recordLandedJourney` from `./db`, and add `"landedJourney"`
  to the function's return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `landedJourneyScope: "This agent cannot send your thank-you"`
  to `AGENT_ERROR`; reuse `landedJourneyRequestSchema` and `landedJourneyStateSchema` from
  `shared/landedJourney.ts` instead of duplicating a view.
- **`server/seekerAgentLandedJourney.test.ts`**: red-first route tests — a grant with `send`
  records the thank-you for the grant owner's own hired request and answers the state; a grant
  without `send` answers 403 and never calls the store; an invalid body answers 400 with the
  schema's plain message; another user's request or a missing request answers 404; a request not
  hired answers 409; a replay of the same message delivers once and never writes a second
  conversation message; `shareOnWall` and `payForward` are recorded; the agent switch off answers
  404 before identity or store work; revoked, expired, paused grants and calls over the per-grant
  cap are refused as the existing routes refuse them; an unavailable store answers 503; each
  success, denial and failure records its audit event with only the request id.
- **`client/public/llms.txt`**: list `POST /api/agent/v1/requests/<id>/landed-journey` on the
  grant REST surface (needs the `send` scope; sends the grant owner's own landed thank-you,
  chooses whether the referrer may keep it on their private wall and records pay-it-forward on
  the same ownership, hired-only, 600-character and deliver-once rules as the person's own
  `/landed` page), and make line 51 truthful: an assistant also sends the person's landed
  thank-you under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, talent hides, notifications, company alerts,
open-to-referrals consent, referrer-search visibility, safety reports, account deletion and the
referrer's thank-you wall read are out of scope. No MCP tool change (MCP stays read plus
`propose_ask`), no schema, migration, new scope, switch, environment key, dependency, price,
money, refund, login, identity, privacy or legal-text change. The person's own `/landed` route,
`recordLandedJourney` store and the referrer's private wall stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same landed thank-you, wall choice and pay-it-forward the person can do
  on `/landed`, and both see the same state and plain errors.
- **Truth:** the agent gets the store's own state (`delivered`, `thankYouMessage`, `shareOnWall`,
  `payForward`); the wall stays the referrer's private wall; the note is delivered exactly once.
- **Money and consent:** the landed journey is free and changes no price; the route needs the
  existing `send` scope (no new scope) and acts only on the grant owner's own request; the person
  can revoke the grant at once.
- **Failures stay honest:** missing scope, invalid body, another user's request, a request not
  hired, the agent switch off, a revoked/expired/paused grant, a rate limit and an unavailable
  store each answer a typed error with the next step.
- **Privacy:** only the grant owner's own request state leaves the API; the audit detail never
  carries the thank-you message or the referrer's name; no referrer or other person's data exists
  in this surface.

## Acceptance

- Red-first `server/seekerAgentLandedJourney.test.ts` fails before the route and passes after; the
  affected agent suites (`seekerAgentLandedJourney`, `seekerAgentRequests`, `seekerAgentOutcomes`,
  `seekerAgents`, `seekerAgentSend`), `server/landedJourneyRoutes.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/requests/1/landed-journey` with an unknown valid-shaped key
  answers 401 (route exists, key checked) instead of 404 and `/llms.txt` names the route; a
  signed-in sandbox journey with a grant sends a thank-you on a hired request and reads the state
  (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `47fb0d200`, web `cb156940c`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `POST https://skipwait.me/api/landed/journey` with the same bearer (401 `Sign in
  to send your thank-you`); `POST https://skipwait.me/api/agent/v1/landed/journey` (404);
  `GET https://skipwait.me/landed` (200); `GET https://skipwait.me/llms.txt`.
- `shared/landedJourney.ts:7,11,18-27,31-38`; `server/privateReferralRoutes.ts:1962-1973`;
  `server/db.ts:5622`; `client/src/pages/goal/seeker-small/GoalLanded.tsx:33,40,48`;
  `client/src/components/landed/landedModel.ts:40-44`; `client/src/App.tsx:247`;
  `server/seekerAgentRoutes.ts:711,769,936,969`; `server/seekerAgentDeps.ts:236`;
  `shared/seekerAgents.ts:437-503`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-635, D-640,
  D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-858, D-863, D-867, D-869, D-874,
  D-085.

## Status

- AGENT-ACT-landed-journey: done — 1785e4e7b — DeepSeek V4.1 Flash · b94b — 2026-12-20 — branch agent/queue/agent-act-landed-journey. Built: `POST /api/agent/v1/requests/:requestId/landed-journey` behind the existing agent switch, `agentGuard`, `send` scope, block check and a 30/min limiter; strict `landedJourneyRequestSchema` (path id injected when omitted, mismatched id 400 "Invalid referral reference"), `AGENT_ERROR.landedJourneyScope`, `200 landedJourneyStateSchema`, store 404/409, plain 503 fallbacks and one audit event per call whose detail is only `request <id>`; `landedJourney` dep wired to the same `recordLandedJourney` store, `llms.txt` and `llmsTxt.test.ts` updated.
- Evidence: red-first `server/seekerAgentLandedJourney.test.ts` (12 tests, all failed before the route, all pass after); focused suites 7 files / 227 tests pass on the branch merged with main `2dc4e3301`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; GitHub required CI green on `1785e4e7b`. Full local vitest on that merge: 27,392 passed / 13 failed — 10 parallel-load flakes in six suites (`passRecovery`, `privateReferralRoutes.integration`, `reachRoutes`, `referrerSessionGate`, two `passkeyLogin`, four `workosAuth`) all pass alone (314 tests), and the three environment-only script failures (`branchHygiene`, `syncClone`, `syncTidy`: `/private/var` vs `/var` temp paths and absent temp hook directories), none in touched files. Real-server/MySQL journey on the local e2e database: signed-in QA Seeker created grant id 9, then `POST /api/agent/v1/requests/73/landed-journey` with the wall and pay-forward choices returned `200 { referralRequestId: 73, thankYouMessage, shareOnWall: true, payForward: "yes", delivered: true }` on both the first call and its replay; the database has one `landedJourney` row, one conversation message and two `agent.landed_journey` events with detail only `request 73`. An unknown well-formed key answers 401 "This agent key is not valid", and `/llms.txt` names the route. Live post-deploy readback is reported after deploy. No schema, migration, new scope, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change.

# AGENT-ACT-referral-calls: the seeker's referral-call actions have no agent path (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-referral-calls` / Tier 2 |
| Lane / branch | `agent-act-referral-calls` / `agent/queue/agent-act-referral-calls` |
| Packet | `docs/plans/AGENT-ACT-referral-calls.md` |
| Checked | main `e743803c9` (re-checked 27 Dec 2026), live probes repeated 27 Dec 2026, D-1318; evidence below from main `601324e6e`, live web/API `c9e0dcbe5` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The no-show ladder (D-1141, 23 Dec 2026) is live: `NO_SHOW_BAN_ENABLED` is `"true"` in
`wrangler.jsonc:147` (`server/noShowGate.ts:14`), and live on 25 Dec 2026
`GET https://skipwait.me/api/no-show/state` answers `200 {"enabled":true}`. Either side of an
accepted referral can list its calls, propose a call, confirm or decline it, mark their own
attendance after it starts and report a missed call (`server/noShowRoutes.ts:45-123`). The person
routes check the browser session only, and the grant API has no calls route, so an assistant
acting for the seeker cannot do any of the five.

Live evidence, 25 Dec 2026 (main `601324e6e`, live web/API `c9e0dcbe5`), sending a well-formed
but unknown `swa_…` grant key (64 hex) as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/no-show/state` | `200 {"enabled":true}` (the ladder is live) |
| `GET https://skipwait.me/api/referrals/1/calls` (same Bearer) | `401 {"error":"Sign in to continue"}` (route exists, session only) |
| `POST https://skipwait.me/api/referrals/1/calls` | `401 {"error":"Sign in to continue"}` (session only) |
| `POST https://skipwait.me/api/referral-calls/1/respond` | `401 {"error":"Sign in to continue"}` (session only) |
| `POST https://skipwait.me/api/referral-calls/1/attendance` | `401 {"error":"Sign in to continue"}` (session only) |
| `POST https://skipwait.me/api/safety-reports/no-show` | `401 {"error":"Sign in to continue"}` (session only) |
| `GET https://skipwait.me/api/agent/v1/requests` (same Bearer) | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/agent/v1/requests/1/calls` | `404 {"error":"Not found"}` (no agent route) |
| `POST https://skipwait.me/api/agent/v1/requests/1/calls` | `404 {"error":"Not found"}` (no agent route) |
| `POST https://skipwait.me/api/agent/v1/referral-calls/1/respond` | `404 {"error":"Not found"}` (no agent route) |
| `POST https://skipwait.me/api/agent/v1/referral-calls/1/attendance` | `404 {"error":"Not found"}` (no agent route) |
| `POST https://skipwait.me/api/agent/v1/safety-reports/no-show` | `404 {"error":"Not found"}` (no agent route) |

Code facts on `601324e6e`:

- `server/noShowRoutes.ts:30-37`: `GET /api/no-show/state` is public; the rest of the router is
  registered only while `noShowBanEnabled()` is true (`server/noShowGate.ts:14`,
  `process.env.NO_SHOW_BAN_ENABLED === "true"`; `wrangler.jsonc:147` is `"true"`).
- The five person routes: `server/noShowRoutes.ts:45` `GET /api/referrals/:requestId/calls`
  (`listCalls` → `{ calls }`), `:60` `POST /api/referrals/:requestId/calls`
  (`proposeCall`, 201 `{ callId }`), `:80` `POST /api/referral-calls/:callId/respond`
  (`respondToCall`, 200 `{ status }`), `:93` `POST /api/referral-calls/:callId/attendance`
  (`recordAttendance`, 200 `{ attendance }`), `:106` `POST /api/safety-reports/no-show`
  (`fileNoShow`, 201 `{ reportId, reference, suspended }`). Every one resolves the browser
  session only (`deps.resolveIdentity(req)`); the only admission rule is the service's own
  (`isParticipant`: the request's seeker or its referrer).
- `server/noShowService.ts:78` `proposeCall`, `:111` `respondToCall`, `:128` `recordAttendance`,
  `:149` `fileNoShow`; the rules are pure in `shared/noShowPolicy.ts` (`NO_SHOW_GRACE_MINUTES =
  15` `:25`, `NO_SHOW_REPORT_WINDOW_DAYS = 14` `:27`, `noShowEligibility` `:78`, `canProposeCall`
  `:165`) and the store is `server/noShowStore.ts:54` `createNoShowStore` (`:219`
  `listReferralCalls`); wired at `server/_core/index.ts:643`.
- The grant surface (`server/seekerAgentRoutes.ts`, 126 `/api/agent/v1/*` route lines on 25 Dec / 130 registrations on 27 Dec 2026, `agentGuard`
  `:1176`) has `GET /api/agent/v1/safety-reports` (`:2954`) and `POST /api/agent/v1/safety-reports`
  (`:2987`) (AGENT-ACT-safety-reports, D-1058) but no calls or no-show route;
  `server/seekerAgentDeps.ts:271` `createSeekerAgentSourceDeps` has no call/no-show dep;
  `shared/seekerAgents.ts` `AGENT_ERROR` (`:943`, `safetyReports*` `:1086-1090`) has no calls or
  no-show sentence; `client/public/llms.txt:66` lists the grant REST surface and never names the
  calls or the no-show rule (`grep -c no-show` = 0).
- No client screen calls the call routes yet: `NO-SHOW-call-ui` (registered with this packet) is the screen row. The
  ladder's rule is live and its routes are live; this row gives an agent the same paths under the
  person's own grant.

What a person hits: the person tells their assistant "what calls are on my Xero referral?", "propose
a 15-minute call for Thursday 10:00", "confirm that call", "mark that I attended", or "report that
they did not turn up". The assistant can read the request, the conversation and the outcome, but
cannot read or change any of the five; the person must use the session routes by hand.

No open row or pull request covers it: the board and open PRs checked 25 Dec 2026. PR #5597
registers `NO-SHOW-decision-evidence` (admin review screen, D-1259); no `AGENT-ACT-*` row
covers calls or the no-show report.

## Re-checked for landing, 27 Dec 2026 (main `e743803c9`, live probes repeated)

This registration was first written on 25 Dec 2026 (PR #5632) and stayed unmerged behind a
decision-id collision and a `docs/plans/assignments.json` conflict. Re-checked on main
`e743803c9`:

- Live, 27 Dec 2026: `GET https://skipwait.me/api/no-show/state` -> `200 {"enabled":true}`; with a
  well-formed unknown `swa_` grant bearer (64 hex) all five person routes (`GET`/`POST
  /api/referrals/1/calls`, `POST /api/referral-calls/1/respond`,
  `POST /api/referral-calls/1/attendance`, `POST /api/safety-reports/no-show`) ->
  `401 {"error":"Sign in to continue"}`; control `GET /api/agent/v1/requests` ->
  `401 {"error":"This agent key is not valid"}`; `GET`/`POST /api/agent/v1/requests/1/calls`,
  `POST /api/agent/v1/referral-calls/1/respond`, `POST /api/agent/v1/referral-calls/1/attendance`
  and `POST /api/agent/v1/safety-reports/no-show` -> `404 {"error":"Not found"}`.
- Code on main `e743803c9`: `server/noShowRoutes.ts:30,45,60,80,93,106` (unchanged lines);
  `server/seekerAgentRoutes.ts` has 130 `/api/agent/v1/*` route registrations, `agentGuard` at
  `:1204`, `GET`/`POST /api/agent/v1/safety-reports` at `:3090`/`:3123`, and no calls or no-show
  route; no calls/no-show sentence in `shared/seekerAgents.ts` (`AGENT_ERROR` at `:950`,
  `safetyReports*` at `:1111-1115`); `createSeekerAgentSourceDeps` at `server/seekerAgentDeps.ts:302`
  has no call/no-show dep; `client/public/llms.txt:66` still lists the REST surface without them.
- `NO-SHOW-decision-evidence` (D-1259) has since landed and is done (PR #5597); it is the admin
  review screen and does not cover the person screen or the agent path. No row or open pull
  request covers the agent path (only this PR).
- Line numbers elsewhere in this packet are from the 25 Dec 2026 read on main `601324e6e`; the
  named symbols and routes are unchanged on `e743803c9`.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: strict contracts beside the safety-report schemas
  (`:904-941`):
  - `agentReferralCallSchema` / `agentReferralCallsResponseSchema` (`{ calls: [{ id, startsAt,
    minutes, status: "proposed"|"confirmed"|"declined"|"cancelled", proposedBy:
    "seeker"|"referrer", seekerAttendance: "pending"|"attended"|"missed", referrerAttendance:
    same }] }`) — never `proposedByUserId`, a name or an email;
  - `agentReferralCallProposeSchema` (`{ startsAt: ISO 8601 future timestamp, minutes?: integer
    10..120 (default 15) }`), `agentReferralCallRespondSchema` (`{ accept: boolean }`),
    `agentReferralCallAttendanceSchema` (`{ attended: boolean }`),
    `agentNoShowReportSchema` (`{ referralRequestId: positive int; callId: positive int;
    reporterWasThere: boolean; details?: string <= 2000 }`), and the replied views
    `agentReferralCallProposedSchema` (`{ callId, replayed }`),
    `agentReferralCallAnsweredSchema` (`{ status }`),
    `agentReferralCallAttendanceResultSchema` (`{ attendance }`),
    `agentNoShowReportedSchema` (`{ reportId, reference, suspended }`);
  - `AGENT_ERROR` sentences beside `safetyReports*` (`:1086-1090`):
    `referralCallsScope: "This agent cannot change your referral calls"`,
    `referralCallsUnavailable: "Your referral calls are unavailable right now. Try again in a
    moment."`, `referralCallsInvalid: "Check the call details and try again."`,
    `noShowAlreadyReported: "You have already reported this missed call."`.
  No new scope: reads use any live grant; writes use the existing `send` scope.
- **`server/seekerAgentRoutes.ts`**: add an optional `referralCalls` dep to
  `SeekerAgentRouteDeps` (`:335`), wired to `createNoShowStore()` and the same service functions
  the person's routes call (`proposeCall`, `respondToCall`, `recordAttendance`, `fileNoShow`,
  `listReferralCalls`), always on the grant owner's user id. Then add five routes, each behind
  `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch is off) and
  `deps.referralCalls?.enabled?.() ?? noShowBanEnabled` (404 before identity, parse or store work
  when the ladder is off — the person's route is not registered then either), each with
  `agentGuard` and an explicit route-level limiter (a 60/min `paymentLimit` handler), and each
  records one audit event (`agent.referral_calls_read`, `agent.referral_call_propose`,
  `agent.referral_call_respond`, `agent.referral_call_attendance`, `agent.no_show_report`) with
  outcome `success` / `denied` / `failure` and only the call/report id and state — never the
  `details` text, a name, an email or a user id:
  - **`GET /api/agent/v1/requests/:requestId/calls`** — any live grant. The grant owner must be the
    request's `jobSeekerId` (`isParticipant` plus seeker-only: an agent never acts as a referrer,
    D-030/D-443); an unknown request, another person's request or a request where the grant owner
    is the referrer answers `404 { error: "That referral could not be found." }`. Returns the
    `agentReferralCallsResponseSchema` view: `proposedBy` is `"seeker"` when
    `proposedByUserId === grant.userId`, else `"referrer"`; the attendance columns are named
    `seekerAttendance`/`referrerAttendance` as the person's route names them. Missing dep or a
    failed read answers `503 { error: AGENT_ERROR.referralCallsUnavailable }`.
  - **`POST /api/agent/v1/requests/:requestId/calls`** — needs `send` (`grant.canSend`); without it
    `403 { error: AGENT_ERROR.referralCallsScope }` and never touch the service. Body parsed with
    `agentReferralCallProposeSchema`: 400 `AGENT_ERROR.referralCallsInvalid` on a bad body;
    `startsAt` must parse to a valid date. Calls `proposeCall(deps, grant.userId, { referralRequestId,
    startsAt, minutes })`; its refusals ("That referral could not be found.", "You can only
    propose a call on your own referral.", "A call can be agreed once the referral is accepted.",
    "Pick a time in the future.", "Pick a call between 10 and 120 minutes.", "A call can be agreed
    once a referrer accepted the referral.") map to 404 for the first and 400 for the rest with the
    service's own sentence. **Idempotency (D-443 (2)):** require an `Idempotency-Key` header
    (16-64 printable ASCII, the conversation/DM rule) or make the write naturally replayable —
    the built route must ensure a retried propose never inserts a second call: the same proposer,
    request, `startsAt` and `minutes` returns the existing call's id with `200 { callId, replayed:
    true }` instead of a new row, and a first call answers `201 { callId, replayed: false }`.
  - **`POST /api/agent/v1/referral-calls/:callId/respond`** — needs `send`. Body strict
    `{ accept: boolean }` (`agentReferralCallRespondSchema`); `callId` must be a positive safe
    integer (else 404). Calls `respondToCall(deps, grant.userId, { callId, accept })`; the service's
    sentences ("That call could not be found.", "You can only answer a call you were part of.",
    "The other person proposes, you confirm. Ask them to confirm this one.", "That call is no
    longer waiting for an answer.") map to 404 (not found / not a participant) or 400 with the
    sentence. Replaying the caller's same answer on a call that already has that status answers
    `200 { status }` (never a second side effect).
  - **`POST /api/agent/v1/referral-calls/:callId/attendance`** — needs `send`. Body strict
    `{ attended: boolean }`; calls `recordAttendance(deps, grant.userId, { callId, attended })`
    and returns `200 { attendance }`. The service's sentences ("That call could not be found.",
    "You can only answer for a call you were part of.", "Only a confirmed call can be marked.",
    "The call has not started yet.") map to 404/400 with the sentence. Repeating the same answer
    stays `200 { attendance }`.
  - **`POST /api/agent/v1/safety-reports/no-show`** — needs `send`. Body strict
    `agentNoShowReportSchema` (`referralRequestId`, `callId`, `reporterWasThere: true` — a false
    `reporterWasThere` is the policy's own refusal, "A no-show report is for the person who turned
    up and waited. Say that you were there.", so it is passed through, not rejected in the schema;
    optional `details` ≤ 2000 chars). Calls `fileNoShow(deps, grant.userId, { referralRequestId,
    callId, reporterWasThere, details })`; the policy's refusal sentences map to 400/404 with the
    sentence (`noShowEligibility` and the store's ownership checks stay the only rules — grace
    15 minutes, 14-day window, one report per call per reporter, accepted-request statuses). A
    repeat by the same reporter on the same call answers `409 { error:
    AGENT_ERROR.noShowAlreadyReported }` and creates nothing. Success `201 { reportId, reference,
    suspended }`. This route must NOT touch the filename `details` in the audit log.
- **`server/seekerAgentDeps.ts`**: add `"referralCalls"` to the `Pick` list on
  `createSeekerAgentSourceDeps` (`:271`) and wire the dep: `list(userId, requestId)` →
  `createNoShowStore().loadRequest(requestId)` (`jobSeekerId === userId` else not found) then
  `listReferralCalls(requestId)`; `propose`/`respond`/`attendance`/`fileNoShow` call the same
  service functions with `{ store: await createNoShowStore(), now: () => new Date() }`. Reuse the
  store; no new env key, switch, table or column.
- **`server/seekerAgentReferralCalls.test.ts`**: red-first route tests — the agent switch off
  answers 404 before identity or store work; the ladder switch off answers 404 before identity,
  parse or store work; a missing/revoked/expired/paused grant and a call over the per-grant cap
  are refused as the existing routes refuse them; a grant without `send` answers 403 on all four
  writes and never calls the service; the list route works with any live grant and refuses
  another person's request and a request where the grant owner is the referrer (404), and returns
  `proposedBy` without any user id/name/email; propose maps each service sentence, creates no
  second call on replay; respond answers only the other side's proposal, maps each sentence and
  replays; attendance maps each sentence and replays; no-show maps each policy refusal, returns
  201 `{ reportId, reference, suspended }`, refuses a repeat with 409 and creates nothing; each
  outcome records its audit event with no details text, name, email or user id; the rate limit
  answers 429 with `Retry-After`.
- **`client/public/llms.txt`** (`:51` acting sentence and `:66` grant REST surface): list the
  five routes on the grant REST surface (reads any live grant; writes need `send`; same rules as
  the person's own calls: a call is a fact only when the other side confirms it, a no-show is
  reported against a confirmed call after its start time + 15 minutes and within 14 days, and
  filing suspends the reported account while checked and can ban it permanently if the report
  holds), and make the acting sentence truthful: an assistant also lists, proposes, answers and
  marks attendance for that person's own referral calls and can file the no-show report through
  the grant surface.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**; `docs/plans/assignments.json`; `docs/plans/tasks/1478-AGENT-ACT-referral-calls.json`.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema,
migration, dependency, price, money, refund, login, identity rule, privacy rule or legal-text
change; the person routes (`server/noShowRoutes.ts`), service (`server/noShowService.ts`),
policy (`shared/noShowPolicy.ts`), store (`server/noShowStore.ts`), admin decision and the
`NO-SHOW-call-ui` screen stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in seeker with a connected assistant**, keyboard and screen-reader users
  included: the assistant can list the calls on the person's own accepted referral, propose one,
  confirm or decline the other side's proposal, mark the person's own attendance and file a
  missed-call report, with the same plain sentences the person sees.
- **Truth:** the agent gets the service's own answers and refusals - no invented rule, no
  promise of an outcome; the no-show consequence and rules are stated in `llms.txt` in plain
  words (the ladder is live, and the person is told at Send and Accept).
- **Consent and safety:** the agent never acts as the referrer (D-030/D-443): every route acts
  only on the grant owner's own seeker-side request; writes need the existing `send` scope; the
  same policy rules apply (confirmed call, grace, window, one report per call, attendance
  sides, reporter strikes); a retried write never acts twice.
- **Privacy:** the view carries no user id, name or email; audit events carry only the call or
  report id and state, never the `details` text; the no-show filing's notice and admin review
  stay as they are.
- **Failures stay honest:** missing scope, invalid body, wrong state, not a participant, no-show
  rules not met, daily/per-grant cap, ladder off, agent switch off and an unavailable service
  each answer a typed error with the next step; a missing dep answers 503, never a 500.

## Acceptance

- Red-first `server/seekerAgentReferralCalls.test.ts` fails before the routes and dep and passes
  after; the affected suites (`seekerAgentReferralCalls`, `seekerAgentSafetyReports`,
  `noShowService`, `noShowRoutes`, `seekerAgentRoutes`, `seekerAgents`) and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`; required CI green on the exact head.
- After deploy, live with an unknown valid-shaped `swa_` key: the five `/api/agent/v1/...`
  routes answer `401 {"error":"This agent key is not valid"}` (route exists, key checked)
  instead of `404`, and `/llms.txt` names them; a signed-in sandbox grant journey with the D-393
  sandbox accounts (no real person contacted) proposes a call, the other side confirms through
  the person route, the agent marks attendance and files a no-show, with the audit events
  carrying no details text, name, email or user id (`e2e` or route test on the real server/MySQL
  path, D-547).
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 25 Dec 2026 (main `601324e6e`, web/API `c9e0dcbe5`): the table in "Why" (curl with a
  well-formed unknown `swa_` bearer).
- `server/noShowRoutes.ts:30-123`; `server/noShowService.ts:78,111,128,149`;
  `server/noShowStore.ts:54,219`; `shared/noShowPolicy.ts:22-39,57,78,114,165,181-185,200`;
  `drizzle/schema.ts:451-465`; `server/noShowGate.ts:14`; `wrangler.jsonc:147`;
  `server/_core/index.ts:633,643`; `server/seekerAgentRoutes.ts:335,1148,1176,2954,2987`;
  `server/seekerAgentDeps.ts:271`; `shared/seekerAgents.ts:904-941,943,1086-1090`;
  `client/public/llms.txt:51,66`; `docs/AGENT_READY.md:17`.
- D-443 (2), D-1141, D-178, D-141, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-ACT-referral-calls: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 22ee — 27 Dec 2026 — branch `agent/queue/agent-act-referral-calls` (takeover from DeepSeek V4.1 Flash · 1e95), merged with main `2e6ec618f`: five grant-surface call routes (`GET`/`POST /api/agent/v1/requests/<id>/calls`, `POST /api/agent/v1/referral-calls/<id>/respond`, `POST /api/agent/v1/referral-calls/<id>/attendance`, `POST /api/agent/v1/safety-reports/no-show`), strict schemas and `AGENT_ERROR` sentences, replay-safe `createReferralCallsDep` wiring, `llms.txt` + `llmsTxt.test.ts` pins. Red-first `server/seekerAgentReferralCalls.test.ts` 41/41 passed; focused suites 187/187 (`seekerAgentReferralCalls`, `seekerAgentSafetyReports`, `noShowService`, `noShowRoutes`, `seekerAgents`, `scripts/llmsTxt`, `seekerAgentCompanyResponseTime`); `pnpm check`, token audit, migration lint, deploy triggers and build pass; required CI and live probe after deploy pending. Registered by CEO review (D-515 stand-in, D-085), 25 Dec 2026, main `601324e6e`; re-synced for landing 27 Dec 2026 on main `e743803c9` (D-1318).

# AGENT-ACT-circles: an agent acting for a seeker cannot create, join, leave, list or rotate the invite link of their Trusted Referral Circles (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-circles` / Tier 2 |
| Lane / branch | `agent-act-circles` / `agent/queue/agent-act-circles` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `d5dde8712` (live reads 2026-12-20), D-847 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Trusted Referral Circles are live (`REFERRAL_CIRCLES_ENABLED = true`, released by `CIRCLE-release`,
D-476): a signed-in person creates a circle (`friends`, `alumni`, `cohort`, `community` or
`layoff_pod`), joins one from an invite link, sees only aggregate company coverage while at least
three people qualify, rotates or revokes the owner's invite link and leaves a circle they do not
own. Every circle route checks the session only, and the grant API has no circles route, so an
assistant acting for the person cannot list their circles, create one, join one, rotate a leaked
invite link or leave one; the person must open `/circles` and do it by hand.

Live evidence, 20 Dec 2026 (main `d5dde8712`, live API `4834fab27`), sending a well-formed but
unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/circles` | `401 {"error":"Sign in to use circles.","code":"sign_in_required"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/circles` (`Origin: https://skipwait.me`) | `401 {"error":"Sign in to use circles.","code":"sign_in_required"}` |
| `POST https://skipwait.me/api/circles/join` | `401 {"error":"Sign in to use circles.","code":"sign_in_required"}` |
| `POST https://skipwait.me/api/circles/1/invite/revoke` | `401 {"error":"Sign in to use circles.","code":"sign_in_required"}` |
| `POST https://skipwait.me/api/circles/1/leave` | `401 {"error":"Sign in to use circles.","code":"sign_in_required"}` |
| `GET https://skipwait.me/api/agent/v1/circles` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/circles` | `404 {"error":"Not found"}` |

Code facts on `d5dde8712`:

- `shared/referralCircles.ts:6` has `REFERRAL_CIRCLES_ENABLED = true`. The shared strict contracts:
  `referralCircleCreateInputSchema` (`:42`, `{ name, kind, idempotencyKey }` with a UUID key),
  `referralCircleJoinInputSchema` (`:85`, `{ inviteCode, idempotencyKey }`, 43-character
  base64url code), `referralCircleRevokeInviteInputSchema` (`:92`) and
  `referralCircleLeaveInputSchema` (`:98`) (both `{ circleId, idempotencyKey }`),
  `referralCircleMembershipSchema` (`:105`, `{ circleId, name, kind, role, joinedAt }`),
  `referralCircleCreateResponseSchema` (`:114`, `{ circle, invitePath }`),
  `referralCircleJoinResponseSchema` (`:121`), `referralCircleRevokeInviteResponseSchema` (`:126`,
  `{ circleId, invitePath }` with a nullable path when disabled), `referralCircleLeaveResponseSchema`
  (`:133`) and `referralCircleSummariesResponseSchema` (`:179`, viewer-scoped aggregate-only counts
  with the k=3 floor and no member identity). `:56` `extractReferralCircleInviteCode` accepts a bare
  code, a relative `/circles/join/<code>` path or a canonical `skipwait.me` URL; `:116` marks the
  invite path a bearer link to return only to an authorized circle member.
- `server/referralCirclesRoutes.ts:154,175,199,223,248` are the five person routes:
  `GET /api/circles` (`:154`, list summaries), `POST /api/circles` (`:175`, create),
  `POST /api/circles/join` (`:199`, join), `POST /api/circles/:circleId/invite/revoke` (`:223`,
  owner rotates or disables the invite link) and `POST /api/circles/:circleId/leave` (`:248`).
  Every one is behind `isTrustedAuthPost` and `signedInUserId` (`:126-142`), which authenticates
  with `deps.resolveIdentity(req)` only (session) and answers 401 `sign_in_required`, with a
  60/min per-route limiter (`:25`, `:115-124`), `Cache-Control: private, no-store` and the shared
  error copy (`:27-41`, `:51-59`: 400 `invalid_input`, 403 `owner_required`, 404 `not_available`,
  409 `operation_conflict` / `circle_full` / `owner_cannot_leave`, 503 `temporarily_unavailable`).
  `createReferralCirclesFeatureGate` / `referralCirclesFeatureGateMiddleware` (`:85-98`) answer 404
  before identity or store work when `REFERRAL_CIRCLES_ENABLED` is false.
- `server/_core/index.ts:282-283` mounts the feature gate and `:406` registers the routes with
  `resolveIdentity`. `server/referralCirclesStore.ts:403` `createReferralCircleStore(db)` exposes
  `summaries` (`:56`/`:621`), `create` (`:57`/`:410`), `join` (`:58`/`:482`), `revokeInvite`
  (`:59`/`:548`) and `leave` (`:60`/`:589`) — the same store enforces ownership, the 500-member
  cap, idempotency-key replay, invite rotation and viewer-scoped k=3 aggregate exclusion.
- The live UI is `client/src/pages/goal/circles/GoalCircles.tsx` (`/circles` and
  `/circles/join/:code`): the REST paths at `:35-37`, create at `:76`/`:252`, join at
  `:81`/`:271`/`:437`, owner invite revoke at `:87`; the join page parses the code at `:486`.
- The grant surface (`server/seekerAgentRoutes.ts`, 42 `/api/agent/v1/*` routes) has no circles
  route; `server/seekerAgentDeps.ts:219,360` has no circles dep; `shared/seekerAgents.ts:28` has
  the three scopes `lookup`, `draft` and `send` and `:363` `AGENT_ERROR`; `server/mcpServer.ts`
  exposes `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask`
  with no circles tool; `client/public/llms.txt:67` lists the grant REST surface with no circles
  path.

What a seeker hits: the person tells their assistant "join me to the alumni circle from this
invite, rotate the link I leaked, and show me which companies our circle covers". The assistant
can list requests, search jobs and send a request, but cannot list the person's circles, create
one, join one, rotate the owner's invite link or leave one; the person must open `/circles` and do
all of it by hand. D-620, D-627, D-629, D-630, D-634, D-635, D-640, D-701, D-722, D-725, D-764,
D-774 and D-836 registered the other missing agent actions; this is the parallel missing path for
Trusted Referral Circles. Account preferences, notifications and company alerts are covered by
other rows or open pull requests; safety reports and account deletion stay person-only; circle
invite links are bearer secrets, so the agent routes return them only to the grant owner and never
write them to audit events, logs or error text.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add five routes on the existing grant surface, each behind the
  existing agent switch (`deps.enabled()`, 404 when off), the circles feature switch
  (`deps.circlesEnabled()`, default `REFERRAL_CIRCLES_ENABLED`, 404 when off), `agentGuard` and an
  explicit route-level `rateLimit` limiter (60/min, `paymentLimit` 429 handler) beside the
  per-grant call caps. Every route calls the same `referralCirclesStore` functions with
  `grant.userId` (never a body-supplied user id), parses bodies with the existing strict shared
  schemas and returns their strict response shapes with `Cache-Control: private, no-store`:
  - `GET /api/agent/v1/circles`: any live grant (no scope); calls
    `deps.circles.summaries(grant.userId)` and answers `200 { circles: [...] }` parsed with
    `referralCircleSummariesResponseSchema` (aggregate-only counts, k=3 floor, no member identity
    and no `invitePath`).
  - `POST /api/agent/v1/circles`: needs the existing `send` scope (`grant.canSend`); without it
    answers `403 { error: AGENT_ERROR.circlesScope }` and never touches the store. Validates the
    body with `referralCircleCreateInputSchema` (`name`, `kind`, UUID `idempotencyKey`), calls
    `deps.circles.create(grant.userId, input)`, and answers `201 { circle, invitePath }` for a new
    circle or `200` for an idempotent replay, parsed with `referralCircleCreateResponseSchema`.
  - `POST /api/agent/v1/circles/join`: needs `send`; validates the body with
    `referralCircleJoinInputSchema` (`inviteCode`, UUID `idempotencyKey`), calls
    `deps.circles.join(grant.userId, input)`, and answers `201 { circle }` or `200 { circle }`
    when the person is already a member. A value that is a join path or canonical link must be
    reduced with the shared `extractReferralCircleInviteCode` before the schema, and refused 400
    when invalid; the raw value is never logged.
  - `POST /api/agent/v1/circles/:circleId/invite/revoke`: needs `send`; `circleId` must match
    `^[1-9]\d{0,9}$` and fit a positive 32-bit integer, and the body must parse with
    `referralCircleRevokeInviteInputSchema` with `body.circleId === circleId` (else 400
    `invalid_input`); calls `deps.circles.revokeInvite(grant.userId, input)` and answers `200
    { circleId, invitePath }` (nullable when disabled). A non-owner is refused 403
    `owner_required` by the store.
  - `POST /api/agent/v1/circles/:circleId/leave`: needs `send`; same id path/body match check;
    calls `deps.circles.leave(grant.userId, input)` and answers `200 { circleId, left: true }`; the
    owner's own leave is refused 409 `owner_cannot_leave` by the store.
  - Map store errors with the existing `REFERRAL_CIRCLE_ERROR_MESSAGES` and status map (400
    `invalid_input`, 403 `owner_required`, 404 `not_available`, 409 `operation_conflict` /
    `circle_full` / `owner_cannot_leave`, 503 `temporarily_unavailable` with the store's
    scrub-safe error report); a missing dep or any other failure answers 503/500 with a plain
    message and never driver text. Do not re-implement the store's ownership, 500-member cap,
    idempotency replay, invite rotation or aggregate exclusion rules. No new scope, column,
    migration, switch or consent screen.
  - Record one audit event per call (`agent.circles_list`, `agent.circle_create`,
    `agent.circle_join`, `agent.circle_invite_revoke`, `agent.circle_leave`) with outcome
    `success` / `denied` / `failure`; the detail names only the circle id, kind, role or outcome
    kind — never the invite code, invite path, circle name or any member identity.
- **`server/seekerAgentDeps.ts`**: add an optional `circles` dep
  (`summaries(userId)`, `create(userId, input)`, `join(userId, input)`,
  `revokeInvite(userId, input)`, `leave(userId, input)`) to `SeekerAgentRouteDeps` in
  `server/seekerAgentRoutes.ts`, wire it in `createSeekerAgentSourceDeps()` to
  `createReferralCircleStore` on the existing DB handle (lazily, like the person's routes), add a
  `circlesEnabled` default to `REFERRAL_CIRCLES_ENABLED`, and add `"circles"` to the function's
  return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `circlesScope: "This agent cannot change your circles"` to
  `AGENT_ERROR`; reuse the existing strict shared circle schemas (add a shared response alias only
  if the agent view needs one).
- **`server/seekerAgentCircles.test.ts`**: red-first route tests — the agent switch off answers 404
  before identity or store work; the circles feature switch off answers 404; revoked, expired,
  paused grants and calls over the per-grant cap are refused as the existing routes refuse them;
  any live grant lists only its own circles with aggregate-only counts and no `invitePath`; create
  needs `send` (a grant without it answers 403 `AGENT_ERROR.circlesScope` and never calls the
  store), creates 201 and replays 200 with the same idempotency key; join needs `send`, answers 201
  and 200 already a member; revoke and leave need `send`, validate the path id and matching body
  id (400 on mismatch), map owner-required 403 and owner-cannot-leave 409, and pass the store's
  full membership body through; an unavailable store answers 503; create and revoke return the
  `invitePath` only in the response and no audit event, error or log contains the invite code or
  path.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/circles` and `POST
  /api/agent/v1/circles`, `POST /api/agent/v1/circles/join`,
  `POST /api/agent/v1/circles/<id>/invite/revoke` and `POST /api/agent/v1/circles/<id>/leave` on
  the grant REST surface (any live grant lists the grant owner's own circles with aggregate-only
  counts; creating, joining, rotating the invite link or leaving needs the `send` scope and
  follows the same 500-member cap, owner-only rotation, owner-cannot-leave, idempotent replay and
  no-member-identity rules as the person's own `/circles` routes; an invite link is returned only
  to the owner and never logged), and make the acting summary line truthful: an assistant also
  manages the person's Trusted Referral Circles under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, notifications, company alerts, safety
reports and account deletion are out of scope. No MCP tool change (MCP stays read plus
`propose_ask`), no schema, migration, new scope, switch, environment key, dependency, price,
money, refund, login, identity, privacy or legal-text change. The person's own circle routes and
store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same circle list, create, join, invite rotate and leave the person can do
  on `/circles`, and both see the same circles, aggregate coverage and plain errors.
- **Truth:** the agent gets the store's own circle rows and plain messages; aggregate counts still
  hide below three people and never identify a member; a repeated create or join replay is
  idempotent and reports the stored state; an invalid invite link, a non-owner revoke and an
  owner leave are refused with the same messages as the person's routes.
- **Money and consent:** circles spend no credit and change no price or referral outcome; the
  routes need only the existing `send` scope (no new scope) and act only on the grant owner's own
  account; the invite link is returned only to that owner.
- **Failures stay honest:** missing scope, invalid input, owner-only revoke, owner-cannot-leave,
  either switch off, a revoked/expired/paused grant, rate limit and an unavailable store each
  answer a typed error with the next step.
- **Privacy and secrets:** only the grant owner's own circle summaries leave the API; no member
  identity, invite code or invite path appears in list responses, audit events, logs or error
  text; the raw invite input is never logged.

## Acceptance

- Red-first `server/seekerAgentCircles.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentCircles`, `seekerAgentRequests`, `seekerAgentBlocks`,
  `seekerAgentSavedRoles`, `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`),
  `server/referralCircles.test.ts` and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/circles` with an unknown valid-shaped key answers 401 (route
  exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox
  journey with a grant lists, creates, replays, joins, rotates and leaves a circle (e2e or route
  test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `4834fab27`, main `d5dde8712`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `GET /api/circles`, `POST /api/circles`, `POST /api/circles/join`,
  `POST /api/circles/1/invite/revoke` and `POST /api/circles/1/leave` with the same bearer (401
  `Sign in to use circles.`); `GET`/`POST /api/agent/v1/circles` (404 `Not found`);
  `GET https://skipwait.me/llms.txt`.
- `shared/referralCircles.ts:6,25-183`; `server/referralCirclesRoutes.ts:25-59,85-142,154,175,199,223,248`;
  `server/referralCirclesStore.ts:56-60,403,410,482,548,589,621`; `server/_core/index.ts:77,282-283,406`;
  `server/seekerAgentRoutes.ts`; `server/seekerAgentDeps.ts:219,360`; `shared/seekerAgents.ts:28,363`;
  `server/mcpServer.ts:35-59`; `client/src/pages/goal/circles/GoalCircles.tsx:35-37,76,81,87,252,271,437,486`;
  `client/public/llms.txt:67`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-476, D-477, D-620, D-627, D-629, D-630, D-634,
  D-635, D-640, D-701, D-722, D-725, D-764, D-774, D-836, D-085.

## Status

- AGENT-ACT-circles: in progress — Claude Sonnet 4.5 · b607 — 2026-12-20 — branch agent/queue/agent-act-circles.

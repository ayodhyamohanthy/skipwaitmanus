# AGENT-ACT-personal-invite: an agent acting for a signed-in person cannot get their personal invite link (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-personal-invite` / Tier 2 |
| Lane / branch | `agent-act-personal-invite` / `agent/queue/agent-act-personal-invite` |
| Packet | `docs/plans/AGENT-ACT-personal-invite.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `9bf2822d1`, D-983 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
live signed-in `/share` page (`ShareHub`, `client/src/App.tsx:283` → `client/src/pages/ShareHub.tsx:2-5`)
opens `GoalShareHub`, where any signed-in person gets **their personal invite link** (D-561: issued to
every account; D-450: 1-and-1 friend invite reward). `GoalShareHub` fetches
`GET /api/personal-invites/me` (`client/src/pages/goal/seeker-small/GoalShareHub.tsx:91`), builds
`<origin>/start?invite=<inviteCode>` (`:87`), and offers **Copy link** (`:93`), an email invite and
social shares (`:94`, including the ready message at `:88`). `/invite` reads the same endpoint through
`fetchPersonalInviteCode` (`client/src/components/referrer-home/referrerData.ts:389-390`,
`client/src/pages/goal/invite/GoalInvite.tsx:105`).

The person route (`server/privateReferralRoutes.ts:1535-1546`) checks the session identity only:
`deps.resolveIdentity(req)` → `401 {"error":"Sign in to create your personal invite link"}` without a
session; a missing dep answers `503 "Personal invites are not available yet"`; a store error answers
`500 "We could not create your personal invite link"`; success answers `200 { invite, locked: false }`
with `Cache-Control: private, no-store`. It is wired to `db.getOrCreatePersonalReferralInvite`
(`server/_core/index.ts:420`), which returns the caller's existing row from `personalReferralInvites`
(unique `inviterUserId`, `drizzle/schema.ts:2065-2070`) or inserts `r<userId>-<8 hex>` once
(`server/db.ts:6215-6228`, concurrent insert re-read); repeated calls return the same code.

With a well-formed unusable `swa_…` grant Bearer (the API's documented error for an unknown key is
`401 {"error":"This agent key is not valid"}` on the control `GET /api/agent/v1/requests`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/personal-invites/me` (grant Bearer) | `401 {"error":"Sign in to create your personal invite link"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/agent/v1/personal-invite` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/personal-invites` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/invite` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |
| `GET https://skipwait.me/share` | `200` (page live) |

The grant surface (`server/seekerAgentRoutes.ts`, 97 `/api/agent/v1/*` routes on main) has no
personal-invite route. The closest route is the waiting request's one-time invite link
`POST /api/agent/v1/requests/:requestId/invite-link` (`:2348-2404`, D-895, `askInvites` store) — a
different action and store, not the member's personal invite link. `shared/seekerAgents.ts` has no
personal-invite schema or error; `server/seekerAgentDeps.ts` `createSeekerAgentSourceDeps()` (`:244`)
has no personal-invite dep; `client/public/llms.txt:51` and `:66` describe acting and the grant REST
surface without a personal invite link; `server/mcpServer.ts:35-59` tools stay read plus
`propose_ask`. No open row or pull request covers it (board and open PRs checked 21 Dec 2026; the
agent rows today cover smart-pitch #4178, feedback #4145 and company-bonus report #4207). Earlier
AGENT-ACT packets list "personal invite links" only as out-of-scope for those rows; no decision rules
them person-only (unlike safety reports and account deletion, which explicit decisions keep
person-only).

What a seeker hits: they ask their assistant "send me my SkipWait invite link to share with a
friend", and the assistant can read requests, alerts and profile but cannot fetch the person's own
personal invite link; the person must open `/share` and copy it by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `agentPersonalInviteResponseSchema = z.strictObject({ invite:
  z.strictObject({ inviteCode: z.string().trim().min(1).max(64) }) })` and its inferred
  `AgentPersonalInviteResponse` beside the company-suggestion schemas (`:589-604`), and add
  `AGENT_ERROR.personalInviteUnavailable` beside `inviteLinkScope` (`:738-739`), e.g. `"Personal
  invite links are unavailable right now. Try again in a moment."`. Reuse the existing strict
  response convention; never copy the invite code into an error or audit detail.
- **`server/seekerAgentRoutes.ts`**: add `GET /api/agent/v1/personal-invite` on the existing grant
  surface beside the blocks read route (`:2477`) / company-suggestions routes (`:4088`), behind
  `deps.enabled()` (404 when off) and `agentGuard(req, res, "agent.personal_invite_read")` with a
  route-level `rateLimit` limiter (30/min, `paymentLimit` 429 handler, like
  `companySuggestionLimit` `:4053` and `blockLimit` `:2441`):
  - **any live grant** (no `send`/`draft` scope check): the code is the grant owner's own shareable
    link, the get-or-create is idempotent, and nothing is sent, spent or changed beyond the same
    one-time code row opening `/share` creates. Never return another person's code.
  - call `deps.personalInvite.getOrCreate(grant.userId)`; missing dep or unavailable store → `503
    { error: AGENT_ERROR.personalInviteUnavailable }`; success → `200` no-store with
    `agentPersonalInviteResponseSchema.parse({ invite: { inviteCode } })` (the same
    `invite.inviteCode` field the person's route carries, without the legacy `locked` boolean);
  - record an agent event (`action: "agent.personal_invite_read"`, success/denied/failure) that
    never records the invite code.
  - add the `personalInvite` dep to `SeekerAgentRouteDeps` (beside `companySuggestions` `:614`),
    documented as the same single-sourced get-or-create store the person's route uses.
- **`server/seekerAgentDeps.ts`**: import `getOrCreatePersonalReferralInvite` from `./db` (`:5-12`
  import list) and wire `personalInvite: { getOrCreate: (userId: number) =>
  getOrCreatePersonalReferralInvite(userId) }` in `createSeekerAgentSourceDeps()` (list at `:244`);
  never a second copy of the code generation or uniqueness rule.
- **`server/seekerAgentPersonalInvite.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCompanySuggestions.test.ts`): feature off → 404; missing/invalid/revoked key →
  401; a live lookup-only grant and a `send`-scope grant both read the same call; the owner's own
  code is returned in `{ invite: { inviteCode } }` and matches the store's get-or-create result;
  repeated calls return the same code and never create a second row; another user's row is never
  returned; missing dep / store failure → 503 `AGENT_ERROR.personalInviteUnavailable`; audit event
  carries no invite code; rate limit 429; no-store header.
- **`client/public/llms.txt`**: add getting the grant owner's own personal invite link to the acting
  sentence (`:51`) and document `GET /api/agent/v1/personal-invite` in the `/api/agent/v1/*` path
  list (`:66`) with its rules: any live grant, returns `{ invite: { inviteCode } }` (same code the
  person's `/share` page uses; share link `https://skipwait.me/start?invite=<inviteCode>`),
  idempotent, no send or spend, and that the joiners' claim (`POST /api/personal-invites/claim`)
  stays with the existing verified-email signup path.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the company-suggestions one (`:513-523`) for
  the new path, its honest rules and the updated acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1329-AGENT-ACT-personal-invite.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. MCP tools stay unchanged; the personal
invite claim route, supply rewards, safety reports and account deletion stay as they are.

## 10/10 precheck (D-437)

- **Any agent acting for a person:** with any live grant the assistant gets the person's own
  personal invite link and can offer to share it; without a live grant, 401; an unavailable store
  returns a typed 503 with a next step; no other person's link is ever returned.
- **Privacy and trust:** only the grant owner's own code leaves the route; the code never appears in
  the audit event, logs or error text; `Cache-Control: private, no-store`.
- **Person route unchanged:** `/api/personal-invites/me`, `GoalShareHub`, `GoalInvite`, the link
  format, the reward rules (D-450/D-561) and the claim route behave exactly as today; no public
  response gains a field.
- **Failure stays honest:** agent switch off → 404; store unavailable → 503 typed sentence; no
  partial write, no silent drop, no promise beyond what the code does.

## Out of scope

`POST /api/personal-invites/claim` (the joiner's verified-email claim; no client caller on main),
`GET /api/supply-rewards/me` ("People you brought in"), the waiting request's one-time invite link
(`AGENT-ACT-invite-link`, D-895), MCP tools, any new scope, any schema/migration, any switch or
environment key, and any change to the person UI.

## Status

- AGENT-ACT-personal-invite: built — new-provider-18/deepseekv4.1-flash-1214 · c24c — 2026-12-21 — branch agent/queue/agent-act-personal-invite. `GET /api/agent/v1/personal-invite` on the grant surface behind `deps.enabled()` (404 when off), `agentGuard(req, res, "agent.personal_invite_read")` and a 30/min route limiter (`paymentLimit` 429); any live grant (no `send`/`draft` scope check) reads the grant owner's own code through `deps.personalInvite.getOrCreate(grant.userId)` wired to `getOrCreatePersonalReferralInvite`, answering 200 no-store `{ invite: { inviteCode } }` via the strict `agentPersonalInviteResponseSchema` (same `invite.inviteCode` field the person's route carries, without `locked`); missing dep or store failure answers 503 `AGENT_ERROR.personalInviteUnavailable`; audit event `agent.personal_invite_read` (success/failure) never records the code. `personalInvite` dep added to `SeekerAgentRouteDeps` and wired in `server/seekerAgentDeps.ts`; `client/public/llms.txt` acting sentence and `/api/agent/v1/*` list document the route and its rules, pinned in `scripts/llmsTxt.test.ts`. Red-first `server/seekerAgentPersonalInvite.test.ts` 10 passed (9 failed/1 passed before implementation); `scripts/llmsTxt.test.ts` 45 passed; `server/seekerAgentCompanySuggestions.test.ts` 18 passed; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full vitest 1638 files passed with 3 environment-only failures in `scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts` and `scripts/syncTidy.test.ts` (macOS `/private/var` path prefix and missing temp-repo `hooks/` dir, unrelated to this change). Landing held by the live release (lights 4, 7 red; incident #4166 open) per D-212/D-520 (5); live readback after deploy remains.
- Registered by D-983 (CEO review, 21 Dec 2026, main `9bf2822d1`); build pending.

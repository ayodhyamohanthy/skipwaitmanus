# AGENT-ACT-coverage-invite: an agent acting for a seeker cannot read the company-coverage invitation link on a waiting request (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-coverage-invite` / Tier 2 |
| Lane / branch | `agent-act-coverage-invite` / `agent/queue/agent-act-coverage-invite` |
| Packet | `docs/plans/AGENT-ACT-coverage-invite.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `f65fbc957`, D-1295 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." A
waiting request — one sent to a company with no verified employee — carries the seeker's own
company-coverage invitation code (`REFER-coverage-invite-sender`, D-1004), and the person can read
and copy that link:

- `GET /api/company-referrals/mine` (`server/privateReferralRoutes.ts:1735-1746`) projects
  `coverageInviteCode` on the caller's own waiting requests through
  `listActiveCoverageInviteCodesForRequests` (`server/db.ts:2305`), which is owner-scoped
  (`inviterUserId = userId`, `status = active`).
- `POST /api/company-referrals` (`server/privateReferralRoutes.ts:1250`) returns the same
  `coverageInviteCode` for a new request (`server/db.ts:3477`; replay path `:3281`).
- On `/requests` the waiting row shows "Your company invitation link" built by `coverageInviteUrl`
  (`client/src/components/requests/CoverageInviteSheet.tsx:16`, `:25-90`) from the row's
  `coverageInviteCode` (`client/src/components/requests/requestsApi.ts:70-72`).

The agent API has none of it:

- `server/seekerAgentRoutes.ts:1085-1107` — the `requestView` field whitelist for
  `GET /api/agent/v1/requests` carries `queueStatus` (`:1092`) and `waitingForCoverage` (`:1093`)
  and no `coverageInviteCode`; the file matches `coverage` only at those two lines, and no
  `/api/agent/v1/*` route serves the coverage invite.
- `shared/seekerAgents.ts:184-185` — `agentRequestViewSchema` carries the same two fields and no
  coverage field (strict object).
- `server/seekerAgentDeps.ts:422-426` — the agent's `listRequests` is
  `listJobSeekerCompanyReferrals(userId)` only; the person's `/mine` route adds the coverage-code
  projection, the agent path does not.
- `/api/agent/v1/requests/:requestId/invite-link` exists (`AGENT-ACT-invite-link`) but serves the
  ask invite link from `askInvites`, a different store from `companyCoverageInvitations`.

Live probes, 27 Dec 2026, main `91dc60d58`, `https://skipwait.me`, with a well-formed unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` (unknown Bearer) | `401 {"error":"This agent key is not valid"}` (route live, key refused) |
| `GET https://skipwait.me/api/agent/v1/requests/1/coverage-invite` (unknown Bearer) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests/1/invite-link` (unknown Bearer) | `404 {"error":"Not found"}` (the invite-link route is POST only) |
| `GET https://skipwait.me/api/company-referrals/mine` (no cookie) | `401 {"error":"Sign in to view your referral requests"}` (session-only route) |

No row or open pull request covers it: the board (1,585 rows) and 30 open pull requests checked
27 Dec 2026 show no agent coverage-invite row or PR; the seven coverage-invite rows are all `done`
and cover the person surface and the claim door only.

## What to build (`owns`)

- **`server/seekerAgentDeps.ts`**: project the grant owner's own active coverage invite codes in
  `listRequests` (beside the existing `listJobSeekerCompanyReferrals(userId)` read) through
  `listActiveCoverageInviteCodesForRequests(userId, ids)` (`server/db.ts:2305`), the same
  owner-scoped read the person's `/mine` route uses; attach the code only to a waiting request the
  owner owns. Do not add a new store or a second query shape.
- **`server/seekerAgentRoutes.ts`**: include `coverageInviteCode` (optional string, omitted when
  none) in `requestView` (`:1085-1107`), so `GET /api/agent/v1/requests` answers it for the owner's
  own waiting request; keep the `noStore` response and the existing audit event unchanged.
- **`shared/seekerAgents.ts`**: add the optional `coverageInviteCode` field to
  `agentRequestViewSchema` (`:184-185`) and the MCP request projection if it shares the type;
  absent means no active code (covered, non-waiting or another account's row).
- **`client/public/llms.txt`** and **`scripts/llmsTxt.test.ts`**: name the coverage invite on the
  grant REST surface beside the ask invite link.
- **`server/seekerAgentRequests.test.ts`** (red first): the owner's active coverage code appears on
  their waiting request row; a covered or non-waiting request carries none; a foreign or inactive
  code never appears; the existing request-view whitelist contract stays.
- **This packet**, **`docs/plans/tasks/1486-AGENT-ACT-coverage-invite.json`** and
  **`docs/plans/assignments.json`**: row state only.

Not in scope: any new scope, switch, route path, store, schema, migration, dependency, environment
key, price, money, refund, login, identity, privacy or legal-text change; the send/create path's
approval responses; any change to who may read a request.

## 10/10 precheck (D-437)

- **Any signed-in seeker and their agent:** the code a person sees on `/requests` is the code their
  agent reads through `GET /api/agent/v1/requests`; an agent cannot read another person's code.
- **Empty/error states:** no active code (covered, non-waiting, expired invitation) returns the row
  without the field; an unavailable projection leaves the row listed without a code, as `/mine`
  already does.
- **Truth (D-153):** the field is the same code the person's own screen copies; nothing new is
  promised.
- **Accessibility, offline, screen reader:** no visible UI change.

## Acceptance

- Red-first `server/seekerAgentRequests.test.ts` fails before the change and passes after; the
  focused suite passes with the change.
- `llmsTxt.test.ts` names the coverage invite on the grant surface.
- A signed-in demo seeker with a waiting request reads the same `coverageInviteCode` from
  `GET /api/agent/v1/requests` (under their own live grant) and from `GET /api/company-referrals/mine`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Status

- AGENT-ACT-coverage-invite: todo — registered by CEO review (D-515 stand-in, agent-readiness
  focus) on 27 Dec 2026. `syncedTo: D-1292`.
- AGENT-ACT-coverage-invite: re-synced to D-1295 (D-202) — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 88db — 2026-12-27 — docs only: D-1293 (DEPLOY-catchup-once-target registration) and D-1294 (QA-test-inbox-signin unblock) do not change this packet; D-1295 registers this row and its build scope is unchanged; `syncedTo: D-1295`; row stays `todo` on `agent/queue/agent-act-coverage-invite`; no code or runtime change.

---
id: D-PENDING
date: 2026-12-27
status: active
affects: AGENT-ACT-coverage-invite
---
**Register `AGENT-ACT-coverage-invite`: the seeker's company-coverage invitation link (`coverageInviteCode`, projected by `GET /api/company-referrals/mine` and returned by `POST /api/company-referrals`) has no agent path — the agent request view (`GET /api/agent/v1/requests`) omits it and no `/api/agent/v1/*` route serves it (D-443 (2); changeable; rated 6/10).**

CEO review under D-085, D-515 (stand-in, agent-readiness focus), D-443, D-178, D-141, D-434 and D-153. Register [AGENT-ACT-coverage-invite](../plans/AGENT-ACT-coverage-invite.md) only. Registration is not a release or a change in authority.

No row or open pull request covers it: the board (1,585 rows) and 30 open pull requests checked 27 Dec 2026 show no agent coverage-invite row or PR. The seven coverage-invite rows are all `done` and cover the person surface and the claim door (`REFER-coverage-invite-sender`, `REFER-coverage-invite-claim`, `REFER-coverage-invite-domain-family`, `REFER-coverage-invite-goal-otp`, `REFER-coverage-invite-signed-in`, `REACH-invite-backend`), not the agent path.

## (1) Evidence, 27 Dec 2026 (main `91dc60d58`; `https://skipwait.me`)

A waiting request — one sent to a company with no verified employee — carries the seeker's own company-coverage invitation code. The person can read and copy it:

- `server/privateReferralRoutes.ts:1735-1746`: `GET /api/company-referrals/mine` projects `coverageInviteCode` on the caller's own waiting requests through `listActiveCoverageInviteCodesForRequests` (`server/db.ts:2305`), owner-scoped (`inviterUserId = userId`, `status = active`).
- `server/privateReferralRoutes.ts:1250`: `POST /api/company-referrals` returns the same `coverageInviteCode` for a new request (`server/db.ts:3477`; replay path `:3281`).
- `client/src/components/requests/CoverageInviteSheet.tsx:25-90`: on `/requests` the waiting row shows "Your company invitation link" built by `coverageInviteUrl` (`:16`), from the row's `coverageInviteCode` (`client/src/components/requests/requestsApi.ts:70-72`). Covered, non-waiting or another account's rows carry no code and hide the sheet.

The agent API has none of it:

- `server/seekerAgentRoutes.ts:1085-1107`: `requestView` is the field whitelist for `GET /api/agent/v1/requests`; it carries `queueStatus` (`:1092`) and `waitingForCoverage` (`:1093`) and no `coverageInviteCode`. The whole file matches `coverage` only at those two lines — no `/api/agent/v1/*` route serves the coverage invite.
- `shared/seekerAgents.ts:184-185`: `agentRequestViewSchema` carries the same two fields and no coverage field; the response schema is a strict object, so the field cannot arrive without the schema change.
- `server/seekerAgentDeps.ts:422-426`: the agent's `listRequests` is `listJobSeekerCompanyReferrals(userId)` only — the person's `/mine` route adds the coverage-code projection, the agent path does not.
- `server/seekerAgentRoutes.ts` registers 109 distinct `/api/agent/v1/*` route paths; the sibling invite path exists only for the ask invite link (`/api/agent/v1/requests/:requestId/invite-link`, `AGENT-ACT-invite-link`) — a different store (`askInvites`, not `companyCoverageInvitations`).

Live probes, 27 Dec 2026, with a well-formed unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` (unknown Bearer) | `401 {"error":"This agent key is not valid"}` (route live, key refused) |
| `GET https://skipwait.me/api/agent/v1/requests/1/coverage-invite` (unknown Bearer) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests/1/invite-link` (unknown Bearer) | `404 {"error":"Not found"}` (the invite-link route is POST only) |
| `GET https://skipwait.me/api/company-referrals/mine` (no cookie) | `401 {"error":"Sign in to view your referral requests"}` (session-only route) |

## (2) Ruling

Register Tier 2 row `AGENT-ACT-coverage-invite` (lane `agent-act-coverage-invite`, branch `agent/queue/agent-act-coverage-invite`, packet `docs/plans/AGENT-ACT-coverage-invite.md`, `syncedTo: "D-1292"`, `dependsOn: []`, owns `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentRequests.test.ts`, `client/public/llms.txt`, `scripts/llmsTxt.test.ts`, the packet, `docs/plans/tasks/1486-AGENT-ACT-coverage-invite.json` and `docs/plans/assignments.json`):

- expose the grant owner's own active `coverageInviteCode` on `GET /api/agent/v1/requests` rows (`requestView` + `agentRequestViewSchema`, optional and absent when none) through the same owner-scoped `listActiveCoverageInviteCodesForRequests(userId, ids)` read the person's `/mine` route uses — no new store, no new scope, no new switch;
- keep the D-178.read whitelist rule: only the owner's own active code on their own waiting request — never another user's row, never a covered or non-waiting row;
- `client/public/llms.txt` and `scripts/llmsTxt.test.ts` name the coverage invite on the grant surface;
- red-first tests in `server/seekerAgentRequests.test.ts`: the owner's active code appears on their waiting request; a covered or non-waiting request and an inactive/foreign code show none; the existing request-view contract stays;
- no product, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 6/10, and the case against

The waiting-request coverage invitation is the seeker's own released action (REFER-coverage-invite-sender, D-1004): the person copies a link that invites a verified employee at the company to join SkipWait and see the request. An agent acting for that seeker under their own grant can list and send requests but cannot read that link, so it cannot do what the person can — a direct D-443 (2) gap with a one-read fix over rights the person already has. Rated 6 not higher because the code is the seeker's own (no privacy exposure), the agent path is a read rather than a new capability, and the person can still copy it from `/requests`.

**Strongest counterargument:** the coverage invite link is only useful to a person sharing it with a colleague, and agents rarely share links. Answer: the same was true of the waiting-request share link, the share card, the personal invite link and the ask invite link, and each got its agent path for the same D-443 rule.

Affects tasks: AGENT-ACT-coverage-invite

## Unchanged

No product behaviour, scope, owner, runtime, price, money, login, identity, privacy or legal text.

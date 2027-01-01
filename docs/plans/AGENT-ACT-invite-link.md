# AGENT-ACT-invite-link: an agent acting for a seeker cannot create or revoke the one-time invite link for a waiting referral request (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-invite-link` / Tier 2 |
| Lane / branch | `agent-act-invite-link` / `agent/queue/agent-act-invite-link` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `6a385ce7c` (live reads 2026-12-20), D-895 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
A seeker with a waiting referral request can hand it to someone they already know at the company
with one private, one-time link (D-090 BYOR, `BYOR_LINK_ENABLED = true`): on `/requests` and the
sent screen the seeker creates the link, copies it, and can revoke it. The link is bound to one
waiting ask, single-use, expires after seven days, and a seeker may create at most five links per
rolling seven days (`shared/askInvites.ts:23,29`). The person's routes check the session only, and
the grant API has no invite-link route, so an assistant acting for the seeker cannot create or
revoke the link.

Live evidence, 20 Dec 2026 (API `d3212d019`, web `0d2c9b40e`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/company-referrals/1/invite-link` with `{}` and `Origin: https://skipwait.me` | `401 {"error":"Sign in to create an invite link"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/company-referrals/1/invite-link/revoke` (same Bearer and Origin) | `401 {"error":"Sign in to revoke an invite link"}` |
| `GET`/`POST https://skipwait.me/api/agent/v1/requests/1/invite-link` | `404 {"error":"Not found"}` (no agent invite-link route) |
| `POST https://skipwait.me/api/agent/v1/requests/1/invite-link/revoke` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/ask-invites/not-a-real-token` | `404 {"error":"This link is not available"}` (public landing) |
| `GET https://skipwait.me/requests` | `200` (the page is live) |

Code facts on `6a385ce7c`:

- `wrangler.jsonc:102` is `"BYOR_LINK_ENABLED": "true"` (BYOR-release, D-090/D-426).
- `shared/askInvites.ts:16` `ASK_INVITE_STATUSES` (`active`, `claimed`, `delivered`, `revoked`,
  `expired`), `:23` `ASK_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000`, `:29` `ASK_INVITE_WEEKLY_CAP =
  5`, `:34` `ASK_INVITE_TOKEN_PATTERN`, `:43` `askInviteMineSchema` (`{ state, createdAt,
  expiresAt }`), `:64` `askInviteLandingSchema`, `:80` `ASK_INVITE_CLAIM_OUTCOMES`.
- `server/askInvites.ts:34-35` `BYOR_LINK_FLAG = "BYOR_LINK_ENABLED"` and `byorLinkEnabled()`,
  `:157` `createAskInvite(userId, requestId)` (owner-only `ask.jobSeekerId === userId`,
  waiting-only `pending` with `waitingForCoverage` and no referrer, one active or live-claimed
  link per ask, five links per rolling seven days, 32-byte token stored only as SHA-256,
  seven-day expiry, returns `{ id, token, createdAt, expiresAt }`), `:192`
  `revokeAskInvite(userId, requestId)` (owner-only, idempotent, returns `{ revoked, linkId }`),
  `:212` `listAskInvitesForRequests`, `:258` `getAskInviteLanding`, `:310` `claimAskInvite`.
- `server/askInviteRoutes.ts:70` is `POST /api/company-referrals/:id/invite-link` (session-only
  `deps.resolveIdentity` at `:77`, 404 when `byorLinkEnabled()` is false at `:73`, 201 `{ token,
  url, expiresAt }`, 404 `AskInviteNotFoundError`, 409 `ask_not_waiting`, 409 `link_active`, 429
  `weekly_link_cap` with `nextSlotAt`), `:94` `POST /api/company-referrals/:id/invite-link/revoke`
  (session-only `:101`, 200 `{ revoked }`), `:114` `GET /api/ask-invites/:token` (public landing),
  `:137` `POST /api/ask-invites/:token/claim` (referrer claim); `:45-58`
  `askInviteFeatureGateMiddleware`; wired at `server/_core/index.ts:272,381`.
- `client/src/components/requests/AskInviteSheet.tsx:26` is the live create/copy/revoke sheet;
  `client/src/components/requests/askInviteApi.ts:61,77` posts the two routes;
  `client/src/pages/MyRequests.tsx:139` and `client/src/pages/explore/SentInviteOffer.tsx:22`
  render it.
- `server/seekerAgentRoutes.ts` (66 `/api/agent/v1/*` routes) has the waiting request's public
  share-link routes (`:1676,1700,1724,1757`, D-725 `AGENT-ACT-share-link`) but no BYOR invite-link
  route; `server/seekerAgentDeps.ts:237` `createSeekerAgentSourceDeps` does not carry the
  ask-invite store; `shared/seekerAgents.ts:478` `AGENT_ERROR` has no invite-link scope message;
  `client/public/llms.txt:51,66` lists the grant surface and never names the BYOR invite link;
  `server/mcpServer.ts` has no invite-link tool.

What a seeker hits: the person tells their assistant "send my private link to Priya at Stripe" or
"revoke my invite link". The assistant can list the waiting request and manage it, but cannot
create or revoke the one-time invite link the person can create on `/requests`; the person must
open the site and act by hand. D-725 (`AGENT-ACT-share-link`) covers the waiting request's public
share link (D-507, `REQUEST_SHARING_ENABLED`), a different link; this is the parallel missing path
for the BYOR one-time invite link (D-090). No open row or pull request covers it (board and open
PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add two routes on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), the BYOR switch (`byorLinkEnabled()`, 404
  when off), `agentGuard` and an explicit route-level `rateLimit` limiter (30/min, the existing
  429 handler) beside the per-grant call caps:
  - `POST /api/agent/v1/requests/:requestId/invite-link`: needs the existing `send` scope
    (`grant.canSend`); without it answers `403 { error: AGENT_ERROR.inviteLinkScope }` and never
    touches the store. Parse the request id (`/^[1-9]\d{0,9}$/`, else 400 `Invalid referral
    reference`), take no body fields (reject unknown fields with 400), then call
    `createAskInvite(grant.userId, requestId)` and answer `201 { token, url, expiresAt }` with
    the same `url` construction as the person's route (`/r/<token>` on the public outbound
    origin). Map the store's own errors to their status and plain message: `AskInviteNotFoundError`
    404 `This link is not available`, `AskInviteNotWaitingError` 409 `ask_not_waiting`,
    `AskInviteLinkActiveError` 409 `link_active`, `AskInviteCapReachedError` 429
    `weekly_link_cap` with `nextSlotAt` and `Retry-After` (seconds until the oldest link leaves
    the window), unavailable 503.
  - `POST /api/agent/v1/requests/:requestId/invite-link/revoke`: needs the `send` scope; parse
    the request id and the strict empty body; call `revokeAskInvite(grant.userId, requestId)` and
    answer `200 { revoked }`; idempotent; `AskInviteNotFoundError` 404, unavailable 503.
  - Record one audit event per call (`agent.invite_link_create`, `agent.invite_link_revoke`) with
    outcome `success` / `denied` / `failure`; the detail names only the request id and link id —
    never the token, URL, company name or role title.
- **`server/seekerAgentDeps.ts`**: add an optional `inviteLinks` dep (`create`, `revoke`) to
  `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to `createAskInvite` / `revokeAskInvite` from `./askInvites`
  (the same store the person's routes use), and add `"inviteLinks"` to the function's return
  `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `inviteLinkScope: "This agent cannot create or revoke invite
  links"` to `AGENT_ERROR`; reuse the shared ask-invite schemas instead of duplicating a view.
- **`server/seekerAgentInviteLink.test.ts`**: red-first route tests — a grant with `send` creates
  a link for the grant owner's own waiting request (201 `{ token, url, expiresAt }`, URL is
  `/r/<token>`); a grant without `send` answers 403 and never calls the store; an invalid request
  id or a body with unknown fields answers 400; another user's request answers 404; a request
  that is not waiting answers 409 `ask_not_waiting`; a second create while a link is active
  answers 409 `link_active`; the sixth link in a rolling seven days answers 429 `weekly_link_cap`
  with `nextSlotAt` and `Retry-After`; revoke is owner-only, immediate and idempotent; the agent
  switch off and the BYOR switch off each answer 404 before identity or store work; revoked,
  expired, paused grants and calls over the per-grant cap are refused as the existing routes
  refuse them; an unavailable store answers 503; each success, denial and failure records its
  audit event with only the request id and link id, never the token or URL.
- **`client/public/llms.txt`**: list the two routes on the grant REST surface (creating or
  revoking the one-time invite link for a waiting request needs the `send` scope and follows the
  same owner-only, waiting-only, one-active-link, five-per-seven-days, seven-day expiry and
  idempotent-revoke rules as the person's own invite link; the raw token is returned only to the
  grant owner), and make line 51 truthful: an assistant also creates and revokes the person's
  one-time invite link under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, account sessions, notifications, company
alerts, personal invite links, company bonus reports, ask drafts, safety reports, account
deletion, the waiting request's public share link (D-507) and the referrer's claim of an invite
link are out of scope. No MCP tool change (MCP stays read plus `propose_ask`), no schema,
migration, new scope, switch, environment key, dependency, price, money, refund, login, identity,
privacy or legal-text change. The person's invite-link routes, the public `/r/:token` landing, the
referrer's claim and the `askInvites` store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same invite-link create and revoke the person can do on `/requests` and the
  sent screen, and both see the same state and plain errors.
- **Truth:** the agent gets the store's own state (201 with the one-time URL and expiry; 200
  `{ revoked }`); the link is owner-only, waiting-only, single-use, seven-day and capped at five
  per rolling seven days; the raw token appears only in the 201 to the grant owner.
- **Money and consent:** the invite link is free and changes no price; the routes need the
  existing `send` scope (no new scope) and act only on the grant owner's own waiting request; the
  person can revoke the grant at once; the referrer's claim stays in the referrer's own
  work-email session (D-030).
- **Failures stay honest:** missing scope, invalid body, another user's request, a non-waiting
  request, an active link, the weekly cap, the agent switch off, the BYOR switch off, a
  revoked/expired/paused grant, a rate limit and an unavailable store each answer a typed error
  with the next step.
- **Privacy:** only the grant owner's own link state leaves the API; the audit detail never
  carries the token, URL, company name or role title; no referrer or other person's data exists
  in this surface.

## Acceptance

- Red-first `server/seekerAgentInviteLink.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentInviteLink`, `seekerAgentRequests`, `seekerAgentShareLink`,
  `seekerAgents`), `server/askInviteRoutes.test.ts`, `server/askInviteClaim.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/requests/1/invite-link` with an unknown valid-shaped key
  answers 401 (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a
  signed-in sandbox journey with a grant creates and revokes an invite link on a real waiting
  request (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `d3212d019`, web `0d2c9b40e`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent
  key is not valid`); `POST https://skipwait.me/api/company-referrals/1/invite-link` with `{}`
  and `Origin: https://skipwait.me` (401 `Sign in to create an invite link`); `POST
  https://skipwait.me/api/company-referrals/1/invite-link/revoke` (401 `Sign in to revoke an
  invite link`); `GET`/`POST https://skipwait.me/api/agent/v1/requests/1/invite-link` and `POST
  https://skipwait.me/api/agent/v1/requests/1/invite-link/revoke` (404 `Not found`); `GET
  https://skipwait.me/api/ask-invites/not-a-real-token` (404 `This link is not available`);
  `GET https://skipwait.me/requests` (200).
- `wrangler.jsonc:102`; `shared/askInvites.ts:16,23,29,34,43,64,80`; `server/askInvites.ts:34-35,
  157,192,212,258,310`; `server/askInviteRoutes.ts:45-58,70,73,77,94,101,114,137`;
  `server/_core/index.ts:272,381`; `client/src/components/requests/AskInviteSheet.tsx:26`;
  `client/src/components/requests/askInviteApi.ts:61,77`; `client/src/pages/MyRequests.tsx:139`;
  `client/src/pages/explore/SentInviteOffer.tsx:22`; `server/seekerAgentRoutes.ts:1676,1700,1724,
  1757`; `server/seekerAgentDeps.ts:237`; `shared/seekerAgents.ts:478`; `client/public/llms.txt:51,
  66`.
- D-090, D-426, D-443 (2), D-444, D-178, D-141, D-437, D-547, D-725, D-847, D-889, D-085.

## Status

- AGENT-ACT-invite-link: in progress — DeepSeek v4.1 Flash · 1642 — 2026-12-20 — branch agent/queue/agent-act-invite-link
- AGENT-ACT-invite-link: done — 6077d5342 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `254c1823f` — [PR #4034](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4034) (head `5a50ac278`, merged 2026-12-20T14:42:29Z) is merged as `6077d5342`, an ancestor of main and of live API `c07ebd1b2`. On main `server/seekerAgentRoutes.ts` mounts `POST /api/agent/v1/requests/:requestId/invite-link` (line 2598) and `POST /api/agent/v1/requests/:requestId/invite-link/revoke` (line 2632) behind the existing agent switch, the BYOR switch, `agentGuard` and the 30/min limiter, on the same `createAskInvite`/`revokeAskInvite` store with `grant.userId`; `client/public/llms.txt` lists `/requests/<id>/invite-link` and `/requests/<id>/invite-link/revoke` and describes the `send` scope and owner-only waiting-request rules. Focused `server/seekerAgentInviteLink.test.ts` and `scripts/llmsTxt.test.ts` pass 69/69 on main. Live: `POST /api/agent/v1/requests/1/invite-link` and `POST /api/agent/v1/requests/1/invite-link/revoke` answer 401 `{"error":"This agent key is not valid"}` for an unknown bearer (routes live, not 404), and live `llms.txt` carries the invite-link paths and rules. No MCP tool, schema, migration, new scope, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

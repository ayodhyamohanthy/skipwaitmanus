# AGENT-ACT-referral-share-card: an agent acting for a seeker cannot read, create or turn off the seeker's referral win share card (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-referral-share-card` / Tier 2 |
| Lane / branch | `agent-act-referral-share-card` / `agent/queue/agent-act-referral-share-card` |
| Packet | `docs/plans/AGENT-ACT-referral-share-card.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `ecce688e3`, D-1284 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
"Share the win?" card is a released seeker action on every accepted request: `VITE_SHARE_WIN_CARD:
"true"` in `.github/workflows/deploy-pages.yml:168` (SHARE-win-card-release done), rendered from
`client/src/pages/ReferralConversation.tsx:180` when `isAccepted(request)`, and since
`SHARE-card-link` (D-1250, PR #5603, merge `efd55015`, 25 Dec 2026, in `origin/main`) its Copy
buttons make or reuse the seeker's company-named link and "Turn off link" revokes it through three
session-only routes:

- `POST /api/referral-share-cards/:requestId` (`server/privateReferralRoutes.ts:1580`; store
  `getOrCreateReferralShareCard`, `server/db.ts:5769`): `201` on a new link, `200` when the active
  link was reused, body `{ shareToken, shareUrl, companyDomain, status: "accepted" }`.
- `GET /api/referral-share-cards/:requestId` (`server/privateReferralRoutes.ts:1592`; store
  `getReferralShareCardState`, `server/db.ts:5798`): body `{ active, shareUrl }`,
  `Cache-Control: private, no-store`.
- `DELETE /api/referral-share-cards/:requestId` (`server/privateReferralRoutes.ts:1607`; store
  `revokeReferralShareCard`, `server/db.ts:5804`): body `{ revoked }`.

The card calls only those three routes (`client/src/components/thread/ShareWinCard.tsx:47` GET,
`:58` POST, `:70` DELETE). The public read and image (`server/privateReferralRoutes.ts:1617`,
`:1626`) serve `/share-card/:token`; they are public, not part of this gap.

The agent API has none of them. `server/seekerAgentRoutes.ts` registers 98 distinct `/api/agent/v1/*` route paths (127 route registrations including methods)
and its only share routes are the waiting-request `share-link` (`:2602` preview, `:2626` metadata,
`:2650` create, `:2683` revoke; `AGENT-ACT-share-link`, D-725) and `verified-history/share`
(`:4628`, `:4661`) — a different store (`referralShareCards`, not request share links) and a
different public page (`/share-card/:token`). `server/seekerAgentDeps.ts:272` lists the deps the
agent routes receive and `:512` wires `shareLinks` only. `client/public/llms.txt:66` lists
`/requests/<id>/share-link` and `/requests/<id>/share-link/revoke` on the grant REST surface and no
share-card route.

Live evidence, 25 Dec 2026 (main `1f09e6fe4`; `https://skipwait.me`), with a well-formed unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/referral-share-cards/1` (grant Bearer) | `401 {"error":"Sign in to view your share link"}` (session-only route ignores the grant bearer) |
| `POST https://skipwait.me/api/referral-share-cards/1` (grant Bearer, `Origin: https://skipwait.me`) | `401 {"error":"Sign in to create a share card"}` |
| `DELETE https://skipwait.me/api/referral-share-cards/1` (grant Bearer, `Origin: https://skipwait.me`) | `401 {"error":"Sign in to remove a share card"}` |
| `GET https://skipwait.me/api/agent/v1/referral-share-cards/1` (grant Bearer) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests/1/share-card` (grant Bearer) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests/1/share-link` (grant Bearer, control) | `401 {"error":"This agent key is not valid"}` |

No open row or open pull request covers it: the board (1,570 rows) and 86 open pull requests
checked 25 Dec 2026 show no agent share-card row or PR (`AGENT-ACT-share-link` covers the
waiting-request share link only; `SHARE-card-link` is the person surface).

**The person's moment (D-454).** A seeker whose request was just accepted wants to tell people about
the win without exposing the employee who helped. They expect the assistant they already use to
draft and manage their referrals to manage the same link, and to turn it off at once if they change
their mind. **The principle** is parity under the person's own grant (D-443 (2)): the agent never
gets more than its user, never posts, and never sees a token it did not create for that user.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add three routes beside the share-link block, behind the
  existing agent switch (`deps.enabled()`, 404 when off) and `agentGuard` (live grant, allow-list,
  pause/revoke/expiry and per-grant call caps with the typed 401/403/429 answers the other agent
  routes give):
  - `GET /api/agent/v1/requests/:requestId/share-card` — any live grant; returns the person's own
    state `{ active, shareUrl }` (`private, no-store`), `shareUrl` built from
    `publicOutboundOrigin(req)` exactly as the person's `GET` does (`/share-card/<token>`, or null
    when inactive).
  - `POST /api/agent/v1/requests/:requestId/share-card` — needs the existing `send` scope
    (`grant.canSend`; 403 `AGENT_ERROR.shareCardScope` otherwise, never touching the store); no
    body fields are read (do not accept a token or a user id); calls
    `getOrCreateReferralShareCard(grant.userId, requestId)` and answers `201` on a new link, `200`
    when the active link was reused, with the same body the person's `POST` returns
    (`{ shareToken, shareUrl, companyDomain, status }`) — an idempotent retry reuses the same token
    and never creates a second card, and a link turned off stays dead until a new link is made.
  - `DELETE /api/agent/v1/requests/:requestId/share-card` — needs the `send` scope; calls
    `revokeReferralShareCard(grant.userId, requestId)` and returns `{ revoked }`; a repeat is a
    no-op (`{ revoked: false }`).
  - `requestId` must be a strict positive integer path parameter (400 `invalid_request` otherwise).
    Call the same three `server/db.ts` functions the person's routes call, through new optional deps
    on `SeekerAgentRouteDeps`; do not re-implement authorization, status eligibility, token
    reuse/rotation or revocation.
  - Map the store errors: "This conversation is not available to you" (missing or someone else's
    request) → `404 not_available`; "Conversation is only available after the referral is accepted"
    and "This request is not part of this private referral at your current employer" → `403` with
    the store's own safe message (the same two messages the person's route answers through
    `SHARE_CARD_NOT_ELIGIBLE`, `server/privateReferralRoutes.ts:312`); other failures → sanitised
    `500`; an unwired store → `503 temporarily_unavailable`. Typed JSON error with a next step as
    the other agent routes answer.
  - One audit event per call (`agent.share_card_read`, `agent.share_card_create`,
    `agent.share_card_revoke`) with outcome `success`/`denied`/`failure` and detail naming only the
    request id — never the token, URL, company, role, status or any person data (the `shareTrack`
    shape the share-link block already uses).
- **`server/seekerAgentDeps.ts`**: wire the three store functions in
  `createSeekerAgentSourceDeps()` (`getOrCreateReferralShareCard`, `getReferralShareCardState`,
  `revokeReferralShareCard` from `server/db.ts`, always on the grant's `userId`) and add the new dep
  name to its return `Pick`; `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes`.
- **`shared/seekerAgents.ts`**: add `AGENT_ERROR.shareCardScope = "This agent cannot manage your win
  share link"` beside `shareLinkScope` (`:998`), reusing the existing error contract.
- **`server/seekerAgentRequests.test.ts`** (red first; beside the `AGENT-ACT-share-link` block at
  `:1094`): a grant reads state off, creates a link (`201`, token), reuses it on a second `POST`
  (`200`, same token), and revokes it (`DELETE` → `{ revoked: true }`, then state reads
  `{ active: false, shareUrl: null }`); a grant without `send` answers 403 on `POST` and `DELETE`
  without touching the store while `GET` still works; another account's request answers 404; an
  unapproved request answers 403; malformed ids answer 400; a revoked, expired or paused grant and
  a call over the per-grant cap are refused as the existing routes refuse them; the agent switch
  off answers 404 before identity or store work; an unavailable store answers 503; success and
  refusal each record the audit event with only the request id.
- **`client/public/llms.txt`**: add `/requests/<id>/share-card` to the grant REST surface line
  (`:66`): any live grant may read the seeker's own share-card state (`{ active, shareUrl }`);
  creating or revoking the link needs the `send` scope; the link shows only the company and that
  the request was accepted, never the seeker's name, resume, note or the referrer; turning it off
  makes the link private at once.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and rules.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Out of scope: no MCP tool (the MCP surface stays read plus `propose_ask`), no new scope, switch,
schema, migration, dependency, env key, price, money, refund, login, identity, privacy or
legal-text change; the person's routes, the public `/share-card/:token` read and image, the card
copy and the unfurl stay unchanged.

## 10/10 precheck (D-437)

- **Any entry path:** the assistant's grant REST surface works with any live grant key; `GET` works
  for every live grant, `POST`/`DELETE` only with the grant's own `send` scope, so the person can
  grant or withhold the action as they do a send.
- **Empty, error, offline states:** link off returns `{ active: false, shareUrl: null }`; a foreign
  or missing request answers 404 `not_available`; an unapproved request answers 403 with the
  person's own eligibility sentence; a wrong scope answers 403 `shareCardScope` without touching
  the store; a store outage answers 503 `temporarily_unavailable`; every error names the next step.
- **Trust:** the agent acts only for its own grant owner, never sees another user's token, never
  posts anything, and revocation is immediate and idempotent; the public card still names only the
  company and the accepted status.
- **Native:** the route answers the store's own shapes the person's client already parses, so an
  assistant can read, reuse and turn off the link a seeker makes by hand in the same session.
- **No gate bypass:** the `send` scope, grant status and audit log are the same checks the existing
  agent write routes use; no new permission is added.

## Acceptance

- The three routes are live under `/api/agent/v1/requests/:requestId/share-card` behind the agent
  switch; with a live grant that has `send`, a `POST` creates or reuses the seeker's card, `GET`
  reads `{ active, shareUrl }`, and `DELETE` revokes it; a grant without `send` is refused on writes
  and never touches the store.
- `server/seekerAgentRequests.test.ts` covers every case listed above and passes red-first.
- `client/public/llms.txt` lists the route with its rules and `scripts/llmsTxt.test.ts` pins it.
- Focused suite, `pnpm check`, token audit, migration lint, deploy triggers and build pass on the
  branch merged with `origin/main`.

## Sources

- D-443 (agent-ready and AI-native), D-178/D-141 (agent parity under a user's own grant), D-434,
  D-085, D-153; D-105 (the win card), D-1250 (`SHARE-card-link`), D-725 (`AGENT-ACT-share-link`,
  the pattern to mirror), D-895 (`AGENT-ACT-invite-link`).
- `server/privateReferralRoutes.ts:312,1580,1592,1607,1617,1626`; `server/db.ts:5699,5769,5798,5804`;
  `server/seekerAgentRoutes.ts:2602,2626,2650,2683,4628,4661`;
  `server/seekerAgentDeps.ts:272,512`; `shared/seekerAgents.ts:998`;
  `client/src/components/thread/ShareWinCard.tsx:26,47,58,70`;
  `client/src/pages/ReferralConversation.tsx:180`;
  `.github/workflows/deploy-pages.yml:168`; `client/public/llms.txt:66`;
  `docs/plans/AGENT-ACT-share-link.md`; `docs/decisions/D-1250.md`; PR #5603 merge `efd55015`.
- Live probes 25 Dec 2026 on `https://skipwait.me` (main `1f09e6fe4`): session routes 401, agent
  routes 404, share-link control 401.
- `server/seekerAgent*.test.ts` and `server/seekerAgentRequests.test.ts:1094` for the harness.

## Status

in progress — Buffy · 3127 — 2026-12-26 — branch agent/queue/agent-act-referral-share-card

- Evidence (Buffy · 3127, 2026-12-26): red-first tests in `server/seekerAgentRequests.test.ts` (`AGENT-ACT-referral-share-card`, 7 cases) and the `scripts/llmsTxt.test.ts` pin failed with routes 404 and the missing llms line, then passed (182/182 in those two files). `server/seekerAgentRoutes.ts` adds `GET /api/agent/v1/requests/:requestId/share-card` (`agent.share_card_read`), `POST .../share-card` (`agent.share_card_create`, 201 new / 200 reused) and `DELETE .../share-card` (`agent.share_card_revoke`, `{ revoked }`), behind `deps.enabled()` (404 before identity or store work), `agentGuard` and `agentActLimit`; GET accepts any live grant and returns `{ active, shareUrl }` with `private, no-store`, POST/DELETE need `grant.canSend` (403 `AGENT_ERROR.shareCardScope`, store untouched), strict positive integer ids (400), store errors map to 404 `not_available`, 403 with the store's own safe eligibility message, 503 `temporarily_unavailable` for an unwired or database-unavailable store, and sanitised 500 otherwise; audit detail carries only `request <id>` (or `invalid request id` / the scope error). `server/seekerAgentDeps.ts` wires the three `server/db.ts` functions on the grant owner's user id, `shared/seekerAgents.ts` adds `AGENT_ERROR.shareCardScope`, and `client/public/llms.txt` lists `/requests/<id>/share-card` with its rules. Checks: focused 182/182 and related `smartPitchAndShareCards` + `seekerAgentInviteLink` 22/22; `tsc --noEmit` exit 0; `sharedFileDrift` clean. Full CI gate and live check on the deployed release follow the pull request.

---
id: D-PENDING
date: 2026-12-25
status: active
affects: AGENT-ACT-referral-share-card
---
**Register `AGENT-ACT-referral-share-card`: the seeker's released "Share the win?" card (`GET`/`POST`/`DELETE /api/referral-share-cards/:requestId`) is session-only, so an agent acting for the seeker cannot read the link state, create or reuse the company-named link, or turn it off — the agent API has no share-card route while the sibling waiting-request share link has four (D-443 (2); changeable; rated 6/10).**

CEO review under D-085, D-515 (stand-in, agent-readiness focus), D-443, D-178, D-141, D-434 and D-153. Register [AGENT-ACT-referral-share-card](../plans/AGENT-ACT-referral-share-card.md) only. Registration is not a release or a change in authority.

No row or open pull request covers it: the board (1,570 rows) and 86 open pull requests checked 25 Dec 2026 show no agent share-card row or PR. `AGENT-ACT-share-link` (D-725) covers the waiting-request share link (a different store and page), and `SHARE-card-link` (D-1250) covers the person's own routes.

## (1) Evidence, 25 Dec 2026 (main `1f09e6fe4`; `https://skipwait.me`)

The win card is a released seeker action: `VITE_SHARE_WIN_CARD: "true"` in `.github/workflows/deploy-pages.yml:168` (SHARE-win-card-release done), `client/src/components/thread/ShareWinCard.tsx:26` mounted from `client/src/pages/ReferralConversation.tsx:180` when `isAccepted(request)`, and since `SHARE-card-link` (D-1250, PR #5603, merge `efd55015`, 25 Dec 2026, in `origin/main`) its copy buttons make or reuse the seeker's company-named link and "Turn off link" revokes it through three session-only routes:

- `POST /api/referral-share-cards/:requestId` (`server/privateReferralRoutes.ts:1580`; store `getOrCreateReferralShareCard`, `server/db.ts:5769`) — `201` on a new link, `200` when the active link is reused, body `{ shareToken, shareUrl, companyDomain, status: "accepted" }`.
- `GET /api/referral-share-cards/:requestId` (`server/privateReferralRoutes.ts:1592`; store `getReferralShareCardState`, `server/db.ts:5798`) — body `{ active, shareUrl }`, `private, no-store`.
- `DELETE /api/referral-share-cards/:requestId` (`server/privateReferralRoutes.ts:1607`; store `revokeReferralShareCard`, `server/db.ts:5804`) — body `{ revoked }`.

The client calls only those three signed-in routes (`ShareWinCard.tsx:47` GET, `:58` POST, `:70` DELETE). The public read and image (`server/privateReferralRoutes.ts:1617`, `:1626`) serve `/share-card/:token` and are not part of this gap.

The agent API has none of them: `server/seekerAgentRoutes.ts` registers 98 distinct `/api/agent/v1/*` route paths (127 route registrations including methods) and its only share routes are the waiting-request `share-link` (`:2602` preview, `:2626` metadata, `:2650` create, `:2683` revoke — `AGENT-ACT-share-link`, D-725) and `verified-history/share` (`:4628`, `:4661`); a grep for `referral-share-cards` or `share-card` in `server/seekerAgentRoutes.ts` and `server/seekerAgentDeps.ts` returns none. `server/seekerAgentDeps.ts:272` lists the deps the agent routes receive and `:512` wires `shareLinks` only. `client/public/llms.txt:66` lists `/requests/<id>/share-link`, `/requests/<id>/share-link/revoke` and no share-card route on the grant REST surface.

Live probes, 25 Dec 2026, with a well-formed unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/referral-share-cards/1` (grant Bearer) | `401 {"error":"Sign in to view your share link"}` (session-only route ignores the grant bearer) |
| `POST https://skipwait.me/api/referral-share-cards/1` (grant Bearer, `Origin: https://skipwait.me`) | `401 {"error":"Sign in to create a share card"}` |
| `DELETE https://skipwait.me/api/referral-share-cards/1` (grant Bearer, `Origin: https://skipwait.me`) | `401 {"error":"Sign in to remove a share card"}` |
| `GET https://skipwait.me/api/agent/v1/referral-share-cards/1` (grant Bearer) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests/1/share-card` (grant Bearer) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests/1/share-link` (grant Bearer, control) | `401 {"error":"This agent key is not valid"}` |

## (2) Ruling

Register Tier 2 row `AGENT-ACT-referral-share-card` (lane `agent-act-referral-share-card`, branch `agent/queue/agent-act-referral-share-card`, packet `docs/plans/AGENT-ACT-referral-share-card.md`, `dependsOn` none) to add three agent routes over the same store the person's routes call:

- `GET /api/agent/v1/requests/:requestId/share-card` — any live grant; returns `{ active, shareUrl }` (`private, no-store`).
- `POST /api/agent/v1/requests/:requestId/share-card` — needs the existing `send` scope (`grant.canSend`; 403 `AGENT_ERROR.shareCardScope` otherwise); calls `getOrCreateReferralShareCard(grant.userId, requestId)`; `201` on a new link, `200` when the active link is reused; same body as the person's `POST`.
- `DELETE /api/agent/v1/requests/:requestId/share-card` — needs the `send` scope; calls `revokeReferralShareCard(grant.userId, requestId)` and returns `{ revoked }`; a repeat is a no-op.

Error mapping, authorization, token reuse/rotation, status eligibility and revocation stay single-sourced in `server/db.ts` and the person's rules; audit events name only the request id (never the token, URL, company, role, status or any person data). Update `client/public/llms.txt:66` and pin it in `scripts/llmsTxt.test.ts`. Red-first tests beside the `AGENT-ACT-share-link` block in `server/seekerAgentRequests.test.ts:1094`. No new scope, switch, schema, migration, dependency, env key, price, money, refund, login, identity, privacy or legal-text change.

## (3) Why 6/10, and the case against

D-443 (2) sets one rule: "every action a signed-in person can take … has an agent path." A seeker whose request was just accepted can now produce and revoke the company-named link their win card copies, but the assistant that drafts and manages their referrals cannot do any of it, and the same gap was just closed for the sibling share link (`AGENT-ACT-share-link`, D-725) and invite link (`AGENT-ACT-invite-link`, D-895) — leaving the newest share surface behind them is drift. **Strongest counterargument:** the card's copy actions still work in the signed-in session, no money or core flow breaks, and an assistant can already read the conversation; that is why this is 6 and not a P0/P1. It is not higher because the seeker can still use the card by hand, and not lower because bar D-443 (2) is explicit and the agent route is a small, well-bounded mirror of two existing patterns.

No code, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change is made by this decision.

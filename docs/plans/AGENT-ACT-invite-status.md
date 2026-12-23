# AGENT-ACT-invite-status: Let a seeker’s assistant check a one-time invitation

[Decision D-1161](../decisions/D-1161.md) · ROADMAP · Tier 2 · L2 · No dependencies
Lane `agent-act-invite-status` · Branch `agent/queue/agent-act-invite-status`
[Coordination #2363](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7998016885) · Registration only, not released.

## The question and the baseline

“Is my link still active?” A seeker should not have to replace the link or ask the employee again to find out.
[Reducing uncertainty](../PSYCHOLOGY.md) here means distinguishing a still-usable link from one that an insider has taken, without promising a referral. See `client/src/components/requests/AskInviteSheet.tsx:105–117`.

**D-437 target:** On the first and every later read, match My Requests in one call, in any locale or time zone.
If status is unavailable or the assistant is offline, say it cannot be checked. Never guess or retry by writing.

On 23 Dec 2026, three local Supertest runs on `31d4d7fd8` (same application sources as `094a3a66c`)
used real Express HTTP handlers, injected local data, one synthetic owner, a fixed clock and the real
`listAskInvitesForRequests`. Each run returned HTTP 200 and six rows from both lists:
`GET /api/company-referrals/mine` showed **5/5** invitation states; `GET /api/agent/v1/requests`
showed **0/5**. Both omitted `askInvite` on the sixth, no-link row. Existing suites passed 199/199
on `31d4d7fd8`; that was not signed-in, production or device proof.

## Build the read, not another way to send

- Add `askInvite?: AskInviteMine` to `AgentRequestView` (`shared/seekerAgents.ts:155`). Use
  `askInviteMineSchema` from `shared/askInvites.ts:43–48` and explicitly select only `state`, `createdAt`
  and `expiresAt`. Never spread an invite or expose a link URL, token, hash, coverage code or employee identity.
- Keep `SKIPPIE_AGENT_ENABLED`, `agentGuard`, no-store and the existing `agent.requests` audit unchanged
  (`server/seekerAgentRoutes.ts:1145–1156`). Any live grant reads only its owner’s list, without `send`.
  No caller-selected owner, session fallback, new authority, endpoint, MCP change or extra audit content.
- Extract the eligibility check and safe mapper from `server/privateReferralRoutes.ts:1645–1666` into
  `server/askInviteMine.ts` for both lists. Preserve `/mine` filtering and errors. On the agent path, use
  visible source rows before `requestView` drops `referrerId` (`server/seekerAgentRoutes.ts:1011–1026`).
- Only with `BYOR_LINK_ENABLED=true`, select positive integer IDs for pending requests waiting for coverage
  (`true` or `1`, no referrer) or already assigned. Assigned rows can show only `delivered`. Use the existing
  batched `getBlockedReferralRequestIds` for the grant owner (`server/seekerAgentDeps.ts:395–421`).
  Exclude blocked or uncertain IDs. No extra calls when off or no candidates; skip an empty invite batch.
- Wire one `listAskInvitesForRequests(grant.userId, eligibleIds)` call through the agent dependencies.
  Reuse its latest-link and expiry rules (`server/askInvites.ts:212–235`). On optional block or invite read
  failure, log a sanitized error, omit unproven status and keep the base list and order. A list failure stays 503.
- [D-895 / #4034](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4034) create and revoke stay
  `send`-only. No invite mutations, spending, refunds, schema or switch changes. Keep the independent
  [D-1157 review state](AGENT-ACT-request-review-state.md) and withdrawal rules intact. A claimed invite
  is not evidence of a current review. If both changes touch the list, integrate and test both projections.

## Acceptance

1. Before changing either route, reproduce the gap in `server/seekerAgentInviteStatus.test.ts` and pin
   `/mine` in `server/askInvites.minePayload.test.ts`. Repeat the six-row comparison three times. Require
   **5/5** identical states and ISO dates by request ID each time: waiting `active`, `claimed`, `expired`,
   `revoked`; assigned pending `delivered`; no field for the no-link control. Assert exact keys and zero
   invite transactions. Preserve the ordinary grant usage and audit event.
2. Test missing, invalid, paused, expired and revoked grants, a live grant without `send`, foreign owners, blocked
   and unknown block results, stale assigned links, closed rows, malformed dates, extra private fields,
   disabled switches, empty lists, batch counts and offline stores. A missing, invalid or past claim reservation
   reads `expired`. With BYOR off the agent response is unchanged; with the agent API off it remains 404.
3. Document the field in `client/public/llms.txt` and `docs/SYSTEM_MAP.md`; pin it in `scripts/llmsTxt.test.ts`.
   Absence never means a new link can be created. A claim is not delivery, acceptance or a referral;
   delivery is not acceptance. Run the new test and the seven baseline suites: `server/askInvites.minePayload.test.ts`,
   `server/seekerAgentRequests.test.ts`, `server/seekerAgentInviteLink.test.ts`, `server/askInvites.test.ts`,
   `shared/askInvites.test.ts`, `client/src/pages/myRequests.invite.test.tsx` and `scripts/llmsTxt.test.ts`.
   Run the [full runtime gate](../BRIEF.md#how-to-ship) on the integrated result.
4. After required CI, compare both live lists for the same protected test owner and live grant on the exact
   deployed API revision. Record only revision, response codes and aggregate matches. Leave unverified if
   unavailable. Roll back by reverting the additive projection and docs, not by disabling existing invites.

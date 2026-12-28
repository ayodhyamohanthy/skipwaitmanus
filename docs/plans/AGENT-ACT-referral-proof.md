# AGENT-ACT-referral-proof: an agent acting for a seeker cannot list, create, consent to or revoke the person's referral proof links (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-referral-proof` / Tier 2 |
| Lane / branch | `agent-act-referral-proof` / `agent/queue/agent-act-referral-proof` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `6e5ce33c0` (live reads 2026-12-20), D-889 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The referral proof link is the person's own action after a referral is accepted or referred: on
`/referral-proof` a signed-in participant (seeker or referrer) sees each accepted or referred
request, creates a hash-only proof link with their own consent, agrees to the other person's
link, copies the active link or revokes it. Both sides must consent before the public proof link
works; either side can revoke at once; the link expires after 90 days (D-556, D-558, D-569). The
routes check the session only, and the grant API has no referral-proof route, so an assistant
acting for the person cannot list the eligible referrals or create, consent to or revoke the
proof link.

Live evidence, 20 Dec 2026 (API `47fb0d200`, web `cb156940c`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/referral-proof` (same Bearer) | `401 {"error":"sign_in_required"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/referral-proof` with `{}` and `Origin: https://skipwait.me` | `401 {"error":"sign_in_required"}` |
| `POST https://skipwait.me/api/referral-proof/1/consent` (same Bearer and Origin) | `401 {"error":"sign_in_required"}` |
| `POST https://skipwait.me/api/referral-proof/1/revoke` (same Bearer and Origin) | `401 {"error":"sign_in_required"}` |
| `GET`/`POST https://skipwait.me/api/agent/v1/referral-proof` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/referral-proof/1/consent` and `.../revoke` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/referral-proof` | `200` (the page is live) |

Code facts on `6e5ce33c0`:

- `shared/referralProof.ts:8` is `REFERRAL_PROOF_TTL_DAYS = 90`, `:13`
  `REFERRAL_PROOF_LIST_PATH = "/api/referral-proof"`, `:15` `REFERRAL_PROOF_PAGE_PATH =
  "/referral-proof"`, `:54` `referralProofLinkViewSchema` (`{ id, state, createdAt, expiresAt,
  youConsented, otherConsented, url }`), `:65` `referralProofListItemSchema` (`{ requestId,
  companyName, roleTitle, referralStage, referralAt, yourRole, link }`), `:76`
  `referralProofListResponseSchema`, `:81` `referralProofCreateInputSchema` (strict `{ requestId,
  operationId }`), `:93` `referralProofConsentInputSchema` (strict `{}`), `:97`
  `referralProofRevokeInputSchema` (strict `{}`).
- `server/referralProofRoutes.ts:160` is `GET /api/referral-proof` (session-only
  `deps.resolveIdentity`, `private, no-store`, answers `{ items }`), `:172` `POST
  /api/referral-proof` (trusted JSON POST, session-only, `create({ userId, requestId,
  operationId })`, 201 created / 200 existing), `:187` `POST /api/referral-proof/:id/consent`
  (session-only, `consent({ userId, linkId })`), `:204` `POST /api/referral-proof/:id/revoke`
  (session-only, `revoke({ userId, linkId })`), `:221` `GET /api/referral-proofs/:token` (public
  token read, no-store/no-referrer/noindex, 60/min IP rail); `server/_core/index.ts:413` mounts
  the routes.
- `server/referralProofStore.ts:145` `createReferralProofStore`, `:299` `list({ userId })` (the
  person's own accepted/referred requests where they are seeker or referrer, canonical-person
  parties, blocks and current eligibility re-checked), `:333` `create({ userId, requestId,
  operationId })` (one live link per request, `operationId` replay returns `existing`, 90-day
  expiry, the creator's own consent recorded), `:401` `consent({ userId, linkId })`
  (participant-only, idempotent, both consents make the link active), `:441` `revoke({ userId,
  linkId })` (either participant, immediate, idempotent).
- `client/src/pages/goal/referral-proof/GoalReferralProof.tsx:56-58` is the live
  `/referral-proof` page's create, consent and revoke actions;
  `client/src/pages/goal/referral-proof/referralProofData.ts:48,58,70,81` calls the four routes;
  `client/src/App.tsx:292` is the route.
- `server/seekerAgentRoutes.ts` (60 `/api/agent/v1/*` routes) has no referral-proof route;
  `server/seekerAgentDeps.ts:236` `createSeekerAgentSourceDeps` does not carry the referral-proof
  store; `shared/seekerAgents.ts:437` `AGENT_ERROR` has no referral-proof scope message;
  `client/public/llms.txt:51,66` lists the grant surface and never names referral proof.

What a seeker hits: the person tells their assistant "share proof of my referral" or "revoke my
proof link". The assistant can list the person's requests and read their outcomes, but cannot
list the eligible referrals, create a proof link, consent to the other side's link or revoke it;
the person must open `/referral-proof` and act by hand. D-836 (saved roles), D-846 (resume
upload), D-847 (circles), D-858 (verified employers), D-863 (ATS consent), D-867 (DMs), D-869
(alert channels), D-874 (company suggestions) and D-885 (landed journey) registered the other
missing agent actions; this is the parallel missing path for the referral proof link.

Note (not this row): `/referral-proof` is a live route with no in-app entry link today; that is
a separate finding and stays out of this row's owns.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add four routes on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, the existing 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/referral-proof`: any live grant; returns the grant owner's own proof list
    as `referralProofListResponseSchema` (`{ items }`), filtered to the grant owner's seeker-side
    items (`yourRole === "seeker"`), the same fields the person's `/referral-proof` page shows
    (never a token, URL for another side, or any other person's data).
  - `POST /api/agent/v1/referral-proof`: needs the existing `send` scope (`grant.canSend`);
    without it answers `403 { error: AGENT_ERROR.referralProofScope }` and never touches the
    store. Parse the body with `referralProofCreateInputSchema` (strict `{ requestId,
    operationId }`; invalid input answers 400 with the schema's plain message). Confirm the
    grant owner is the seeker on that request (from the same `list` store; otherwise 404
    `not_available`), then call `create({ userId: grant.userId, requestId, operationId })` and
    answer `201` created / `200` existing with `referralProofCreateResponseSchema`. Map the
    store's own errors to their status and plain message: `link_active` 409, `not_available`
    404, `invalid_input` 400, unavailable 503.
  - `POST /api/agent/v1/referral-proof/:id/consent`: needs the `send` scope; parse the link id
    (`/^\d+$/`, else 404) and the strict empty body (`referralProofConsentInputSchema`); confirm
    the grant owner is the seeker on that link (from the same `list` store; otherwise 404
    `not_available`), then call `consent({ userId: grant.userId, linkId })` and answer
    `200 referralProofConsentResponseSchema`; `link_inactive` 409, `not_available` 404.
  - `POST /api/agent/v1/referral-proof/:id/revoke`: needs the `send` scope; parse the link id
    and the strict empty body (`referralProofRevokeInputSchema`); confirm the grant owner is the
    seeker on that link (otherwise 404 `not_available`), then call `revoke({ userId:
    grant.userId, linkId })` and answer `200 referralProofRevokeResponseSchema`; idempotent.
  - Record one audit event per call (`agent.referral_proof_list`, `agent.referral_proof_create`,
    `agent.referral_proof_consent`, `agent.referral_proof_revoke`) with outcome `success` /
    `denied` / `failure`; the detail names only the request id or link id — never the token,
    URL, company name or role title.
- **`server/seekerAgentDeps.ts`**: add an optional `referralProof` dep (`list`, `create`,
  `consent`, `revoke`) to `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to `createReferralProofStore` from `./referralProofStore`
  (the same store the person's routes use), and add `"referralProof"` to the function's return
  `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `referralProofScope: "This agent cannot manage your referral
  proof links"` to `AGENT_ERROR`; reuse the shared referral-proof schemas instead of duplicating
  a view.
- **`server/seekerAgentReferralProof.test.ts`**: red-first route tests — a grant with `send`
  lists the grant owner's own seeker-side items; a grant without `send` answers 403 and never
  calls the store; an invalid create body answers 400 with the schema's plain message; a create
  on another user's request or a non-seeker request answers 404; a create replay with the same
  `operationId` returns `existing` and never creates a second link; a second live link answers
  409 `link_active`; consent and revoke on another user's link answer 404; consent is
  idempotent and both consents make the link active; revoke is immediate and idempotent; the
  agent switch off answers 404 before identity or store work; revoked, expired, paused grants
  and calls over the per-grant cap are refused as the existing routes refuse them; an
  unavailable store answers 503; each success, denial and failure records its audit event with
  only the request id or link id.
- **`client/public/llms.txt`**: list the four routes on the grant REST surface (the list needs
  any live grant; create, consent and revoke need the `send` scope and follow the same
  two-sided consent, 90-day expiry, one-live-link, idempotent replay and immediate-revoke rules
  as the person's own `/referral-proof` page; the referrer's own consent stays in the referrer's
  own signed-in session), and make line 51 truthful: an assistant also manages the person's
  referral proof links under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, account sessions, notifications, company
alerts, personal invite links, company bonus reports, ask drafts, safety reports, account
deletion and the referrer's own proof consent are out of scope. No MCP tool change (MCP stays
read plus `propose_ask`), no schema, migration, new scope, switch, environment key, dependency,
price, money, refund, login, identity, privacy or legal-text change. The person's
`/referral-proof` route, the public `/proof/:token` page and the `createReferralProofStore`
store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same proof-link list, create, consent and revoke the person can do on
  `/referral-proof`, and both see the same state and plain errors.
- **Truth:** the agent gets the store's own state (`state`, `youConsented`, `otherConsented`,
  `url` only when active); both sides must consent; either side can revoke; the link expires
  after 90 days; the public proof shows only company, role, verified-employee marker and
  referral date.
- **Money and consent:** the proof link is free and changes no price; the routes need the
  existing `send` scope (no new scope) and act only on the grant owner's own seeker-side items;
  the person can revoke the grant at once; the referrer's own consent stays in the referrer's
  own signed-in session (D-030).
- **Failures stay honest:** missing scope, invalid body, another user's request or link, a
  non-seeker item, a second live link, an inactive link, the agent switch off, a
  revoked/expired/paused grant, a rate limit and an unavailable store each answer a typed error
  with the next step.
- **Privacy:** only the grant owner's own proof state leaves the API; the audit detail never
  carries the token, URL, company name or role title; no referrer or other person's data exists
  in this surface.

## Acceptance

- Red-first `server/seekerAgentReferralProof.test.ts` fails before the routes and passes after;
  the affected agent suites (`seekerAgentReferralProof`, `seekerAgentRequests`,
  `seekerAgentOutcomes`, `seekerAgents`), `server/referralProofRoutes.test.ts`,
  `server/referralProofStore.test.ts` and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/referral-proof` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant lists, creates, consents to and revokes a proof link on a real
  accepted/referred request (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `47fb0d200`, web `cb156940c`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent
  key is not valid`); `GET https://skipwait.me/api/referral-proof` (401 `sign_in_required`);
  `POST https://skipwait.me/api/referral-proof` with `{}` and `Origin: https://skipwait.me`
  (401 `sign_in_required`); `POST https://skipwait.me/api/referral-proof/1/consent` and
  `.../revoke` (401 `sign_in_required`); `GET`/`POST
  https://skipwait.me/api/agent/v1/referral-proof` and `POST
  https://skipwait.me/api/agent/v1/referral-proof/1/consent` and `.../revoke` (404 `Not
  found`); `GET https://skipwait.me/referral-proof` (200).
- `shared/referralProof.ts:8,13,15,54,65,76,81,93,97`; `server/referralProofRoutes.ts:160,172,
  187,204,221`; `server/referralProofStore.ts:145,299,333,401,441`; `server/_core/index.ts:413`;
  `client/src/pages/goal/referral-proof/GoalReferralProof.tsx:56-58`;
  `client/src/pages/goal/referral-proof/referralProofData.ts:48,58,70,81`;
  `client/src/App.tsx:292`; `server/seekerAgentRoutes.ts` (60 routes);
  `server/seekerAgentDeps.ts:236`; `shared/seekerAgents.ts:437`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-556, D-558, D-569, D-437, D-547, D-620, D-627, D-629, D-630,
  D-634, D-635, D-640, D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-858, D-863,
  D-867, D-869, D-874, D-885, D-085.

## Status

- AGENT-ACT-referral-proof: landed — new-provider-18/deepseekv4.1-flash-1214 · c297 — 2026-12-20 — branch agent/queue/agent-act-referral-proof, PR #4019 merged as `b0049627d` (required CI green on `279148d04` after merging main; kept both company-suggestions and referral-proof routes). Built: `GET`/`POST /api/agent/v1/referral-proof` and `POST /api/agent/v1/referral-proof/:id/consent|revoke` on the same `createReferralProofStore`, grant owner's own seeker-side items only, existing agent switch and `send` scope, `AGENT_ERROR.referralProofScope`, deps wiring, `llms.txt` + `scripts/llmsTxt.test.ts` pins, red-first `server/seekerAgentReferralProof.test.ts` (27 pass); affected suites 253 pass after merging main; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` clean; full vitest 27,255 pass with only the 3 pre-existing scripts process failures (same 3 fail on main) and two load timeouts that pass alone. Live readback 20 Dec 2026 (live API `29163acb2`, a descendant of `b0049627d`): `GET`/`POST https://skipwait.me/api/agent/v1/referral-proof` and `POST .../1/consent` and `.../1/revoke` with a well-formed unknown `swa_` key answer `401 {"error":"This agent key is not valid"}` (routes exist, key checked) instead of 404, and `/llms.txt` names the routes.

# AGENT-ACT-share-link: an agent acting for a seeker cannot preview, create or revoke the share link for a waiting request (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-share-link` / Tier 2 |
| Lane / branch | `agent-act-share-link` / `agent/queue/agent-act-share-link` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `899c764f6` (live API `cf8a46954`, 2026-12-19), D-725 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." A seeker
with a waiting referral request can share it through one honest public link (D-427/D-507,
`REQUEST_SHARING_ENABLED = true`): preview the exact post, create the link, read its metadata and revoke
it. The person's routes are session-only, and the agent API has no share-link route, so an assistant
acting for the seeker cannot do any of it.

Live evidence, 19 Dec 2026 (API `cf8a46954`), with a well-formed but unknown `swa_…` grant key as the
Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET /api/company-referrals/1/share-link/preview` (same Bearer) | `401 {"error":"sign_in_required"}` (route checks the session only) |
| `GET /api/company-referrals/1/share-link` (same Bearer) | `401 {"error":"sign_in_required"}` |
| `POST /api/company-referrals/1/share-link` with `Origin: https://skipwait.me` and a valid body (same Bearer) | `401 {"error":"sign_in_required"}` |
| `POST /api/company-referrals/1/share-link/revoke` with `Origin: https://skipwait.me` (same Bearer) | `401 {"error":"sign_in_required"}` |
| `GET`/`POST /api/agent/v1/requests/1/share-link` and `POST /api/agent/v1/requests/1/share-link/revoke` | `404 {"error":"Not found"}` (no agent share-link route) |

Code facts on `899c764f6`:

- `shared/requestSharing.ts:4` has `REQUEST_SHARING_ENABLED = true`; `:87-97` the strict create input
  (`operationId`, `publicationDigest`) and response (`created` with `url`/`expiresAt`, or
  `already_created`); `:99-105` the owner metadata (`none`/`active`/`revoked`/`expired`, `canCreate`,
  `publicationCurrent`); `:106-107` the strict empty revoke input and `{ revoked }` response; `:117-125`
  the closed error union (`not_available`, `not_shareable`, `link_active`, `invalid_input`,
  `preview_changed`, `sign_in_required`, `work_email_code_required`, `temporarily_unavailable`,
  `rate_limited`, `weekly_link_cap` with `nextSlotAt`).
- `server/requestShareRoutes.ts:143,158,173,205` are the person's preview, metadata, create and revoke
  routes; `:127-141` `signedInUserId` uses `deps.resolveIdentity` only (session), so a grant bearer
  answers 401; `:72-86` the early feature gate answers 404 while `REQUEST_SHARING_ENABLED` is false;
  `:104-114` maps `RequestShareStoreError` to its status and closed error body, with `Retry-After` on
  `weekly_link_cap`.
- `server/requestShareStore.ts:197,206,276,311` are `preview`, `create`, `metadata` and `revoke`, each
  taking `{ userId, requestId }` (create also `operationId`, `publicationDigest`), so the agent route can
  call the same store with `userId: grant.userId` and keep ownership, eligibility, weekly cap,
  idempotency, publication digest and revocation single-sourced.
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/withdraw`,
  `/conversation`, `/progress`, `/outcomes`, `/reconfirm`, `/confirm-referred`, `/pre-accept-question`,
  `/interests`, `/job-alerts`, `/companies`, `/prices`, `/drafts`, `/send-request` and `/checkout-intent`
  — no share-link route. `client/public/llms.txt:67` lists the grant REST surface with no share-link
  path. `AGENT-ACT-blocks` (D-722) is the parallel missing path for blocks; this row is the missing path
  for the waiting request's share link.

What a seeker hits: an assistant working on their waiting request can see it at
`GET /api/agent/v1/requests` and manage it, but cannot prepare or create the share link the person can
create on `/requests`, so the person must open the site to share it. No open row or pull request covers
this.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add the share-link routes behind the existing switch
  (`deps.enabled()`, 404 when off), `agentGuard` (live grant, allow-list, revoke/expiry/pause and
  per-grant call caps with typed 401/403/429 as the other agent routes answer) and the existing
  `REQUEST_SHARING_ENABLED` switch (404 when off, matching the person's routes):
  - `GET /api/agent/v1/requests/:requestId/share-link/preview` — any live grant; returns the store's
    `RequestSharePreview` (company name, role title, prepared text, publication digest).
  - `GET /api/agent/v1/requests/:requestId/share-link` — any live grant; returns the store's
    `RequestShareOwnerMetadata`.
  - `POST /api/agent/v1/requests/:requestId/share-link` — needs the existing `send` scope
    (`grant.canSend`; 403 `AGENT_ERROR.shareLinkScope` otherwise, never touching the store); body is the
    strict `requestShareCreateInputSchema` (`operationId`, `publicationDigest`); returns the store's
    `RequestShareCreateResponse` (`201` on `created`, `200` on `already_created`), so an idempotent
    retry returns the same link and never creates a second one.
  - `POST /api/agent/v1/requests/:requestId/share-link/revoke` — needs the existing `send` scope; body is
    the strict `requestShareRevokeInputSchema` (`{}`); returns the store's `{ revoked }`.
  - `requestId` must be a strict positive integer path parameter (400 otherwise). Call the same
    `requestShareStore` functions the person's routes call (`preview`, `metadata`, `create`, `revoke`)
    with `userId: grant.userId` through new optional deps on `SeekerAgentRouteDeps`; do not re-implement
    ownership, eligibility, the weekly cap, the publication digest, idempotency or revocation.
  - Map `RequestShareStoreError` to its own status and closed error body (including `weekly_link_cap`
    with `Retry-After`), `400 invalid_input` for a malformed body, `404 not_available` for a missing or
    foreign request, `503 temporarily_unavailable` when the store is unavailable or unwired. Typed JSON
    error with a next step, as the other agent routes answer.
  - Record one audit event per call (`agent.share_link_preview`, `agent.share_link_read`,
    `agent.share_link_create`, `agent.share_link_revoke`) with outcome `success` / `denied` / `failure`
    and detail naming only the request id — never the token, URL, company name, role title, note or any
    person data.
- **`server/seekerAgentDeps.ts`**: wire the share-link store methods in
  `createSeekerAgentSourceDeps()` (lazy `createRequestShareStore(db)` from `getDb()`, the same store the
  person's routes use) and add the new dep names to its return `Pick`. `server/_core/index.ts` already
  spreads that object into `registerSeekerAgentRoutes`, so it needs no change unless the builder finds
  one.
- **`shared/seekerAgents.ts`**: the typed error line this needs (for example
  `AGENT_ERROR.shareLinkScope = "This agent cannot share referral requests"`); reuse the existing
  `shared/requestSharing.ts` result schemas unchanged.
- **`server/seekerAgentRequests.test.ts`** (red first): a grant with `send` previews, creates and revokes
  its own waiting request's share link through the deps once with the grant owner's id and request id;
  an idempotent create returns `already_created` and never creates a second link; a grant without `send`
  answers 403 for create/revoke and never touches the store, while preview/metadata still work for any
  live grant; another account's request answers 404; a malformed body answers 400; `weekly_link_cap`
  answers 429 with `Retry-After`; a revoked, expired or paused grant and a call over the per-grant cap
  are refused exactly as the existing routes refuse them; the agent switch off and
  `REQUEST_SHARING_ENABLED` off answer 404 before identity or store work; an unavailable store answers
  503; success and refusal each record the audit event with only the request id.
- **`client/public/llms.txt`**: list the four share-link routes on the grant REST surface (any live
  grant may preview and read the owner metadata; creating or revoking the link needs the `send` scope;
  same eligibility, weekly cap, idempotency and revocation rules as the person's own share link; the
  public link shows only the company and role, never the seeker's name, resume or note).
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and rules so the document cannot drift back.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No MCP tool (the MCP surface stays read plus `propose_ask`), no schema,
migration, new scope, switch, environment key, dependency, price, money, refund, login, identity,
privacy or legal-text change. The person's own share-link routes, the public landing and resolve routes,
the weekly cap and the 7-day expiry stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can preview, create, read and revoke the same waiting-request share link the person can, and
  the person sees the link and its state in their own request page.
- **Truth:** the response is the store's own preview, metadata, create response and `{ revoked }`; an
  idempotent retry reports `already_created` and never invents a second link; the public link shows only
  the company and role, never the seeker's name, resume or note.
- **Money and timers:** no credit, request status or timer changes; the share link's 7-day expiry and
  weekly cap stay single-sourced in the store.
- **Failure stays honest:** missing scope, foreign request, malformed body, weekly cap, switch off
  (agent or sharing), replay and unavailable store each answer a typed error with the next step; a
  retry never creates a second link or records a second event.
- **Privacy:** the request is the grant owner's own; the response and audit detail carry no token, URL,
  company name, role title, note or personal data; the public landing keeps its existing minimal shape.

## Acceptance

- Red-first `server/seekerAgentRequests.test.ts` fails before the routes and passes after; the affected
  agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`,
  `agentPaymentGrants`), the request-share suites and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/requests/1/share-link/preview` with an unknown valid-shaped key
  answers 401 (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant previews, creates, replays and revokes its own waiting request's share
  link on the real server/MySQL path (e2e or route test, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-19 (API `cf8a46954`): `GET https://skipwait.me/api/agent/v1/requests` (401),
  `GET /api/company-referrals/1/share-link/preview` and `/share-link` with a well-formed `swa_` bearer
  (401 `sign_in_required`), `POST /api/company-referrals/1/share-link` and `/revoke` with `Origin:
  https://skipwait.me` (401 `sign_in_required`), `GET`/`POST /api/agent/v1/requests/1/share-link` and
  `POST /api/agent/v1/requests/1/share-link/revoke` (404 each), `GET https://skipwait.me/llms.txt`.
- `shared/requestSharing.ts:4,87-125`; `server/requestShareRoutes.ts:72-86,104-141,143-221`;
  `server/requestShareStore.ts:39-57,197,206,276,311`; `server/seekerAgentRoutes.ts`;
  `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts`; `client/public/llms.txt:67`;
  `docs/plans/AGENT-ACT-blocks.md` (D-722).
- D-443 (2), D-427, D-507, D-178, D-141, D-437, D-547, D-722, D-085.

## Status

- AGENT-ACT-share-link: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 17c3 — 2026-12-19 — branch agent/queue/agent-act-share-link.
- Evidence: red-first `server/seekerAgentRequests.test.ts` share-link cases and the `scripts/llmsTxt.test.ts` pin failed (routes 404, llms line missing) and pass after `server/seekerAgentRoutes.ts` adds `GET /api/agent/v1/requests/:requestId/share-link/preview` (`agent.share_link_preview`), `GET .../share-link` (`agent.share_link_read`), `POST .../share-link` (`agent.share_link_create`, 201 created / 200 already_created) and `POST .../share-link/revoke` (`agent.share_link_revoke`), all behind `deps.enabled()` and `REQUEST_SHARING_ENABLED` (404 when off), `agentGuard` and the `agentActLimit` rail; preview/metadata need any live grant and create/revoke need `grant.canSend` (403 `AGENT_ERROR.shareLinkScope` without touching the store), requestId is a strict positive integer (400), malformed bodies answer 400 `invalid_input`, store failures map through `requestShareFailure` (404 `not_available`, 409/400 etc., 429 `weekly_link_cap` with `Retry-After`, 503 `temporarily_unavailable`), and every call records an audit event whose detail names only the request id. `createSeekerAgentSourceDeps()` wires the same `createRequestShareStore(db)` methods; `shared/seekerAgents.ts` adds `shareLinkScope`; `client/public/llms.txt` lists the four routes and rules. Focused 13 files 442/442 pass (`seekerAgentRequests` 85, agent suites, `requestShareRoutes`/`Store`/`Eligibility`, `llmsTxt`); `pnpm check` passes. Full local vitest 24,923 passed / 59 skipped / 7 failed in 7 files outside this diff (three macOS `/var`→`/private/var` sync-script path flakes and four parallel-load flakes in `messagesGoal`, `assistantRoutes`, `passkeyReferrer` and `discoveredRequestRoutes` that pass alone 72/72); `pnpm build` passes. A real-MySQL route proof (throwaway DB built from the 0134/0160 deploy migrations, real `createRequestShareStore` and `createSeekerAgentSourceDeps().shareLinks`) previewed, created, replayed `already_created`, read `active` metadata and revoked the waiting request's link with exactly one `requestShareLinks` row, all audit details naming only the request id. Still unverified: required CI, deploy and live readback.

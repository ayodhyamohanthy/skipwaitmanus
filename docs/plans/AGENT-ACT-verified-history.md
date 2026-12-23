# AGENT-ACT-verified-history: an agent acting for a signed-in person cannot read the person's verified work history or create or revoke its share link (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-verified-history` / Tier 2 |
| Lane / branch | `agent-act-verified-history` / `agent/queue/agent-act-verified-history` |
| Packet | `docs/plans/AGENT-ACT-verified-history.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `4d2c14c64`, D-1073 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
released `/verified-history` page (`GoalVerifiedHistory`, D-553, `docs/plans/DESK-strategy.md`) is
the signed-in person's private verified work history and the link they choose to create. It is
linked from the account menu (`client/src/components/AccountMenu.tsx:219`) and reads three
session-only routes (`server/verifiedHistoryRoutes.ts`):

- `GET /api/verified-history/me` (`:225-238`) answers `200` no-store with
  `verifiedHistoryMeSchema.parse({ entries, share: verifiedHistoryShareView(share, now()) })`:
  `entries` are up to 50 `{ companyName, verifiedFrom, verifiedUntil }` rows and `share` is
  `{ status: "none" | "active" | "expired" | "revoked", url, expiresAt }`.
- `POST /api/verified-history/share` (`:240-263`) creates (or keeps) one active link with
  `expiresInDays` 7, 30 or 90 (default 30), answers `409 {"error":"no_verified_history"}` when the
  person has no verified entries, and returns the same `{ entries, share }` shape.
- `POST /api/verified-history/share/revoke` (`:265-282`) revokes the link at once and returns the
  same `{ entries, share }` shape.
- The public read `GET /api/verified-history/public/:token` (`:285-303`) returns employer names and
  verified date ranges only — never an email, domain, person, colleague, request or outcome.

The person routes are session-only: `signedInUser` calls `deps.resolveIdentity(req)` (`401
{"error":"sign_in_required"}`, `403 {"error":"account_unavailable"}`), the POSTs also require
`isTrustedAuthPost` (`server/_core/authPostGuard.ts:37-50`, same-origin), and the routes answer
`400 {"error":"invalid_input"}`, `409 {"error":"no_verified_history"}`, `429
{"error":"rate_limited"}` (60/min) and `500 {"error":"temporarily_unavailable"}`. The strict
contracts live in `shared/verifiedHistory.ts`: `VERIFIED_HISTORY_PATHS` (`:15-20`),
`VERIFIED_HISTORY_ERRORS` (`:22-26`), `verifiedHistoryEntrySchema` (`:47-53`),
`verifiedHistoryShareSchema` (`:57-66`), `verifiedHistoryMeSchema` (`:69-72`),
`verifiedHistoryShareCreateSchema` (`:85-87`, `expiresInDays` 7/30/90 default 30) and
`verifiedHistoryRevokeSchema` (`:89`, strict empty object), with the privacy line at `:92` and the
link rule at `:93`.

Live evidence, 22 Dec 2026, with a well-formed unusable `swa_…` grant Bearer (the API's unknown-key
control `GET /api/agent/v1/requests` answers `401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/verified-history/me` (grant Bearer) | `401 {"error":"sign_in_required"}` (session-only route ignores the grant bearer) |
| `POST https://skipwait.me/api/verified-history/share` (grant Bearer) | `403 {"error":"invalid_input"}` (same-origin guard before identity) |
| `POST https://skipwait.me/api/verified-history/share/revoke` (grant Bearer) | `403 {"error":"invalid_input"}` (same-origin guard before identity) |
| `GET https://skipwait.me/api/agent/v1/verified-history` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/verified-history/share` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

The grant surface (`server/seekerAgentRoutes.ts`, 104 `/api/agent/v1/*` routes) has no
verified-history route; `shared/seekerAgents.ts` has no verified-history schema or error
(`AGENT_ERROR` at `:704`); `server/seekerAgentDeps.ts` has no verified-history dep;
`client/public/llms.txt:51` and `:66` never mention verified history (0 matches). No open row or
pull request covers it (board and open PRs checked 22 Dec 2026; the other agent rows cover other
actions such as `AGENT-ACT-vouch-evidence`, `AGENT-ACT-data-export`, `AGENT-ACT-credits` and
`AGENT-ACT-supply-rewards`), and no decision keeps verified history person-only.

What a person hits: they ask their assistant "show my verified work history", "create a share link
for my verified work history" or "revoke that history link", and the assistant can read their
requests, profile, alerts and verified employers but cannot read the verified work history or
manage its share link; the person must open `/verified-history` and do it by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: import `verifiedHistoryMeSchema`,
  `verifiedHistoryShareCreateSchema` and `verifiedHistoryRevokeSchema` from `@shared/verifiedHistory`
  (never copy their fields into a second schema) and add
  `agentVerifiedHistoryResponseSchema = z.strictObject({ history: verifiedHistoryMeSchema })` with
  its inferred `AgentVerifiedHistoryResponse` beside the credits schemas (`:657-677`); add
  `AGENT_ERROR.verifiedHistoryScope` (e.g. `"This agent cannot share your verified work history"`)
  and `AGENT_ERROR.verifiedHistoryUnavailable` (e.g. `"Your verified work history is unavailable
  right now. Try again in a moment."`) beside the other scope and store-unavailable sentences.
- **`server/seekerAgentRoutes.ts`**: add three routes beside the verified-employers routes
  (`:3754-3831`), each behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch
  is off), `agentGuard` and a route-level `rateLimit` limiter (60/min, `paymentLimit` 429 handler):
  - `GET /api/agent/v1/verified-history` — **any live grant** (read-only own history, like the
    credits read); calls `deps.verifiedHistory.me(grant.userId)`; missing dep or store failure →
    `503 { error: AGENT_ERROR.verifiedHistoryUnavailable }`; success → `200` no-store with
    `agentVerifiedHistoryResponseSchema.parse({ history })` (the exact strict `{ entries, share }`
    shape the person route returns, wrapped like `/api/agent/v1/credits` answers `{ summary }`;
    never another account's entries, email, domain, colleague, request or outcome).
  - `POST /api/agent/v1/verified-history/share` — needs the existing `send` scope
    (`grant.canSend`); without it `403 { error: AGENT_ERROR.verifiedHistoryScope }` and never
    touches the store. Parses the body with `verifiedHistoryShareCreateSchema` (`expiresInDays`
    7/30/90 default 30; invalid input → `400 { error: "invalid_input" }`), calls
    `deps.verifiedHistory.share(grant.userId, expiresInDays)` and mirrors the person's own route:
    `200` no-store `{ history }`; no verified entries → `409 { error: "no_verified_history" }`;
    account unavailable → `403 { error: "account_unavailable" }`; missing dep or store failure →
    `503 { error: AGENT_ERROR.verifiedHistoryUnavailable }`.
  - `POST /api/agent/v1/verified-history/share/revoke` — needs the `send` scope (`grant.canSend`);
    without it `403 { error: AGENT_ERROR.verifiedHistoryScope }`. Parses the body with
    `verifiedHistoryRevokeSchema` (strict empty object; invalid input → `400 { error:
    "invalid_input" }`), calls `deps.verifiedHistory.revoke(grant.userId)` and answers `200`
    no-store `{ history }` (or `403 account_unavailable` / `503 verifiedHistoryUnavailable`).
  - record an agent event (`action: "agent.verified_history_read"`,
    `"agent.verified_history_share"`, `"agent.verified_history_revoke"`, success/failure/denied)
    with outcome only — never an employer name, verified date, share URL or token.
  - add the `verifiedHistory` dep to `SeekerAgentRouteDeps` beside `vouchEvidence`, documented as
    the same store and contracts the person routes use.
- **`server/seekerAgentDeps.ts`**: import `createVerifiedHistoryStore` from
  `./verifiedHistoryRoutes` and `verifiedHistoryShareExpiry`, `verifiedHistoryShareView` from
  `../shared/verifiedHistory`, and wire `verifiedHistory: { me, share, revoke }` in
  `createSeekerAgentSourceDeps()` (list at `:255`) on one `createVerifiedHistoryStore()` instance:
  `me(userId)` loads entries and share and returns `{ entries, share: verifiedHistoryShareView(share,
  new Date()) }` or `null` when the account is unavailable; `share(userId, expiresInDays)` runs the
  same `obtainShare` transaction with a fresh 16-byte hex token and
  `verifiedHistoryShareExpiry(now, expiresInDays)`; `revoke(userId)` runs `revokeShare`; never a
  second store, query, token rule or expiry rule.
- **`server/seekerAgentVerifiedHistory.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCredits.test.ts`): agent switch off → 404; missing/invalid/revoked key → 401;
  lookup-only, draft-only and send grants each read the same own history; share and revoke without
  the `send` scope → 403 `AGENT_ERROR.verifiedHistoryScope` and the store is never called; share
  with `expiresInDays` 7/30/90 and default 30, invalid input → 400; no entries → 409
  `no_verified_history`; response is `{ history }` parsed by the strict shared schema with only
  `entries` (max 50) and `share` (status/url/expiresAt); store failure and missing dep → 503
  `AGENT_ERROR.verifiedHistoryUnavailable`; the store is always called with `grant.userId` (never
  another account); audit event carries no employer name, date or share URL; rate limit 429;
  no-store header.
- **`client/public/llms.txt`**: add reading the grant owner's own verified work history and
  creating or revoking its share link to the acting sentence (`:51`) and list `/verified-history`
  in the `/api/agent/v1/*` path list and rules (`:66`) with its exact rules: read any live grant;
  share create and revoke need the `send` scope; `expiresInDays` 7/30/90 default 30; 409 when the
  person has no verified history; the share link shows only employer names and verified date
  ranges, expires and can be revoked at once; 404 when the agent switch is off.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the credits route pins for the new path, its
  rules and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1367-AGENT-ACT-verified-history.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's `/api/verified-history/*`
routes, `createVerifiedHistoryStore`, the `shared/verifiedHistory.ts` contracts, the public read
and the `/verified-history` page stay unchanged.

## 10/10 precheck (D-437)

- **Any person acting through an assistant:** with any live grant the assistant reads the same
  verified work history and share state the person sees on `/verified-history`, and with the `send`
  scope creates or revokes the same one active link; without a live grant, 401; without the scope,
  403; with the agent switch off, 404; a store error returns a typed 503 with a next step.
- **Privacy and truth:** only the grant owner's own entries and share state leave the route, in the
  same strict schema; the public link still shows only employer names and verified date ranges;
  the audit event carries no employer name, date or share URL; `Cache-Control: private, no-store`.
- **Person route unchanged:** `/api/verified-history/*`, `createVerifiedHistoryStore`, the
  contracts, the public read and the `/verified-history` page behave exactly as today; no public
  response gains a field.
- **Failure stays honest:** agent switch off → 404; missing dep or store failure → 503 typed
  sentence; no verified history → 409 `no_verified_history`; no silent drop and no invented entry.

## Out of scope

The public read `GET /api/verified-history/public/:token` (already public), the person UI, any
change to the verified-history store or D-057 continuity rules, any MCP tool, any new scope, any
schema/migration, any switch or environment key, and any change to the person routes or contracts.

## Status

- Registered by CEO review (D-PENDING), 22 Dec 2026, main `4d2c14c64`; build pending.
- AGENT-ACT-verified-history: in progress — Claude Sonnet 4.5 · b607 — 2026-12-22 — branch agent/queue/agent-act-verified-history

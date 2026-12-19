# AGENT-ACT-interests: an agent acting for a seeker cannot see or answer "Interested in you" (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-interests` / Tier 2 |
| Lane / branch | `agent-act-interests` / `agent/queue/agent-act-interests` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `8c5f2caf2` (API live 2026-12-19), D-629 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
live "Interested in you" inbox is one of the warmest seeker paths in the product: a verified
employee at a company the seeker opted into (D-425, released by OPEN-release, D-497) offers to
refer them for an open role; the seeker accepts with the exact quote, one to three of their own
resumes and a short personal pitch, which creates the normal referral request through the existing
creator, or declines. An assistant acting for that seeker cannot list or answer any of it.

Live evidence, 19 Dec 2026 (main `8c5f2caf2`), with a well-formed but unknown `swa_…` grant key as
the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/open-referrals/seeker/interests` (same Bearer) | `401 {"code":"unauthenticated","error":"Sign in to continue."}` (route ignores the grant bearer) |
| `GET https://skipwait.me/api/referrer-search/interests/mine` (same Bearer) | `401 {"error":"This token is not valid. It may have been revoked."}` (the parallel seeker interest route reads the grant bearer) |
| `GET /api/agent/v1/interests`, `GET /api/agent/v1/open-referrals/interests`, `GET /api/agent/v1/open-referrals/seeker/interests`, `POST /api/agent/v1/open-referrals/seeker/interests` | `404 {"error":"Not found"}` (no agent interests route) |
| `GET https://skipwait.me/api/open-referrals/seeker/interests` signed out | `401 {"code":"unauthenticated","error":"Sign in to continue."}` |

Code facts on `8c5f2caf2`:

- `shared/openToReferrals.ts:9` has `OPEN_TO_REFERRALS_ENABLED = true` (D-497); `:16` is
  `OPEN_REFERRAL_SEEKER_INTERESTS_PATH = "/api/open-referrals/seeker/interests"`; `:33` builds the
  decision path; `:94-101` is `openReferralDecisionInputSchema`: accept carries `idempotencyKey`,
  `acceptedCost`, one to three `attachmentIds` and `personalPitch`, decline carries
  `idempotencyKey` only.
- `server/openToReferralsInterest.ts:447` is the inbox `GET`, `:462` the decision
  `POST /:interestRef/decision`; `:432-441` authenticates with `deps.resolveIdentity(req)` only and
  `:381-388` has no `resolveAgentBearer` dep. `server/_core/index.ts:326` registers them with
  `{ resolveIdentity }` alone.
- The parallel referrer-search seeker interest routes already accept both: `authorizeSeeker`
  (`server/referrerSearchRoutes.ts:175-182`: "Seeker session or a D-141 agent grant (same grant,
  same quote and spend path; D-443)") guards the seeker interests list/quote/decision
  (`:298-352`), and `server/_core/index.ts:551-563` wires `resolveAgentBearer` into them.
- The agent surface (`server/seekerAgentRoutes.ts`) registers only `/me`, `/requests`,
  `/companies`, `/prices`, `/drafts` (POST/GET), `/drafts/:id/send-request` and
  `/checkout-intent` (gated off by `AGENT_PAYMENT_GRANTS_ENABLED = false`); `AGENT_SCOPES` is
  `lookup`, `draft`, `send` (`shared/seekerAgents.ts:23`); `MCP_TOOLS` (`server/mcpServer.ts`) has
  no interests tool.
- The person's own flow is in `client/src/components/requests/InterestedInYou.tsx`: the quote comes
  from `GET /api/company-referrals/quote?catalogJobId=` (`requestsApi.ts:163`), `:140` sends
  `acceptedCost: quote.acceptedCost`, and `:222` is "Accept & send request". The store's `decide`
  (`server/openToReferralsInterest.ts:266-376`) calls the same creator with
  `expectedCost: input.acceptedCost` (`:358`) inside one transaction, so ownership, price change,
  expiry, shortfall, one-request-per-interest and replay rules stay single-sourced.
- `client/public/llms.txt:51` says acting for a person happens only inside their signed-in account
  and `:67` lists the grant REST surface (`/me`, `/requests`, `/companies`, `/prices`, `/drafts`,
  `/drafts/<id>/send-request`); neither names an interests path. The agent switches are live:
  `wrangler.jsonc:87-89` (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`,
  `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`).

What a seeker hits: an employee at their target company taps Interested for an open role; the
seeker's connected assistant can inspect `GET /api/agent/v1/requests` and see nothing because no
request exists yet. It cannot list the inbox, read the cost or accept/decline; unless the person
opens the site within the interest's 14-day life, the warm lead expires unanswered. D-620 already
registers the missing agent withdraw path; this row is the parallel missing path for interests.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add three routes behind the existing switch (`deps.enabled()`,
  404 when off) and `agentGuard` (live grant, allow-list, revoke/expiry/pause and per-grant call
  caps, typed 401/403/429 as the other agent routes answer):
  - `GET /api/agent/v1/interests` — any live grant (no scope, like `/requests`); returns the same
    `openReferralSeekerInboxSchema` the person's inbox returns for `grant.userId` (own interests
    and owned resume identifiers/display names only — never storage keys, referrer identity or
    another person's data). `404` when `OPEN_TO_REFERRALS_ENABLED` is false; `503` when the store
    is unavailable; one `agent.interests` audit event.
  - `GET /api/agent/v1/interests/:interestRef/quote` — any live grant; for an interest in that
    grant's own inbox, returns the same `bandedAskQuoteSchema` as the person's quote route
    (`previewBandedAskCost(grant.userId, { catalogJobId })` for its role, including `cost`,
    `acceptedCost`, `totalAvailable` and `shortfall`), so the agent can pass the exact
    `acceptedCost`; `404` for an unknown or foreign reference, `409` for an answered/closed
    interest, `503` unavailable.
  - `POST /api/agent/v1/interests/:interestRef/decision` — requires the existing `send` scope
    (`grant.canSend`; otherwise `403` and the store is never touched). Parses body with
    `openReferralDecisionInputSchema` (`400` on invalid). Calls the same store `decide(grant.userId,
    interestRef, input)` the person's route calls through a new dep; do not re-implement the
    creator, quote, price-change, expiry, shortfall, conflict or replay rules.
    - `decline` closes the interest and answers `200 { state: "closed", requestId: null }`.
    - `accept` creates and spends a referral request, so it obeys the existing grant rules: it is
      allowed only when the grant has opted into auto-send (`grant.autoSend` and
      `deps.autoSendEnabled()`), and it stays inside the grant's existing limits (cost at most
      `maxCreditsPerAsk`; existing daily/weekly credit and daily request counters). Without
      auto-send the route answers `403` with a plain message that the person must accept the
      interest in their own signed-in session; over a limit it answers the existing typed limit
      error; in both cases nothing is created or spent. On success answer `200` with the store's
      `{ state: "accepted", requestId, replayed }`; errors keep the store's codes:
      `402 insufficient_credits`, `404 not_found`, `409` with its code and `currentCost` when the
      price changed, `503` unavailable.
    - Record one audit event (`agent.interest_accepted` / `agent.interest_declined`) with outcome
      `success` / `denied` / `failure`, carrying only the interest reference and request id when
      accepted — no pitch, attachment name, company or personal data.
- **`shared/seekerAgents.ts`**: the typed route result/error lines and any view whitelist this
  needs; reuse the schemas from `shared/openToReferrals.ts` rather than duplicating them.
- **`server/seekerAgentDeps.ts`**: add the open-referral interest dep (inbox, quote, decide) wired
  lazily to `createOpenReferralInterestStore` and `previewBandedAskCost`, and add it to the
  `Pick` returned by `createSeekerAgentSourceDeps()`. `server/_core/index.ts` already spreads that
  object into `registerSeekerAgentRoutes`, so it needs no change unless the builder finds one.
- **`server/seekerAgentStore.ts`** (only if accepted agent interests are not yet counted by the
  grant's existing day/week/ask limit counters): extend the existing counter queries so an agent
  accept is counted against the same limits as sending; no schema change or migration.
- **`server/openToReferralsInterest.ts`** (only the export the agent dep needs; the person's routes,
  `decide` and store contract are unchanged).
- **`server/seekerAgentInterests.test.ts`**: red-first route tests — a live grant lists its own
  inbox only (no referrer identity, no foreign interests); quote returns the person's quote for
  that role; accept requires `send` and active auto-send, creates through the same `decide` dep
  once with the grant's `userId` and the exact body, answers the accepted result, and replays
  idempotently; decline closes without creating a request; a grant without `send`, a revoked,
  expired or paused grant, a call over the per-grant cap, an over-limit cost and a price change
  each refuse and touch nothing; switch off answers 404 before identity or store reads; an
  unavailable store answers 503; each outcome records the named audit event with no personal
  detail.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/interests`,
  `GET /api/agent/v1/interests/<ref>/quote` and `POST /api/agent/v1/interests/<ref>/decision` on the
  grant REST surface (inbox and quote any live grant; decision needs `send`, and accept also needs
  the grant's auto-send opt-in and stays inside its limits), and make line 51 truthful: an
  assistant acts only under that person's own live grant and never acts as a referrer.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet** and **`docs/plans/assignments.json`**: Status line and row state only.

No other files are in this row. No MCP tool, schema, migration, new scope, switch, environment key,
dependency, price, money, refund, login, identity, privacy or legal-text change. The person's own
open-referral routes, consent policy, interest limits (k = 3, 5 interests per week, 14-day expiry)
and the existing creator stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can read the same "Interested in you" inbox the person sees, tell the person the exact
  cost, decline a role it should not take, and accept within the grant they set; without auto-send
  the person does the one tap themselves.
- **Truth:** the agent sees the same strict inbox and quote schemas and the same error codes as the
  person's routes; no assistant is told an interest was sent or accepted when it was not.
- **Money and consent:** accept uses the existing quote and `expectedCost` check, never changes a
  price, and only runs inside an opted-in auto-send grant within its existing limits; no new scope,
  no silent spend, no second path around the creator.
- **Failures stay honest:** missing scope, no auto-send, over-limit, price change, expiry,
  shortfall, conflict, foreign reference and unavailable store each answer a typed error with the
  next step; a retry never creates a second request.
- **Privacy:** the inbox is the grant owner's own data; no referrer identity is added, and the
  audit events carry no pitch, attachment, company or personal data.

## Acceptance

- Red-first `server/seekerAgentInterests.test.ts` fails before the routes and passes after; the
  affected agent and open-referral suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`,
  `seekerAgentAutoSend`, `openToReferralsInterest`, `openToReferralsSeeker`) and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/interests` with an unknown valid-shaped key answers 401 instead
  of 404 and `/llms.txt` names the routes; a signed-in sandbox journey with an auto-send grant
  lists, quotes and accepts a seeded interest (creating one request at the quoted cost) and
  declines another (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19 (API `8c5f2caf2`): `GET https://skipwait.me/api/agent/v1/requests` (401),
  `GET /api/open-referrals/seeker/interests` (401 with and without a well-formed `swa_` bearer),
  `GET /api/referrer-search/interests/mine` (401 reading the bearer),
  `GET/POST /api/agent/v1/interests`, `/api/agent/v1/open-referrals/interests` and
  `/api/agent/v1/open-referrals/seeker/interests` (404), `GET https://skipwait.me/llms.txt`.
- `shared/openToReferrals.ts:9,16,33,94-101`; `server/openToReferralsInterest.ts:266-376,358,
  381-388,432-441,447,462`; `server/_core/index.ts:326,551-563`; `server/referrerSearchRoutes.ts:175-182,
  298-352`; `server/seekerAgentRoutes.ts`; `shared/seekerAgents.ts:23`; `server/mcpServer.ts`;
  `client/src/components/requests/InterestedInYou.tsx:81-157,222`;
  `client/src/components/requests/requestsApi.ts:133,147,163`; `client/public/llms.txt:51,67`;
  `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-425, D-497, D-290, D-620, D-437, D-547, D-085.

## Status

- AGENT-ACT-interests: done — 69fa07c38 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — branch agent/queue/agent-act-interests — added `GET /api/agent/v1/interests`, `GET /api/agent/v1/interests/:interestRef/quote` and `POST /api/agent/v1/interests/:interestRef/decision` behind the existing switch and `agentGuard`: the same strict inbox/quote schemas and the same store `decide` as the person's routes, scoped by the grant owner's user id; accept needs the `send` scope, the grant's auto-send opt-in and the existing per-ask/day/week limits (the grant counters now count accepted agent interests too); `llms.txt` names the routes and the corrected acting sentence; red-first `server/seekerAgentInterests.test.ts` 18/18 and affected agent/open-referral suites 164/164 pass; exact-head CI, landing and live readback pending.

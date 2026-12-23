# AGENT-ACT-quote: an agent acting for a seeker cannot read the banded quote for a request before sending (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-quote` / Tier 2 |
| Lane / branch | `agent-act-quote` / `agent/queue/agent-act-quote` |
| Packet | `docs/plans/AGENT-ACT-quote.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `bdc8d831f`, D-1077 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
person's ask form shows the cost before sending: `GET /api/company-referrals/quote`
(`server/privateReferralRoutes.ts:1007-1073`), read by `client/src/hooks/useAskQuote.ts:69,101`,
`client/src/pages/ReferralRequest.tsx:145` and `client/src/components/requests/requestsApi.ts:166`.
With `BANDED_SALES_ENABLED=true` (`wrangler.jsonc:97`), the route answers the strict
`bandedAskQuoteSchema` (`shared/acceptedAskCost.ts:28-36`: `level`, `cost` 0 or 1, `totalAvailable`,
`shortfall` 0 or 1, `coverageStatus` `covered` or `waiting_for_company_coverage`, and `acceptedCost`
`{ units, band, source: [{ bucket, units, cycleKey }] }`); otherwise it answers the legacy
`{ level, cost, totalAvailable, shortfall }` (`:1045-1066`). It validates `url`, `catalogJobId` or
`opportunityId` (`400` `TARGET_ROLE_URL_ERROR` / "Invalid catalog job" / "Invalid opportunity"),
answers `401 {"error":"Sign in to see what this ask costs"}` without a session, `503 {"error":"We
could not price this referral request just now. Try again in a moment."}` with `Retry-After: 30`
when the banded preview fails, and `500 {"error":"We could not load the referral cost. Try again."}`
on any other error.

The grant surface (`server/seekerAgentRoutes.ts`, 104 `/api/agent/v1/*` routes) has no request-quote
route: the only quote route is `/api/agent/v1/interests/:interestRef/quote` (`:1703`) for an
open-referral interest, and `POST /api/agent/v1/drafts` (`:2813`) returns `creditCost` from the
legacy `quoteCost` (`server/seekerAgentDeps.ts:319`: `askLevelCostEnabled() ? creditsForLevel(level)
: 1`), not the banded quote. `shared/seekerAgents.ts` has no quote schema or error (`AGENT_ERROR` at
`:704`); `client/public/llms.txt:66` lists `/interests/<ref>/quote` only.

Live evidence, 22 Dec 2026, with a well-formed unusable `swa_…` grant Bearer (the API's unknown-key
control `GET /api/agent/v1/requests` answers `401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/company-referrals/quote?url=https://careers.acme.com/jobs/design` (grant Bearer) | `401 {"error":"Sign in to see what this ask costs"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/agent/v1/quote?url=https://careers.acme.com/jobs/design` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/company-referrals/quote?url=https://careers.acme.com/jobs/design` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

No open row or pull request covers it (board and open PRs checked 22 Dec 2026; the other agent rows
cover other actions such as `AGENT-ACT-credits`, `AGENT-ACT-verified-history`,
`AGENT-ACT-privacy-requests` and `AGENT-ACT-supply-rewards`), and no decision keeps the quote
person-only.

What a person hits: they ask their assistant "what will this request cost?", "do I have an included
referral for this job?" or "will this one use a purchased referral?", and the assistant can read the
plan catalog (`/api/agent/v1/prices`) and create a draft (which reports the legacy `creditCost`),
but cannot read the banded quote the ask form shows; the person must open the ask form and read the
cost by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: import `bandedAskQuoteSchema` from `@shared/acceptedAskCost` (never
  copy its fields into a second schema) and add `agentLegacyAskQuoteSchema = z.strictObject({ level:
  z.number().int().min(1).max(10), cost: z.number().int().min(1), totalAvailable:
  z.number().int().min(0).nullable(), shortfall: z.number().int().min(0).nullable() })` and
  `agentAskQuoteResponseSchema = z.union([bandedAskQuoteSchema, agentLegacyAskQuoteSchema])` with
  its inferred `AgentAskQuoteResponse` beside the credits schemas (`:657-677`); add
  `AGENT_ERROR.quoteTarget` (e.g. `"Give a job link, a catalog job or an opportunity to quote"`) and
  `AGENT_ERROR.quoteUnavailable` (e.g. `"We could not price this referral request just now. Try
  again in a moment."`) beside the other refusal sentences.
- **`server/seekerAgentRoutes.ts`**: add `GET /api/agent/v1/quote` beside the prices route
  (`:2797`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch is off),
  `agentGuard(req, res, "agent.quote")` and a route-level `rateLimit` limiter (60/min, `paymentLimit`
  429 handler):
  - needs the existing `lookup` scope (`grant.canLookup`; without it `403 { error: AGENT_ERROR.scope
    }`), matching `/api/agent/v1/prices`;
  - accepts the same query parameters as the person's route: `url`, `catalogJobId`, `opportunityId`
    (at least one; missing or invalid → `400 { error: AGENT_ERROR.quoteTarget }`; `url` validated
    with `isValidTargetRoleUrl` / `normalizeTargetRoleUrl`, ids positive integers);
  - calls `deps.askQuote(grant.userId, input)` and answers `200` no-store with the same strict shape
    the person's route returns — `bandedAskQuoteSchema` when banded sales is enabled, the legacy
    shape otherwise — parsed by `agentAskQuoteResponseSchema`; a banded preview failure answers `503
    { error: AGENT_ERROR.quoteUnavailable }` with `Retry-After: 30`; a missing dep or other failure
    answers `503 { error: AGENT_ERROR.quoteUnavailable }`;
  - record an agent event (`action: "agent.quote"`, success/failure/denied) with outcome only —
    never the person's balance, cost, band or allocation;
  - add the `askQuote` dep to `SeekerAgentRouteDeps` beside `prices` and `quoteCost`, documented as
    the same pricing and balance functions the person's route uses.
- **`server/seekerAgentDeps.ts`**: wire `askQuote` in `createSeekerAgentSourceDeps()` (list at
  `:255`) to the same `previewBandedAskCost` (`./db`), `getTokenWallet` / `getCreditSummary` and
  `bandedSalesEnabled` (`./billingSettings`) the person's route uses; never a second pricing rule,
  balance query or allocation.
- **`server/seekerAgentQuote.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCredits.test.ts`): agent switch off → 404; missing/invalid/revoked key → 401;
  lookup-only grant reads the quote; draft-only and send-only grants without lookup → 403
  `AGENT_ERROR.scope`; missing/invalid target → 400 `AGENT_ERROR.quoteTarget`; banded quote shape
  (`cost` 0 or 1, `acceptedCost`, `coverageStatus`) and legacy shape; banded preview failure → 503
  `AGENT_ERROR.quoteUnavailable` with `Retry-After: 30`; the store is always called with
  `grant.userId` (never another account); audit event carries no balance, cost, band or allocation;
  rate limit 429; no-store header.
- **`client/public/llms.txt`**: add reading the banded quote for a job link, catalog job or
  opportunity to the acting sentence (`:51`) and list `/quote` in the `/api/agent/v1/*` path list
  and rules (`:66`) with its exact rules: needs the `lookup` scope, accepts `url`, `catalogJobId` or
  `opportunityId`, returns the same strict quote the person's ask form shows (banded allocation when
  banded sales is on, legacy level/cost otherwise), read-only — sending and spending stay on the
  existing draft/send routes.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the credits route pins for the new path, its
  rules and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1371-AGENT-ACT-quote.json`** and **`docs/plans/assignments.json`**: row state
  only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's
`/api/company-referrals/quote` route, `previewBandedAskCost`, `bandedAskQuoteSchema`, the draft and
send routes and the ask form stay unchanged.

## 10/10 precheck (D-437)

- **Any person acting through an assistant:** with a `lookup` grant the assistant reads the same
  quote the ask form shows for a job link, catalog job or opportunity; without the scope, 403; with
  the agent switch off, 404; a preview failure returns a typed 503 with a next step.
- **Truth and privacy:** the quote is the same strict shape the person's route returns, computed by
  the same pricing and balance functions; no other account's balance or allocation is exposed; the
  audit event carries no balance, cost, band or allocation; `Cache-Control: private, no-store`.
- **Person route unchanged:** `/api/company-referrals/quote`, `previewBandedAskCost`,
  `bandedAskQuoteSchema`, the draft/send routes and the ask form behave exactly as today; no public
  response gains a field.
- **Failure stays honest:** agent switch off → 404; missing/invalid target → 400 typed sentence;
  preview failure → 503 with `Retry-After: 30`; no invented price and no silent drop.

## Out of scope

Sending or spending (the existing draft/send routes), the open-referral interest quote
(`/api/agent/v1/interests/:interestRef/quote`), the person UI, any MCP tool, any new scope, any
schema/migration, any switch or environment key, and any change to the person route, pricing rules
or contracts.

## Status

- Registered by CEO review (D-PENDING), 22 Dec 2026, main `bdc8d831f`; build pending.
- `AGENT-ACT-quote`: done — 730aaac4a — DeepSeek V4.1 Flash 1214 · 7b97 (landed by new-provider-18/deepseekv4.1-flash-1214 · 9753) — 2026-12-23 — branch agent/queue/agent-act-quote — added `GET /api/agent/v1/quote` (lookup scope, 60/min limiter, `url`/`catalogJobId`/`opportunityId`, banded or legacy quote via `deps.askQuote` wired to `previewBandedAskCost`/`getTokenWallet`/`bandedSalesEnabled`), `agentLegacyAskQuoteSchema`/`agentAskQuoteResponseSchema` and `AGENT_ERROR.quoteTarget`/`quoteUnavailable`; llms.txt and its pin updated; head a6f8323ae; pnpm check, 15 new tests, focused agent/quote/llms tests (135), token audit, migration lint, deploy triggers and build green; full suite had only load-timeout and macOS `/var` symlink failures unrelated to this change; landing held by red live release light 5 (D-212).

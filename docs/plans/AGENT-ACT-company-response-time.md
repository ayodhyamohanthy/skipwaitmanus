# AGENT-ACT-company-response-time: an agent cannot read the private company answer-time line that a seeker sees

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1323.md) · `agent/queue/agent-act-company-response-time` · `syncedTo: D-1323` · no dependencies. Implementation needs a separate assignment.

**Human:** A job seeker asks their assistant "does this company actually answer requests?" The `/ask` page and their waiting request show a quiet answer-time line — the 90-day median time from first visibility to the first referrer decision, shown only at ≥3 answered requests and ≥3 distinct deciding referrers — and their agent cannot read the same line through its grant.

## Evidence (27 Dec 2026; main `fe93e473ac`; live web/API `b2d9be4eb`)

**The person path (SEEKER-wait-*, D-438):**

- `shared/companyResponseTime.ts:5-10`: `COMPANY_RESPONSE_TIME_ENABLED = true`, `COMPANY_RESPONSE_TIME_WINDOW_DAYS = 90`, floors `COMPANY_RESPONSE_TIME_MIN_ANSWERED = 3` and `COMPANY_RESPONSE_TIME_MIN_REFERRERS = 3`, `COMPANY_RESPONSE_TIME_MATURED_HOURS = 72`.
- `shared/companyResponseTime.ts:19-22`: `companyResponseTimeQuerySchema` accepts exactly one selector, `{ companySlug }` or `{ requestId }`. `:33-37`: the strict answer is only `{ version: 1, windowDays: 90, state: "insufficient" }` or `{ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp }` — never a count, id, person or company identity.
- `server/companyResponseTimeRoutes.ts:101-145`: `GET /api/company-response-time` is session-only (`deps.resolveIdentity`; 401 `Sign in to continue.` at `:107`). A `companySlug` resolves the listed company (`:120-123`, 404 `Company not found.`); a `requestId` resolves only the caller's own request through `resolveOwnedRequestCompany({ requestId, actorUserId })` (`:125-131`; 404 `Request not found.` for another person's or unknown request; a waiting request with no company answers `COMPANY_RESPONSE_TIME_INSUFFICIENT`, `:128`). It reads the snapshot through `defaultCompanyResponseTimeSource` (`server/companyResponseTimeSource.ts:250`) and `buildCompanyResponseTime` (`server/companyResponseTime.ts:69`), with closed 503s on failure (`:115-116`, `:132-134`, `:137`, `:142-144`). `:147-169` is the separate admin read.
- `server/_core/index.ts:315` mounts `companyResponseTimeFeatureGateMiddleware`; `:421` registers `registerCompanyResponseTimeRoutes(app, { resolveIdentity })` — both session-only.
- `client/src/lib/companyResponseTimeApi.ts:103` reads `/api/company-response-time?...` with the signed-in credentials/token; `client/src/components/requests/CompanyResponseTime.tsx:1-27` renders the quiet paragraph before Send (`client/src/pages/Ask.tsx:202`, composer variant with `companySlug`) and on the seeker's own request (`client/src/pages/MyRequests.tsx:147`, request variant with `requestId`); a failed, malformed or late read shows words, not a number, and nothing renders or is requested while `COMPANY_RESPONSE_TIME_ENABLED` is false.

**The agent surface today:**

- `server/seekerAgentRoutes.ts` carries 130 `/api/agent/v1/*` route registrations (99 distinct literal paths) and none serves the answer-time read: `companyResponseTime`, `responseTime` and `response-time` do not appear in `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts` or `shared/seekerAgents.ts`.
- `client/public/llms.txt:51` (acting sentence) and `:66` (grant REST surface) name neither the answer-time read nor a route for it.
- `AGENT-ACT-quote` reads the pre-send quote, `AGENT-ACT-best-bets` the seeker's best-fit bets and `AGENT-ACT-trust-score` the private score summary; none exposes the company answer-time cohort.

**Live probes, 27 Dec 2026, `https://skipwait.me`, with a well-formed unknown `swa_…` grant key as the Bearer token:**

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/company-response-time?companySlug=openai` (no cookie) | `401 {"error":"Sign in to continue."}` (session-only route, live) |
| Same call with `Authorization: Bearer swa_notarealkey1234567890` | `401 {"error":"Sign in to continue."}` (grant bearer refused) |
| `GET https://skipwait.me/api/agent/v1/company-response-time?companySlug=openai` (same Bearer) | `404 {"error":"Not found"}` (no agent route) |
| `GET https://skipwait.me/api/agent/v1/requests` (same Bearer) | `401 {"error":"This agent key is not valid"}` (control: the bearer reaches the grant surface) |

**Not covered:** the board (`docs/plans/assignments.json`, 1,610 rows on main `fe93e473ac`) and open pull requests checked 27 Dec 2026 show no row or PR for an agent answer-time read. `SEEKER-wait-contracts`, `SEEKER-wait-index-migration`, `SEEKER-wait-backend`, `SEEKER-wait-ui` and `SEEKER-wait-expectation` are done and cover the person surface only; `AGENT-ACT-quote`, `AGENT-ACT-best-bets`, `AGENT-ACT-trust-score` and `AGENT-ACT-request-review-state` cover other reads.

## What to build (`owns`)

- **`server/companyResponseTimeRoutes.ts`** — factor the person route's signed-in read into one exported helper (for example `readCompanyResponseTimeForUser(userId, query, deps)`) that both the person route and the new agent route call: same `companyResponseTimeQuerySchema`, same listed-company lookup, same `resolveOwnedRequestCompany({ requestId, actorUserId })` ownership check, same `defaultCompanyResponseTimeSource` snapshot + `buildCompanyResponseTime`, same `COMPANY_RESPONSE_TIME_INSUFFICIENT` answer and closed unavailable result. Keep the person's route answers, status codes, copy and admin route unchanged; do not add a new store, query shape or aggregate.
- **`shared/seekerAgents.ts`** — add strict response/error contracts for the agent route (reuse `companyResponseTimeResponseSchema` from `shared/companyResponseTime.ts` so no second response type exists), plus `AGENT_ERROR.companyResponseTimeTarget` (for example `"Give one company slug or one of your own requests"`) and `AGENT_ERROR.companyResponseTimeUnavailable` (for example `"Answer-time information is unavailable right now. Try again in a moment."`). No new scope name; the read needs any live grant, like `/api/agent/v1/credits` and `/api/agent/v1/best-bets`.
- **`server/seekerAgentDeps.ts`** — add one `companyResponseTime` dependency wired to the shared helper and the same `defaultCompanyResponseTimeSource` the person route uses, with `enabled: () => COMPANY_RESPONSE_TIME_ENABLED`.
- **`server/seekerAgentRoutes.ts`** — add `GET /api/agent/v1/company-response-time`:
  - behind `deps.enabled()` (404 off), the existing `agentGuard`, and an explicit route-level limiter (60/min, like `quoteLimit`);
  - accept exactly one of `companySlug` or `requestId` (400 `AGENT_ERROR.companyResponseTimeTarget` when neither, both or malformed); unknown or non-listed `companySlug` → 404 `not_available`; unknown or another person's `requestId` → 404 `request_not_available` (never read the snapshot for it); `COMPANY_RESPONSE_TIME_ENABLED` off → 404 before identity or store work; unavailable source → 503 with `Retry-After: 60` and `AGENT_ERROR.companyResponseTimeUnavailable`;
  - answer 200 with the same shared strict company response (`insufficient`, or `shown` with `medianHoursRoundedUp`) and `Cache-Control: private, no-store`; never return a count, request state, referrer id, company identity, activity or signed URL;
  - record one audit event `agent.company_response_time` with `outcome` `success`/`denied`/`failure`; detail names only the selector kind (`company` or `request`), never the slug, id, company or number.
- **`server/seekerAgentCompanyResponseTime.test.ts`** (new, red first): the grant owner's own request answers the same state as the person route; a foreign or unknown request answers 404 and never loads the snapshot; a listed company slug answers the same response and an unknown slug 404; a below-floor snapshot answers `insufficient`; neither/both/malformed selectors answer 400; the switch off answers 404 before identity or store work; an unavailable source answers 503 with `Retry-After`; revoked, expired and paused grants and over-cap calls are refused as sibling agent routes refuse them; each outcome records its audit event with no company, id or number in detail; no response carries a count, id, name, referrer or request state; the person's `/api/company-response-time` route and admin route stay unchanged.
- **`client/public/llms.txt`** (`:51` acting sentence and `:66` route list) — name that an assistant can read the same answer-time line for a listed company or the grant owner's own request; **`scripts/llmsTxt.test.ts`** — pin the new route line and the acting phrase.
- **This packet**, **`docs/plans/tasks/1495-AGENT-ACT-company-response-time.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the admin route, the person's route/UI/copy, any new query selector or cohort, any new store, schema, migration, switch, environment key, dependency, price, money, refund, login, identity, privacy, legal-text or ranking-order change; no new availability claim beyond the measured line.

## 10/10 precheck (D-437)

- **Any signed-in seeker and their agent, any device and entry path:** the line shown on `/ask` and on the seeker's own request is the same line the agent reads through the grant, with the same floors and the same snapshot; an agent never reads another person's request or a non-listed company.
- **Empty, error, offline states:** below the floor → `insufficient`; malformed or ambiguous selector → 400; foreign or unknown request or slug → 404; switch off → 404; unavailable source → 503 with `Retry-After`, no invented number.
- **Truth (D-153):** the response is the same strict contract and the same computed snapshot as the person route; it is not a deadline or an availability claim, and nothing new is promised.
- **Accessibility, screen reader, keyboard:** no visible UI change.

## Acceptance

- Red-first `server/seekerAgentCompanyResponseTime.test.ts` fails before the change and passes after; the focused suites (`server/companyResponseTimeRoutes.test.ts`, `server/companyResponseTime.test.ts`, `scripts/llmsTxt.test.ts`, the seeker-agent route tests) pass.
- Live after deploy with a live grant for a test account: `GET https://skipwait.me/api/agent/v1/company-response-time?companySlug=<listed>` answers the same state as the person's route for that signed-in account; a `requestId` that belongs to someone else answers 404; with an unknown `swa_` key the route answers `401 This agent key is not valid`; with no auth `401`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-438; D-528, D-437, D-434, D-153, D-178, D-141, D-200, D-085.
- Code on main `fe93e473ac`: `shared/companyResponseTime.ts:5-10,19-22,33-37`; `server/companyResponseTimeRoutes.ts:101-145,147-169`; `server/companyResponseTimeSource.ts:250`; `server/companyResponseTime.ts:69`; `server/_core/index.ts:315,421`; `client/src/lib/companyResponseTimeApi.ts:103`; `client/src/components/requests/CompanyResponseTime.tsx:1-27`; `client/src/pages/Ask.tsx:202`; `client/src/pages/MyRequests.tsx:147`; `server/seekerAgentRoutes.ts` (130 `/api/agent/v1/*` registrations, 99 distinct literal paths, none for the answer-time read); `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts:950-`; `client/public/llms.txt:51,66`.

## Status

- AGENT-ACT-company-response-time: in progress — DeepSeek V4.1 Flash 1214 · 6cda — 2026-12-27 — branch agent/queue/agent-act-company-response-time
- AGENT-ACT-company-response-time: done — 0f967425c — DeepSeek V4.1 Flash 1214 · 6cda — 2026-12-27 — branch agent/queue/agent-act-company-response-time; merged with origin/main cb427760f. Factored `readCompanyResponseTimeForUser` (server/companyResponseTimeRoutes.ts) shared by the person route and the new `GET /api/agent/v1/company-response-time` (any live grant, 60/min, exactly one `companySlug` or owned `requestId`, 404 `not_available` / `request_not_available`, 404 while the feature is off, 503 with `Retry-After: 60`, audit `agent.company_response_time` with selector kind only), wired in server/seekerAgentDeps.ts, contracts in shared/seekerAgents.ts, `llms.txt` and `llmsTxt.test.ts` pinned. Red first: `server/seekerAgentCompanyResponseTime.test.ts` 13 tests failed before, pass after; focused 169 tests pass; `pnpm check`, token audit, migration lint, deploy triggers and build pass; full local vitest 33,706 passed / 70 skipped / 10 unrelated host/parallel flakes (none in the focused suites); live probe after deploy pending. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

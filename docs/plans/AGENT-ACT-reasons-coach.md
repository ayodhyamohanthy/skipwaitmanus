# AGENT-ACT-reasons-coach: an agent acting for a seeker cannot use the reasons coach (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-reasons-coach` / Tier 2 |
| Lane / branch | `agent-act-reasons-coach` / `agent/queue/agent-act-reasons-coach` |
| Packet | `docs/plans/AGENT-ACT-reasons-coach.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `963b654d7`, live web/API `dc9e755f8`, D-1218 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The ask composer has a live **Sharpen this** button for a signed-in seeker
(`client/src/pages/explore/ReasonsCoach.tsx:75-77`): it calls `POST /api/ask/reasons-coach` with
the person's three reasons (and optional role title and company name) and a UUID-v4
`Idempotency-Key`, and the server runs the durable free-only reasons-coach budget stop (D-426)
and returns up to three questions that sharpen the person's own words without adding a fact. The
route checks the browser session only, and the grant API has no reasons-coach route, so an
assistant acting for the person cannot use the coach; the person must open the composer and tap
the button.

Live evidence, 24 Dec 2026 (main `963b654d7`, live web/API `dc9e755f8`), sending a well-formed
but unknown `swa_…` grant key (64 hex) as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/credits/ledger` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/ask/reasons-coach` (same Bearer, valid three-reason body, `Idempotency-Key: 11111111-1111-4111-8111-111111111111`) | `401 {"error":"Sign in to use coaching."}` (the route ignores the grant bearer and is session-only) |
| `POST https://skipwait.me/api/agent/v1/reasons-coach` (same Bearer, same body) | `404 {"error":"Not found"}` (no agent reasons-coach route) |

Code facts on `963b654d7`:

- `server/reasonsCoachRoutes.ts:17-69` mounts `POST /api/ask/reasons-coach`: `:19-22`
  `deps.service.enabled()` false → `404 {"error":"Not found"}`; `:35-36` `deps.resolveIdentity(req)`
  only → `401 {"error":"Sign in to use coaching."}`; `:40-41` body parsed with
  `reasonsCoachInputSchema` → 400 `"Send three reasons of up to 140 characters each, with only an
  optional role and company."`; `:42-48` `Idempotency-Key` parsed with
  `reasonsCoachRequestKeySchema` (missing → legacy help-only `{ questions: [] }`; invalid → 400
  `"Send a valid Idempotency-Key header."`); `:49-50` `deps.service.ready()` false → 503
  `"Coaching is unavailable right now. Your reasons have not changed."`; `:51-59`
  `deps.service.admit({ accountId, key, input })` → replay `{ questions: [] }`, key_conflict 409
  `"This request conflicts with an earlier coaching attempt."`, exhausted 429 with `Retry-After`
  and `REASONS_COACH_LIMIT_MESSAGE`, unavailable 503; `:60-64` `deps.service.call({ capability,
  accountId, input })` → 503 unless completed/succeeded; `:65` success `200 { questions }`
  no-store with `reasonsCoachResponseSchema`.
- `shared/reasonsCoach.ts:14-15` `REASONS_COACH_USER_DAILY = 5` and
  `REASONS_COACH_GLOBAL_DAILY = 200`; `:21-25` strict `reasonsCoachInputSchema` (`reasons` tuple
  of three strings ≤ 140, optional `roleTitle` ≤ 120, optional `companyName` ≤ 200); `:28-30`
  strict `reasonsCoachResponseSchema` (`questions` array of ≤ 3 strings 1..160 ending `?`);
  `:35-37` `reasonsCoachRequestKeySchema` (missing → legacy, invalid → fail).
- `server/reasonsCoachProvider.ts:159` `createReasonsCoachService`: the durable free-only budget
  stop (D-426) with HMAC'd replay keys, one-shot store-minted capability, `filterCoachQuestions`
  output guard and never the resume; `server/_core/index.ts:278-281` registers the person route
  with `createReasonsCoachService({ database: async () => (await db.getDb()) as unknown as
  CoachDatabase | null })`.
- `wrangler.jsonc:117` `"REASONS_COACH_ENABLED": "true"` (the live route answers 401, not 404);
  `client/src/pages/explore/ReasonsCoach.tsx:75-77` renders the "Sharpen this" button for every
  signed-in seeker.
- The grant surface (`server/seekerAgentRoutes.ts`, 122 `/api/agent/v1/*` routes) has
  `POST /api/agent/v1/drafts` (`:3126`, `draft` scope, `agentDraftInputSchema` at
  `shared/seekerAgents.ts:95-100` requires `companySlug`, `targetRoleUrl`, `note?`) and
  `POST /api/agent/v1/smart-pitch` (`:3169`, `draft` scope, `smartPitchLimit` at `:1137`) but no
  reasons-coach route.
- `server/seekerAgentDeps.ts:268` `createSeekerAgentSourceDeps` has no reasons-coach dep;
  `shared/seekerAgents.ts:996-999` `AGENT_ERROR` has `smartPitchScope` and `smartPitchUnavailable`
  and no reasons-coach sentence; `client/public/llms.txt:51,66` describe acting and the grant
  REST surface without the reasons coach; `docs/AGENT_READY.md:17` states the parity rule.
- No open row or pull request covers it (board and open PRs checked 24 Dec 2026): open PR #5406
  registers four bug rows (#5381, #5350, #5358, #5355), open PR #4568 registers employer tools,
  open PR #4319 registers resume autofill; none covers the reasons coach.

What a person hits: the person tells their assistant "ask me questions that sharpen my three
reasons for this job". The assistant can write a draft note (`POST /api/agent/v1/drafts`) and
generate the resume-based starting draft (`POST /api/agent/v1/smart-pitch`), but it cannot use
the reasons coach the ask composer offers; the person must open the composer and tap "Sharpen
this".

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `reasonsCoachScope: "This agent cannot use the reasons
  coach"` and `reasonsCoachUnavailable: "Coaching is unavailable right now. Your reasons have not
  changed."` to `AGENT_ERROR` beside the smart-pitch sentences. No new scope: the route uses the
  existing `draft` scope and the person's own `reasonsCoachInputSchema`,
  `reasonsCoachResponseSchema` and `reasonsCoachRequestKeySchema` from `shared/reasonsCoach.ts`.
- **`server/seekerAgentRoutes.ts`**: add an optional `reasonsCoach` dep to
  `SeekerAgentRouteDeps`:
  `reasonsCoach?: { ready(): boolean; admit(attempt: { accountId: number; key: string; input:
  ReasonsCoachInput }): Promise<ReasonsCoachBudgetAdmission>; call(request: { capability:
  ReasonsCoachCapability; accountId: number; input: ReasonsCoachInput }):
  Promise<ReasonsCoachCallResult> }` — the same `ReasonsCoachService` the person's route uses,
  bound to the grant owner's account id. Then add `POST /api/agent/v1/reasons-coach` on the
  existing grant surface, behind `deps.enabled()` (404 `{ error: "Not found" }` when off),
  `agentGuard(req, res, "agent.reasons_coach")` and a route-level limiter (the same 30/min
  `paymentLimit` handler as `smartPitchLimit`):
  - Needs the existing `draft` scope (`grant.canDraft`); without it answer
    `403 { error: AGENT_ERROR.reasonsCoachScope }` and never touch the service.
  - Parse the body with `reasonsCoachInputSchema`; invalid input answers 400 with the person's
    own sentence `"Send three reasons of up to 140 characters each, with only an optional role
    and company."`; a body over 4096 bytes answers 413 `"Request body is too large"` (the same
    limit the person's route enforces).
  - Parse the `Idempotency-Key` header with `reasonsCoachRequestKeySchema`: missing → legacy
    help-only `200 { questions: [] }` with no admission, storage or provider call; invalid → 400
    `"Send a valid Idempotency-Key header."`.
  - Call `deps.reasonsCoach.admit({ accountId: grant.userId, key, input })` then
    `deps.reasonsCoach.call({ capability, accountId: grant.userId, input })`; map the states
    exactly as the person's route does: `replay` → `200 { questions: [] }`; `key_conflict` →
    `409 { error: "This request conflicts with an earlier coaching attempt." }`; `exhausted` →
    `429` with `Retry-After` and `REASONS_COACH_LIMIT_MESSAGE`; `unavailable`, a missing dep or a
    failed call → `503 { error: AGENT_ERROR.reasonsCoachUnavailable }`; success → `200` no-store
    `reasonsCoachResponseSchema.parse({ questions })`.
  - Record one audit event per call (`agent.reasons_coach`) with outcome `success` / `denied` /
    `failure`; the detail names no reason text, role title, company name, question, receipt or
    key.
- **`server/seekerAgentDeps.ts`**: wire the `reasonsCoach` dep in
  `createSeekerAgentSourceDeps()` (add `"reasonsCoach"` to its return `Pick`): use the same
  `createReasonsCoachService({ database: async () => (await getDb()) as unknown as CoachDatabase
  | null })` instance the person's route uses (`server/_core/index.ts:278-281`), exposing
  `ready()`, `admit(attempt)` and `call(request)` with the grant owner's account id. No new
  environment key, provider or budget: the same durable free-only stop, caps, HMAC'd replay key,
  one-shot capability and output guard apply.
- **`server/seekerAgentReasonsCoach.test.ts`**: red-first route tests — the agent switch off
  answers 404 before identity or service work; a missing/revoked/expired/paused grant and a call
  over the per-grant cap are refused as the existing routes refuse them; a grant without `draft`
  answers 403 and never calls the service; invalid bodies answer 400; a body over 4096 bytes
  answers 413; a missing `Idempotency-Key` answers `200 { questions: [] }` and never calls
  `admit`; an invalid key answers 400; `replay` answers `200 { questions: [] }`; `key_conflict`
  answers 409; `exhausted` answers 429 with `Retry-After`; `unavailable`, a missing dep and a
  failed call answer 503; success answers `200 { questions }`; the service is called with the
  grant owner's account id and the parsed input; the audit detail carries no reasons, role title,
  company name, question, receipt or key; the rate limit answers 429 with `Retry-After`.
- **`client/public/llms.txt`**: list `POST /api/agent/v1/reasons-coach` on the grant REST surface
  (`:66`), describing the `draft` scope, the strict body (`reasons`, optional `roleTitle` and
  `companyName`), the `Idempotency-Key`, the same durable free-only budget, caps and output guard
  as the person's own "Sharpen this", and no charge or credit movement; and make line 51 (`:51`)
  truthful: an assistant also sharpens that person's own three reasons through the grant surface.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`** and
  **`docs/plans/tasks/1449-AGENT-ACT-reasons-coach.json`**: row state only.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema,
migration, dependency, price, money, refund, login, identity rule, privacy rule or legal-text
change; the person's own `/api/ask/reasons-coach` route, `createReasonsCoachService`,
`filterCoachQuestions`, the durable budget store and caps, the AI provider and prompt, and the
ask composer UI stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in seeker who uses a connected assistant**, keyboard and screen-reader users
  included: the assistant can ask the same questions the ask composer's "Sharpen this" offers,
  from the person's own three reasons, and gets the same plain errors.
- **Truth:** the questions are the same `ReasonsCoachService` answer (or the same help-only
  `{ questions: [] }` and limit message) the person sees; the agent is told plainly whether its
  grant lacks the `draft` scope, whether the daily cap is reached and whether the route is
  unavailable.
- **Money and consent:** the coach is free and changes no price; the route needs the existing
  `draft` scope (no new scope) and acts only on the grant owner's own reasons; the call counts
  against the same per-user daily 5 and global daily 200 durable budget stop as the person's own
  button; the person can revoke or pause the grant at `/agents`.
- **Failures stay honest:** missing scope, invalid body, oversized body, invalid key, key
  conflict, daily cap reached, unavailable service and a revoked/expired/paused grant each answer
  a typed error with the next step; a missing key stays help-only and never spends budget.
- **Privacy:** only the grant owner's own reasons are sent; the reasons, role title, company
  name, questions, receipt and key never enter the audit log; the agent never receives a stored
  question list (the service stores none).

## Acceptance

- Red-first `server/seekerAgentReasonsCoach.test.ts` fails before the route and dep and passes
  after; the affected suites (`seekerAgentReasonsCoach`, `seekerAgentSmartPitch`,
  `seekerAgentDrafts`, `seekerAgents`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/reasons-coach` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the route; a signed-in sandbox
  grant journey (with the D-393 sandbox accounts, no real user contact) sharpens one set of
  reasons and shows the audit event with no reason text, role title, company name, question,
  receipt or key (`e2e` or route test on the real server/MySQL path, D-547).
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 24 Dec 2026 (main `963b654d7`, live web/API `dc9e755f8`): `GET
  https://skipwait.me/api/agent/v1/credits/ledger` with a well-formed `swa_` bearer (401 `This
  agent key is not valid`); `POST https://skipwait.me/api/ask/reasons-coach` with the same bearer,
  a valid three-reason body and `Idempotency-Key: 11111111-1111-4111-8111-111111111111` (401
  `Sign in to use coaching.`); `POST https://skipwait.me/api/agent/v1/reasons-coach` with the
  same bearer and body (404 `Not found`).
- `server/reasonsCoachRoutes.ts:17-69`; `shared/reasonsCoach.ts:14-15,21-25,28-30,35-37`;
  `server/reasonsCoachProvider.ts:159`; `server/_core/index.ts:278-281`; `wrangler.jsonc:117`;
  `client/src/pages/explore/ReasonsCoach.tsx:75-77`; `server/seekerAgentRoutes.ts:1137,3126,3169`;
  `server/seekerAgentDeps.ts:268`; `shared/seekerAgents.ts:95-100,996-999`;
  `client/public/llms.txt:51,66`; `docs/AGENT_READY.md:17`.
- D-443 (2), D-444, D-178, D-141, D-153, D-437, D-434, D-426, D-200, D-085.

## Status

- AGENT-ACT-reasons-coach: in review — Claude Code · db76 — 2026-12-24 — branch agent/queue/agent-act-reasons-coach (takeover after deepseek · 7ba3, who pushed only the claim).
  - **Built.** `POST /api/agent/v1/reasons-coach` on the grant surface:
    - the `draft` scope, the person's own input and key schemas, the 4096-byte limit, help-only without a key;
    - the person's own reasons-coach service bound to the grant owner's account id (`admit` already refuses while `REASONS_COACH_ENABLED` is off);
    - the 30/min limiter beside the per-grant cap, and one audit event per call with a closed detail.
    - `server/seekerAgentDeps.ts` builds the service once. Admit and call stay on that instance, which mints and redeems its own one-shot capability. The budget, caps and replay keys live in the database, so it spends the same budget as **Sharpen this**.
    - `AGENT_ERROR.reasonsCoachScope` and `reasonsCoachUnavailable` were added.
    - `llms.txt` lists the route and the acting sentence. The sentence avoids "answers 409", which the no-price guard reads as a rupee amount.
  - **Red first.** `server/seekerAgentReasonsCoach.test.ts`: 15 failed before the route (no route answered), and 15 pass after. The new `llmsTxt.test.ts` pin failed first, then passed.
  - **Suites.** All 46 `server/seekerAgent*` files pass (862 tests). `reasonsCoach*`, `llmsTxt`, `publicMcp` and `prerenderOutput` also pass. `pnpm check` and `pnpm build` pass on the branch merged with main `1a6dbb27d`.
  - **Real-server proof (local).** The built `dist/index.js` ran on the local e2e MySQL with `SKIPPIE_AGENT_ENABLED=true` and placeholder test billing.
    - An unknown `swa_` key gets 401 `This agent key is not valid`, the same as `/smart-pitch`; an unknown route gets 404.
    - The seeded QA seeker created a draft-scope grant through `POST /api/seeker/agents` (201). With that grant:
      - a keyed call gets 503 `Coaching is unavailable right now. Your reasons have not changed.`, because the coach is not funded locally;
      - no key gets 200 `{ questions: [] }`;
      - two reasons get 400 with the person's own sentence;
      - a non-UUID key gets 400.
    - A lookup-only grant gets 403 `This agent cannot use the reasons coach`.
    - `seekerAgentEvents` holds exactly one `agent.reasons_coach` row per call: `failure coach not ready`, `success help only`, `denied invalid input`, `denied invalid key`, `denied <scope sentence>`. 0 rows contain the reasons, role, company or either key.
  - **Open after landing.**
    - Live `POST https://skipwait.me/api/agent/v1/reasons-coach` with an unknown key must answer 401 instead of 404, and `/llms.txt` must name the route.
    - A signed-in sandbox grant journey on production must return questions from the funded coach and show the closed audit row.

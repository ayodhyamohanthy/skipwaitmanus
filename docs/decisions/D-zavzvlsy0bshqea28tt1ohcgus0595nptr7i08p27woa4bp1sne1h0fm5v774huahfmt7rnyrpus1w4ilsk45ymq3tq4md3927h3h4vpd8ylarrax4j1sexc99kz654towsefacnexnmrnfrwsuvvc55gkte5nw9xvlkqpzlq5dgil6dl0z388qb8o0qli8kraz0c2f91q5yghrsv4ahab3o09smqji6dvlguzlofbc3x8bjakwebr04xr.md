---
id: D-999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999
date: 2027-01-02
status: active
affects: AGENT-CODE
---
**CEO review (D-085, D-515 stand-in — agent readiness, D-443 Act half): every `/api/agent/v1/*` error answer carries a prose `error` sentence only, with no machine-readable `code`, while D-443 requires "errors and limits are machine-readable: a code and a plain message, with `Retry-After` on 429"; register AGENT-CODE to add a stable code beside every agent error sentence**

CEO review under D-085 and D-515 (stand-in — agent readiness focus), with D-443, D-153, D-437, D-434 and D-200. Registers [AGENT-CODE](../plans/AGENT-CODE.md) only; no runtime change.

## (1) Evidence, 2 Jan 2027 (origin/main `ddfb69071d`; live API `9e48ba8ca3`, live web `9b6772e018`; code, contracts, tests and live probes read)

- **The bar.** `docs/AGENT_READY.md:20`: "**Pass:** errors and limits are machine-readable: a code and a plain message, with `Retry-After` on 429."
- **What the live agent API answers (probes at 2027-01-02T04:10Z against `https://skipwait.me`):**
  - `GET /api/agent/v1/me` (no key) answers `401 {"error":"This agent key is not valid"}` — no `code` field.
  - `GET /api/agent/v1/me` with a well-formed unknown `swa_` key answers the same `401 {"error":"This agent key is not valid"}` — a client cannot tell a missing key from an invalid key except by prose.
  - `GET /api/agent/v1/events` (no key) and `POST /api/agent/v1/requests/1/withdraw` (no key) answer the same body.
  - The 429 limiter body carries no code either: `server/seekerAgentRoutes.ts:2266` `paymentLimit` answers `noStore(res).status(429).json({ error: AGENT_ERROR.rateLimited })`. express-rate-limit still sets `Retry-After` on the 429 because every limiter passes `standardHeaders: "draft-7"` (verified in `node_modules/express-rate-limit/dist/index.cjs`: `setRetryAfterHeader` runs before the custom handler); the missing piece is the `code`.
- **The code surface is mostly code-less.** `server/seekerAgentRoutes.ts` has **254** `/api/agent/v1/*` routes and **1,239** `json({ error: ... })` response sites; only **28** JSON error responses carry a `code`. `AGENT_ERROR` (`shared/seekerAgents.ts:1859`) holds **285** distinct prose keys used at **551** `error: AGENT_ERROR.*` sites, with no code beside them. `agentGuard` (`server/seekerAgentRoutes.ts:2292-2301`) answers every authentication refusal at `:2296` with `noStore(res).status(auth.status).json({ error: auth.error });`, and `server/agentGrantAuth.ts:83-85` returns `revoked` (401), `expired` (401), `paused` (403) and `badKey`/`scope` as `AGENT_ERROR` sentences, none with a code.
- **The `{ code, error }` shape already exists on a few newer routes.** `server/seekerAgentRoutes.ts:2357` and `:8426` answer `{ error: error.message, code: error.code }`; `:2712`/`:2735` (referrer handoff) answer `{ code: "unavailable", error: ... }` and `{ code: error.code, error: ... }`; `:3732-3739`, `:3787`, `:3834`, `:3845` (open-referral interests) answer `{ code, error }`; `:3900` defines `OPEN_REFERRALS_INVALID` as `{ code: "invalid_request", error: ... }`; `:11780` (ATS submit) answers `{ error, code }`. `client/public/llms.txt` documents the handoff's `{ code, error }` body. The envelope is the house shape; it is simply absent from the entrance's other 1,200+ error sites.
- **Not covered** (origin/main `ddfb69071d`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): no row, decision or open PR names agent error codes. `AGENT-route-error-detail` (done) added `captureServerError` for 5xx logs; `AGENT-LLMS-TRUTH` (open PR #8085) corrects the person-only sentence in the briefs; `AGENT-ACT-*` rows add missing routes; `AGENT-READ-*` rows cover the Read half; no row gives agent error bodies a machine-readable code.

## (2) Ruling

**(a) Register Tier 2 row `AGENT-CODE`** (row file `docs/plans/rows/` entry with the 239-nine number, lane `agent-code`, branch `agent/queue/agent-code`, packet `docs/plans/AGENT-CODE.md`, `status: "todo"`, `syncedTo: "D-999…9"` (this decision), tier 2, ROADMAP, `dependsOn: []`, owns `server/seekerAgentRoutes.ts`, `shared/seekerAgents.ts`, `server/agentGrantAuth.ts`, `server/seekerAgentErrorCodes.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, the packet and its row file).

- The row adds a stable machine-readable `code` beside the existing `error` sentence on **every** `/api/agent/v1/*` error response: one shared `AGENT_ERROR_CODE` map (every `AGENT_ERROR` key to a short lower-snake code) and an `agentErrorBody(code, error)` helper in `shared/seekerAgents.ts`, `code` on `agentGuard` (`:2296`), the 429 limiter body (`paymentLimit`, `:2266`), the disabled-entrance 404 and each route's `{ error: ... }` refusal, keeping every status code, sentence, header and limit unchanged. Existing ad-hoc codes (pre-accept question, referrer handoff, open referrals, appeals, ATS submit, `AgentSendRefusal`, `AgentPaymentError`, checkout) are folded into the same vocabulary without renaming a code a caller may already read.
- A red-first `server/seekerAgentErrorCodes.test.ts` pins missing vs unknown key as distinct codes with the existing 401 sentence, revoked/expired/paused/scope, the 429 `{ code: "rate_limited", ... }` with `Retry-After`, the disabled 404, a representative set of route errors keeping their sentence and status with a code, and a source/contract check that no `/api/agent/v1/*` error response in `server/seekerAgentRoutes.ts` is a bare `json({ error: ... })` without a `code` and that the map covers every `AGENT_ERROR` key.
- `client/public/llms.txt` and `llms-full.txt` document the `{ code, error }` envelope, the stable code list and `Retry-After` on 429; `scripts/llmsTxt.test.ts` pins it.
- Acceptance: focused tests and `pnpm check` pass; required CI on the exact head is green (D-082); live readback after release shows `{ code, error }` on the 401 and 429 bodies and the briefs list the codes.

**(b) No runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.** No product behaviour changes; registration is not a release or a change in authority.

## (3) Rating and the case against

Rated 6/10: D-443 states the machine-readable-code pass as a requirement, and the live agent entrance answers 254 routes whose errors are 1,239 prose-only sites with only 28 carrying a code; a new caller cannot tell a retryable 429 from a bad key or a scope refusal without matching English prose, and a missing key answers the same sentence as an invalid one. **Strongest counterargument:** agents already read the prose, and sweeping 1,239 sites is a large mechanical diff with little person-visible change. **Answer:** one shared code table and one helper at the guard/limiter plus the route error sites make the change mechanical, and a contract test keeps it true; a stable `code` is exactly what D-443's Act pass asks for so an automated caller can retry or stop without parsing sentences. Rated 6, not higher: it improves the agent contract, not a person-visible screen.

## Unchanged

No product behaviour, code, switch, environment key, price, money, login rule, identity, privacy, legal text, schema, migration, dependency or ranking-order change.

Affects tasks: AGENT-CODE

## Read receipt

- Current main at registration: `ddfb69071d` (2 Jan 2027); live API `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a`, live web `9b6772e01876c95b4d0956d4451a5ba2d9d56756`, read 2027-01-02T04:10Z.
- Read `AGENTS.md`, `docs/BRIEF.md`, `docs/AGENT_READY.md`, newest decisions in `docs/decisions/`, `server/seekerAgentRoutes.ts` (route and error counts, `agentGuard`, `paymentLimit`, code-bearing routes), `server/agentGrantAuth.ts:83-85`, `shared/seekerAgents.ts` `AGENT_ERROR`, `client/public/llms.txt`, live probes, rows, decisions and every open pull request's file list.
- Previous outcome (repo-only, this session): AUDIT-chat-money-guard verification re-sync — draft PR #8129, reported `review`; row stays `todo` on its `QA-live-chat-money-guard` dependency.
- Goal contribution: an assistant acting for a person can branch on a stable code instead of English prose; no user-facing change.
- Conflicts or missing evidence: none; the proposed codes are not yet live until the row builds and releases.

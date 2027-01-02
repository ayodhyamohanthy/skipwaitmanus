# AGENT-CODE: every agent API error must carry a stable machine-readable code beside its sentence

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** Decision: `docs/decisions/` entry `D-999…9` (387 nines; base36 file name).

**Human:** A person's assistant calls the SkipWait agent API and gets a refusal. Today every refusal is an English sentence in `error` and nothing else: `{"error":"This agent key is not valid"}`, `{"error":"This agent is calling too quickly. Wait before trying again."}`, `{"error":"This agent does not have that permission"}`. A caller cannot tell a retryable limit from a dead key or a missing scope without matching prose, and two different conditions (missing key and invalid key) answer the same sentence. D-443's Act pass says errors and limits are machine-readable: a code and a plain message, with `Retry-After` on 429.

## Evidence (2 Jan 2027; origin/main `ddfb69071d`; live API `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a`, live web `9b6772e01876c95b4d0956d4451a5ba2d9d56756`; code, contracts, tests and live probes read)

- **D-443 (2) pass, `docs/AGENT_READY.md:20`:** "**Pass:** errors and limits are machine-readable: a code and a plain message, with `Retry-After` on 429."
- **What the live agent API answers (probes 2027-01-02T04:10Z against `https://skipwait.me`):**

| Call | Answer |
|---|---|
| `GET /api/agent/v1/me` (no key) | `401 {"error":"This agent key is not valid"}` — no `code` field |
| `GET /api/agent/v1/me` (`Authorization: Bearer swa_` + 64 hex, unknown) | `401 {"error":"This agent key is not valid"}` — identical to the missing-key body |
| `GET /api/agent/v1/events` (no key) | `401 {"error":"This agent key is not valid"}` |
| `POST /api/agent/v1/requests/1/withdraw` (no key) | `401 {"error":"This agent key is not valid"}` |

- **The guard answers sentence only.** `server/seekerAgentRoutes.ts:2292-2301` `agentGuard` → `:2296` `noStore(res).status(auth.status).json({ error: auth.error });`; the auth decisions in `server/agentGrantAuth.ts:83-85` return `revoked` (401), `expired` (401), `paused` (403) and `badKey`/`scope` as `AGENT_ERROR` sentences (`shared/seekerAgents.ts:1859`), none with a code.
- **The limit body answers sentence only.** `server/seekerAgentRoutes.ts:2266` `paymentLimit` = `noStore(res).status(429).json({ error: AGENT_ERROR.rateLimited })`, used as the `handler` of every route limiter (`:2269-2284` and the rest). express-rate-limit still sets `Retry-After` on the 429 because `standardHeaders: "draft-7"` is passed (verified in `node_modules/express-rate-limit/dist/index.cjs`: `setRetryAfterHeader` runs before the custom handler); the missing piece is the `code`.
- **The code surface is mostly code-less.** On `server/seekerAgentRoutes.ts`: **254** `/api/agent/v1/*` routes; **1,239** `json({ error: ... })` response sites; **28** JSON error responses that carry a `code`. `AGENT_ERROR` (`shared/seekerAgents.ts:1859`) holds **285** distinct prose keys used at **551** `error: AGENT_ERROR.*` sites, with no code beside them.
- **A few newer routes already carry a code, so the shape exists.** `server/seekerAgentRoutes.ts:2357` and `:8426` (pre-accept question and another typed refusal) answer `{ error: error.message, code: error.code }`; `:2712`/`:2735` (referrer handoff) answer `{ code: "unavailable", error: ... }` / `{ code: error.code, error: ... }`; `:3732-3739`, `:3787`, `:3834`, `:3845` (open-referral interests) answer `{ code, error }`; `:3900` defines `OPEN_REFERRALS_INVALID` as `{ code: "invalid_request", error: ... }`; `:11780` (ATS submit) answers `{ error, code }`. `client/public/llms.txt` already documents the handoff's `{ code, error }` body. The envelope `{ code, error }` is therefore the house shape; it is simply not on the entrance's other 1,200+ error sites.
- **Not covered** (origin/main `ddfb69071d`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): no row, decision or open PR names agent error codes. `AGENT-route-error-detail` (done) added `captureServerError` for 5xx logs; `AGENT-LLMS-TRUTH` (open PR #8085) corrects the person-only sentence in the briefs; `AGENT-ACT-*` rows add routes; `AGENT-READ-*` rows cover the Read half; `AGENT-CODE` is the only row naming a code on agent error bodies.

## What to build (`owns`)

`server/seekerAgentRoutes.ts`, `shared/seekerAgents.ts`, `server/agentGrantAuth.ts`, `server/seekerAgentErrorCodes.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`shared/seekerAgents.ts`** — one shared stable-code vocabulary beside `AGENT_ERROR` (a `AGENT_ERROR_CODE` map from every `AGENT_ERROR` key to a short lower-snake `code`, e.g. `bad_key`, `revoked`, `expired`, `paused`, `scope`, `rate_limited`, `agent_request_limit`, …), and an `agentErrorBody(code, error)` helper that returns `{ code, error }`. One source of truth; no second prose table.
- **`server/seekerAgentRoutes.ts`** — put `code` on every agent error response while keeping every status code, sentence, header and limit unchanged: `agentGuard` (`:2296`), `paymentLimit` (`:2266`), the disabled-entrance 404, and each route's `{ error: ... }` refusal. Fold the existing ad-hoc codes (pre-accept question, referrer handoff, open referrals, appeals, ATS submit, `AgentSendRefusal`, `AgentPaymentError`, checkout) into the same vocabulary without renaming any existing code a caller may already read. No behaviour change: no route, scope, grant, payment, block, privacy or ranking rule moves.
- **`server/seekerAgentErrorCodes.test.ts`** — red-first pins: missing key and unknown key answer `{ code, error }` with distinct stable codes and their existing 401 sentences; revoked/expired/paused grants and a missing scope answer their existing status with the matching code; the 429 limiter body carries `{ code: "rate_limited", error: AGENT_ERROR.rateLimited }` and `Retry-After`; the disabled entrance answers 404 `{ code, error }`; a representative set of route errors keeps its sentence and status and gains its code; a source/contract check that no `/api/agent/v1/*` error response in `server/seekerAgentRoutes.ts` is a bare `json({ error: ... })` without a `code` (and the AGENT_ERROR map covers every key).
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — document the `{ code, error }` error envelope, the stable code list and that 429 carries `Retry-After`, beside the existing agent API section; pinned in **`scripts/llmsTxt.test.ts`**.
- **This packet** and its row file — row state only.

**Not in scope:** no change to the agent API's routes, scopes, grant model, payment paths, block rules, rate limits, status codes or error sentences; no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy-text, legal-text or ranking-order change; no person-facing screen.

## 10/10 precheck (D-437)

- **Any agent, any language:** a caller branches on `code`, not on an English sentence; the sentence stays for a person reading logs.
- **Any error path:** auth, scope, limit, disabled, not-found, conflict and per-route refusals all carry a stable code with the existing status and sentence; a retry decision (429 vs 401 vs 403/409) needs no prose parsing.
- **Truth (D-153):** the briefs document only codes the code emits; no invented error or limit.
- **No new cost or risk:** contract addition only; no route, provider, dependency, switch, money, privacy, login or ranking change.

## Acceptance

- Red-first: `server/seekerAgentErrorCodes.test.ts` fails on origin/main `ddfb69071d` (live `401 {"error":"This agent key is not valid"}` and `429 {"error": ...}` carry no `code`) and passes after; the `llmsTxt.test.ts` pin fails before the brief edit.
- Focused `server/seekerAgentErrorCodes.test.ts`, `server/seekerAgentRoutes*.test.ts`, `scripts/llmsTxt.test.ts` and `pnpm check` pass; required CI on the exact head is green (D-082).
- Live readback once released: `GET https://skipwait.me/api/agent/v1/me` (no key) answers 401 `{ code: "bad_key", error: "This agent key is not valid" }`; an unknown `swa_` key answers its own code; a 429 answers `{ code: "rate_limited", error: ... }` with `Retry-After`; `llms.txt` and `llms-full.txt` list the envelope and codes.
- No change to routes, scopes, grants, money paths, statuses, sentences, schema, migration, switch, environment key, dependency, price, login, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `ddfb69071d`: `server/seekerAgentRoutes.ts` (254 routes; 1,239 `json({ error: ... })` sites; 28 code-bearing error responses; `:2266` `paymentLimit`; `:2292-2301` `agentGuard`; `:2357`, `:2712`, `:2735`, `:3732-3739`, `:3900`, `:11780` code-bearing examples); `shared/seekerAgents.ts:1859` `AGENT_ERROR` (285 keys); `server/agentGrantAuth.ts:83-85`; `docs/AGENT_READY.md:20`; `client/public/llms.txt` handoff `{ code, error }` passage.
- Decisions: D-443, D-153, D-437, D-434, D-200, D-085, D-515.
- Rows: `AGENT-route-error-detail` (done), `AGENT-LLMS-TRUTH` (open PR #8085), `AGENT-ACT-*` and `AGENT-READ-*` rows (other surfaces).
- Live probes, 2 Jan 2027T04:10Z: `GET /api/agent/v1/me` (no key, unknown `swa_` key), `GET /api/agent/v1/events`, `POST /api/agent/v1/requests/1/withdraw`.

## Status

- AGENT-CODE: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 8fb8 — 2027-01-02 — branch agent/queue/agent-code. Shared `AGENT_ERROR_CODE` (296 keys), `AGENT_ROUTE_ERROR_CODES` (372) and `agentErrorBody`/`agentErrorCodeOf` added; every `/api/agent/v1/*` error answer now carries `code` with statuses, sentences, headers and limits unchanged (auth `bad_key`/`unknown_key`/`revoked`/`expired`/`paused`, `rate_limited` with `Retry-After` on 429, disabled 404, every route refusal, existing ad-hoc codes kept); red-first `server/seekerAgentErrorCodes.test.ts` failed 10/10 on origin/main `0a97a69747` and passes 10/10; existing agent assertions updated; `llms.txt`/`llms-full.txt` document the envelope, all 659 codes and `Retry-After` (`llmsTxt.test.ts` 157 pass); `pnpm check`, `pnpm build` and static audits pass; PR/CI pending.
- AGENT-CODE: in progress — DeepSeek 4.1 Flash · e79f — 2027-01-02 — takeover on branch agent/queue/agent-code after PR #8210 CI e2e shard 2/4 failed: `e2e/agent-ask-draft.e2e.ts:148,155` still expected the old `{ error }` body; pins updated to `{ code: "ask_draft_scope", error: ... }` and `{ code: "invalid_job_link_or_note", error: ... }` (routes already emit `agentErrorBody`), no route change.

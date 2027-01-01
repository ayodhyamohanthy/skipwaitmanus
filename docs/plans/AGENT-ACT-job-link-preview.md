# AGENT-ACT-job-link-preview: an agent acting for a signed-in person cannot preview a pasted job link (D-443)

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-110000000000.md) · `agent/queue/agent-act-job-link-preview` · no dependencies. Implementation needs a separate assignment.

**Human:** a job seeker pastes a job link on `/ask` or the landing page; `POST /api/job-link/preview` returns the company, role title, verified domain, employer confidence, catalog-listed flag, recovery action and optional employer suggestion so the request can be prefilled. An assistant acting for the person under their own live grant cannot preview the link: `/api/agent/v1/job-link/preview` answers `404`, `llms.txt` never names the public endpoint, and `robots.txt` disallows `/api/` except its allow list (D-443).

## Evidence (31 Dec 2026; origin/main `331dd07427`; live API `a44293fc13f0782c5011d675902028e377e1277a`; code read and live probes)

- **The person route.** `server/jobLinkPreviewRoutes.ts:132` registers `POST /api/job-link/preview` with an 8 KB body cap, a per-IP 12-per-minute window (`429` with `Retry-After`), URL validation (`400 "Paste a complete public HTTP(S) job link."`), an own-job-page catalog branch, permitted-board, Workday, SmartRecruiters and SuccessFactors catalog branches, forbidden-host rules, `previewJobLink` fallback, employer suggestion, `Cache-Control: public, max-age=120` (fresh) or `15`, and the browser visit funnel `recordPreviewVisit`. It is registered at `server/_core/index.ts:296` with the same `resolveEmployerDomainFromTargetUrl`, `createJobLinkCatalogLookup()` and `createJobLinkCatalogPreviewByUrlLookup()` the ask page uses.
- **The public endpoint is not documented for agents and is robots-disallowed.** `client/public/llms.txt` and `llms-full.txt` have zero `job-link` occurrences; `client/public/robots.txt` has `Disallow: /api/` and an allow list that omits `/api/job-link/preview`.
- **No agent route.** `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts` and `shared/seekerAgents.ts` have zero occurrences of `job-link`, `jobLinkPreview` or `job-link/preview`.
- **Live probes, 31 Dec 2026 ~09:40 UTC, `https://skipwait.me`:**

| Call | Answer |
|---|---|
| `POST /api/job-link/preview` `{"url":"https://boards.greenhouse.io/razorpay/jobs/123"}` (signed out, `Origin: https://skipwait.me`) | `200` `{"canonicalUrl":"https://boards.greenhouse.io/razorpay/jobs/123","status":"unreachable","employerConfidence":"unreachable","fetched":true,"reason":"We could not reach this job link.","recoveryAction":"Check the link and try again.","companySuggestion":{"name":"Razorpay","domain":"razorpay.com"}}` |
| `POST /api/agent/v1/job-link/preview` (well-formed unknown `swa_` grant bearer, same body) | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/me` (control) | `401 {"error":"This agent key is not valid"}`, `Cache-Control: private, no-store` |

- **Switches.** `wrangler.jsonc` sets `SKIPPIE_AGENT_ENABLED: "true"` and `SKIPPIE_AGENT_USER_IDS: "all"`; the public preview route has no feature switch.
- **Tests today.** `server/jobLinkPreview.test.ts`, `server/jobLinkPreview.roleTitle.test.ts`, `server/jobLinkPreviewSuggestion.test.ts` and the client prefill tests cover the public route and UI; none names an agent preview route.
- **Not covered** (31 Dec 2026, origin/main `331dd07427`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `AGENT-ACT-referrer-preview` (D-670000) is the referrer request preview, `ASK-preview-permitted-board-redirect` (D-1359) is a public preview redirect rule, and the `START-*` preview rows are person-side catalog branches; no row, packet, decision or open pull request names an agent job-link preview route.

## What to build (`owns`)

`server/jobLinkPreviewRoutes.ts`, `server/jobLinkPreview.test.ts`, `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentJobLinkPreview.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`server/jobLinkPreviewRoutes.ts`** — extract the existing request-resolution body into an exported `previewJobLinkRequest(input, deps)` helper returning the strict preview result and validation error, without recording a browser visit; keep the public `POST /api/job-link/preview` route's body cap, per-IP limiter, cache headers, funnel visit, error sentences and response bodies unchanged.
- **`server/seekerAgentDeps.ts`** — wire a `jobLinkPreview` dep to the same preview helper with the same resolver, catalog lookups and employer suggestion defaults `server/_core/index.ts` uses; optional-safe so an older caller answers 503 and never calls the store.
- **`shared/seekerAgents.ts`** — add `AGENT_ERROR.jobLinkPreviewInvalid` (`"Paste a complete public HTTP(S) job link."`), `AGENT_ERROR.jobLinkPreviewUnavailable` (`"We could not preview this job link right now. Try again in a moment."`) and the strict `agentJobLinkPreviewResponseSchema` mirroring the public result fields (`canonicalUrl`, `status`, `employerConfidence`, optional `companyDomain`, `companyName`, `roleTitle`, `fetched`, `catalogListed`, `companySuggestion`, `reason`, `recoveryAction`); never a URL token, user id or private field.
- **`server/seekerAgentRoutes.ts`** — extend the dep type and add `POST /api/agent/v1/job-link/preview` beside the lookup routes with a private 30/min limiter and `noStore` on every answer: `deps.enabled()` off → `404 {"error":"Not found"}` before identity or store work; `agentGuard(req, res, "agent.job_link_previewed")`; any live grant may call (read-only, no `send` scope); strict body `{ url }` (no `source`/`step` telemetry); missing or invalid URL → `400` `AGENT_ERROR.jobLinkPreviewInvalid`; missing dep or thrown failure → `503` `AGENT_ERROR.jobLinkPreviewUnavailable`; success → `200` parsed by `agentJobLinkPreviewResponseSchema`; one audit event `agent.job_link_previewed` with outcome only (never URL, company, role, suggestion or status detail); no browser visit funnel count.
- **`server/seekerAgentJobLinkPreview.test.ts`** (new, red first): switch off 404 before identity/store; missing, invalid, revoked, expired, paused and over-cap keys refused as sibling routes refuse them; any live grant works and a `lookup`/`draft`/`send`-only grant all work; strict body rejects extra fields, missing url and invalid URL with 400; a catalog/board/forbidden-host/preview result parses with the strict schema; missing dep or thrown failure answers 503 typed; the 30/min limiter answers 429 with `Retry-After`; audit event carries outcome only and no URL/company/role/suggestion; the person route `POST /api/job-link/preview` stays unchanged and records its funnel visit; no other agent route is added.
- **`client/public/llms.txt` and `llms-full.txt`** — add `/job-link/preview` to the `/api/agent/v1/*` route list and add a rule paragraph named `The job-link preview route covers` naming the route, any-live-grant read-only rule, strict `{ url }` body, 400/404/429/503 answers, strict result fields, no funnel count and outcome-only audit; keep the D-9995 parity convention.
- **`scripts/llmsTxt.test.ts`** — add pins for the route path, rule paragraph and audit line in both files (loop over `[text, fullText]`), and add `The job-link preview route covers` to the D-9995 parity sentence list.
- **This packet** and its row file.

**Not in scope:** the public `POST /api/job-link/preview` route's body fields, cache headers, per-IP limiter, funnel visit recording or browser callers; `server/jobLinkPreview.ts`, catalog lookup modules, employer suggestion, forbidden-host rules; robots.txt or public endpoint exposure; other agent routes or scopes; schema, migrations, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`server/seekerAgentJobLinkPreview.test.ts`: on origin/main `331dd07427` the agent route is absent and answers `404 {"error":"Not found"}`, so the preview case fails; after the change it answers the strict preview result for any live grant and the tests above pass.

## 10/10 precheck (D-437)

- **Any agent acting for a signed-in person:** any live grant can preview a job link through the same pipeline the ask page uses; invalid links answer the person sentence; a missing dep or failure answers 503 typed.
- **Privacy and truth:** `private, no-store` on every agent answer; no URL token, user id or private field in the response or audit; the audit event records only the outcome.
- **Failure stays honest:** switch off 404; invalid URL 400; 429 with `Retry-After`; missing dep/failure 503 typed; the public route and funnel visit stay unchanged.
- **Person route unchanged:** `POST /api/job-link/preview` keeps its cache headers, per-IP limit, funnel visit and response bodies; no public response gains a field.

## Acceptance

- Red-first tests fail on origin/main `331dd07427` (route absent, 404) and pass after; existing `server/jobLinkPreview.test.ts`, `server/jobLinkPreview.roleTitle.test.ts`, `server/jobLinkPreviewSuggestion.test.ts` and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, focused vitest on `server/seekerAgentJobLinkPreview.test.ts`, `server/jobLinkPreview.test.ts` and `scripts/llmsTxt.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback once released: `POST https://skipwait.me/api/agent/v1/job-link/preview` with a well-formed unknown key answers `401 {"error":"This agent key is not valid"}` (route exists) instead of 404; the public route still answers `200`; `/llms.txt` and `/llms-full.txt` name the route and its rules.
- No change to the public route, the preview service, catalog lookups, robots.txt, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Decision: [D-110000000000](../decisions/D-110000000000.md) (CEO review, D-085, D-515 stand-in, agent readiness, D-443).
- Code on origin/main `331dd07427`: `server/jobLinkPreviewRoutes.ts:132`; `server/jobLinkPreview.ts`; `server/_core/index.ts:296`; `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`; `client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`; `client/src/pages/explore/jobLinkPrefill.ts:160`, `client/src/pages/goal/start/GoalStart.tsx:90`.
- Docs: `docs/AGENT_READY.md:17`; `docs/decisions/D-670000.md`, `D-1359.md`, `D-1308.md`, `D-1328.md`.
- Tests: `server/jobLinkPreview.test.ts`, `server/jobLinkPreview.roleTitle.test.ts`, `server/jobLinkPreviewSuggestion.test.ts`, client prefill tests.
- Live probes, 31 Dec 2026 ~09:40 UTC: `GET https://skipwait.me/api/health/ready` → commit `a44293fc13f0782c5011d675902028e377e1277a`; the table above.

## Status

- AGENT-ACT-job-link-preview: in progress — DeepSeek V4.1 Flash 1214 · 5ae9 — 2026-12-31 — branch agent/queue/agent-act-job-link-preview
- Evidence — AGENT-ACT-job-link-preview — DeepSeek V4.1 Flash 1214 · 5ae9 — 2026-12-31
  Branch agent/queue/agent-act-job-link-preview @ 09a8b1fbcf (merged with origin/main 577f501f73)
  Red first: server/seekerAgentJobLinkPreview.test.ts 13 failed / 2 passed before the change (agent route absent 404; schema not exported)
  Gate: check 0 · design-token audit OK · migration lint OK · deploy triggers OK · vitest 6 files 336 passed / 0 failed (server/seekerAgentJobLinkPreview.test.ts, server/jobLinkPreview.test.ts, server/jobLinkPreview.roleTitle.test.ts, server/jobLinkPreviewSuggestion.test.ts, server/seekerAgents.test.ts, scripts/llmsTxt.test.ts) · build 0
  Left out / follow-ups: live readback after release (POST /api/agent/v1/job-link/preview with an unknown key answers 401; /llms.txt and /llms-full.txt name the route and its rules)

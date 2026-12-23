# AGENT-ACT-company-claim: an agent acting for a signed-in person cannot claim their company or read the claimed company dashboard (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-company-claim` / Tier 2 |
| Lane / branch | `agent-act-company-claim` / `agent/queue/agent-act-company-claim` |
| Packet | `docs/plans/AGENT-ACT-company-claim.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `399e4c62b`, D-1032 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
released **Claim your company** feature (D-107, `COMPANY_CLAIM_ENABLED = "true"` in
`wrangler.jsonc:104` and `VITE_COMPANY_CLAIM: "true"` in `.github/workflows/deploy-pages.yml:122`)
carries three signed-in actions on `/company/claim` and `/company/dashboard/:slug`:

- **Send the claim verification email**: `client/src/pages/CompanyClaim.tsx:74` posts
  `{ email }` to `POST /api/company-claim/send` (`:24`).
- **Confirm the claim link token**: `CompanyClaim.tsx:70` posts the 64-hex `token` from the email
  link `https://skipwait.me/company/claim#token=<token>` to `POST /api/company-claim/confirm`,
  then opens `/company/dashboard/<slug>` (`:73`).
- **Read the claimed company dashboard**: `CompanyClaim.tsx:52` fetches
  `GET /api/company-claim/dashboard/:slug`.

The person routes (`server/companyClaimRoutes.ts:15-37`) are gated by `COMPANY_CLAIM_ENABLED`
(404 when off, before auth) and check the session identity only (`deps.resolveIdentity(req)` →
`401 {"error":"Sign in to verify your company"}`); `POST /send` validates `{ email }` with
`emailBody` (email ≤ 320, strict) and `POST /confirm` validates `{ token }` with `tokenBody` (64
hex, strict), and `GET /dashboard/:slug` validates the slug (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, ≤ 100).
The store (`server/companyClaim.ts`) is single-sourced and wired at `server/_core/index.ts:461`:
`sendCompanyClaimLink` (`:17-45`) checks the work-email shape, a deliverable domain and that the
domain's company is in the directory (`:19-24`), enforces the per-user 1/10 min, per-domain 8/10 min
and global 100/h caps (`:26-32`) plus the 10-minute resend gap (`:33`), creates a random 32-byte
token (`:35`) that expires in 10 minutes and works once while signed in to the requesting account
(`:39`); `confirmCompanyClaim` (`:47-59`) consumes the token, verifies the company is still listed
and upserts the person's own `companyAggregateAccess` row (`:57`), answering `{ slug }`;
`loadCompanyClaimDashboard` (`:62-73`) returns only the verified account's aggregate-only
`{ company: { name, slug, domain, openToReferrals }, signal }` (`:70-72`), refusing a person with no
verified domain for that company (`403 "Verify a work email for this company first"`) and an
unknown company (`404`). The email itself promises: "It expires in 10 minutes and works once. It
grants no employee management or company ownership rights."

The grant surface (`server/seekerAgentRoutes.ts`, 101 `/api/agent/v1/*` routes on main) has no
company-claim route. Live evidence, 21 Dec 2026, with a well-formed unusable `swa_…` grant Bearer
(the API's unknown-key control `GET /api/agent/v1/requests` answers `401 {"error":"This agent key
is not valid"}`):

| Call | Answer |
|---|---|
| `POST https://skipwait.me/api/company-claim/send` (grant Bearer, `{"email":"work@company.com"}`) | `401 {"error":"Sign in to verify your company"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/company-claim/dashboard/google` (grant Bearer) | `401 {"error":"Sign in to verify your company"}` |
| `POST https://skipwait.me/api/agent/v1/company-claim/send` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/company-claim/dashboard/google` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

`shared/seekerAgents.ts` has no company-claim response schema or `AGENT_ERROR` entry;
`client/public/llms.txt:51` and `:66` describe acting and the grant REST surface without company
claims (no mention of `company-claim` anywhere in the file). No open row or pull request covers it
(board and open PRs checked 21 Dec 2026; the other agent rows cover other actions such as
`AGENT-ACT-personal-invite`, `AGENT-ACT-resume-clear`, `AGENT-ACT-trust-score`,
`AGENT-ACT-best-bets`, `AGENT-ACT-resume-autofill`), and no decision keeps company claims
person-only (unlike safety reports and account deletion, which explicit decisions keep person-only).

What a person hits: they ask their assistant to start their company's claim with their work email,
confirm the link they received, and pull up the company's aggregate dashboard; the assistant can
act for them on requests, profile, alerts and much more, but every company-claim call answers 404
on the agent API; the person must open `/company/claim` and paste the token by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add strict schemas and inferred types beside the neighbouring
  response schemas:
  - `agentCompanyClaimSendResponseSchema = z.strictObject({ sent: z.literal(true) })`;
  - `agentCompanyClaimConfirmResponseSchema = z.strictObject({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100) })`;
  - `agentCompanyClaimDashboardSchema = z.strictObject({ company: z.strictObject({ name: z.string().min(1).max(255), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100), domain: z.string().min(1).max(255), openToReferrals: z.boolean() }), signal: z.discriminatedUnion("state", [z.strictObject({ state: z.literal("insufficient") }), z.strictObject({ state: z.literal("shown"), answeredThisMonth: z.number().int().min(0), usualFirstReplyDays: z.number().int().min(0), referrersInside: z.number().int().min(0) })]) })` (mirror the
    `CompanyResponseSignal` union in `shared/companyResponseSignal.ts`; never add a field the person route does not return);
  - add `AGENT_ERROR.companyClaimScope` beside the other scope sentences, e.g. `"This agent cannot manage a company claim"`, and `AGENT_ERROR.companyClaimUnavailable`, e.g. `"Company verification is unavailable right now. Try again in a moment."`.
- **`server/seekerAgentRoutes.ts`**: add the three routes on the existing grant surface beside the
  other account-action routes, behind `deps.enabled()` (404 when off) and the company-claim feature
  flag (`deps.companyClaimEnabled?.()` false → `404 { error: "Not found" }`, the person route's
  gate), with a route-level `rateLimit` limiter (30/min, `paymentLimit` 429 handler, like
  `companySuggestionLimit` `:4053`); each records an agent event (`agent.company_claim_send`,
  `agent.company_claim_confirm`, `agent.company_claim_dashboard_read`; success/denied/failure) whose
  detail **never** includes the email, token, domain or slug:
  - `POST /api/agent/v1/company-claim/send`: `agentGuard(req, res, "agent.company_claim_send")`;
    require the `send` scope (`grant.canSend`), else `403 { error: AGENT_ERROR.companyClaimScope }`;
    parse `{ email }` with the same strict rules as the person route (email string ≤ 320, no unknown
    fields) → invalid `400 "Check the verification details and try again"`; call
    `deps.companyClaim.send(grant.userId, email)`; success `200 { sent: true }` via the strict
    schema; map the store's `CompanyClaimError` status and message verbatim (400 work-email /
    deliverable-domain / not-in-directory, 429 too many / wait 10 minutes, 503 unavailable), a
    missing dep to `503 { error: AGENT_ERROR.companyClaimUnavailable }`.
  - `POST /api/agent/v1/company-claim/confirm`: `agentGuard(req, res, "agent.company_claim_confirm")`;
    require the `send` scope (`AGENT_ERROR.companyClaimScope` otherwise); parse `{ token }` (64
    lowercase hex, strict) → invalid `400 "Check the verification details and try again"`; call
    `deps.companyClaim.confirm(grant.userId, token)`; success `200 { slug }` via the strict schema;
    map `CompanyClaimError` (400 invalid or expired link / no longer available, 503 unavailable) and
    a missing dep to `503 { error: AGENT_ERROR.companyClaimUnavailable }`.
  - `GET /api/agent/v1/company-claim/dashboard/:slug`: `agentGuard(req, res, "agent.company_claim_dashboard_read")`
    with **any live grant** (read-only; no `send` scope); validate the slug with the same regex and
    max length → invalid `400 "Check the verification details and try again"`; call
    `deps.companyClaim.dashboard(grant.userId, slug)`; success `200` no-store with
    `agentCompanyClaimDashboardSchema.parse(...)` (same aggregate-only projection, never user ids,
    emails, asks or conversations); map `CompanyClaimError` (403 "Verify a work email for this
    company first", 404 "Company not found", 503 unavailable) and a missing dep to `503 { error:
    AGENT_ERROR.companyClaimUnavailable }`.
  - add the `companyClaim` dep (`{ enabled: () => boolean; send: typeof sendCompanyClaimLink;
    confirm: typeof confirmCompanyClaim; dashboard: typeof loadCompanyClaimDashboard }`) to
    `SeekerAgentRouteDeps` beside the neighbouring deps, documented as the same store and gate the
    person routes use.
- **`server/seekerAgentDeps.ts`**: import `companyClaimEnabled`, `confirmCompanyClaim`,
  `loadCompanyClaimDashboard`, `sendCompanyClaimLink` from `./companyClaim` (`:5-12` import list)
  and wire `companyClaim: { enabled: companyClaimEnabled, send: sendCompanyClaimLink, confirm:
  confirmCompanyClaim, dashboard: loadCompanyClaimDashboard }` in `createSeekerAgentSourceDeps()`
  (list at `:244`); never a second copy of the validation, caps, token or aggregate projection.
- **`server/seekerAgentCompanyClaim.test.ts`** (new, red first; scaffold from the existing
  company-suggestions agent tests): agent switch off → 404 before any store call; company-claim
  flag off → 404 on all three routes before any store call; missing/invalid/revoked key → 401;
  lookup-only or draft-only grant on send/confirm → 403 `AGENT_ERROR.companyClaimScope` with no
  store call; send invalid email/unknown field → 400; send store errors 400/429/503 with the
  store's exact messages; send success → 200 `{ sent: true }`; confirm invalid token/unknown field →
  400; confirm success → 200 `{ slug }`; confirm invalid/expired → 400 with the store message;
  dashboard any live grant returns the owner's verified aggregate view; dashboard unverified 403,
  unknown slug 404; missing dep → 503 `AGENT_ERROR.companyClaimUnavailable` on each route; audit
  detail carries no email, token, domain or slug; rate limit 429; no-store header.
- **`client/public/llms.txt`**: add claiming a company and reading the claimed aggregate company
  dashboard to the acting sentence (`:51`) and document the three `/api/agent/v1/company-claim/*`
  routes in the `/api/agent/v1/*` path list and rules (`:66`) with their exact rules: send/confirm
  need the `send` scope and follow the person's same email, domain, directory, cap, 10-minute
  single-use token and same-account rules (the token is a one-time bearer secret returned only in
  the person's email; never logged), dashboard is any live grant and returns the same aggregate-only
  view; the claim grants no employee management or company ownership rights.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the company-suggestions / resumes pins for
  the three new paths, the scope sentence, the truthful acting line and the no-token/no-email rule.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1357-AGENT-ACT-company-claim.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's `/api/company-claim/*`
routes, `companyClaim.ts` store, the claim page, the aggregate-only dashboard projection, MCP tools
and the company-claim flag stay unchanged.

## 10/10 precheck (D-437)

- **Any person acting through an assistant:** with a `send` grant the assistant can request the
  claim email for the person, confirm with the token from their email, and read the aggregate
  dashboard with any live grant; without `send`, typed 403 names the missing scope; without a live
  grant, 401; a store error returns its exact sentence and a missing store a typed 503.
- **Privacy and authority:** only the grant owner's own claim state is created and read; the email
  and one-time token are never written to audit detail, logs or errors; the dashboard returns only
  the same aggregate-only projection the person page shows, and the email/claim grant no employee
  management or company ownership rights.
- **Person routes unchanged:** `/api/company-claim/send|confirm|dashboard` and the `/company/claim`
  page behave exactly as today; no public response gains a field; feature flags still turn both
  person and agent paths off (404) before any work.
- **Failure stays honest:** agent switch off and company-claim flag off → 404; store errors keep
  their status and sentence; missing dep → 503 typed sentence; no partial claim and no silent drop.

## Out of scope

The referrer-path link on company pages (`COMPANY-claim-referrer-path`, separate row), any employee
management or company ownership rights, the person UI, account deletion (person-only), safety
reports (person-only), MCP tools, any new scope, any schema/migration, any switch or environment
key, and any change to the aggregate projection or the claim store.

## Status

- Registered by D-1032 (CEO review, 21 Dec 2026, main `399e4c62b`); build pending.
- AGENT-ACT-company-claim: done — 85bea54ec — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · dab6 — 2026-12-22 — branch agent/queue/agent-act-company-claim. Added `POST /api/agent/v1/company-claim/send` and `POST /api/agent/v1/company-claim/confirm` (`send` scope; 403 `AGENT_ERROR.companyClaimScope`; strict `{ email }` / `{ token }` bodies → 400 "Check the verification details and try again"; `CompanyClaimError` status and message mapped verbatim; success `200 { sent: true }` / `{ slug }`) and `GET /api/agent/v1/company-claim/dashboard/:slug` (any live grant; strict slug; `agentCompanyClaimDashboardSchema.parse`), all on the existing grant surface behind `deps.enabled()` and the company-claim flag (404 before auth), a 30/min limiter (`paymentLimit` 429), `no-store` and audit events `agent.company_claim_send`, `agent.company_claim_confirm` and `agent.company_claim_dashboard_read` whose detail never carries the email, token, domain or slug. Wired `companyClaim` in `server/seekerAgentDeps.ts` to `companyClaimEnabled`, `sendCompanyClaimLink`, `confirmCompanyClaim` and `loadCompanyClaimDashboard` (same store, caps, one-time token and aggregate projection as the person routes); added the strict schemas and typed sentences in `shared/seekerAgents.ts`; documented the three routes, rules and truthful acting line in `client/public/llms.txt` with a pin in `scripts/llmsTxt.test.ts`. No person route, store, schema, migration, switch, env key, dependency, price, money, login, identity, privacy-text, legal-text or ranking-order change.
- Evidence: red-first `server/seekerAgentCompanyClaim.test.ts` (30 failed / 1 passed before the routes; 31/31 after) and the `scripts/llmsTxt.test.ts` company-claim pin failed before the docs change (49/49 after); focused with `companyClaimRoutes`, `companyClaim`, `seekerAgentCompanySuggestions`, `seekerAgentPersonalInvite`: 6 files / 126 tests pass on the branch merged with main `1942cca26`; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Full local vitest on the merged branch: 29,435 passed / 70 skipped, 22 failed in 14 files outside owns (13 picker/sync script suites timing out on this loaded machine and `postOpportunity.stepUp`, which fails on main too; `seekerAgentFeedback` passes alone). Required CI on the exact head is the landing gate.
- AGENT-ACT-company-claim: takeover — DeepSeek V4.1 Flash 1214 · 9291 — 2026-12-22 — branch agent/queue/agent-act-company-claim — brought the branch up to date with main (two-parent merge; resolved `client/public/llms.txt`, `server/seekerAgentDeps.ts` and `server/seekerAgentRoutes.ts` conflicts keeping both the company-claim routes and main's new agent routes); focused `seekerAgentCompanyClaim` + `llmsTxt` 88/88; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; required CI on the new exact head pending.

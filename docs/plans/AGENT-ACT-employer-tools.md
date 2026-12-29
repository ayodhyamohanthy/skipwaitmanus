# AGENT-ACT-employer-tools: an agent acting for a signed-in employer cannot read the employer account, talent list, opportunities or spend history (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-employer-tools` / Tier 2 |
| Lane / branch | `agent-act-employer-tools` / `agent/queue/agent-act-employer-tools` |
| Packet | `docs/plans/AGENT-ACT-employer-tools.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `6bc9aa234`, D-1078 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
live employer tools (`/employer`, `/employer/talent`, `/employer/opportunities`, `/employer/billing`)
are a signed-in person's surface: an account whose `profiles.accountType` is `employer` opens the
dashboard from the account menu (`client/src/components/AccountMenu.tsx:131-157`), and the pages
read the person's own employer account, anonymized talent list, opportunities and spend history
through `GET /api/employer/account`, `GET /api/employer/talent`,
`GET /api/employer/opportunities` and `GET /api/employer/spend-history`
(`client/src/components/employer/employerData.ts:47,64-65`;
`client/src/pages/goal/employer/EmployerGoalFrame.tsx:12-15`).

The person routes (`server/employerRoutes.ts:100,136,205,214`) are session-only:
`requireIdentity` answers `401 {"error":"Sign in to use the employer tools"}` for a grant bearer,
and `requireEmployer` answers `403 {"error":"Employer access is required"}` when the account is not
an approved employer (`isEmployer` = `profiles.accountType === "employer"` and
`approvalStatus === "approved"`, `server/db.ts:7901-7905`). The grant surface
(`server/seekerAgentRoutes.ts`, 106 `/api/agent/v1/*` route registrations) has no employer route;
`shared/seekerAgents.ts` has no employer schema or error (`AGENT_ERROR` at `:748`);
`server/seekerAgentDeps.ts` has no employer dep; `client/public/llms.txt` never mentions the
employer tools (0 matches for `/employer` or employer tools). No open row or pull request covers it
(board and open PRs checked 22 Dec 2026; the other agent rows cover seeker actions such as
`AGENT-ACT-credits`, `AGENT-ACT-company-claim`, `AGENT-ACT-talent-hides` and
`AGENT-ACT-verified-history`), and no decision keeps the employer read tools person-only.

Live evidence, 22 Dec 2026 (main `6bc9aa234`, live web/API `62eec4c47`), with a well-formed
unusable `swa_…` grant Bearer (the API's unknown-key control `GET /api/agent/v1/requests` answers
`401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/employer` | `200` (the employer dashboard shell) |
| `GET https://skipwait.me/api/employer/account` (grant Bearer) | `401 {"error":"Sign in to use the employer tools"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/employer/talent` (grant Bearer) | `401 {"error":"Sign in to use the employer tools"}` |
| `GET https://skipwait.me/api/employer/opportunities` (grant Bearer) | `401 {"error":"Sign in to use the employer tools"}` |
| `GET https://skipwait.me/api/employer/spend-history` (grant Bearer) | `401 {"error":"Sign in to use the employer tools"}` |
| `GET https://skipwait.me/api/agent/v1/employer/account` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/employer/talent` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

What a person hits: an employer asks their assistant "what is my employer account balance?", "which
roles are live or sponsored?", "what did we spend this month?" or "show the anonymized talent list
for this role", and the assistant can read the person's referral balance and credit history
(`AGENT-ACT-credits`) but cannot read the employer account, talent list, opportunities or spend
history the `/employer` pages show; the person must open the dashboard by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add strict schemas beside the credits schemas (`:657-677`):
  - `agentEmployerAccountSchema` (strict: `id` positive int, `companyName` string, `billingEmail`
    string, `credits` non-negative int, `budgetMonthlyUsdCents` non-negative int, optional
    `approvalStatus` enum `["pending","approved","rejected","suspended","revoked"]`, optional
    `decisionNote` string nullable) and `agentEmployerAccountResponseSchema = z.strictObject({ account: agentEmployerAccountSchema.nullable() })`;
  - `agentEmployerTalentRowSchema` (strict: `displayRef` string, `headline` string nullable,
    `location` string nullable, `skills` array of strings, `isUnlocked` boolean) and
    `agentEmployerTalentResponseSchema = z.strictObject({ talent: z.array(agentEmployerTalentRowSchema) })`;
  - `agentEmployerOpportunitiesResponseSchema = z.strictObject({ opportunities: z.array(z.strictObject({ id: positive int, companyDomain: string, kind: string, roleTitle: string, location: string nullable, compensation: string nullable, isActive: boolean, sponsoredTier: string nullable, sponsoredUntil: ISO datetime nullable, createdAt: ISO datetime, isSponsored: boolean })) })`;
  - `agentEmployerSpendResponseSchema = z.strictObject({ spend: z.array(...) })` — the same rows
    `listEmployerSpendHistory` returns (`kind` `profile_unlock`/`sponsorship`/`credit_purchase`,
    `creditsSpent`/`creditsAdded`, `createdAt`, and the kind-specific fields the person's route
    returns);
  - add `AGENT_ERROR.employerAccessRequired` (e.g. `"Employer access is required"`) and
    `AGENT_ERROR.employerToolsUnavailable` (e.g. `"Your employer tools are unavailable right now.
    Try again in a moment."`) beside the other store-unavailable sentences.
- **`server/seekerAgentRoutes.ts`**: add the four read-only routes beside the credits routes
  (`:4694-4790`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch is
  off), `agentGuard(req, res, "agent.employer_*_read")` and a route-level `rateLimit` limiter
  (30/min, `paymentLimit` 429 handler):
  - `GET /api/agent/v1/employer/account` — **any live grant**: the grant owner's own employer
    account through `deps.employerTools.account(grant.userId)`; `{ account: null }` when the
    person has no employer account (the same answer the person's route gives); missing dep or
    store failure → `503 { error: AGENT_ERROR.employerToolsUnavailable }`; success → `200`
    no-store with `agentEmployerAccountResponseSchema.parse({ account })`;
  - `GET /api/agent/v1/employer/talent` — **any live grant**: optional `query` and `location`
    (max 120 characters each, the same slice the person's route applies; unknown query parameters
    rejected with 400 `AGENT_ERROR.employerToolsQuery`); when the grant owner is not an employer
    → `403 { error: AGENT_ERROR.employerAccessRequired }`; otherwise
    `deps.employerTools.talent(grant.userId, { query, location })` → `200` no-store with
    `agentEmployerTalentResponseSchema.parse({ talent })` (the same anonymized rows the person's
    route returns: displayRef, headline, location, skills, isUnlocked; never a seeker user id,
    name, email, resume or consent row);
  - `GET /api/agent/v1/employer/opportunities` — **any live grant**, employer-only (403
    `AGENT_ERROR.employerAccessRequired` when not an employer): `deps.employerTools.opportunities(grant.userId)`
    → `200` no-store with `agentEmployerOpportunitiesResponseSchema.parse({ opportunities })`;
  - `GET /api/agent/v1/employer/spend-history` — **any live grant**, employer-only (403
    `AGENT_ERROR.employerAccessRequired` when not an employer): `deps.employerTools.spendHistory(grant.userId)`
    → `200` no-store with `agentEmployerSpendResponseSchema.parse({ spend })`;
  - record one agent event per call (`action: "agent.employer_account_read"`,
    `"agent.employer_talent_read"`, `"agent.employer_opportunities_read"`,
    `"agent.employer_spend_read"`, success/failure/denied) with outcome only — never a company
    name, billing email, talent row, opportunity title or spend amount;
  - add the `employerTools` dep (`{ account, talent, opportunities, spendHistory, isEmployer }`) to
    `SeekerAgentRouteDeps` beside `credits`, documented as the same store functions the person
    routes use.
- **`server/seekerAgentDeps.ts`**: import `getEmployerAccount`, `listAnonymizedSeekerProfiles`,
  `listEmployerOpportunities`, `listEmployerSpendHistory` and `isEmployer` from `./db` (`:11` import
  list) and wire `employerTools: { account: (userId) => getEmployerAccount(userId), talent: (userId, input) => listAnonymizedSeekerProfiles(userId, input), opportunities: (userId) => listEmployerOpportunities(userId), spendHistory: (userId) => listEmployerSpendHistory(userId), isEmployer: (userId) => isEmployer(userId) }` in `createSeekerAgentSourceDeps()` (`:255`); never a second query or a second status rule.
- **`server/seekerAgentEmployerTools.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCredits.test.ts`): agent switch off → 404; missing/invalid/revoked key → 401;
  lookup-only, draft-only and send grants each read the same own account, talent, opportunities and
  spend history; a non-employer grant owner gets `{ account: null }` from the account route and 403
  `AGENT_ERROR.employerAccessRequired` from the other three; response shapes parse by the strict
  shared schemas; the store is always called with `grant.userId` (never another account); audit
  event carries no company name, billing email, talent row, opportunity title or spend amount;
  rate limit 429; no-store header; no POST/PUT/PATCH/DELETE employer route exists (unlock,
  purchase, sponsor, intro, account creation and ATS connections stay person-only).
- **`client/public/llms.txt`**: add reading the grant owner's own employer account, anonymized
  talent list, opportunities and spend history to the acting sentence (`:51`) and list
  `/employer/account`, `/employer/talent`, `/employer/opportunities`, `/employer/spend-history` in
  the `/api/agent/v1/*` path list and rules (`:66`) with their exact rules: any live grant,
  read-only, employer-only for talent/opportunities/spend (403 `Employer access is required` for a
  non-employer), `{ account }` null when the person has no employer account, 404 when the agent
  switch is off; unlocking a profile, buying unlock credits, sponsoring a role, requesting an
  intro, opening an employer account and ATS connections stay in the person's own signed-in
  session.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the credits route pins for the new paths,
  their rules and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1371-AGENT-ACT-employer-tools.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's `/api/employer/*` routes,
`server/employerRoutes.ts`, `server/atsEmployerRoutes.ts`, the employer store functions, the
`/employer` pages and the account menu stay unchanged.

## 10/10 precheck (D-437)

- **Any employer acting through an assistant:** with any live grant the assistant reads the same
  employer account, anonymized talent list, opportunities and spend history the `/employer` pages
  show; without a live grant, 401; with the agent switch off, 404; a store error returns a typed
  503 with a next step.
- **Privacy and truth:** only the grant owner's own employer rows leave the routes, in the same
  strict schemas; the talent list is the same anonymized rows the person's route returns (no seeker
  user id, name, email, resume or consent row); the audit event carries no company name, billing
  email, talent row, opportunity title or spend amount; `Cache-Control: private, no-store`.
- **Money stays person-only:** unlocking a profile, buying unlock credits, sponsoring a role,
  requesting an intro, opening an employer account and ATS connections have no agent route; the
  person routes and their idempotency and money rules are unchanged.
- **Failure stays honest:** agent switch off → 404; non-employer → `{ account: null }` for the
  account read and 403 `Employer access is required` for the other three; missing dep or store
  failure → 503 typed sentence; no silent drop and no invented row.

## Out of scope

Unlocking a profile (`POST /api/employer/talent/:displayRef/unlock`), buying unlock credits
(`POST /api/employer/unlock-credits/purchase`), sponsoring a role
(`POST /api/employer/opportunities/:opportunityId/sponsor`), requesting an intro
(`POST /api/employer/talent/:displayRef/intro`), opening an employer account
(`POST /api/employer/account`), ATS connections (`/api/employer/ats/connections`), the person UI,
any admin employer route, any MCP tool, any new scope, any schema/migration, any switch or
environment key, and any change to the person routes or contracts.

## Status

- Registered by CEO review (D-PENDING), 22 Dec 2026, main `6bc9aa234`; build pending.
- AGENT-ACT-employer-tools: in progress — ZCode DeepSeek · 6f0f — 2026-12-29 — branch agent/queue/agent-act-employer-tools
- AGENT-ACT-employer-tools: done — a035e73b71 — DeepSeek · 8f25 — 2026-12-29 — branch agent/queue/agent-act-employer-tools — takeover from ZCode DeepSeek · 6f0f: the agent employer read routes (GET /api/agent/v1/employer/account, /employer/talent, /employer/opportunities, /employer/spend-history), strict schemas and AGENT_ERROR sentences, the employerTools dep and 22 red-first tests in server/seekerAgentEmployerTools.test.ts are on the branch and green; client/public/llms.txt and llms-full.txt carry the routes, acting sentence and rules, pinned in scripts/llmsTxt.test.ts (86 tests); pnpm check, design-token-audit, migration lint, deploy-trigger check and pnpm build pass.

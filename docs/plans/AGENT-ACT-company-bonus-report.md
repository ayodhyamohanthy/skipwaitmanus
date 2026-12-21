# AGENT-ACT-company-bonus-report: an agent acting for a person cannot report a wrong referral-bonus figure (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-company-bonus-report` / Tier 2 |
| Lane / branch | `agent-act-company-bonus-report` / `agent/queue/agent-act-company-bonus-report` |
| Packet | `docs/plans/AGENT-ACT-company-bonus-report.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `9110c138a`, D-978 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
live employer referral-programme fact on `/explore/:slug` (D-099/D-374) carries one signed-in
action: **Report a wrong figure**. `CompanyBonusLine` renders `ReportBonusFigure`
(`client/src/pages/explore/CompanyBonusLine.tsx:12-35`, mounted at
`client/src/pages/ExploreCompany.tsx:117`); signed in, the form posts
`{ reason, note?, suggestedSourceUrl? }` to `POST /api/company-bonuses/:slug/reports`
(`client/src/components/bonus/ReportBonusFigure.tsx:50`). The feature is on in production:
`BONUS_PAGES_ENABLED = "true"` (`wrangler.jsonc:105`) and `VITE_BONUS_PAGES: "true"`
(`.github/workflows/deploy-pages.yml:104`; `client/src/lib/flags.ts:8`).

The person route (`server/referralBonusRoutes.ts:149-172`) checks the session identity only:
`deps.resolveIdentity(req)` → `401` when signed out (an agent grant bearer is not a session);
`bonusReportInputSchema` (`shared/referralBonus.ts:83-88`) validates `reason` in
`BONUS_REPORT_REASONS` (`:15`: `figure_changed`, `source_gone`, `not_this_company`, `other`),
`note` trimmed ≤ 280 or null, and `suggestedSourceUrl` an https URL ≤ 2048 or null; the slug is
checked with `COMPANY_SLUG_PATTERN`; `store.companyBySlug(slug)` answers 404 for unknown or hidden
companies (`:161-162`); `store.createReport(company.id, userId, input, now)` enforces the
`BONUS_REPORTS_PER_DAY` cap per canonical person per rolling 24 h (`server/referralBonusStore.ts:201-214`)
and answers `"limited"` → `429 { error: BONUS_REPORT_LIMIT_MESSAGE }`
(`shared/referralBonus.ts:23`); success records `company_bonus.report_filed` with the company id
only (the reporter's note never reaches the activity log, `:166-168`) and answers `201 { ok: true }`.

Live evidence, 21 Dec 2026 (API up, `BONUS_PAGES_ENABLED=true`), sending an unusable `swa_…` grant
key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/company-bonuses` | `200 {"bonuses":[]}` (public route live; no company figure is published today, so no company page shows the form until the first admin upsert) |
| `POST https://skipwait.me/api/company-bonuses/google/reports` (same Bearer) | `401 {"error":"Sign in to report a wrong figure"}` (session-only route ignores the grant bearer) |
| `POST https://skipwait.me/api/agent/v1/company-bonuses/google/reports` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/company-bonuses` | `404 {"error":"Not found"}` |

The grant surface (`server/seekerAgentRoutes.ts`, 91 agent routes on main) has no
company-bonuses route; `shared/seekerAgents.ts` `AGENT_ERROR` (`:610`) has no bonus report refusal;
`client/public/llms.txt:51` and `:66` describe acting and the `/api/agent/v1/*` path list without
company-bonus reports. `AGENT-ACT-company-suggestions` (D-874) registered the parallel missing
action for `/suggest-company`. What a seeker hits: the person tells their assistant "report that
Acme's referral programme figure is wrong", and the assistant can read the company but cannot file
the report; the person must open `/explore/acme` and use the form by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `AGENT_ERROR.companyBonusReportScope` beside
  `companySuggestionScope` (`:687`), e.g. `"This agent cannot report company bonus figures"`, and
  a strict `agentCompanyBonusReportResponseSchema = z.strictObject({ ok: z.literal(true) })` (reuse
  `bonusReportInputSchema` from `@shared/referralBonus` for input, never a second schema). Export
  the response type.
- **`server/seekerAgentRoutes.ts`**: add `POST /api/agent/v1/company-bonuses/:slug/reports` on the
  existing grant surface, beside the company-suggestions routes (`:3914`), behind `deps.enabled()`
  (404 when off), `agentGuard(req, res, "agent.company_bonus_report_create")` and a route-level
  `rateLimit` limiter (30/min, `paymentLimit` 429 handler, like `companySuggestionLimit` `:3879`):
  - require the `send` scope (`grant.canSend`), else 403 `AGENT_ERROR.companyBonusReportScope`;
  - parse the body with `bonusReportInputSchema`; invalid → 400 `"Check the report and try again"`;
  - validate the slug with `COMPANY_SLUG_PATTERN`; invalid → 400 `"Invalid company link"`;
  - if `!deps.companyBonusReports` or the bonus feature is off (`BONUS_PAGES_ENABLED` false, the
    person route's 404 rule) → 404/503 as the mirror of the person route (off = 404, store
    unavailable = 503 `"We could not record the report"`);
  - call `deps.companyBonusReports.report(grant.userId, slug, parsed.data)` and map
    `"created"` → `201 { ok: true }` (shared strict schema), `"limited"` → `429 { error:
    BONUS_REPORT_LIMIT_MESSAGE }`, `"not_found"` (unknown or hidden company) → `404 { error:
    "This door doesn't lead anywhere" }`; store errors → 503;
  - record an agent event (`action: "agent.company_bonus_report_create"`, success/denied/failure,
    detail naming only the outcome/company id — never the note, the suggested source URL or the
    company name), matching the person route's ruling that the reporter's note never reaches the
    activity log.
  - add the `companyBonusReports` dep to `SeekerAgentRouteDeps` (type beside `companySuggestions`
    at `:594`), documented like its neighbours (single-sourced validation, cap and store rules).
- **`server/seekerAgentDeps.ts`**: wire `companyBonusReports` in `createSeekerAgentSourceDeps()`
  (list at `:244`, body beside `companySuggestions` `:587`): `enabled: bonusPagesEnabled` and
  `report(userId, slug, input)` that loads `defaultReferralBonusStore()`, resolves
  `companyBySlug(slug)`, returns `"not_found"` when missing/hidden, else
  `createReport(company.id, userId, input, new Date())`; imports from `./referralBonusRoutes` and
  `./referralBonusStore`. Never a second copy of the input validation, the slug rule or the cap.
- **`server/seekerAgentCompanyBonusReports.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCompanySuggestions.test.ts`): feature off → 404; missing/invalid/revoked key →
  401; a `lookup`-only or `draft`-only grant → 403 with the scope sentence and no store call;
  invalid bodies (reason outside the enum, note > 280, http source link, unknown field) → 400 and
  no store call; unknown or hidden slug → 404; `"limited"` → 429 with `BONUS_REPORT_LIMIT_MESSAGE`;
  created → 201 `{ ok: true }` and audit detail carries no note/source URL/company name; store
  failure → 503; a replay follows the person rule (no idempotency key; the cap counts it).
- **`client/public/llms.txt`**: add the route to the acting paragraph (`:51`) and the `/api/agent/v1/*`
  path list (`:66`) with its exact rules: needs the `send` scope, takes `{ reason, note?,
  suggestedSourceUrl? }` with the same four reasons, 280-character note and https source link, the
  same five-a-day cap and `BONUS_REPORT_LIMIT_MESSAGE`, 404 when bonus pages are off, and never
  records the note or link in activity.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the company-suggestions one (`:513-523`)
  for the new path, the scope sentence and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1298-AGENT-ACT-company-bonus-report.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. Safety reports and account deletion
stay in the person's own signed-in session (llms.txt).

## 10/10 precheck (D-437)

- **Any agent acting for a person:** with a live grant that has the `send` scope the report is
  filed once with the person's own caps and rules; without it, a typed refusal names the missing
  scope; an invalid body names the field; a limited person gets the same neutral limit sentence.
- **Privacy:** the note and suggested link never appear in the agent audit event or logs; the
  response carries only `{ ok: true }`; another person's key cannot report as this person.
- **Person route unchanged:** `/api/company-bonuses/:slug/reports`, the form, the admin report
  list and the 5/24 h cap behave exactly as today; no public response gains a field.
- **Failure stays honest:** off → 404; store unavailable → 503; no partial write; no silent drop.

## Sources

- Code read 21 Dec 2026 (main `9110c138a`): `server/referralBonusRoutes.ts:101,113,149-172`;
  `shared/referralBonus.ts:15,23,43-52,60-69,83-88`; `server/referralBonusStore.ts:41-53,88-110,201-214`;
  `client/src/pages/explore/CompanyBonusLine.tsx:12-35`; `client/src/pages/ExploreCompany.tsx:117`;
  `client/src/components/bonus/ReportBonusFigure.tsx:50`; `client/src/lib/flags.ts:8`;
  `wrangler.jsonc:105`; `.github/workflows/deploy-pages.yml:104`;
  `server/seekerAgentRoutes.ts:594,3879,3914`; `server/seekerAgentDeps.ts:244,587`;
  `shared/seekerAgents.ts:610,687`; `client/public/llms.txt:51,66`;
  `scripts/llmsTxt.test.ts:513-523`; `docs/plans/AGENT-ACT-company-suggestions.md`.
- Live reads 21 Dec 2026: `GET https://skipwait.me/api/company-bonuses` → 200 `{"bonuses":[]}`;
  `POST https://skipwait.me/api/company-bonuses/google/reports` with an unusable `swa_…` Bearer →
  401 `{"error":"Sign in to report a wrong figure"}`;
  `POST https://skipwait.me/api/agent/v1/company-bonuses/google/reports` → 404 `{"error":"Not found"}`;
  `GET https://skipwait.me/api/agent/v1/company-bonuses` → 404.
- D-443, D-874, D-374, D-099, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-ACT-company-bonus-report: built — DeepSeek V4.1 Flash 1214 · bba7 — 2026-12-21 — branch agent/queue/agent-act-company-bonus-report — `POST /api/agent/v1/company-bonuses/:slug/reports` on the grant surface behind `deps.enabled()` and the bonus-pages switch (404 when off), `send` scope (403 `AGENT_ERROR.companyBonusReportScope`), `bonusReportInputSchema` (400 "Check the report and try again"), `COMPANY_SLUG_PATTERN` (400 "Invalid company link"), the same `defaultReferralBonusStore` and five-a-day cap as the person route (201 `{ ok: true }`, 404 unknown/hidden, 429 `BONUS_REPORT_LIMIT_MESSAGE`, 503 unavailable), audit detail outcome only; `companyBonusReports` dep wired in `seekerAgentDeps.ts`; red-first `server/seekerAgentCompanyBonusReports.test.ts` 16 passed; `scripts/llmsTxt.test.ts` 44 passed with the llms.txt acting and route lines; focused CompanySuggestions/referralBonusRoutes/llms 110 passed; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; live readback after deploy remains.
- AGENT-ACT-company-bonus-report: todo — registered by CEO review (D-978) — 2026-12-21.

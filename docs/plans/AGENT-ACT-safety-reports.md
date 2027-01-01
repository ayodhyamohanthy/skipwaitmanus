# AGENT-ACT-safety-reports: an agent acting for a seeker cannot file or read the person's safety reports (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-safety-reports` / Tier 2 |
| Lane / branch | `agent-act-safety-reports` / `agent/queue/agent-act-safety-reports` |
| Packet | `docs/plans/AGENT-ACT-safety-reports.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `155331929`, live API `1f5b29b9c`, 22 Dec 2026, D-1058 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." Trust
and safety is one of those actions. A signed-in person on `/report` (`GoalReport`, D-048-p3-support)
can file a confidential safety report against a member, a message in their own conversation or a
request they are part of, with a reason from the six the server accepts, optional details and an
optional urgent flag (`client/src/pages/goal/support/GoalReport.tsx:177`), and the server also
answers the person's own list of reports they filed (`GET /api/safety-reports/mine`).

An agent acting for that person under a live grant (`swa_…`, D-141/D-178) can already read the
person's own blocks (`AGENT-ACT-blocks`, D-722) and read their direct messages
(`AGENT-ACT-dms`), which is where a scam or harassment report starts — but it cannot file the
report or read the person's reports. Both person routes check the session identity only.

Live evidence, 22 Dec 2026 (live API `1f5b29b9c`, web `200 ok`), with a well-formed unusable `swa_…`
grant Bearer:

| Call | Answer |
|---|---|
| `POST https://skipwait.me/api/safety-reports` (grant Bearer, body `{"reason":"Something else"}`) | `401 {"error":"Sign in to file a report"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/safety-reports/mine` (grant Bearer) | `401 {"error":"Sign in to view your reports"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/safety-report-reasons` | `200 {"reasons":[six plain strings]}` (public: Asked for or offered money; Harassment or inappropriate messages; Fake job or scam; Pretending to work at a company; Spam or repeated asks; Something else) |
| `GET https://skipwait.me/api/agent/v1/safety-reports` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/safety-reports` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/safety-report-reasons` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

The person routes (`server/safetyRoutes.ts:32-60`): `POST /api/safety-reports` checks
`deps.resolveIdentity(req)` only (`:35` → `401 {"error":"Sign in to file a report"}`), calls
`deps.createSafetyReport` (`createSafetyReport`, `server/db.ts:1279`) with
`{ reason, details, referralRequestId, reportedUserId, messageId, urgent }` and answers
`201 { report: { id, reference, urgent } }` (`reference` is `R-<1000 + id>`); `GET
/api/safety-reports/mine` (`:53-66`) answers `200` no-store `{ reports }` from
`listMySafetyReports` (`server/db.ts:1331`): `{ id, reason, status, urgent, createdAt }`, newest
first. The store (`server/db.ts:1270-1332`) is the only validator: it requires one of
`SAFETY_REPORT_REASONS` (`:1270-1277`), trims `details` to 2,000 characters, accepts only a
`messageId` in a conversation the reporter sent or received, only a `referralRequestId` the
reporter is part of, and only a `reportedUserId` that is another existing account (never
themselves), and caps filing at 20 reports a day (`You have filed several reports today. Contact
support directly for anything urgent.`). The person route turns those refusals into `400` and any
other failure into `500`. `/api/safety-report-reasons` (`server/safetyRoutes.ts:28-30`) is already
public. Reporting is confidential: the other person is never told who reported them.

The grant surface (`server/seekerAgentRoutes.ts`, 44 `/api/agent/v1/*` paths / 120+ route lines
on main) has no safety-report route; `shared/seekerAgents.ts` has no safety-report body, response or
error sentence (`AGENT_ERROR` starts at `:679`); `server/seekerAgentDeps.ts` has no safety-report
dep (its `blocks` dep at `:437-442` calls `server/blocksRoutes.ts`); `client/public/llms.txt:66`
says in so many words "A block hides both people everywhere, and safety reports stay in the
person's own signed-in session" and its `/api/agent/v1/*` path list has no `/safety-reports`.
No open row or pull request covers it (board and open PRs checked 22 Dec 2026; the other agent
rows cover other actions such as `AGENT-ACT-blocks`, `AGENT-ACT-supply-rewards`,
`AGENT-ACT-company-claim`, `AGENT-ACT-trust-score`, `AGENT-ACT-best-bets`).

What a person hits: they tell their assistant "that message looks like a scam, report it" or "what
happened to the report I filed?" — the assistant can read their blocks and their direct messages
through the grant API, but it cannot file a safety report or read the person's reports, so the
person must open `/report` and file it by hand. The llms.txt sentence keeps the gap today; this
packet extends D-443 (2) to that action and updates the sentence to say exactly what works.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: import nothing from the server; add the strict contracts beside
  the credits schemas (`agentCreditsResponseSchema` at `:676`):
  - `agentSafetyReportReasons` — the six exact strings `SAFETY_REPORT_REASONS` holds in
    `server/db.ts:1270-1277`. They stay single-sourced there, so the shared contract must not
    become a second list that can drift: keep the shared reason as a trimmed 1–80-character string
    on the body (`agentSafetyReportCreateSchema`), and let the store refuse any other value with
    its own `400` sentence (`Choose the reason that fits best`). No new copy of the six strings
    and no rename of the stored values.
  - `agentSafetyReportCreateSchema = z.strictObject({ reason: z.string().trim().min(1).max(80),
    details: z.string().trim().max(2000).optional(), referralRequestId:
    z.number().int().positive().optional(), reportedUserId: z.number().int().positive().optional(),
    messageId: z.number().int().positive().optional(), urgent: z.boolean().optional() })` — the
    same body the person's `POST /api/safety-reports` accepts (`GoalReport.tsx:177`), no extra
    field (never a reporter id, status or decision).
  - `agentSafetyReportCreatedSchema = z.strictObject({ report: z.strictObject({ id:
    z.number().int().positive(), reference: z.string().min(1), urgent: z.boolean() }) })` — the
    exact `{ report: { id, reference, urgent } }` the person's route answers `201` with, never the
    details text, reported user, message or request.
  - `agentSafetyReportsResponseSchema = z.strictObject({ reports: z.array(z.strictObject({ id:
    z.number().int().positive(), reason: z.string(), status: z.string(), urgent: z.boolean(),
    createdAt: z.iso.datetime() })) })` — the same five fields
    `listMySafetyReports` returns (`server/db.ts:1331-1334`), `createdAt` as an ISO string like
    the notifications route, newest first, never a reporter id, detail text, reported user, message
    or admin note.
  - `AGENT_ERROR.safetyReportsScope` (`"This agent cannot file safety reports"`),
    `AGENT_ERROR.safetyReportsUnavailable` (`"Safety reports are unavailable right now. Try again in
    a moment."`) and `AGENT_ERROR.safetyReportsInvalid` (`"Check your report and try again."`) —
    plain sentences with a next step, beside the blocks and feedback sentences (`:736`, `:782`).
- **`server/seekerAgentRoutes.ts`**: add `GET /api/agent/v1/safety-reports` and `POST
  /api/agent/v1/safety-reports` beside the block routes (`:2534-2617`) or the feedback routes
  (`:4357`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch is off)
  and a route-level `rateLimit` limiter (60/min, the same `paymentLimit` handler as `creditsLimit`
  — 429 with the agent rate-limit sentence):
  - **`GET /api/agent/v1/safety-reports`**: `agentGuard(req, res, "agent.safety_reports_read")`;
    **any live grant** may read the grant owner's own reports (read-only, matching the person's
    `mine` route and the blocks read); call `deps.safetyReports.list(grant.userId)`; missing dep or
    store error → `503 { error: AGENT_ERROR.safetyReportsUnavailable }`; success → `200` no-store
    `agentSafetyReportsResponseSchema.parse({ reports })`; record an agent event (`action:
    "agent.safety_reports_read"`, success/failure) with outcome only.
  - **`POST /api/agent/v1/safety-reports`**: `agentGuard(req, res, "agent.safety_report_create")`;
    needs the existing `send` scope (`!grant.canSend` → `403 { error:
    AGENT_ERROR.safetyReportsScope }`, the same rule as filing feedback or a block); parse the body
    with `agentSafetyReportCreateSchema` (invalid → `400 { error:
    AGENT_ERROR.safetyReportsInvalid }`); call `deps.safetyReports.create(grant.userId, parsed.data)`
    wired to the person's own `createSafetyReport` (same six reasons, same ownership checks, same
    2,000-character details trim, same 20-a-day cap, same reference); store refusal → `400` with the
    store's own plain sentence, missing dep or other failure → `503 { error:
    AGENT_ERROR.safetyReportsUnavailable }`; success → `201` no-store
    `agentSafetyReportCreatedSchema.parse({ report })`. An agent block stays its own route: filing a
    report never blocks anyone, and blocking still goes through `POST /api/agent/v1/blocks`
    (`AGENT-ACT-blocks`, D-722). The route is not idempotent — like the person's own `POST
    /api/safety-reports`, a retry files a second report inside the same 20-a-day cap; never promise a
    replay.
  - add the `safetyReports` dep (`{ list: (userId: number) => Promise<…>; create: (userId: number,
    input: …) => Promise<{ id: number; reference: string; urgent: boolean }> }`) to
    `SeekerAgentRouteDeps` beside `blocks` (`:481`), documented as the same store the person's
    routes use.
  - record an agent event (`action: "agent.safety_report_create"`, success/denied/failure) whose
    detail is the filed report id only (`report <id>`) — never the reason, the details text, the
    reported user, message or request id; a refusal detail is a fixed word (`invalid body`), never
    the store's sentence.
- **`server/seekerAgentDeps.ts`**: import `createSafetyReport` and `listMySafetyReports` from
  `./db` (`:7`) and wire `safetyReports: { list: userId => listMySafetyReports(userId), create:
  (userId, input) => createSafetyReport(userId, input) }` in `createSeekerAgentSourceDeps()`
  (`:252`), beside `blocks` (`:437`); never a second validator, reason list or rate cap.
- **`server/seekerAgentSafetyReports.test.ts`** (new, red first; scaffold from
  `server/seekerAgentBlocks.test.ts`): agent switch off → 404; missing/invalid/revoked key → 401;
  lookup-only and draft-only grants read the owner's reports and get `403
  AGENT_ERROR.safetyReportsScope` on `POST`, a `send` grant files; the store is called with
  `grant.userId` only (never another account's id) and the exact parsed body; `POST` answers `201`
  `{ report: { id, reference, urgent } }` and never echoes details or a reported user; the store's
  refusal sentence answers `400`, missing dep and store failure answer `503
  AGENT_ERROR.safetyReportsUnavailable`; `GET` answers `{ reports }` with only the five fields and
  ISO `createdAt`, no-store; the audit event carries only the report id and no reason or details
  text; rate limit 429; `Cache-Control: private, no-store`.
- **`client/public/llms.txt`**: in the acting paragraph (`:66`) replace the sentence "A block hides
  both people everywhere, and safety reports stay in the person's own signed-in session" with the
  truthful rule: a block hides both people everywhere; a live grant reads the grant owner's own
  safety reports (`GET /api/agent/v1/safety-reports` → `{ reports }` with `id, reason, status,
  urgent, createdAt`, newest first, only the owner's own) and filing one needs the `send` scope
  (`POST /api/agent/v1/safety-reports` with `reason` one of the six the public `GET
  /api/safety-report-reasons` lists, optional `details` up to 2,000 characters, `referralRequestId`
  from the owner's own conversation, `reportedUserId` of another member or `messageId` in the
  owner's own conversation, optional `urgent`), answers `201 { report: { id, reference, urgent } }`,
  follows the person's own validation and 20-a-day cap, files a second report on a retry, and never
  tells the other person who reported them; admin review stays in the admin's own session. Add
  `/safety-reports` to the `/api/agent/v1/*` path list in the same paragraph.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the blocks route pins for the two paths,
  the `send` rule, the six public reasons and the truthful sentence (no "stay in the person's own
  signed-in session").
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1362-AGENT-ACT-safety-reports.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, person route, admin route, UI, switch, environment key, dependency, price,
money, login, identity, privacy-text, legal-text or ranking-order change. The person's `/report`
page, `GoalReport`, `POST /api/safety-reports`, `GET /api/safety-reports/mine`,
`GET /api/safety-report-reasons`, `createSafetyReport`, `listMySafetyReports`,
`SAFETY_REPORT_REASONS`, the reason strings, the block routes, the MCP tools and the admin
`/api/admin/safety-reports` routes stay unchanged.

## 10/10 precheck (D-437)

- **Any person acting through an assistant:** with any live grant the assistant reads the person's
  own safety reports; with a `send` grant it files one with the same six reasons, ownership checks
  and 20-a-day cap as the person's `/report` page; without a live grant, 401; with the agent switch
  off, 404; a store refusal returns the store's plain 400 sentence and a store failure a typed 503
  with a next step.
- **Privacy and truth:** only the grant owner's own reports leave the `GET` route, in the same five
  fields the person's `mine` route answers; no reporter id, detail text, reported user, message,
  request or admin note is exposed; the other person is never told who reported them and no copy
  promises review, timing, an outcome or an intervention; the audit event names only the report id
  and no reason or detail text; `Cache-Control: private, no-store`.
- **Person routes unchanged:** `/report`, `POST /api/safety-reports`, `GET
  /api/safety-reports/mine`, `GET /api/safety-report-reasons`, the store's validation, reasons and
  cap, the block routes and the admin review behave exactly as today; no public response gains a
  field.
- **Failure stays honest:** agent switch off → 404; missing/invalid/revoked grant → 401; missing
  `send` scope → 403 with the agent's own sentence; invalid body → 400; a store refusal → 400 in
  the store's words; missing dep or store failure → 503 typed sentence; no silent drop and no
  invented report.

## Out of scope

Blocking the other participant in the same call (that is `POST /api/agent/v1/blocks`, D-722),
admin review or decisions (`/api/admin/safety-reports/*`), any change to the six reasons or the
20-a-day cap, any MCP tool, any new scope, any schema or migration, any switch or environment key,
and any change to the person UI, the block routes or the report copy.

## Status

- Registered by CEO review (D-1058), 22 Dec 2026, main `155331929`; build pending.
- AGENT-ACT-safety-reports: done — dff84539c — deepseek-v4.1-flash · c632 — 2026-12-22 — branch agent/queue/agent-act-safety-reports (D-443 (2), D-1058). Adds `GET /api/agent/v1/safety-reports` and `POST /api/agent/v1/safety-reports` behind the existing agent switch, `agentGuard` and a route-level `safetyReportLimit`: any live grant reads the owner's own reports through `deps.safetyReports.list` wired to `listMySafetyReports` as the strict five-field whitelist `{ id, reason, status, urgent, createdAt }` newest first, no-store; filing needs the `send` scope (403 `AGENT_ERROR.safetyReportsScope`), accepts the strict create schema (six public reasons, optional details up to 2,000 characters, own referral request, another member, own message or urgent), calls `createSafetyReport` with `grant.userId` only, answers `201 { report: { id, reference, urgent } }` no-store and follows the store's 400 refusal sentence and 20-a-day cap; missing dep or store failure answers 503 `AGENT_ERROR.safetyReportsUnavailable`. One audit event per call (`agent.safety_reports_read` / `agent.safety_report_create`) names only the report id, the missing-scope sentence, or the fixed words `invalid body` / `store refusal`, never the reason, details text, reported user, message or request. `shared/seekerAgents.ts` adds the strict create/created/list schemas and the three `AGENT_ERROR` sentences; `server/seekerAgentDeps.ts` wires `safetyReports` to the same store the person's routes use; `client/public/llms.txt` states the grant routes and the `send` rule, and `scripts/llmsTxt.test.ts` pins both paths, the send rule, the six public reasons and the truthful sentence. Privacy and truth: only the grant owner's five fields leave the GET route, the other person is never told who reported them, no copy promises review, timing, an outcome or an intervention, and admin review stays in an administrator's own signed-in session. No schema, migration, person route, admin route, UI, switch, environment key, dependency, price, money, login, identity, privacy-text, legal-text or ranking-order change; the person routes, six reasons, block routes, MCP tools and admin review are unchanged. Proof: 17 red-first tests in `server/seekerAgentSafetyReports.test.ts` fail before the routes then pass (17/17); `scripts/llmsTxt` 50/50, `server/seekerAgents` 28/28, `server/seekerAgentBlocks` 19/19; `pnpm check` 0, `pnpm build` 0, scope-check 9 owned paths. Unverified until deploy: live GET and POST `/api/agent/v1/safety-reports` with an unknown valid-shaped key answer 401 (not 404) and live `/llms.txt` names the routes.

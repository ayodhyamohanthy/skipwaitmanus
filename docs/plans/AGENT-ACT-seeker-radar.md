# AGENT-ACT-seeker-radar: an agent acting for a seeker cannot read the signed-in `/radar` home (D-443)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-61000.md) · `agent/queue/agent-act-seeker-radar` · no dependencies. Implementation needs a separate assignment.

**Human:** `/radar` is the signed-in seeker's home: it lists the companies they are tracking from their saved alerts, Open to referrals consent and requested companies, with insider and circle coverage, their latest request state and any new roles since their last visit. A seeker asks their assistant "what is on my radar?", "any new roles at the companies I am tracking since last week?" or "which of my targets has a verified insider?" The assistant can call the separate reads, but there is no agent route for the composed radar payload the page shows.

## Evidence (30 Dec 2026, origin/main `9d294bfb19`; live reads on https://skipwait.me, API commit `508e36cb77`)

- **The person read.** `client/src/pages/goal/radar/GoalRadar.tsx:40-41` fetches `GET /api/seeker/radar` with the last visit time as `since` (`:128`, `RADAR_LAST_VISIT_KEY`), rendering the strict `seekerRadarSchema` (`{ generatedAt, since, targets: [{ slug, name, sources, insiderCoverage, circleCoverage, requestState, newRoles, newRolesSince }] }`, `shared/seekerRadar.ts:64-70`). `server/seekerRadarRoutes.ts:210-227` reads `deps.resolveIdentity(req)` only, answers 401 `Sign in to see your radar.` (`SEEKER_RADAR_SIGN_IN_ERROR`, `shared/seekerRadar.ts:20`) without a session, validates the strict `{ since? }` query (`shared/seekerRadar.ts:73-74`) with a 30-day clamp (`:16-18`), loads with `loadSeekerRadarFromDb` (`:210` default) and parses `seekerRadarSchema`. The registration is session-only (`registerSeekerRadarRoutes(app, { resolveIdentity })`, `server/_core/index.ts:434`).
- **No agent path.** `server/seekerAgentRoutes.ts` registers 165 `/api/agent/v1/*` routes and none names radar (0 matches in `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`); `client/public/llms.txt` and `client/public/llms-full.txt` never mention radar (0 matches).
- **Live probes, 30 Dec 2026**, with a well-formed unknown `swa_` grant bearer (`swa_` + 64 zeros):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/me` (control: agent portal and route live) | `401 {"error":"This agent key is not valid"}` |
| `GET https://skipwait.me/api/seeker/radar` (same bearer) | `401 {"error":"Sign in to see your radar."}` (session-only read; the grant bearer is ignored) |
| `GET https://skipwait.me/api/agent/v1/radar` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/health/ready` | `200 {"ok":true,"state":"ready","service":"skipwait-api","commitSha":"508e36cb775b568aa1f4b8fca5e9971ddfae661c"}` |

- **Not covered** (30 Dec 2026, origin/main `9d294bfb19`; `docs/plans/rows/`, `docs/decisions/` and all open pull requests' files checked): rows naming radar are `SHELL-signin-cta-return` (D-1349, done; signed-out CTA return) and page-copy rows only; no row, packet, decision or open PR names an agent radar read, and no open PR touches `server/seekerRadarRoutes.ts`, `shared/seekerRadar.ts` or `client/src/pages/goal/radar/`.

## What to build (`owns`)

`server/seekerRadarRoutes.ts`, `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentSeekerRadar.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`server/seekerAgentRoutes.ts`** — add `GET /api/agent/v1/radar` beside the other seeker reads, behind `deps.enabled()` and the agent switch (404 `{ error: "Not found" }` when either is off), `agentGuard(req, res, "agent.seeker_radar_read")` and an explicit route-level 60/min limiter (existing 429 handler):
  - any live grant (read-only own data); optional strict `since` parsed with `seekerRadarQuerySchema` and clamped with the same `resolveRadarSince` rule (an invalid or unknown query parameter → `400` with a typed `AGENT_ERROR.seekerRadarQuery` sentence);
  - calls the same `loadSeekerRadarFromDb` (`server/seekerRadarRoutes.ts`) on the grant owner's user id with `now`, and answers `200` no-store with `seekerRadarSchema.parse(radar)` — the exact payload the person's `/radar` gets; loader failure or missing dep → `503 { error: AGENT_ERROR.seekerRadarUnavailable }`;
  - record one agent event (`action: "agent.seeker_radar_read"`, outcome only) — never company slugs, role titles, sources, coverage or request state;
  - add the `seekerRadar` dep (`{ load: (input: { userId: number; since: string; nowMs: number }) => Promise<SeekerRadar> }`) to `SeekerAgentRouteDeps`.
- **`server/seekerRadarRoutes.ts`** — export `loadSeekerRadarFromDb` (or a small wrapper) and the shared defaults the agent route needs, so the query, clamp, caps and coverage rules stay single-sourced; export `resolveRadarSince` from `shared/seekerRadar.ts` if it lives there already; do not change the person's route, its 401 sentence, status codes or body.
- **`server/seekerAgentDeps.ts`** — wire `seekerRadar: { load: loadSeekerRadarFromDb }` in `createSeekerAgentSourceDeps()`, always on the grant owner's user id.
- **`shared/seekerAgents.ts`** — add `AGENT_ERROR.seekerRadarUnavailable` (e.g. `"Your radar is unavailable right now. Try again in a moment."`) and `AGENT_ERROR.seekerRadarQuery` (e.g. `"Use only a since date in the past 30 days."`) beside the other scope/unavailable sentences; reuse `seekerRadarSchema` from `@shared/seekerRadar`.
- **`server/seekerAgentSeekerRadar.test.ts`** (new, red first; scaffold from `server/seekerRadarRoutes.test.ts` and the nearest agent read test): agent switch off → 404 before identity or store work; missing/invalid/revoked/expired key → 401; lookup-only, draft-only and send grants each read the owner's own radar (assert the loader receives `grant.userId`, never another id); response parses by `seekerRadarSchema`; no `since` uses the default window, an older `since` clamps to 30 days, malformed or unknown query 400; circles off keeps `circleCoverage: null` (the loader rule unchanged); loader failure 503 `AGENT_ERROR.seekerRadarUnavailable`; rate limit 429; no-store; audit event carries outcome only; no POST/PUT/PATCH/DELETE radar route exists.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — add reading the person's own radar (target companies from their saved alerts, Open to referrals consent and requested companies, new roles since a dated window, insider and circle coverage and latest request state) to the acting sentence (`llms.txt:51`, `llms-full.txt:47`), add `/radar` to the `/api/agent/v1/*` route line of both files (`llms.txt:67`, `llms-full.txt:50`), and add a short rules paragraph; both files must carry the route because the D-9995 parity test (`scripts/llmsTxt.test.ts:1392-1419`) compares the two route lists.
- **`scripts/llmsTxt.test.ts`** — pin the new route and the truthful acting sentence in both files, beside the existing agent route pins.

**Not in scope:** no change to the person's `/api/seeker/radar` route, its 401 sentence, query clamp, caps (50 targets, 5 roles per company, 30-day `since`), coverage rules or `seekerRadarSchema`; no change to `GoalRadar` or any UI; no other agent route; no schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy or legal text.

## 10/10 precheck (D-437)

- **Any signed-in seeker who uses a connected assistant:** the assistant reads the same composed radar the `/radar` home shows, with the same caps, clamp, coverage and request state, and never a company or role the person is not tracking.
- **Truth (D-153):** the payload comes from the same loader and `seekerRadarSchema`; the llms sentence says exactly what the route does, including the optional `since` and the cited sources.
- **Money and consent:** free, read-only; any live grant; the agent acts only on the grant owner's own lists; the person can revoke the grant at once; audit detail carries only the outcome.
- **Failures stay honest:** switch off 404; invalid/revoked/expired key 401; bad `since` 400 typed; loader failure 503 typed; rate limit 429; no silent empty radar.
- **Privacy:** only the grant owner's own radar leaves the route; never another person's alerts, consent, requests, circles or coverage.

## Never

- Add a second radar query, clamp, cap or coverage rule; call the same loader and schema the person's route uses.
- Let an agent read another person's radar or a company the person is not tracking.
- Change the person's `/api/seeker/radar` route, `GoalRadar`, `shared/seekerRadar.ts` schemas or the coverage rules.
- Add a schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Acceptance

- Red-first `server/seekerAgentSeekerRadar.test.ts` fails before the route and passes after; `scripts/llmsTxt.test.ts` passes with the new pins and the D-9995 parity pin unchanged; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh` and `node scripts/check-deploy-triggers.mjs` pass; required CI green on the exact head (D-082).
- A served readback after release shows `GET https://skipwait.me/api/agent/v1/radar` answers `401 {"error":"This agent key is not valid"}` to a well-formed unknown grant bearer (route exists), `/llms.txt` and `/llms-full.txt` both name `/radar`, and the person's `/api/seeker/radar` response is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- D-61000, D-443, D-178, D-141, D-153, D-437, D-434, D-200, D-085, D-515.
- `shared/seekerRadar.ts:14,16-20,64-70,73-74`; `server/seekerRadarRoutes.ts:200-227`; `server/_core/index.ts:434`; `server/seekerAgentRoutes.ts` (165 `/api/agent/v1/*` routes; none radar); `client/src/pages/goal/radar/GoalRadar.tsx:40-41,128`; `client/public/llms.txt:51,67`; `client/public/llms-full.txt:47,50`; `scripts/llmsTxt.test.ts:1392-1419`; live reads 30 Dec 2026 (`https://skipwait.me/api/health/ready` `508e36cb77`; `/api/seeker/radar`; `/api/agent/v1/radar`); origin/main `9d294bfb19`.

## Status

- AGENT-ACT-seeker-radar: done — fb6d586a7d — DeepSeek 4.1 Flash · 97ea — 2026-12-30 — branch agent/queue/agent-act-seeker-radar — GET /api/agent/v1/radar (any live grant, same exported loadSeekerRadarFromDb and seekerRadarSchema, strict optional since with the 30-day clamp, 404 switch-off including repeated disabled reads, 400 AGENT_ERROR.seekerRadarQuery, 503 AGENT_ERROR.seekerRadarUnavailable, 60/min limiter, outcome-only audit agent.seeker_radar_read); llms.txt/llms-full.txt document the route and acting sentence with llmsTxt pins; server/seekerAgentSeekerRadar.test.ts 12/12, server/seekerRadarRoutes.test.ts 10/10, scripts/llmsTxt.test.ts 97/97; pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build pass; PR #7025; exact-head CI and served readback follow.

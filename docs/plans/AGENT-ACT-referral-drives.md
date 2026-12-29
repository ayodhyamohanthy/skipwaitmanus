# AGENT-ACT-referral-drives: a verified employee's 30-day referral drive has no agent path (D-443)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-87000.md) · `agent/queue/agent-act-referral-drives` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified employee tells their assistant "publish a referral drive for my team's open roles", "add Priya as co-host" or "close my drive, I changed jobs". The assistant can create wall links, personal invites and wall posts under the person's grant, but it cannot publish, read, co-host or close a referral drive: the person routes are session-only and the agent path answers 404. D-443 (2) says every action a signed-in person can take has an agent path, and no decision keeps drives person-only.

## Evidence (30 Dec 2026, origin/main `e0a90093f8`; live reads on https://skipwait.me, API/web commit `508e36cb77`)

- **The person actions are live.** `REFERRAL_DRIVES_ENABLED = true` (`shared/clientRouteFlags.ts:9`). `POST /api/drives` publishes (`server/referralDrivesRoutes.ts:199-225`; client `client/src/pages/goal/drives/GoalCreateDrive.tsx:36,161`), `GET /api/drives` lists active drives publicly (`:227-243`), `GET /api/drives/:slug` reads one (`:245-264`; client `GoalReferralDrive.tsx:44`), `POST /api/drives/co-host` joins a colleague as co-host (`:266-287`; client `GoalReferralDrive.tsx:39,111`) and `POST /api/drives/:slug/close` closes the owner's drive (`:289-308`). Live probes: `GET https://skipwait.me/api/drives` → `200 {"drives":[]}`; `GET https://skipwait.me/api/health/ready` → `200` `commitSha` `508e36cb775b568aa1f4b8fca5e9971ddfae661c`.
- **The person routes are session-gated.** Every write calls `signedIn` (`server/referralDrivesRoutes.ts:128-142`), `verified` (work-email proof, `:145-159`) and `sessionPasses` (work-email-code session proof, `:162-180`); `resolveIdentity` is the session resolver, never the D-141/D-443 grant bearer.
- **Contracts and store are ready to reuse.** `shared/referralDrives.ts:56-62` `referralDriveCreateSchema` (title, team summary, 1–10 roles, `publishAttestation: true`, versioned RFC-UUID `idempotencyKey`), `:67` `referralDriveCoHostJoinSchema`, `:81-97` strict `publicReferralDriveSchema` (no actor ids, emails, co-host list or money fields); `server/referralDrivesStore.ts:40-46` exposes `publish`, `readPublic`, `listPublic`, `joinCoHost` and `close`.
- **The agent API has no drives route.** Live with a well-formed unknown grant bearer (`swa_` + 64 zeros): `GET https://skipwait.me/api/agent/v1/drives` → `404 {"error":"Not found"}` while the control `GET https://skipwait.me/api/agent/v1/me` → `401 {"error":"This agent key is not valid"}` (the grant API is live and a valid key reaches handlers). Code: `grep -rn "api/agent/v1" server --include='*.ts' | grep -i drive` and `grep -n drive server/seekerAgentRoutes.ts` both return nothing, and no `/api/agent/v1/drives*` route exists among the agent route literals.
- **`llms.txt` documents the public read, not an acting route.** `client/public/llms.txt:37` mentions the wall's 30-day referral drives and `:57` documents the read-only public `GET /api/drives`; the acting section (`:67`) and route list name no drives route.
- **The parallel verified-referrer actions already have agent routes.** `AGENT-ACT-wall-link` (D-5000, `server/seekerAgentRoutes.ts:5609-5694`), `AGENT-ACT-personal-invite` (D-983), `AGENT-ACT-employer-post-role` (D-45000) and `AGENT-ACT-opportunity-wall-manage` (D-49500) wrap the same public building blocks with the `send` scope; none covers drives.
- **Not covered** (30 Dec 2026, origin/main `e0a90093f8`; every row in `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): no row, packet, decision or open PR names an agent path for referral drives. `DRIVE-contracts-migration`, `DRIVE-backend`, `DRIVE-ui`, `DRIVE-release` (D-545, D-568) and `DRIVE-referrer-gate` / `REFER-drive-verify-return` (D-936, D-1600) built and released the person feature; `AGENT-READ-robots-public-reads` (D-1371) made `/api/drives` reader-allowed; no open PR touches `server/referralDrivesRoutes.ts`, `server/referralDrivesStore.ts` or the drives pages.

## What to build (`owns`)

`server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentReferralDrives.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`server/seekerAgentRoutes.ts`** — add the drives routes beside the wall-link routes (`:5609-5694`) over the same store and contracts, behind `deps.enabled()` and the `REFERRAL_DRIVES_ENABLED` switch (404 `{ error: "Not found" }` when either is off, mirroring the person routes' `not_available`), each with an explicit route-level 60/min limiter (existing 429 handler):
  - `GET /api/agent/v1/drives` — any live grant: the same public active list (`listPublic`, `publicReferralDrivesResponseSchema`); unavailable store → 503 typed sentence.
  - `GET /api/agent/v1/drives/:slug` — any live grant: the same public drive (`readPublic`, `publicReferralDriveSchema`; 404 unknown or expired slug).
  - `POST /api/agent/v1/drives` — `send` scope (`grant.canSend`; without it 403 typed sentence and never calls the store): parse with the existing `referralDriveCreateSchema`, call the same `publish` store path with the grant owner's user id (verified-work-email and company-employee checks and the `idempotencyKey` replay/conflict rules stay single-sourced in the store): `201` new / `200` replay, `400` invalid input, `403` not verified / not an employee of the company, `409` operation conflict, `503` unavailable.
  - `POST /api/agent/v1/drives/co-host` — `send` scope: `referralDriveCoHostJoinSchema` through the same `joinCoHost` path (`201` joined / `200` already), same verified-colleague and company rules.
  - `POST /api/agent/v1/drives/:slug/close` — `send` scope: the same `close` path and `{ slug, state: "closed" }` receipt (`closeReceiptSchema`), same owner/role rules as the person route.
  - Audit one event per call (`agent.referral_drive_list`, `agent.referral_drive_read`, `agent.referral_drive_publish`, `agent.referral_drive_co_host`, `agent.referral_drive_close`) naming only the action and outcome — never the title, team summary, roles, person, email, token or a full URL.
- **`server/seekerAgentDeps.ts`** — add a `referralDrives` dep (`enabled`, `publish`, `readPublic`, `listPublic`, `joinCoHost`, `close`) wired to `REFERRAL_DRIVES_ENABLED` and `createReferralDriveStore(getDb)`, on the grant owner's user id, and return it from `createSeekerAgentSourceDeps`.
- **`shared/seekerAgents.ts`** — add the typed `AGENT_ERROR` sentences for the drives routes (scope, invalid input, verified/employee-only, conflict, unavailable, not found) beside the wall-link sentences.
- **`server/seekerAgentReferralDrives.test.ts`** (new, red first; scaffold from `server/seekerAgentWallLink.test.ts`): agent switch off and referral-drives switch off → 404 before identity or store work; missing/invalid/revoked/expired key → 401; any live grant lists and reads public drives; a lookup-only or draft-only grant reads and gets 403 on publish/co-host/close without calling the store; a `send` grant publishes with the strict schema, replays the same key 200 and conflicts 409, co-hosts and closes through the same store (assert `grant.userId` only); unverified account 403 and non-employee 403; invalid input 400; store failure 503; rate limit 429; responses are no-store and parsed by the strict shared schemas; audit events carry only outcome; the person's `/api/drives*` routes and their tests are unchanged.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — add publishing, reading, co-hosting and closing a referral drive under the person's grant (any live grant reads; the `send` scope writes; same rules as the person) to the acting sentence (`llms.txt:67`, `llms-full.txt:47-50`) and add the `/drives` agent routes to the `/api/agent/v1/*` route line of both files. Both files must carry the same route list: the D-9995 parity test (`scripts/llmsTxt.test.ts`) asserts every agent route on `llms.txt`'s route line is on `llms-full.txt`'s.
- **`scripts/llmsTxt.test.ts`** — pin the drives route paths and the truthful drive sentence in both files beside the existing agent pins (do not weaken the D-9995 parity pin).

**Not in scope:** no change to drive contracts, store rules, TTL, role limits or company verification; no change to the person's `/api/drives*` routes or their session gate (existing tests stay green); no new scope, schema, migration, switch, environment key, dependency, price, money, refund, login rule, identity, privacy or legal text; no change to the drives pages.

## 10/10 precheck (D-437)

- **Any verified employee with a connected assistant**, keyboard and screen-reader users included: the assistant can list/read drives, publish one with 1–10 roles, co-host and close it when the person asks, with the same rules the `/drives/new` and `/drive/:slug` pages apply; the person can still do every action by hand.
- **Truth (D-153):** the route shapes and rules come from the same store and strict search contracts the person routes use; the llms sentences say exactly what the routes do, including the `send` scope and the off switch.
- **Money and consent:** free; no price or credit change; the public reads need any live grant and the writes need the existing `send` scope (no new scope); the agent acts only on the grant owner's own drive and the person can revoke the grant at once; audit detail carries only the outcome.
- **Failures stay honest:** missing scope, invalid body, conflicting replay, unavailable store, switch off, revoked/expired/paused grant and rate limit each answer a typed error with the next step; nothing is reported published, co-hosted or closed when the store did not do it.
- **Privacy:** the public drive view stays the strict allow-list (no actor, emails, co-host list or money fields); no other person's rows are returned or audited; no title, role or note text enters logs.

## Never

- Add a second drive store, a second create schema, a second co-host or close rule; call the same `createReferralDriveStore` methods the person's routes call.
- Let an agent read or change another person's drive, or write without the `send` scope.
- Change the person's `/api/drives*` routes, the drive contracts, the TTL or the drives UI copy.

## Acceptance

- Red-first `server/seekerAgentReferralDrives.test.ts` fails before the routes and passes after; `scripts/llmsTxt.test.ts` passes with the new pins and the D-9995 parity pin unchanged; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh` and `node scripts/check-deploy-triggers.mjs` pass; required CI green on the exact head (D-082).
- A served readback after release shows `GET https://skipwait.me/api/agent/v1/drives` answers `401 {"error":"This agent key is not valid"}` to a well-formed unknown grant bearer (route exists), `GET https://skipwait.me/llms.txt` and `/llms-full.txt` both name the drives agent routes, and the person's `/api/drives*` routes keep their status codes.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- D-87000, D-443, D-178, D-141, D-177, D-476, D-545, D-568, D-5000, D-983, D-45000, D-49500, D-9995, D-153, D-437, D-434, D-200, D-085, D-515.
- `shared/referralDrives.ts:56-62,67,81-97`; `shared/clientRouteFlags.ts:9`; `server/referralDrivesRoutes.ts:128-180,199-308`; `server/referralDrivesStore.ts:40-46`; `client/src/pages/goal/drives/GoalCreateDrive.tsx:36,161`; `client/src/pages/goal/drives/GoalReferralDrive.tsx:39-44,111`; `server/seekerAgentRoutes.ts:5609-5694` (agent wall-link precedent); `client/public/llms.txt:37,57,67`; live reads 30 Dec 2026 (`https://skipwait.me/api/drives` 200; `/api/agent/v1/drives` 404; `/api/agent/v1/me` 401; `/api/health/ready` `508e36cb77`); origin/main `e0a90093f8`.

## Status

- AGENT-ACT-referral-drives: registered by the CEO review (D-87000), 30 Dec 2026 — row `docs/plans/rows/87000-AGENT-ACT-referral-drives.json`, `status: todo`, `syncedTo: D-87000`.
- AGENT-ACT-referral-drives: in progress — DeepSeek · 45000 — 2026-12-30 — branch agent/queue/agent-act-referral-drives.

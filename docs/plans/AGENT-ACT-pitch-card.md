# AGENT-ACT-pitch-card: an agent acting for a seeker cannot read the shaped pitch-card prefill the `/ask` panel builds from (D-443)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-49000.md) · `agent/queue/agent-act-pitch-card` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker tells their assistant "start my pitch card for this role from my profile". The `/ask` page and the Explore ask drawer build a device-only pitch card from a strictly shaped prefill of the seeker's own real facts (skills, current company, target roles, location). The route's own comment says it is the agent read path under the person's own grant (D-443), but the route is session-only and no agent route exists, so the assistant can read the raw profile row but not the shaped prefill the panel validates against.

## Evidence (30 Dec 2026, origin/main `0cc14672bb`; live reads on https://skipwait.me, API commit `e9905f70c7`)

- **The person action is live.** `/ask` mounts `PitchCardPanel` (`client/src/pages/Ask.tsx:333`) and the Explore ask drawer mounts it too (`client/src/pages/explore/AskDrawer.tsx:415`); `PitchCardPanel.tsx:41-80` fetches `PITCH_CARD_PATH` (`GET /api/pitch-card`, `shared/pitchCard.ts:12`) through the session and builds the card on the device. The response is the strict `pitchCardPrefillResponseSchema` (`{ prefill: { skills, currentCompany, targetRoles, location } }`, `shared/pitchCard.ts:108-119`). `server/pitchCardRoutes.ts:69-91` shapes the profile row through `shapePitchCardPrefill` (skills split on `,;`/newline and deduped, `openTo` JSON parsed into target roles, location falling back to `searchCity`, blanks left empty, HTML tags and control characters dropped).
- **The comment claims an agent path that does not exist.** `server/pitchCardRoutes.ts:7-8`: "The same endpoint is the agent read path under the person's own grant (D-443)." But `registerPitchCardRoutes(app, { resolveIdentity })` (`server/_core/index.ts:408`) passes the session resolver only, never the grant bearer (`server/referrerSearchRoutes.ts:178-186` is the pattern that accepts both); `server/seekerAgentRoutes.ts` registers 163 `/api/agent/v1/*` routes and none is `/pitch-card` (0 matches for pitch-card); `client/public/llms.txt` and `client/public/llms-full.txt` never mention a pitch card (0 matches).
- **Live probes, 30 Dec 2026**, with a well-formed unknown `swa_` grant bearer (`swa_` + 64 zeros):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/me` (control: agent portal and route live) | `401 {"error":"This agent key is not valid"}` |
| `GET https://skipwait.me/api/pitch-card` (same bearer) | `401 {"error":"Sign in to see your pitch card details"}` (session-only read; the grant bearer is ignored) |
| `GET https://skipwait.me/api/agent/v1/profile` (same bearer; the raw profile route exists) | `401 {"error":"This agent key is not valid"}` |
| `GET https://skipwait.me/api/agent/v1/pitch-card` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/health/ready` | `200 {"ok":true,"state":"ready","service":"skipwait-api","commitSha":"e9905f70c73b9b5793f83756dce4071b05ca4bad"}` |

- **Not covered** (30 Dec 2026, origin/main `0cc14672bb`; `docs/plans/rows/`, `docs/decisions/` and all open pull requests' files checked): the only row naming the pitch card is the done build row `PITCH-card` (row 1038); no row, packet, decision or open PR names an agent pitch-card path, and no open PR touches `server/pitchCardRoutes.ts` or `client/src/components/pitch-card/`.

## What to build (`owns`)

`server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `server/pitchCardRoutes.ts`, `shared/seekerAgents.ts`, `server/seekerAgentPitchCard.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`server/seekerAgentRoutes.ts`** — add `GET /api/agent/v1/pitch-card` beside the smart-pitch route (`:3981-4010`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch is off), `agentGuard(req, res, "agent.pitch_card_read")` and a route-level 60/min limiter (existing 429 handler):
  - any live grant (no scope needed; read-only own facts);
  - calls `deps.pitchCard.read(grant.userId)`, which loads the same `profiles` row (`skills`, `company`, `openTo`, `location`, `searchCity`) and shapes it with `shapePitchCardPrefill` exactly as the person's route does (`server/pitchCardRoutes.ts:69-92`); success → `200` no-store with `pitchCardPrefillResponseSchema.parse({ prefill })` (the same strict `{ prefill: { skills, currentCompany, targetRoles, location } }` shape); missing dep or store failure → `503 { error: AGENT_ERROR.pitchCardUnavailable }`;
  - record one agent event (`action: "agent.pitch_card_read"`, outcome only) — never skills, current company, target roles or location;
  - add the `pitchCard` dep (`{ read: (userId: number) => Promise<PitchCardPrefill> }`) to `SeekerAgentRouteDeps` beside `smartPitch`.
- **`server/seekerAgentDeps.ts`** — import `shapePitchCardPrefill` from `./pitchCardRoutes` (export it if it is not exported from the module's public surface — it is already `export function shapePitchCardPrefill`) and wire `pitchCard: { read: async (userId) => { ... same profiles select and shapePitchCardPrefill ... } }` in `createSeekerAgentSourceDeps()`; ideally export a shared `loadPitchCardPrefill(userId)` from `server/pitchCardRoutes.ts` and use it in both the person's `loadFromDb` and this dep so the query and shaping stay single-sourced; never a second query or a duplicate shaping rule.
- **`server/pitchCardRoutes.ts`** — extract or export the single `loadPitchCardPrefill(userId)` the person's route already calls (`loadFromDb`), and fix the comment at `:7-8` to say the same shaped prefill serves the agent route (do not change the person's `/api/pitch-card` route, status codes or body).
- **`shared/seekerAgents.ts`** — add `AGENT_ERROR.pitchCardUnavailable` (e.g. `"Your pitch-card details are unavailable right now. Try again in a moment."`) beside the other store-unavailable sentences; reuse `pitchCardPrefillResponseSchema` from `@shared/pitchCard` (never copy its fields into a second schema).
- **`server/seekerAgentPitchCard.test.ts`** (new, red first; scaffold from `server/seekerAgentSmartPitch.test.ts` or the nearest agent test): agent switch off → 404 before identity or store work; missing/invalid/revoked/expired key → 401; lookup-only, draft-only and send grants each read the owner's own shaped prefill (assert the dep receives `grant.userId`, never another id); blanks stay null/empty, skills split and deduped, target roles parsed from `openTo`, location falls back to `searchCity`, HTML tags/control characters dropped; strict schema parse; store failure 503 `AGENT_ERROR.pitchCardUnavailable`; rate limit 429; no-store; audit event carries outcome only; response carries no user id, email, handle or profile row beyond the four prefill fields; no POST/PUT/PATCH/DELETE pitch-card route exists.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — add reading the person's own pitch-card prefill (skills, current company, target roles, location; any live grant; read-only; the card itself stays on the device) to the acting sentence (`llms.txt:51`, `llms-full.txt:47`), add `/pitch-card` to the `/api/agent/v1/*` route line of both files (`llms.txt:67`, `llms-full.txt:50`), and add a short rules paragraph; both files must carry the route because the D-9995 parity test (`scripts/llmsTxt.test.ts:1392-1419`) compares the two route lists.
- **`scripts/llmsTxt.test.ts`** — pin the new route and the truthful acting sentence in both files, beside the existing agent route pins.

**Not in scope:** no change to the person's `/api/pitch-card` route, its response, the pitch card's device storage, `shared/pitchCard.ts` card/draft/brief schemas, the Ask/AskDrawer UI, any other agent route, any schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy or legal text.

## 10/10 precheck (D-437)

- **Any signed-in seeker who uses a connected assistant:** the assistant can read the same strictly shaped real profile facts the `/ask` pitch-card panel starts from, and never invents a value; blanks stay blank.
- **Truth (D-153):** the shaped prefill comes from the same load and `shapePitchCardPrefill` the person's route uses; the llms sentence says exactly what the route does and that the card stays on the device.
- **Money and consent:** free, read-only; any live grant; the agent acts only on the grant owner's own profile; the person can revoke the grant at once; audit detail carries only the outcome.
- **Failures stay honest:** switch off 404; invalid/revoked/expired key 401; store unavailable 503 typed; rate limit 429; no silent empty answer.
- **Privacy:** only the four prefill fields leave the route; never a user id, email, handle, headline, bio or other profile field.

## Never

- Add a second profile query or a second shaping rule; call the same `loadPitchCardPrefill` / `shapePitchCardPrefill` the person's route uses.
- Let an agent read another person's prefill, or upload or store a pitch card on the server (the card stays on the device, D-556).
- Change the person's `/api/pitch-card` route, the pitch card UI, `shared/pitchCard.ts` schemas or `server/pitchCardRoutes.ts` ownership.
- Add a schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Acceptance

- Red-first `server/seekerAgentPitchCard.test.ts` fails before the route and passes after; `scripts/llmsTxt.test.ts` passes with the new pins and the D-9995 parity pin unchanged; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh` and `node scripts/check-deploy-triggers.mjs` pass; required CI green on the exact head (D-082).
- A served readback after release shows `GET https://skipwait.me/api/agent/v1/pitch-card` answers `401 {"error":"This agent key is not valid"}` to a well-formed unknown grant bearer (route exists), `/llms.txt` and `/llms-full.txt` both name `/pitch-card`, and the person's `/api/pitch-card` response is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- D-49000, D-443, D-178, D-141, D-153, D-437, D-434, D-200, D-085, D-515, D-556.
- `server/pitchCardRoutes.ts:1-12,69-101`; `shared/pitchCard.ts:12,108-119`; `server/_core/index.ts:408`; `server/seekerAgentRoutes.ts` (163 `/api/agent/v1/*` routes; smart-pitch at `:3981-4010`); `client/src/pages/Ask.tsx:333`; `client/src/pages/explore/AskDrawer.tsx:415`; `client/src/components/pitch-card/PitchCardPanel.tsx:41-80`; `client/public/llms.txt:51,67`; `client/public/llms-full.txt:47,50`; `scripts/llmsTxt.test.ts:1392-1419`; live reads 30 Dec 2026 (`https://skipwait.me/api/health/ready` `e9905f70c7`; `/api/pitch-card`; `/api/agent/v1/pitch-card`); origin/main `0cc14672bb`.

## Status

- AGENT-ACT-pitch-card: done — 793568a7cd — GPT-6 · ffa1 — 2026-12-30 — branch agent/queue/agent-act-pitch-card — GET /api/agent/v1/pitch-card (any live grant, same loadPitchCardPrefill/shapePitchCardPrefill as the person's /api/pitch-card, strict pitchCardPrefillResponseSchema, 404 switch-off, 503 typed unavailable, outcome-only audit); llms.txt/llms-full.txt document the route and rules; server/seekerAgentPitchCard.test.ts + scripts/llmsTxt.test.ts pass (113 tests); pnpm check, design-token audit, migration lint and deploy triggers pass; main merged (llms conflicts keep the opportunity-wall and employer-talent additions); exact-head CI and the served readback remain.

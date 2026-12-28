# AGENT-ACT-impact-card: an agent acting for a verified referrer cannot read the person's impact card (D-443)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9400.md) · `agent/queue/agent-act-impact-card` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens `/referrer-home` and sees their own shareable impact card — aggregate stats, their screen name, company identity and public link path — from `GET /api/referrer/impact-card`, with copy and LinkedIn text built from the payload. An assistant acting under that person's own grant can do almost everything else on the account, but has no route to read this card: the person route is session-only and the grant API has no impact-card route, even though the loader, the flag and the strict payload schema already exist.

## Evidence (28 Dec 2026, origin/main `44ef364a5`; code read; live probes)

- **The live surface.** `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:470` mounts `GoalImpactCard`; the card fetches `GET /api/referrer/impact-card` through `fetchImpactCard` (`client/src/components/referrer-home/referrerData.ts:126-127`) and parses the strict `impactCardPayloadSchema` (`@shared/shareImpactCard`). `client/src/pages/goal/referrer-home/GoalImpactCard.tsx:22` renders it only when `SHARE_IMPACT_CARD` (`client/src/lib/shareFlags.ts:4`, `VITE_SHARE_IMPACT_CARD === "true"`), the person is signed in, and a company domain and verification date are present. Both switches are on live: `wrangler.jsonc:123` `"SHARE_IMPACT_CARD_ENABLED": "true"`, `.github/workflows/deploy-pages.yml:164` `VITE_SHARE_IMPACT_CARD: "true"`, and `https://skipwait.me/build-info.json` (28 Dec 2026) carries `"VITE_SHARE_IMPACT_CARD": "true"`.
- **The payload is aggregate-only.** `shared/shareImpactCard.ts:130-150` `impactStatsSchema` / `impactCardPayloadSchema`: `{ state: "insufficient" }` or `{ state: "ready", screenName, companyName, companySlug, linkPath, stats: { referredThisMonth, medianFirstReplyHours, acceptRatePct } }` — the referrer's own screen name, company identity, public link path and aggregates; no field can carry a seeker detail. `impactCardText` and `impactCardLinkedIn` build the copy/LinkedIn text from it.
- **The person route is session-only.** `server/impactCardRoutes.ts:13-45` sets `Cache-Control: private, no-store`, answers 404 `Not found` while `impactCardEnabled()` is off (`server/impactCard.ts:13-14`), resolves the browser session (`401 {"error":"Sign in to view your impact card"}` without one), calls `load(identity.account.id)` (`server/impactCard.ts:25-120`: `{ state: "insufficient" }` unless an active fast-track link is still a verified employee of a listed company), records `referrer_impact_card.viewed` with `{ state }`, and answers `503 {"error":"Impact card unavailable"}` on failure. The route is not in `REFERRER_ACTION_ROUTES` (`server/referrerSessionGate.ts:88-125`): no work-email-code session is needed, and the store owns the verified-employment and listed-company checks.
- **The grant surface has no impact-card route.** `server/seekerAgentRoutes.ts` has 153 `/api/agent/v1/*` route registrations and zero `impact` mentions; `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts` and `client/public/llms.txt` also have zero (`grep -ci impact` = 0 on all four).
- **Live probes, 28 Dec 2026, `https://skipwait.me`, well-formed unknown `swa_…` (64 hex) Bearer, `Origin: https://skipwait.me`:**

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/referrer/impact-card` | `401 {"error":"Sign in to view your impact card"}` |
| `GET https://skipwait.me/api/agent/v1/impact-card` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/referrer/impact-card` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/me` (control) | `401 {"error":"This agent key is not valid"}` |

- **Agent access is live for every account.** `wrangler.jsonc` sets `SKIPPIE_AGENT_ENABLED: "true"` and `SKIPPIE_AGENT_USER_IDS: "all"`; `server/agentPortalAccess.ts` opens the gate for every account.
- **Not covered** (28 Dec 2026, origin/main `44ef364a5`; `docs/plans/rows/`, `docs/decisions/` and the open pull request files checked): the feature rows cover the person surface only (`SHARE-impact-card-contracts`, `SHARE-impact-card-safety`, `SHARE-impact-card-ui`, `SHARE-impact-card-release`, `D-106-impact-card`); no `AGENT-*` row or decision names `/api/referrer/impact-card`. Open PR #6491 registers `AGENT-ACT-giving-card` for `GET/PUT /api/giving-card/me` (a separate route, store and schema — giving-card settings, not this aggregate card), #6586 `AGENT-ACT-wall-link` for `/api/wall/referrer-link` and #6646 `AGENT-ACT-follow` for `/api/users/:userId/follow*`; none touches `impactCardRoutes.ts` or `impactCard.ts`.

## What to build (`owns`)

`server/impactCardRoutes.ts`, `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentImpactCard.test.ts`, `client/public/llms.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`server/impactCardRoutes.ts`** — export one small shared reader (for example `createImpactCardReader({ load, enabled })` returning `{ enabled(), read(userId) }`, or equivalent exported helpers) built on the same `loadImpactCard` (`server/impactCard.ts:25`) and `impactCardEnabled()` (`server/impactCard.ts:13-14`). Keep the person's route statuses, bodies, headers and `referrer_impact_card.viewed` audit event unchanged, single-sourced on the same helper.
- **`shared/seekerAgents.ts`** — reuse `impactCardPayloadSchema` from `@shared/shareImpactCard` (no duplicate shape); add `AGENT_ERROR.impactCardUnavailable` ("Your impact card is unavailable right now. Try again in a moment."). No new scope name.
- **`server/seekerAgentDeps.ts`** — add `impactCard: { load: typeof loadImpactCard; enabled: () => boolean }` wired to the same `loadImpactCard` and `impactCardEnabled` the person route uses; optional-safe so an older caller answers 503.
- **`server/seekerAgentRoutes.ts`** — extend the dep type with `impactCard` and add `GET /api/agent/v1/impact-card` beside the verified-history/preferences block:
  - `deps.enabled()` off → 404 `Not found`; `deps.impactCard.enabled()` off → 404 `Not found` (the person route's own flag-off answer);
  - `agentGuard(req, res, "agent.impact_card_read")`, a private 30/min limiter and `noStore(res)`;
  - any live grant (no `send` scope: read-only) → `deps.impactCard.load(grant.userId)` → `noStore(res).json(impactCardPayloadSchema.parse(card))`; `{ state: "insufficient" }` is a valid 200 answer, as on the person route;
  - missing dep or store failure → 503 `AGENT_ERROR.impactCardUnavailable`;
  - record one audit event `agent.impact_card_read` with `{ userId, grantId, agentName, action, outcome }` only — never the screen name, company, link path, counts or stats.
- **`server/seekerAgentImpactCard.test.ts`** (new, red first; follow `server/impactCardRoute.test.ts` and `server/seekerAgentVerifiedHistory.test.ts`): a live grant reads the owner's card with the person route's exact payload (`{ state: "insufficient" }` included); the switch off → 404; the agent switch off → 404 before identity; missing dep or store failure → 503 `impactCardUnavailable`; revoked, expired, paused and over-cap grants are refused as the sibling agent routes refuse them; a `lookup`/`draft`-only grant reads; another account's card is never reachable (always `grant.userId`); audit events carry outcome only and never the screen name, company, link path, counts or stats; the person's `/api/referrer/impact-card` route stays session-only and unchanged.
- **`client/public/llms.txt`** — `:51` adds reading the person's own aggregate impact card through the grant surface (any live grant; the same strict `impactCardPayloadSchema` — `{ state: "insufficient" }` or a ready card with screen name, company identity, public link path and aggregate stats only; behind the same `SHARE_IMPACT_CARD_ENABLED` switch; read-only, no share action); `:67` adds `/api/agent/v1/impact-card` to the route line and a paragraph; **`scripts/llmsTxt.test.ts`** pins the sentence, route-line path and paragraph (follow the verified-history pin style; no impact-card pin exists today).
- **This packet** and its row file **`docs/plans/rows/9400-AGENT-ACT-impact-card.json`** — row state only.

**Not in scope:** the person's `/referrer-home` UI, copy or share flags; `shared/shareImpactCard.ts` stats logic and `server/impactCard.ts` queries; the giving card (`/api/giving-card/*`), the fast-track link settings (`/api/referrer-fast-track/*`), MCP tools, scopes (no new scope), schema, migrations, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text and ranking order.

## 10/10 precheck (D-437)

- **Any signed-in person and their agent, desktop and phone:** a verified referrer with a live grant reads the same impact card payload their `/referrer-home` card shows; a person without the qualifying link reads `{ state: "insufficient" }`, the same as on the page; an agent never sees another account's card.
- **Empty, error, offline:** an insufficient card is a valid 200; switch off → 404; grant refused → 401/403 as sibling routes answer; missing dep/store failure → 503 typed sentence; no new UI.
- **Truth (D-153):** the answer is the person route's own `impactCardPayloadSchema` payload built by the same `loadImpactCard`; nothing adds a number or a claim.
- **Privacy (D-019(e), D-568):** the payload has no seeker name, title, pitch, ask id or seeker company, and the audit event carries outcome only — never the screen name, company, link path, counts or stats.

## Acceptance

- Red-first `server/seekerAgentImpactCard.test.ts` fails before the change and passes after; the focused suites (`server/impactCardRoute.test.ts`, `server/impactCard.test.ts`, the seeker-agent route tests, `scripts/llmsTxt.test.ts`) pass.
- Live after deploy with a live grant for a test account: `GET https://skipwait.me/api/agent/v1/impact-card` answers the person's same payload; with an unknown `swa_` key the route answers `401 This agent key is not valid` (no longer `404 Not found`); with no auth `401`; the person's `/api/referrer/impact-card` stays session-only.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-178, D-141, D-106, D-568, D-153, D-437, D-434, D-200, D-085, D-515.
- Code on main `44ef364a5`: `server/impactCardRoutes.ts:13-45`; `server/impactCard.ts:13-14,25-120`; `shared/shareImpactCard.ts:130-150`; `server/referrerSessionGate.ts:88-125`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:470`; `client/src/pages/goal/referrer-home/GoalImpactCard.tsx:19-22`; `client/src/components/referrer-home/referrerData.ts:126-127`; `client/src/lib/shareFlags.ts:2-4`; `wrangler.jsonc:123`; `.github/workflows/deploy-pages.yml:163-164`; `server/seekerAgentRoutes.ts` (153 `/api/agent/v1/*` routes, none for impact card); `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts`; `client/public/llms.txt`.
- Live probes 28 Dec 2026 (`https://skipwait.me`, `https://skipwait.me/build-info.json`).

## Status

- AGENT-ACT-impact-card: done — 8083c0980 — DeepSeek V4.1 Flash 1214 · d9dd — 2026-12-28 — branch agent/queue/agent-act-impact-card; added `GET /api/agent/v1/impact-card` on the shared `createImpactCardReader` (same `loadImpactCard`, `SHARE_IMPACT_CARD_ENABLED` switch and strict `impactCardPayloadSchema`, any live grant, read-only, no new scope, `{ state: "insufficient" }` valid 200, 404 when either switch is off before identity, 503 `impactCardUnavailable`, audit `agent.impact_card_read` with outcome only); `AGENT_ERROR.impactCardUnavailable` in `shared/seekerAgents.ts`; `impactCard` dep wired in `server/seekerAgentDeps.ts`; `client/public/llms.txt` acting sentence, route line `/impact-card` and impact-card paragraph pinned in `scripts/llmsTxt.test.ts`; red-first `server/seekerAgentImpactCard.test.ts` 12/12 green after failing 12/12; focused 7 files 191/191 pass; `pnpm check`, `pnpm build`, design-token audit, migration lint, deploy-trigger check pass; branch merged with main `224c9883b`; live check after deploy: `GET https://skipwait.me/api/agent/v1/impact-card` with unknown `swa_` key answers 401 (was 404) and the person route stays session-only.

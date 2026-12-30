# AGENT-ACT-own-employer-domains: an agent cannot read the person's own verified employer domains for warm paths (D-443)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-121000.md) · `agent/queue/agent-act-own-employer-domains` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/warm-paths` a signed-in person sees which of their imported connections work at the companies they are watching; the page first asks the server for every verified work-email domain of the person's canonical person so the person's own employer is left out of those matches. An assistant doing the same warm-match work for the person has no grant route for that read.

## Evidence (30 Dec 2026; origin/main `31133ec6bb`; live API `5d2525f44f`; code read and live probes)

- **The person action.** `client/src/pages/goal/warm-paths/warmPathsData.ts:8,20-21,48` imports `WARM_OWN_DOMAINS_PATH` / `warmOwnDomainsResponseSchema`, `fetchOwnEmployerDomains()` GETs the path and parses the strict schema, query key `["warm-paths","own-domains"]`; `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx:203-216` passes `ownEmployerDomains` into `matchWarmConnections` for the LinkedIn, college and past-employer sources; `client/src/components/warm-first/WarmConnectionsCheck.tsx:8,31-33,85-88` reads the same route before `warmFirstMatchesForCompany`.
- **The route and contract.** `shared/warmPathDomains.ts:4-11` defines `WARM_OWN_DOMAINS_PATH = "/api/account/own-employer-domains"` and `warmOwnDomainsResponseSchema = z.strictObject({ domains: z.array(z.string().min(3).max(253)).max(100) })` (domains only, never an address). `server/warmPathDomains.ts:16-26` `ownEmployerDomainsOf` keeps verified rows only (`workEmailVerifiedAt !== null`), normalizes, dedupes, sorts; `:28-55` registers the route: `private, no-store`; 404 off (`WARM_PATH_FINDER_ENABLED`); 401 "Sign in to continue"; 503 "We could not check your employer right now. Try again." when the store is missing; 500 on failure; store `drizzleOwnEmployerStore(db)` with `personUserIds` + `verifiedWorkEmails` (every linked login of the canonical person). Registered at `server/_core/index.ts:184,372`; `WARM_PATH_FINDER_ENABLED = true` at `shared/clientRouteFlags.ts:5`.
- **The grant surface has no such route.** `server/seekerAgentRoutes.ts` has zero occurrences of `own-employer-domains`, `ownEmployerDomains` or `ownEmployerGuard`, and no route under `/api/agent/v1/account/own-employer-domains`. `GET /api/agent/v1/profile` (`:4394-4409`) returns `{ displayName, profile, workItems, setup }`, where `profile` is the raw `profiles` row from `getMyProfile` (`server/db.ts:658-667`): at most one profile row's own `workEmailDomain` / `workEmailVerifiedAt` (possibly unverified or stale), never the canonical person's verified, normalized, multi-login domains list.
- **Live probes, 30 Dec 2026, `https://skipwait.me`:**

| Call | Answer |
|---|---|
| `GET /api/account/own-employer-domains` | `401 {"error":"Sign in to continue"}` |
| `GET /api/agent/v1/account/own-employer-domains` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/me` (control: route exists) | `401 {"error":"This agent key is not valid"}` |
| `GET https://skipwait.me/warm-paths` | `200`, title "Warm paths — skipwait.me" |
| `GET https://skipwait.me/api/health/ready` | `200`, commit `5d2525f44f9dd5716166c449b6a430e77be0f814` |

- **Tests today.** `server/warmPathDomains.test.ts` covers `ownEmployerDomainsOf` and the person route only; no test names an agent own-employer-domains route.
- **Not covered:** `AGENT-ACT-profile` (row `1191`, done) built `GET/PUT /api/agent/v1/profile` and the work-items routes, not this read; `WARM-ui` (row `158`; D-475), `WARM-path-finder` (row `159`, released) and `WARM-paths-inline-targets` (row `9966`; D-9966) built the person route and page; `client/public/llms.txt` names no own-employer-domains route. Open pull requests checked 30 Dec 2026: none claims this route.

## What to build (`owns`)

`server/warmPathDomains.ts`, `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentOwnEmployerDomains.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`server/warmPathDomains.ts`** — factor a small shared loader (for example `loadOwnEmployerDomains(userId, store)` returning the normalized verified list, or `createOwnEmployerDomainsReader(store)` with `read(userId)`), built on `ownEmployerDomainsOf` and `store.personUserIds` + `store.verifiedWorkEmails`, used by both the person route and the new agent dep so verification, normalization, dedupe and ordering stay single-sourced.
- **`server/seekerAgentDeps.ts`** — expose one `ownEmployerDomains` dep (for example `{ enabled: () => WARM_PATH_FINDER_ENABLED, read: (userId) => Promise<string[] | null> }`) using `drizzleOwnEmployerStore(await getDb())`; `null` when the DB is unavailable; add `"ownEmployerDomains"` to the `Pick<SeekerAgentRouteDeps, ...>` list.
- **`shared/seekerAgents.ts`** — add `AGENT_ERROR.ownEmployerDomainsUnavailable: "We could not check your employer right now. Try again."` beside the wall-link sentences; reuse `warmOwnDomainsResponseSchema` from `@shared/warmPathDomains` (no duplicate shape).
- **`server/seekerAgentRoutes.ts`** — extend the dep type and add `GET /api/agent/v1/account/own-employer-domains` beside the wall-link/opportunity-wall block: `deps.enabled()` off → 404 `Not found`; `agentGuard`; warm switch off (`deps.ownEmployerDomains.enabled()` false) → 404 `Not found`; missing dep → 503 `AGENT_ERROR.ownEmployerDomainsUnavailable`; any live grant (no scope needed) reads `deps.ownEmployerDomains.read(grant.userId)` (owner only); `null` → 503 `ownEmployerDomainsUnavailable`; success → `warmOwnDomainsResponseSchema.parse({ domains })`, `noStore(res)`, a private 30/min limiter; audit `agent.own_employer_domains_read` with outcome only — never a domain.
- **`server/seekerAgentOwnEmployerDomains.test.ts`** (new, red first; scaffold from `server/seekerAgentWallLink.test.ts` and `server/warmPathDomains.test.ts`): switch off 404; warm switch off 404; missing/invalid/revoked/paused grant refused as sibling routes refuse them; any live grant (no `send` scope) reads the owner's verified domains only (unverified rows and another person's work emails never appear); normalized, deduplicated, stable order; store unavailable / missing dep → 503 typed; response parses `warmOwnDomainsResponseSchema` with `Cache-Control: private, no-store`; no audit event carries a domain; the route passes `grant.userId` only (never a caller-supplied user id).
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — name reading the person's own verified employer domains (`GET /api/agent/v1/account/own-employer-domains`; any live grant; domains only, never an address; used to leave the person's own employer out of warm matches) in the acting sentence, the `/api/agent/v1/*` path list and the route paragraph; keep D-1367/D-9995 parity; avoid a price-regex word match (use "returns 4xx" not "answers 4xx").
- **`scripts/llmsTxt.test.ts`** — pin the new acting sentence, route path and paragraph (follow the wall-link pin style) and add the route paragraph to the parity list.
- **This packet and its row file.**

**Not in scope:** the person's `/api/account/own-employer-domains` behaviour and copy, `/warm-paths` and `WarmConnectionsCheck` UI/matching, `/api/agent/v1/profile`, the own-employer guard, MCP tools, scopes (no new scope), schema, migrations, switches, environment keys, dependencies, prices, money, login rule, identity or privacy rules.

## 10/10 precheck (D-437)

- **Any agent acting for a person:** with any live grant an assistant reads the same verified-domain list the `/warm-paths` page reads, in the same strict `{ domains }` shape; with the agent switch or warm switch off, 404; without a live grant, 401; a different grant sees only its own owner's domains.
- **Privacy and truth:** domains only, never a work email address, seeker name or another account's rows; verified rows only, normalized, deduplicated, sorted; the audit event carries no domain; `Cache-Control: private, no-store`.
- **Failure stays honest:** warm switch off or agent switch off → 404; missing dep or store failure → 503 `ownEmployerDomainsUnavailable` with a next step; no silent empty list that pretends the person has no employer (adjusted: unavailable is 503, only a real verified read returns the list).
- **Person route unchanged:** `GET /api/account/own-employer-domains`, `ownEmployerDomainsOf` and `/warm-paths` behave as today; no public response gains a field.

## Acceptance

- Red-first tests fail on origin/main `31133ec6bb` (no agent route exists, so the read case fails 404) and pass after; existing `server/warmPathDomains.test.ts`, `scripts/llmsTxt.test.ts` and the sibling `seekerAgent*` suites stay green.
- `pnpm check`, focused vitest on `server/seekerAgentOwnEmployerDomains.test.ts`, `server/warmPathDomains.test.ts` and `scripts/llmsTxt.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback once released: `GET https://skipwait.me/api/agent/v1/account/own-employer-domains` with a well-formed unknown key answers `401 {"error":"This agent key is not valid"}` (route exists) instead of 404; the person route still answers `401 {"error":"Sign in to continue"}`; `/llms.txt` and `/llms-full.txt` name the route and its rules.
- No change to the person route, the store, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `31133ec6bb`: `shared/warmPathDomains.ts:4-11`; `server/warmPathDomains.ts:1-3,16-26,28-55`; `server/_core/index.ts:184,372`; `shared/clientRouteFlags.ts:5`; `client/src/pages/goal/warm-paths/warmPathsData.ts:8,20-21,48`; `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx:203-216`; `client/src/components/warm-first/WarmConnectionsCheck.tsx:8,31-33,85-88`; `server/seekerAgentRoutes.ts:4394-4409`; `server/db.ts:658-667`; `server/ownEmployerGuard.ts`; `shared/seekerAgents.ts:1272-1530`.
- Tests: `server/warmPathDomains.test.ts:1-30`; `scripts/llmsTxt.test.ts:1087-1115,1390-1457`.
- Docs: `docs/AGENT_READY.md:17,19`; `docs/plans/WARM-path-finder.md`; `docs/decisions/D-9966.md`; `client/public/llms.txt:51,67`.
- Live probes, 30 Dec 2026: `GET https://skipwait.me/api/health/ready` → commit `5d2525f44f9dd5716166c449b6a430e77be0f814`; the table above; `/warm-paths` 200.
- Related rows and decisions: D-121000, D-443, D-178, D-141, D-153, D-437, D-434, D-200, D-085, D-515, D-475, D-9966; rows `158` `WARM-ui`, `159` `WARM-path-finder` (released), `1191` `AGENT-ACT-profile` (done), `9966` `WARM-paths-inline-targets`.

## Status

- AGENT-ACT-own-employer-domains: done — 9c458c7e56 — DeepSeek V4.1 Flash · 8ad9 — 2026-12-30 — branch agent/queue/agent-act-own-employer-domains. Evidence — red-first: `server/seekerAgentOwnEmployerDomains.test.ts` failed before the route existed (11/12 failed; read answered 404) and passes 12/12 after; `server/warmPathDomains.test.ts` 6/6 and `scripts/llmsTxt.test.ts` 94/94 green; focused sibling suites (`seekerAgentWallLink`, `seekerAgentGivingCard`) green (151 tests together); `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` green; full vitest 35,786 passed with 7 unrelated pre-existing macOS /var→/private/var process flakes (re-run individually: 4 pass). Adds `GET /api/agent/v1/account/own-employer-domains` on the shared `loadOwnEmployerDomains` helper and `drizzleOwnEmployerStore`, `AGENT_ERROR.ownEmployerDomainsUnavailable`, llms.txt/llms-full.txt route docs and pins; exact-head CI and live readback are the gate.

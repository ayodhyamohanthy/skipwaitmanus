# AGENT-ACT-best-bets: an agent acting for a seeker cannot read the person's best bets (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-best-bets` / Tier 2 |
| Lane / branch | `agent-act-best-bets` / `agent/queue/agent-act-best-bets` |
| Packet | `docs/plans/AGENT-ACT-best-bets.md` |
| Checked | main `783c70885`, D-1007 |
| Depends on | none |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The deterministic best-bets list is live (`MATCH-best-bets`, D-456/D-475; released by
`MATCH-best-bets-release`, D-497): a signed-in seeker on `/explore` sees "Your best bets" — up to
ten open jobs ranked by fit from their saved profile, then by a verified employee who can see a
request now — with an honest `canReferNow` flag and a plain `reason`, and an honest prompt when
the profile has no title or city yet. The person's route is session-only and the grant API has no
best-bets route, so an assistant acting for the seeker cannot read that list.

Live evidence, 21 Dec 2026, sending a well-formed but unknown `swa_` grant key (`swa_` + 64 hex)
as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/best-bets` | `401 {"error":"Sign in to see your best bets."}` (route ignores the grant bearer; session only) |
| `GET https://skipwait.me/api/agent/v1/best-bets` | `404 {"error":"Not found"}` (no agent route) |
| `GET https://skipwait.me/api/agent/v1/best-bets/1` | `404 {"error":"Not found"}` (no agent route) |
| `GET https://skipwait.me/api/agent/v1/credits` (control) | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/explore` | `200` (page live) |

Code facts on `783c70885`:

- `shared/bestBets.ts:11` `BEST_BETS_ENABLED = true` (false is the one-line rollback); `:12`
  `BEST_BETS_PATH = "/api/best-bets"`; `:14` `BEST_BETS_LIMIT = 10`; `:74-85` strict
  `bestBetSchema` (`jobId`, `title`, `companyName`, `companySlug`, `location`, `workMode`,
  `applyUrl`, `reason`, `canReferNow`); `:87-91` strict `bestBetsResponseSchema` (`{ profilePrompt,
  bets }`, at most ten); `:94` `bestBetsQuerySchema = z.strictObject({})` (no filters).
- `server/bestBets.ts:23` `getBestBets(userId, options)` reads only the signed-in account's own
  saved profile and open catalog jobs, uses the pure deterministic ranking from `shared/bestBets`
  (no paid AI call, D-031; no invented likelihood, D-153) and returns the strict response; a
  profile-less seeker gets `{ profilePrompt: true, bets: [] }` and an empty index an honest empty
  list, never an error.
- `server/bestBetsRoutes.ts:15-33` mounts `GET /api/best-bets` with `deps.resolveIdentity(req)`
  (session only): `:19` `Cache-Control: private, no-store`; `:20` 404 while `BEST_BETS_ENABLED` is
  off before identity or any read; `:23` 401 `"Sign in to see your best bets."`; `:24` 400
  `"Best bets takes no filters."`; `:25` 200 through `bestBetsResponseSchema`; `:31` 503
  `"We could not load your best bets. Try again."` (fixed metadata only in logs). Registered at
  `server/_core/index.ts:340` with `resolveIdentity`.
- `client/src/components/home/BestBets.tsx:29-51` runs the signed-in query with
  `credentials: "include"` and the session Bearer token (`:38-41`), validates through
  `bestBetsResponseSchema` and renders the "Your best bets" section (`:50-51`, label
  `aria-label="Your best bets"`), shown only when signed in (`:48`) with loading, offline,
  profile-prompt, empty and error states; it is mounted on `/explore`
  (`client/src/pages/Explore.tsx:400`).
- The grant surface (`server/seekerAgentRoutes.ts`, 101 `/api/agent/v1/*` routes on main) has no
  best-bets route (`best.?bets` matches nothing); `shared/seekerAgents.ts:666-768` `AGENT_ERROR`
  has no best-bets message; `server/seekerAgentDeps.ts:252` `createSeekerAgentSourceDeps()` has no
  best-bets dep; `client/public/llms.txt:51,66` describe acting and the grant REST surface without
  best bets; the MCP tools (`server/mcpServer.ts`) stay unchanged.

What a seeker hits: on `/explore` they see "Your best bets", up to ten roles that fit their
profile with the reason and whether a verified employee can review a request now. They ask their
assistant "what jobs fit me best right now, and where can someone actually review my request?",
and the assistant can search jobs, read their profile and credits, but cannot read the same
deterministic fit list; the person must open `/explore` and read the section themselves.

No open row or pull request covers it: `MATCH-best-bets` (D-456, D-539) and
`MATCH-best-bets-release` (D-497) built and released the person's list; `AGENT-ACT-*` rows cover
other reads and writes but not best bets; open PRs checked 21 Dec 2026 (for example #4294
ATS-proof, #4234 trust-score, #4235 personal invite, #4302/#4303/#4306 referrer CEO reviews). No
decision keeps best bets person-only (unlike safety reports and account deletion, D-722/D-774).

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add `bestBets?: { enabled: () => boolean; load: (userId:
  number) => Promise<BestBetsResponse> }` to `SeekerAgentRouteDeps` (beside the other read deps,
  `:295-765`), importing the `BestBetsResponse` type from `../shared/bestBets`. Add a route-level
  30/min limiter `const bestBetsLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders:
  "draft-7", legacyHeaders: false, handler: paymentLimit })` and mount `GET
  /api/agent/v1/best-bets` beside the credits read routes (`:4548-4620`) in this order:
  - `if (!deps.enabled() || !(deps.bestBets?.enabled?.() ?? BEST_BETS_ENABLED)) return
    res.status(404).json({ error: "Not found" })` before any identity, query or storage work.
  - `agentGuard(req, res, "agent.best_bets_read")`; any live grant may read (lookup, draft or send;
    no new scope). A missing, invalid, expired, revoked or paused grant is refused exactly as the
    other grant routes refuse it.
  - Validate `req.query` with `bestBetsQuerySchema.safeParse(req.query)`; any query parameter
    answers `400 { error: AGENT_ERROR.bestBetsQuery }` with a denied audit event and never calls
    the loader.
  - Missing `deps.bestBets` or a loader failure answers `503 { error:
    AGENT_ERROR.bestBetsUnavailable }` with a failure audit event; never leak SQL, profile fields
    or job content.
  - Success calls `deps.bestBets.load(grant.userId)` (the grant owner's own id only, never a
    request-supplied id), parses through `bestBetsResponseSchema`, answers `noStore(res).json(view)`
    and records `agent.best_bets_read` outcome `success` with at most the bet count as detail; the
    audit never carries a job title, company name or slug, location, apply URL, reason or profile
    field.
- **`server/seekerAgentDeps.ts`**: import `getBestBets` from `./bestBets` and `BEST_BETS_ENABLED`
  from `../shared/bestBets`; add `"bestBets"` to the return `Pick` of
  `createSeekerAgentSourceDeps()` (`:252`) and return `bestBets: { enabled: () => BEST_BETS_ENABLED,
  load: (userId: number) => getBestBets(userId) }`.
- **`shared/seekerAgents.ts`**: add to `AGENT_ERROR` before `} as const` (`:768`):
  `bestBetsQuery: "Best bets takes no filters."` and `bestBetsUnavailable: "We could not load your
  best bets. Try again."`.
- **`client/public/llms.txt`**: on line 51 add "reading that person's own best-fit referral bets
  through the grant surface" to the acting sentence; on line 66 add `/best-bets` to the grant REST
  route list and describe `GET /api/agent/v1/best-bets`: returns the grant owner's own deterministic
  best bets (`{ profilePrompt, bets }`, up to ten open jobs ranked by saved-profile fit then a
  verified employee who can see requests now, the same honest `canReferNow` and `reason` as
  `/explore`); any live grant, takes no filters (400 on any query), 404 while the feature is off,
  503 when unavailable, never another person's profile or results.
- **`scripts/llmsTxt.test.ts`**: add a pin for the `/api/agent/v1/best-bets` route line and the
  updated acting sentence (same style as the withdraw/reconfirm pins).
- **`server/seekerAgentBestBets.test.ts`**: red-first route tests — agent switch off and best-bets
  switch off each answer 404 before identity or store work; missing/invalid/revoked/expired/paused
  grant answers 401; a lookup-only (no draft or send) live grant reads its own best bets and the
  loader receives exactly the grant's `userId`; the strict `{ profilePrompt, bets }` payload passes
  through (including the profile prompt for a profile-less seeker and an honest empty list); any
  query parameter, repeated or unknown, answers 400 without loading; a missing dep or throwing
  loader answers 503 with `AGENT_ERROR.bestBetsUnavailable`; a 31st call in a minute answers 429
  with `AGENT_ERROR.rateLimited` and `Retry-After`; every response is `Cache-Control: private,
  no-store`; each outcome records its audit event and the detail never contains a title, company,
  location, URL or reason.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`** and **`docs/plans/tasks/1341-AGENT-ACT-best-bets.json`**: row
  state only.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema,
migration, dependency, price, money, refund, login, identity, privacy or legal-text change; the
person's `/api/best-bets` route, `getBestBets` ranking and the `BestBets` component stay
unchanged.

## 10/10 precheck (D-437)

- **Any signed-in seeker who uses a connected assistant:** the assistant can read the same
  deterministic "Your best bets" list the seeker sees on `/explore`, with the same profile prompt,
  `canReferNow` and reason, using any live grant (D-141, D-178).
- **Any device and entry path:** JSON only, so the same answer works on phone, desktop, slow or
  offline networks; the agent gets a typed error instead of a broken list, and an offline page
  keeps its own fallback.
- **Truth:** the response is the exact strict `bestBetsResponseSchema` from `getBestBets` — no
  invented likelihood, no fabricated referrer, and an honest `profilePrompt` or empty list; the
  agent is told plainly when best bets are switched off (404), when its grant is invalid or
  paused, when it sent filters (400) and when the store is unavailable (503).
- **Trust and privacy:** only the grant owner's own profile-derived list is returned, never another
  person's rows or profile; the audit log names only the outcome and at most the bet count, never
  a title, company, location, URL, reason or profile field; the person can pause or revoke the
  grant at `/agents`.
- **Money and consent:** the read is free, changes no price, moves no credit and needs no new
  scope beyond a live grant; the person's own route and ranking stay unchanged.
- **Failures stay honest:** either switch off, invalid/paused/expired/revoked grant, filters,
  missing dep, loader failure and the 30/min limit each answer a typed error with the next step,
  and no-store on every response.
- **Would the seeker thank us:** yes — "what fits me best and where can someone review me now?"
  gets the exact list they would see on Explore, without opening the page.

## Acceptance

- Red-first `server/seekerAgentBestBets.test.ts` fails before the route and passes after; the
  affected suites (`seekerAgentBestBets`, `bestBetsRoutes`, `bestBets`, `seekerAgents`,
  `scripts/llmsTxt.test.ts`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `LANG=en_US.UTF-8 pnpm vitest run` and `pnpm build`
  pass on the branch merged with current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/best-bets` with an unknown but valid-shaped `swa_` key answers
  401 (`This agent key is not valid`) instead of 404, and `/llms.txt` names the route.
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 21 Dec 2026: `GET https://skipwait.me/api/best-bets` with a well-formed unknown `swa_`
  Bearer (401 `Sign in to see your best bets.`); `GET
  https://skipwait.me/api/agent/v1/best-bets` (404 `Not found`); `GET
  https://skipwait.me/api/agent/v1/best-bets/1` (404 `Not found`); control `GET
  https://skipwait.me/api/agent/v1/credits` (401 `This agent key is not valid`); `GET
  https://skipwait.me/explore` (200).
- Code read 21 Dec 2026 (main `783c70885`): `shared/bestBets.ts:11-19,74-94`;
  `server/bestBets.ts:23`; `server/bestBetsRoutes.ts:15-33`; `server/_core/index.ts:340`;
  `client/src/components/home/BestBets.tsx:29-51`; `client/src/pages/Explore.tsx:400`;
  `server/seekerAgentRoutes.ts` (101 `/api/agent/v1/*` routes); `server/seekerAgentDeps.ts:252`;
  `shared/seekerAgents.ts:666-768`; `client/public/llms.txt:51,66`.
- D-443, D-456, D-475, D-539, D-497, D-178, D-141, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-ACT-best-bets: verification re-sync — Kimi k3.1 pro · 8972 — 2026-12-23 — [PR #4338](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4338) (head `531d174c1`, merged 2026-12-22T12:38:13Z) is merged as `886babce8`, an ancestor of main `7d547731c` and inside the live API commit `e65530e26`. Every remaining acceptance leg passes: with a well-formed but unknown `swa_` key (64 hex) `GET https://skipwait.me/api/agent/v1/best-bets` answers `401 {"error":"This agent key is not valid"}` instead of the packet-time 404, so the route is mounted and checked the grant before any read, exactly like the `/api/agent/v1/credits` control (same 401); the person's own `GET /api/best-bets` still answers `401 {"error":"Sign in to see your best bets."}` (session-only, unchanged). `/llms.txt` names the route on the acting sentence (line 51, "reading that person's own best-fit referral bets through the grant surface") and in the `/api/agent/v1/*` list (line 66, `/best-bets`, "any live grant, takes no filters (400 on any query), 404 while the feature is off, 503 when unavailable, never another person's profile or results"). Focused suites on the merged head: `server/seekerAgentBestBets.test.ts`, `scripts/llmsTxt.test.ts` and `server/bestBetsRoutes.test.ts` pass 75/75, and PR #4338's 13 required checks passed on its exact head. Row marked `done`.
- AGENT-ACT-best-bets: done — 886babce8 — 2026-12-23 — verified by Kimi k3.1 pro · 8972 — branch agent/queue/agent-act-best-bets — [PR #4338](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4338) open at `75c07fde0` (merged origin/main): `GET /api/agent/v1/best-bets` added beside the credits reads (30/min limiter, any live grant, 404 while either switch is off, 400 on any query, 503 when the dep is missing or the loader fails, `Cache-Control: private, no-store`, audit `agent.best_bets_read` with at most the bet count); `bestBets` dep wired in `server/seekerAgentDeps.ts` to `getBestBets`/`BEST_BETS_ENABLED`; `AGENT_ERROR.bestBetsQuery`/`bestBetsUnavailable` added; `llms.txt` acting sentence and route list updated with the `scripts/llmsTxt.test.ts` pin. Red-first `server/seekerAgentBestBets.test.ts` 10/10; focused 96/96; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` clean; PR required CI green. Landing is held by the red live release (D-212/D-520 (5)); deploy and live readback pending release.

# AGENT-ACT-talent-hides: an agent acting for a seeker cannot list, add or remove the companies hidden from that person's employer talent search (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-talent-hides` / Tier 2 |
| Lane / branch | `agent-act-talent-hides` / `agent/queue/agent-act-talent-hides` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `460fedc09` (live reads 2026-12-20), D-930 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The "Hide me from companies" privacy list is a signed-in person's own action: on Settings →
Privacy any signed-in person can list the companies hidden from employer talent discovery, add a
company by id, name or domain, and remove one (`GET`/`POST`/`DELETE /api/talent/hides`, built by
AUDIT-talent-own-employer D-490 B6). The routes check the session only, and the grant REST surface
(`/api/agent/v1/*`) has no hides route, so an assistant acting for the person cannot read, add or
remove their hidden companies — even though the same agent can manage the adjacent block list
(AGENT-ACT-blocks, D-722) and the person can do it in Settings.

Live evidence, 20 Dec 2026 (API `e94810f76`, web `1210a3618`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/talent/hides` (signed out) | `401 {"error":"Sign in to use the employer tools"}` |
| `POST https://skipwait.me/api/talent/hides` with `{}` (signed out) | `401 {"error":"Sign in to use the employer tools"}` |
| `DELETE https://skipwait.me/api/talent/hides/1` (signed out) | `401 {"error":"Sign in to use the employer tools"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (well-formed unknown `swa_` bearer) | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/agent/v1/talent-hides`, `/api/agent/v1/talent/hides`, `/api/agent/v1/hides` (same bearer) | `404 {"error":"Not found"}` |

Code facts on `460fedc09`:

- `server/employerRoutes.ts:304-305`: "AUDIT-talent-own-employer (D-490 B6): a seeker's 'hide me
  from' list for anonymous employer talent discovery. Sign-in only (no employer role needed): any
  signed-in person may hide companies from talent searches."
- `server/employerRoutes.ts:306-310` `hideInputSchema` (strict: optional `companyId` positive
  integer, `companyName` trimmed 1-160, `companyDomain` trimmed 3-255), `:312` `GET
  /api/talent/hides` (session-only `requireIdentity` at `:65-68`, `private, no-store`, answers `{
  hides }` from `listSeekerTalentHides`, `500 We could not load your hidden companies`), `:321`
  `POST /api/talent/hides` (session-only, strict parse and at least one of the three fields else
  `400 Choose a company to hide from`, `addSeekerTalentHide`, `201 { hide }`, `This company could
  not be found` → `404` else `400`, records `talent.hide_added`), `:336` `DELETE
  /api/talent/hides/:hideId` (session-only, hideId positive integer else `400 Invalid company
  reference`, `removeSeekerTalentHide`, not removed → `404 That hidden company could not be
  found`, answers `{ removed: true }`, records `talent.hide_removed`).
- `server/db.ts:7946` `SeekerTalentHide = { id: number; companyId: number | null; companyName:
  string; companyDomain: string | null; createdAt: Date }`, `:7948` `listSeekerTalentHides`
  (own rows newest id desc, limit 100), `:7954` `AddTalentHideInput`, `:7962` `addSeekerTalentHide`
  (resolves a directory company by id, domain or exact name; duplicate add is a no-op; in the same
  transaction revokes any employer account that resolves to the hidden company: `profileUnlocks`
  with `revocationReason: "seeker_hid_company"` and `employerTalentRefs`; returns `{ id, companyId,
  companyName, companyDomain, created, revokedEmployers }`), `:8023` `removeSeekerTalentHide`
  (delete where id + seekerUserId; answers `{ removed }`).
- The hide is enforced on the employer side by `server/db.ts:7851` `isBlockedTalentPair` → `:7856`
  `isHiddenFromEmployer` (`shared/ownEmployer.ts:111`), used by `spendEmployerUnlockCredit`
  (`server/db.ts:8041`) and the talent list (`:8068`, `:8076`).
- `client/src/pages/goal/settings/privacyPanels.tsx:106` `TalentHidePanel`, rendered inside
  `TalentConsentPanel` (`:96`); `client/src/pages/goal/settings/PrivacySection.tsx:8,55` renders
  it in Settings → Privacy; `privacyPanels.tsx:115,123,136` call `GET`/`POST`/`DELETE
  /api/talent/hides`; `:149-151` the `talent-hides` screen is headed "Hide me from companies" with
  "Companies you add here never see, unlock or contact you in employer talent search … You always
  stay hidden from your current employer.", `:154` "Hide from this company", `:167` "Show again".
- `server/seekerAgentRoutes.ts` has 77 `/api/agent/v1/*` routes and no occurrence of `talent` or
  `hide`; `server/seekerAgentDeps.ts:243` `createSeekerAgentSourceDeps` return `Pick` has no
  talent-hides dep; `shared/seekerAgents.ts:542` `AGENT_ERROR` has no talent-hides scope message;
  `client/public/llms.txt` never mentions talent or hides (0 matches) on line 51 or the line 66
  route list; `scripts/llmsTxt.test.ts` pins the acting sentence and route lines;
  `docs/plans/AGENT-ACT-landed-journey.md:120` lists talent hides among the remaining
  out-of-scope gaps.

What a seeker hits: the person tells their assistant "hide me from Acme in employer talent search"
or "remove that company from my hidden list". The assistant can manage blocks, saved roles and
saved alerts, but cannot read, add or remove the person's hidden companies; the person must open Settings
→ Privacy and do it by hand. D-722 (blocks), D-836 (saved roles), D-846 (resume upload), D-847
(circles), D-858 (verified employers), D-863 (ATS consent), D-867 (DMs), D-869 (alert channels),
D-874 (company suggestions), D-885 (landed journey), D-889 (referral proof), D-895 (BYOR invite
link) and D-904 (credits) registered the other missing agent actions; this is the parallel missing
path for the person's "Hide me from companies" list.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add three routes on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (60/min, the existing 429 handler — the same `jobAlertsLimit` shape used by
  the job-alerts routes) beside the per-grant call caps:
  - `GET /api/agent/v1/talent-hides`: any live grant; returns the grant owner's own hidden
    companies newest first as `{ hides: [{ id, companyId, companyName, companyDomain, createdAt }] }`,
    the same shape the person's own `GET /api/talent/hides` answers (empty list when none).
  - `POST /api/agent/v1/talent-hides`: needs the existing `send` scope (`grant.canSend`); without
    it answers `403 { error: AGENT_ERROR.talentHidesScope }` and never touches the store. Parse the
    body strictly with the same shape as `hideInputSchema` (only `companyId` positive integer,
    `companyName` trimmed 1-160, `companyDomain` trimmed 3-255; at least one required, else `400
    Choose a company to hide from`, unknown key `400`). Add through the same `addSeekerTalentHide`
    store, so directory resolution, duplicate no-op, the immediate revocation of an employer's open
    unlock and reference, and the `This company could not be found` message stay single-sourced.
    Answer `201 { hide: { id, companyId, companyName, companyDomain, created } }` for a new hide and
    `200` with the same body and `created: false` for a duplicate add (never include
    `revokedEmployers` in the agent view); the store's `This company could not be found` answers
    `404`, other validation refusals `400` with the store's plain message; `503` when the store is
    unavailable.
  - `DELETE /api/agent/v1/talent-hides/:hideId`: needs the existing `send` scope; hide id positive
    integer else `400 Invalid company reference`; remove through the same `removeSeekerTalentHide`
    store on the grant owner's own user id; another person's or unknown hide answers `404 That
    hidden company could not be found`; answer `200 { removed: true }`.
  - Record one audit event per call (`agent.talent_hides_list`, `agent.talent_hide_added`,
    `agent.talent_hide_removed`) with outcome `success` / `denied` / `failure`; the detail names
    only the hide id and the `created` / `removed` flag — never the hidden company's name or
    domain.
- **`server/seekerAgentDeps.ts`**: add an optional `talentHides` dep (`list`, `add`, `remove`) to
  `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to `listSeekerTalentHides`, `addSeekerTalentHide` and
  `removeSeekerTalentHide`, and add `"talentHides"` to the function's return `Pick`.
  `server/_core/index.ts` already spreads that object into `registerSeekerAgentRoutes` and needs
  no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `talentHidesScope: "This agent cannot manage your hidden
  companies"` to `AGENT_ERROR`; add strict zod response schemas for the hide list (reusing the
  `SeekerTalentHide` fields: `id`, `companyId`, `companyName`, `companyDomain`, `createdAt`), the
  added hide and the remove result.
- **`server/seekerAgentTalentHides.test.ts`**: red-first route tests — a live grant lists only the
  grant owner's own hidden companies newest first with the exact fields; `POST` needs `send`
  scope, accepts `companyId` or `companyName` or `companyDomain` through the same store (`201 {
  hide }`), rejects a body with none of them (`400 Choose a company to hide from`), unknown keys,
  a bad `companyId` or oversized text (`400`), and a grant without `send` answers `403
  AGENT_ERROR.talentHidesScope` and never calls the store; a duplicate add returns the same hide
  with `created: false` and HTTP 200 while a new hide is 201; a missing directory company answers
  `404 This company could not be found`; `DELETE`
  removes an owned hide `200 { removed: true }`, `404 That hidden company could not be found` for
  another person's or unknown hide, `400 Invalid company reference` for a bad id, and a grant
  without `send` answers `403` and never calls the store; the agent switch off answers `404`
  before identity or store work; revoked, expired and paused grants and calls over the per-grant
  cap are refused as the existing routes refuse them; an unavailable store answers `503`; each
  success, denial and failure records its audit event with only the hide id and
  `created`/`removed`, never the company name or domain.
- **`client/public/llms.txt`**: list `/talent-hides` and `/talent-hides/<id>` on the grant REST
  surface (any live grant lists the person's own companies hidden from employer talent search;
  adding or removing one needs the `send` scope and follows the same directory-resolution,
  duplicate and ownership rules as Settings → Privacy; it never changes talent-discovery
  consent), and make line 51 truthful: an assistant also lists, adds and removes that person's own
  hidden companies through the grant surface.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. The employer talent routes (`/api/employer/talent`,
`/api/employer/talent/:displayRef/unlock`, `/detail`, `/intro`), `isBlockedTalentPair`, the db hide
store, the person's own `/api/talent/hides` routes and the tRPC talent-consent routes stay
unchanged, and MCP stays unchanged. No schema, migration, new scope, switch, environment key,
dependency, price, money, refund, login, identity, privacy or legal-text change.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same hidden-company list, add and remove the person can do in Settings →
  Privacy (`talent-hides`), and both see the same state and plain errors.
- **Truth:** the agent gets the store's own rows (`id`, `companyId`, `companyName`,
  `companyDomain`, `createdAt`); the copy says the hidden company never sees, unlocks or contacts
  the person in employer talent search and that they always stay hidden from their current
  employer — nothing claims a wider effect.
- **Money and consent:** hiding is free and changes no price; writes need the existing `send`
  scope (no new scope) and act only on the grant owner's own account; the person can revoke the
  grant at once; the talent-discovery consent (opt in/out) is not changed by this row.
- **Failures stay honest:** missing scope, an empty or invalid body, a missing company, an unknown
  hide, the agent switch off, a revoked/expired/paused grant, a rate limit and an unavailable
  store each answer a typed error with the next step.
- **Privacy:** only the grant owner's own hides leave the API; the audit detail never carries the
  hidden company name or domain; no other person's data exists in this surface.

## Acceptance

- Red-first `server/seekerAgentTalentHides.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentTalentHides`, `seekerAgentBlocks`, `seekerAgentRequests`,
  `seekerAgents`), `client/src/pages/goal/settings/talentHides.test.tsx` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/talent-hides` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox
  journey with a grant lists, adds and removes a hidden company on the real server/MySQL path (e2e
  or route test, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `e94810f76`, web `1210a3618`): `GET`, `POST` and `DELETE
  https://skipwait.me/api/talent/hides` signed out (401 `Sign in to use the employer tools`);
  `GET https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This
  agent key is not valid`); `GET https://skipwait.me/api/agent/v1/talent-hides`, `/api/agent/v1/
  talent/hides` and `/api/agent/v1/hides` (404 `Not found`).
- `server/employerRoutes.ts:65-68,304-345`; `server/db.ts:7851,7856,7946,7948,7954,7962,8023,8041,8068,8076`;
  `shared/ownEmployer.ts:111`; `client/src/pages/goal/settings/privacyPanels.tsx:96,106,115,123,136,149-151,154,167`;
  `client/src/pages/goal/settings/PrivacySection.tsx:8,55`;
  `client/src/pages/goal/settings/talentHides.test.tsx`; `server/seekerAgentRoutes.ts` (74 routes);
  `server/seekerAgentDeps.ts:243`; `shared/seekerAgents.ts:542`; `client/public/llms.txt:51,66`;
  `scripts/llmsTxt.test.ts`; `docs/plans/AGENT-ACT-landed-journey.md:120`.
- D-443 (2), D-444, D-490 B6, D-178, D-141, D-434, D-437, D-547, D-722, D-836, D-846, D-847, D-858,
  D-863, D-867, D-869, D-874, D-885, D-889, D-895, D-904, D-085.

## Status

- AGENT-ACT-talent-hides: done — 2e89329be — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · b1c8 — 2026-12-21 — branch agent/queue/agent-act-talent-hides. Built: `server/seekerAgentRoutes.ts` adds `GET /api/agent/v1/talent-hides`, `POST /api/agent/v1/talent-hides` and `DELETE /api/agent/v1/talent-hides/:hideId` behind `deps.enabled()`, `agentGuard` and the 60/min route limiter: any live grant lists the grant owner's own hides; adding/removing needs the existing `send` scope (`403 AGENT_ERROR.talentHidesScope`), the strict body matches `hideInputSchema`, adds go through `addSeekerTalentHide` (201 `{ hide }` new, 200 `created: false` duplicate, never `revokedEmployers`, 404 not found, 400 refusal, 503 unavailable), deletes go through `removeSeekerTalentHide` (200 `{ removed: true }`, 404 other/unknown, 400 invalid id), and one audit event per call names only the hide id and created/removed flag; `server/seekerAgentDeps.ts` wires `listSeekerTalentHides`, `addSeekerTalentHide`, `removeSeekerTalentHide`; `shared/seekerAgents.ts` adds `talentHidesScope` and the strict hide list/add/remove schemas; `client/public/llms.txt` lists `/talent-hides` and `/talent-hides/<id>` and the acting sentence names hidden companies; `scripts/llmsTxt.test.ts` pins them.
- Evidence: red-first `server/seekerAgentTalentHides.test.ts` (17 of 19 failed before the change; 20/20 pass after, including the in-memory drizzle store route journey list/add/duplicate/remove); affected suites (`seekerAgentTalentHides`, `seekerAgentBlocks`, `seekerAgentRequests`, `seekerAgents`, `talentHides.test.tsx`, `llmsTxt.test.ts`) 6 files / 212 tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main; full local vitest 28,278 passed / 70 skipped with 6 failures (3 server files pass alone; 3 script tests hit this macOS host's git-hooks template and `/private/var` path, unrelated). Live post-deploy checks (`GET /api/agent/v1/talent-hides` 401 unknown key, `/llms.txt` routes) unverified until deploy.
- 20 Dec 2026: registered by CEO review (D-930).

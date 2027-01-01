# AGENT-ACT-profile: an agent acting for a seeker cannot read or update their profile, setup answers or work history (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-profile` / Tier 2 |
| Lane / branch | `agent-act-profile` / `agent/queue/agent-act-profile` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `80057a8a4` (live API `7a3c6408f`, 2026-12-19), D-764 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." A seeker
can read and update their profile (`/api/profile/me`), their setup answers (`/api/profile/setup`) and
their work history (`/api/work-items`). Those routes are session-only, and the agent API has no profile
route, so an assistant acting for the seeker cannot read the facts it needs to draft a specific,
truthful referral note or update the profile on the person's behalf.

Live evidence, 19 Dec 2026 (API `7a3c6408f`), with a well-formed but unknown `swa_…` grant key as the
Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/me` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET /api/profile/me` (same Bearer) | `401 {"error":"Sign in to view your profile"}` (route checks the session only) |
| `PUT /api/profile/me` with `{"headline":"x"}` (same Bearer) | `401 {"error":"Sign in to update your profile"}` |
| `GET /api/profile/setup` (same Bearer) | `401 {"error":"Sign in to view your setup"}` |
| `PATCH /api/profile/setup` with `{"city":"Pune"}` (same Bearer) | `401 {"error":"Sign in to save your setup"}` |
| `GET /api/work-items` (same Bearer) | `401 {"error":"Sign in to view your work"}` |
| `GET`/`POST /api/agent/v1/profile` | `404 {"error":"Not found"}` (no agent profile route) |

Code facts on `80057a8a4`:

- `server/profileRoutes.ts:43` `GET /api/profile/me`, `:79` `PUT /api/profile/me`, `:54`
  `GET /api/profile/setup`, `:63` `PATCH /api/profile/setup`, `:103` `GET /api/work-items`, `:162`
  `POST /api/work-items`, `:178` `PATCH /api/work-items/:itemId` and `:195`
  `DELETE /api/work-items/:itemId` all resolve the session through `deps.resolveIdentity` only, so a
  grant bearer answers 401.
- `server/db.ts:610` `getMyProfile` returns `{ displayName, profile, workItems }`; `:619`
  `updateMyProfile` accepts `headline`, `currentTitle`, `location`, `bio`, `skills`, `openTo`, `handle`
  and `profileVisibility` with its own validation (handle uniqueness, visibility list, up to 5 open-to
  roles); `:737` `listMyWorkItems`, `:1175` `createWorkItem`, `:1191` `updateWorkItem`, `:1212`
  `deleteWorkItem` own the work-history rows and the plan showcase limit (`PlanLimitError` 409).
- `server/seekerSetup.ts:50` `getSeekerSetup` and `:56` `updateSeekerSetup` own the setup answers;
  `shared/seekerSetup.ts:20` `seekerSetupPatchSchema` is the strict patch (goal, roles, level, links,
  city, countries, remote, visa, resumeAttachmentId).
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/withdraw`,
  `/conversation`, `/progress`, `/outcomes`, `/reconfirm`, `/confirm-referred`, `/pre-accept-question`,
  `/interests`, `/job-alerts`, `/companies`, `/prices`, `/drafts`, `/send-request` and
  `/checkout-intent` — no profile, setup or work-item route. `GET /api/agent/v1/me` (`:464`) returns
  only the grant view. `POST /api/agent/v1/drafts` (`:1666`) takes `companySlug`, `targetRoleUrl` and
  `note` with no profile facts.
- `client/public/llms.txt:67` lists the grant REST surface with no profile path; `server/mcpServer.ts:35-59`
  exposes `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask` — no
  profile tool.
- `shared/seekerAgents.ts:27` has the three scopes `lookup`, `draft` and `send`.

What a seeker hits: an assistant helping them apply can see their requests and draft a note, but cannot
read their headline, current title, location, skills, setup answers or work history to write a specific
note, and cannot update the profile when the person asks. The person must open the site to do both. No
open row or pull request covers this.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add the profile routes behind the existing switch (`deps.enabled()`,
  404 when off) and `agentGuard` (live grant, allow-list, revoke/expiry/pause and per-grant call caps
  with typed 401/403/429 as the other agent routes answer):
  - `GET /api/agent/v1/profile` — any live grant; returns the grant owner's own profile, setup answers
    and work items through `getMyProfile` and `getSeekerSetup` with `userId: grant.userId` (the same
    shape the person's `/api/profile/me` and `/api/profile/setup` return, whitelisted: displayName,
    profile fields, setup answers, work items; never another user's data, never the raw resume bytes —
    the setup resume is `{ id, fileName }`).
  - `PUT /api/agent/v1/profile` — needs the existing `send` scope (`grant.canSend`; 403
    `AGENT_ERROR.profileScope` otherwise, never touching the store); body is a strict Zod schema for the
    same fields `updateMyProfile` accepts (`headline`, `currentTitle`, `location`, `bio`, `skills`,
    `openTo`, `handle`, `profileVisibility`), bounded and validated before the call; calls the same
    `updateMyProfile(grant.userId, patch)` the person's route calls, so handle uniqueness, visibility,
    open-to cap and trimming stay single-sourced; 400 on validation errors, 503 when the store is
    unavailable.
  - `PATCH /api/agent/v1/profile/setup` — needs the existing `send` scope; body is the strict
    `seekerSetupPatchSchema`; calls the same `updateSeekerSetup(grant.userId, patch)` the person's route
    calls, so the resume ownership check (`SeekerSetupResumeError` 400) and the closed enums stay
    single-sourced; returns the same setup shape.
  - `GET /api/agent/v1/work-items` — any live grant; returns the grant owner's own work items through
    `listMyWorkItems(grant.userId)`.
  - `POST /api/agent/v1/work-items` — needs the existing `send` scope; body is a strict Zod schema for
    the same fields the person's route accepts (`title`, `kind`, `source`, `url`, `pinned`,
    `visibleOnProfile`); calls the same `createWorkItem(grant.userId, input)`; 201 `{ item }`; maps
    `PlanLimitError` to 409 with `{ error, code, limit, cap }` as the person's route does.
  - `PATCH /api/agent/v1/work-items/:itemId` — needs the existing `send` scope; same fields; calls the
    same `updateWorkItem(grant.userId, itemId, input)`; 404 when the item is not the grant owner's.
  - `DELETE /api/agent/v1/work-items/:itemId` — needs the existing `send` scope; calls the same
    `deleteWorkItem(grant.userId, itemId)`; 404 when the item is not the grant owner's.
  - `itemId` must be a strict positive integer path parameter (400 otherwise). Every route sets
    `Cache-Control: private, no-store`, writes one audit event naming only the action and item id (never
    profile text, handle, city or resume name), and uses the existing per-grant call limiter.
  - The profile update and setup patch are idempotent by nature (same body gives the same state); no new
    idempotency key is needed, and a retry never duplicates a work item because `POST /work-items` is the
    only create and the person's own route has the same rule (it has no idempotency key either).
- **`server/seekerAgentDeps.ts`**: wire the new optional deps (`getMyProfile`, `updateMyProfile`,
  `getSeekerSetup`, `updateSeekerSetup`, `listMyWorkItems`, `createWorkItem`, `updateWorkItem`,
  `deleteWorkItem`) from `server/db.ts` and `server/seekerSetup.ts` in `createSeekerAgentSourceDeps`,
  following the existing optional-dep pattern so an older caller answers 503 honestly.
- **`shared/seekerAgents.ts`**: add the closed `AGENT_ERROR.profileScope` message (and any strict
  request/response schemas the routes need, inferred from Zod).
- **`client/public/llms.txt`** and **`scripts/llmsTxt.test.ts`**: list the new agent profile, setup and
  work-item routes in the grant REST surface paragraph and pin them.
- **`server/seekerAgentRequests.test.ts`** (or a new focused `server/seekerAgentProfile.test.ts` if the
  builder prefers; keep it in `owns`): red-first tests for every route — 404 while the agent switch is
  off, 401/403/429 grant checks, 403 without the `send` scope on every write, the grant owner's own rows
  only (a second user's profile/work item is never read or changed), strict body validation (unknown
  fields, over-long text, bad handle, bad visibility, >5 open-to roles, bad setup enum, foreign
  resumeAttachmentId), `PlanLimitError` 409, 404 on a foreign work item, and the audit event naming no
  profile text.
- **`docs/plans/AGENT-ACT-profile.md`** and **`docs/plans/assignments.json`**: this packet and row.

## What not to change

No MCP tool, schema, migration, new scope, switch, env key, dependency, price, money, refund, login,
identity, privacy or legal-text change. The agent never acts as a referrer (`/api/referrer-preferences`
and `/api/referrer/home` stay person-only under the work-email login rule, D-030/D-057), never changes
the account email, password, passkeys or sessions, and never reads another user's profile. Profile
visibility and the public `/api/p/:handle` page stay as they are.

## Verification

- Red-first route tests as above; `pnpm check`; `git diff --check`; the full gate on the branch merged
  with current `origin/main`; exact-head required CI; live readback after deploy with a real grant key
  (the sandbox proof stays with the existing agent release rows).
- Update `client/public/llms.txt` and its pin in the same change; no other doc changes.

## Status

- AGENT-ACT-profile: done — 163481cde — Kimi k3.1 pro · 6381 — 2026-12-19 — branch agent/queue/agent-act-profile. `GET`/`PUT /api/agent/v1/profile`, `PATCH /api/agent/v1/profile/setup` and `GET`/`POST`/`PATCH`/`DELETE /api/agent/v1/work-items` (plus `/work-items/:itemId`) now act for the grant owner through the existing switch, `agentGuard` and `send` scope on every write, calling the same `getMyProfile`, `updateMyProfile`, `getSeekerSetup`, `updateSeekerSetup`, `listMyWorkItems`, `createWorkItem`, `updateWorkItem` and `deleteWorkItem` the person's own routes call, so handle uniqueness, visibility, open-to cap, trimming, setup enums, resume ownership and the 409 plan showcase cap stay single-sourced; `AGENT_ERROR.profileScope` answers 403 without `send`, a foreign work item answers 404, each route sets `Cache-Control: private, no-store` and writes one audit event naming only the action and item id. Red-first tests in `server/seekerAgentRequests.test.ts`; focused 4 files / 163 tests pass; `pnpm check`, `pnpm build`, token audit, migration lint, deploy triggers and scope check pass; full vitest 25,503 passed / 6 failed (3 known macOS script flakes `branchHygiene`/`syncClone`/`syncTidy`; 3 parallel flakes `healthRoutes`, `seekerAgentBlocks`, `seekerAgentOutcomes` that pass 43/43 alone).

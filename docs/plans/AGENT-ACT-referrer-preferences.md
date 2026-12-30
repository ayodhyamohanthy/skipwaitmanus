# AGENT-ACT-referrer-preferences: an agent cannot read or change a verified referrer's referral settings (D-443)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-200000.md) · `agent/queue/agent-act-referrer-preferences` · no dependencies. Implementation needs a separate assignment.

**Human:** a verified referrer sets how many referral requests they take a month, which job areas and levels they want, whether they are paused and whether they hear about new requests on `/referrer`, `/referrer-home`, `/settings` and `/verify`. An assistant acting for that referrer under their own grant has no way to read that same settings contract or change it: the grant surface answers 404.

## Evidence (30 Dec 2026; origin/main `2a10185ad6`; live API `47b35c146b`; code read and live probes)

- **The person action.** `server/profileRoutes.ts:112-122` registers `GET /api/referrer-preferences` (401 "Sign in to view your referrer settings"; `{ preferences }`; `Cache-Control: private, no-store`) and `:132-157` registers `PUT /api/referrer-preferences` (validates `preferAreas` with `referrerAreasInputSchema` and `preferLevels` with `referrerLevelsInputSchema` from `shared/jobFunctions.ts:43-44`, calls `updateReferrerPreferences`, records `referrer_preferences.updated`, answers `{ preferences }`; validation refusals are 400). Both take the account from the session: `resolveIdentity` is the WorkOS/dev session (`server/_core/index.ts:280-289`) wired into `registerProfileRoutes` at `:682`.
- **The store.** `getReferrerPreferences` (`server/db.ts:746-758`) returns `referralCapacity` (default 3), `preferAreas` and `preferLevels` (parsed and filtered to `PREFER_AREA_OPTIONS` / `PREFER_LEVEL_OPTIONS` = `shared/jobFunctions.ts`), `referrerVisibility` (`anon` | `named`, default `anon`), `notifyNewAsk` (default true), `notifyDigest` (default false) and `paused` (default false). `updateReferrerPreferences` (`:760-790`) validates capacity 1–15, the lists' caps and values and the visibility enum, and writes the `profiles` row (`drizzle/schema.ts:346-380`).
- **The pages that use it.** `client/src/components/referrer-home/referrerData.ts:117-123` (`fetchReferrerPreferences` / `saveReferrerPreferences`, strict `referrerPreferencesSchema` at `:56-64`), `client/src/components/referrer/capacitySettingsData.ts:49-52,76-79`; used by `/referrer` setup (`client/src/pages/goal/referrer/GoalReferrer.tsx:167`), `/referrer-home` pause/resume (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:317`), `/settings` Notifications (`client/src/pages/goal/settings/NotificationsSection.tsx:22-24`), `/referrer-setup` (`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:38,96`) and `/verify` (`client/src/pages/goal/verify/GoalVerify.tsx:141`).
- **The grant surface has no such route.** `server/seekerAgentRoutes.ts` has zero occurrences of `referrer-preferences`, `referralCapacity`, `preferAreas`, `preferLevels`, `referrerVisibility`, `notifyNewAsk` or `notifyDigest`, and no `/api/agent/v1/referrer-preferences` route; `server/seekerAgentDeps.ts` exposes no referrer-preferences dep. The only referrer-facing agent routes are `GET/PUT /api/agent/v1/referrer-search/visibility` (`server/seekerAgentRoutes.ts:2546-2595`), the separate "Let verified employees find me" opt-in (D-16000). `GET /api/agent/v1/profile` (`:4453-4466`) returns `{ displayName, profile, workItems, setup }` where `profile` is the raw `profiles` row (`getMyProfile`, `server/db.ts:667-674` → `getProfileByUserId`, `:654`, a bare `db.select().from(profiles)`): raw columns with no defaults and no parsed list shape, and no write path for any of the seven settings.
- **Live probes, 30 Dec 2026, `https://skipwait.me`:**

| Call | Answer |
|---|---|
| `GET /api/referrer-preferences` | `401 {"error":"Sign in to view your referrer settings"}` |
| `GET /api/agent/v1/referrer-preferences` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/me` (control: route exists) | `401 {"error":"This agent key is not valid"}` |
| `GET https://skipwait.me/api/health/ready` | `200`, commit `47b35c146b6ee8bc4aa3826d7c1bb50a2096684f` |

- **Tests today.** `server/profileRoutes.test.ts:135-142` covers the person's `GET/PUT /api/referrer-preferences` only; `server/seekerAgentReferrerSearchVisibility.test.ts` covers the separate referrer-search visibility route; no test names an agent referrer-preferences route.
- **Not covered:** the rows that mention `referrer-preferences` are person-UI fixes (`REFER-settings-gate`, `REFER-remaining-action-stepup`, `SETTINGS-inline-controls-targets`, `REFER-setup-dialog-gate`, `REFER-setup-controls-targets`, `FIRSTVISIT-referrer-settings-truth`, all done); `AGENT-ACT-own-employer-domains` (D-121000) and `AGENT-ACT-open-referrals-referrer` (D-122000) own different routes; `client/public/llms.txt` names no referrer-preferences agent route. Open pull requests checked 30 Dec 2026: none claims this route or edits `server/seekerAgentRoutes.ts` / `server/profileRoutes.ts`.

## What to build (`owns`)

`server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentReferrerPreferences.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`server/seekerAgentDeps.ts`** — expose one `referrerPreferences` dep (`{ read: (userId) => Promise<ReferrerPreferences | null>; update: (userId, input) => Promise<ReferrerPreferences | null> }`, `null` when the DB is unavailable) built on `getReferrerPreferences` / `updateReferrerPreferences`; add `"referrerPreferences"` to the `Pick<SeekerAgentRouteDeps, ...>` list.
- **`shared/seekerAgents.ts`** — add `AGENT_ERROR` sentences beside the sibling routes (for example `referrerPreferencesUnavailable: "We could not load your referrer settings right now. Try again in a moment."` and `referrerPreferencesScope` for a grant without `send`), and the strict agent input schema if the sibling routes keep their schemas here (capacity integer 1–15, `referrerAreasInputSchema` / `referrerLevelsInputSchema` for the lists, `referrerVisibility` `anon` | `named`, the three booleans; no second response shape — the store's own object is the contract).
- **`server/seekerAgentRoutes.ts`** — extend the dep type and add beside the referrer-search visibility routes: `GET /api/agent/v1/referrer-preferences` (any live grant, no scope, owner only → `deps.referrerPreferences.read(grant.userId)`; success `{ preferences }` parsed by the strict schema, `noStore(res)`, a private 30/min limiter, audit `agent.referrer_preferences_read` outcome only) and `PUT /api/agent/v1/referrer-preferences` (`deps.enabled()` off → 404 `Not found`; `agentGuard`; `!grant.canSend` → 403 typed `AGENT_ERROR.referrerPreferencesScope`; parse the strict patch and answer 400 typed on invalid input; call `deps.referrerPreferences.update(grant.userId, parsed.data)` so validation, defaults, taxonomy filtering and the `profiles` row write stay the store's; 503 typed when the dep is missing or the store fails; audit `agent.referrer_preferences_update` with outcome and changed setting keys only — never a value).
- **`server/seekerAgentReferrerPreferences.test.ts`** (new, red first; scaffold from `server/seekerAgentReferrerSearchVisibility.test.ts` and `server/profileRoutes.test.ts`): switch off 404; missing/invalid/revoked/paused grant refused as sibling routes refuse them; any live grant reads the owner's own settings only (defaults applied when no profile row exists, lists filtered to the taxonomy); a grant without `send` cannot PUT (403 typed, nothing written); a `send` grant updates capacity, areas, levels, visibility, notify flags and paused through the same store; capacity 0, 16 and non-integer, unknown areas/levels and an unknown visibility answer 400 typed and write nothing; response is `{ preferences }` with `Cache-Control: private, no-store`; no audit event carries a setting value; the route passes `grant.userId` only (never a caller-supplied user id).
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — name reading and changing the person's referrer settings (`GET/PUT /api/agent/v1/referrer-preferences`; any live grant reads; `send` scope changes; capacity, job areas and levels, visibility, notifications, paused) in the acting sentence, the `/api/agent/v1/*` path list and the route paragraph, keeping the D-1367/D-9995 parity; avoid a price-regex word match.
- **`scripts/llmsTxt.test.ts`** — pin the new acting sentence, route paths and paragraph (follow the wall-link and referrer-search visibility pin style).
- **This packet and its row file.**

**Not in scope:** the person's `GET/PUT /api/referrer-preferences` behaviour, messages or shape; `/api/referrer/home`, `/api/referrer/home-bundle`, `/api/referrer-search/visibility`; the `/referrer`, `/referrer-home`, `/settings`, `/referrer-setup` and `/verify` UI; `/api/agent/v1/profile`; schema, migrations, switches, environment keys, dependencies, prices, money, login rule, identity or privacy rules.

## 10/10 precheck (D-437)

- **Any agent acting for a referrer:** with any live grant an assistant reads the same settings contract the `/referrer` and `/settings` pages read; a `send` grant changes the same fields the person can change and receives the same `{ preferences }`; a draft-only grant is refused with a typed sentence; with the agent switch off, 404; without a live grant, 401; a different grant sees only its own owner's settings.
- **Privacy and truth:** owner-only, never another person's row; the audit event carries no setting value; `Cache-Control: private, no-store`; defaults are the store's own (capacity 3, `anon`, `notifyNewAsk` true, `notifyDigest` false, `paused` false), never an invented value.
- **Failure stays honest:** switch off → 404; missing dep or store failure → 503 typed with a next step; invalid input → 400 typed and nothing written; no silent empty settings object that pretends the person has no settings.
- **Person route unchanged:** `GET/PUT /api/referrer-preferences`, `getReferrerPreferences` / `updateReferrerPreferences` and every page keep behaving as today; no public response gains a field.

## Acceptance

- Red-first tests fail on origin/main `2a10185ad6` (no agent route exists, so the read case fails 404) and pass after; existing `server/profileRoutes.test.ts`, `scripts/llmsTxt.test.ts` and the sibling `seekerAgent*` suites stay green.
- `pnpm check`, focused vitest on `server/seekerAgentReferrerPreferences.test.ts`, `server/profileRoutes.test.ts` and `scripts/llmsTxt.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback once released: `GET https://skipwait.me/api/agent/v1/referrer-preferences` with a well-formed unknown key answers `401 {"error":"This agent key is not valid"}` (route exists) instead of 404; the person route still answers `401 {"error":"Sign in to view your referrer settings"}`; `/llms.txt` and `/llms-full.txt` name the routes and their rules.
- No change to the person route, the store, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `2a10185ad6`: `server/profileRoutes.ts:112-122,132-157`; `server/db.ts:654,667-674,746-758,760-790`; `shared/jobFunctions.ts:43-44`; `server/_core/index.ts:280-289,682`; `server/seekerAgentRoutes.ts:2546-2595,4453-4466`; `server/seekerAgentDeps.ts`; `drizzle/schema.ts:346-380`.
- Client: `client/src/components/referrer-home/referrerData.ts:56-64,117-123`; `client/src/components/referrer/capacitySettingsData.ts:49-52,76-79`; `client/src/pages/goal/referrer/GoalReferrer.tsx:167`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:317`; `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:38,96`; `client/src/pages/goal/settings/NotificationsSection.tsx:22-24`; `client/src/pages/goal/verify/GoalVerify.tsx:141`.
- Tests: `server/profileRoutes.test.ts:135-142`; `server/seekerAgentReferrerSearchVisibility.test.ts`; `scripts/llmsTxt.test.ts`.
- Docs: `docs/AGENT_READY.md:17`; `docs/decisions/D-16000.md`; `docs/decisions/D-121000.md`; `docs/decisions/D-122000.md`.
- Live probes, 30 Dec 2026: `GET https://skipwait.me/api/health/ready` → commit `47b35c146b6ee8bc4aa3826d7c1bb50a2096684f`; the table above.

## Status

- AGENT-ACT-referrer-preferences: in progress — DeepSeek V4.1 Flash · e71f — 2026-12-30 — branch agent/queue/agent-act-referrer-preferences.

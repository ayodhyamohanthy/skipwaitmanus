# AGENT-ACT-account-preferences: an agent acting for a seeker cannot read or change the person's account preferences (language, time zone, date format) (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-account-preferences` / Tier 2 |
| Lane / branch | `agent-act-account-preferences` / `agent/queue/agent-act-account-preferences` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `05a1e1f04` (live reads 2026-12-20), D-911 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Account preferences are the person's own settings: on Settings → Region a signed-in person picks
their language, time zone and date format (`GET`/`PUT /api/account/preferences`). The routes check
the session only, and the grant API has no preferences route, so an assistant acting for the
person cannot read or change the person's language, time zone or date format.

Live evidence, 20 Dec 2026 (API `29163acb2`, web `194643ed1`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/account/preferences` (same Bearer) | `401 {"error":"Sign in to see your settings"}` (route ignores the grant bearer; session only) |
| `PUT https://skipwait.me/api/account/preferences` with `{}` (same Bearer) | `401 {"error":"Sign in to change your settings"}` |
| `GET`/`PUT https://skipwait.me/api/agent/v1/preferences` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/settings?section=region` | `200` (the Settings → Region page is live) |

Code facts on `05a1e1f04`:

- `shared/accountPreferences.ts:5` `DATE_FORMATS = ["dmy", "mdy", "iso"]`, `:6` `DateFormat`,
  `:10` `AccountPreferences = { timeZone: string | null; dateFormat: DateFormat | null;
  language?: LanguageCode | null }`.
- `server/accountPreferences.ts:18` `parsePreferencesPatch(body)` (strict: only `timeZone`,
  `dateFormat` and `language`; absent key = leave as is; `null` = clear; `validTimeZone` checks
  `Intl.DateTimeFormat`; `DATE_FORMATS` and `isVisibleLanguage` validate the other two; an empty
  patch answers "Send the settings to change"; `signupLanguage` is deliberately absent and
  server-owned), `:59` `registerAccountPreferenceRoutes`, `:64` `GET /api/account/preferences`
  (session-only `deps.resolveIdentity`, `private, no-store`, answers `{ preferences: { ...,
  language } }`), `:74` `PUT /api/account/preferences` (session-only, `parsePreferencesPatch`,
  `savePreferences` and `saveAccountLanguage`, answers `{ preferences }`), `:96` `POST
  /api/account/signup-language` (write-once signup capture, not a person action).
- `server/_core/index.ts:324` mounts the routes with `getPreferences: db.getAccountPreferences`
  and `savePreferences: db.saveAccountPreferences`; `server/db.ts:8246` `getAccountPreferences`,
  `:8252` `saveAccountPreferences`; `server/accountLanguage.ts:69` `getAccountLanguage`, `:74`
  `saveAccountLanguage`.
- `client/src/pages/goal/settings/RegionSection.tsx:57` saves through `PUT
  /api/account/preferences`; `:77` `GoalLanguagePicker`, `:86-91` the time-zone select, `:99-101`
  the date-format select; `client/src/pages/goal/settings/GoalSettings.tsx:78` renders the Region
  section; `client/src/components/DisplayPrefsSync.tsx:15`, `client/src/lib/useLanguageSync.ts:36,50`
  and `client/src/components/goal/GoalLanguagePicker.tsx:30` read and save the same route.
- `server/seekerAgentRoutes.ts` (66 `/api/agent/v1/*` routes) has no preferences route;
  `server/seekerAgentDeps.ts:237` `createSeekerAgentSourceDeps` does not carry the preferences
  store; `shared/seekerAgents.ts:478` `AGENT_ERROR` has no preferences scope message;
  `client/public/llms.txt:51,66` lists the grant surface and never names account preferences.

What a seeker hits: the person tells their assistant "set my language to Hindi" or "change my
time zone to India". The assistant can list requests, profile and alerts, but cannot read or
change the person's language, time zone or date format; the person must open Settings → Region
and change it by hand. D-836 (saved roles), D-846 (resume upload), D-847 (circles), D-858
(verified employers), D-863 (ATS consent), D-867 (DMs), D-869 (alert channels), D-874 (company
suggestions), D-885 (landed journey), D-889 (referral proof) and D-895 (BYOR invite link)
registered the other missing agent actions; this is the parallel missing path for account
preferences.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add two routes on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, the existing 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/preferences`: any live grant; returns the grant owner's own preferences
    as `{ preferences: { timeZone, dateFormat, language } }` (the same shape the person's own
    `GET /api/account/preferences` answers, never `signupLanguage`).
  - `PUT /api/agent/v1/preferences`: needs the existing `send` scope (`grant.canSend`); without
    it answers `403 { error: AGENT_ERROR.preferencesScope }` and never touches the store. Parse
    the body with the same `parsePreferencesPatch` the person's route uses (strict: only
    `timeZone`, `dateFormat` and `language`; absent key = leave as is; `null` = clear; invalid
    input answers 400 with the parser's plain message, e.g. "Choose a valid time zone", "Choose
    a valid date format", "Choose a language we offer", "Unknown setting", "Send the settings
    to change"). Save through the same `savePreferences` and `saveAccountLanguage` functions
    (never an empty preferences patch) and answer `200 { preferences: { timeZone, dateFormat,
    language } }`.
  - Record one audit event per call (`agent.preferences_read`, `agent.preferences_update`) with
    outcome `success` / `denied` / `failure`; the detail names only the changed setting keys
    (for example `timeZone,language`), never the values.
- **`server/seekerAgentDeps.ts`**: add an optional `preferences` dep (`get`, `save`,
  `getLanguage`, `saveLanguage`) to `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`,
  wire it in `createSeekerAgentSourceDeps()` to `getAccountPreferences`,
  `saveAccountPreferences`, `getAccountLanguage` and `saveAccountLanguage`, and add
  `"preferences"` to the function's return `Pick`. `server/_core/index.ts` already spreads that
  object into `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `preferencesScope: "This agent cannot change your settings"`
  to `AGENT_ERROR`; reuse `AccountPreferences` from `shared/accountPreferences.ts` instead of
  duplicating a view.
- **`server/seekerAgentPreferences.test.ts`**: red-first route tests — a grant with `send`
  reads the grant owner's own preferences and updates `timeZone`, `dateFormat` and `language`
  with the exact `grant.userId` and patch; a grant without `send` answers 403 and never calls
  the store; an invalid body (unknown key, bad time zone, bad date format, bad language, empty
  object) answers 400 with the parser's plain message and never calls the store; `null` clears
  a setting; a language-only patch saves the language and never sends an empty preferences
  patch; the agent switch off answers 404 before identity or store work; revoked, expired,
  paused grants and calls over the per-grant cap are refused as the existing routes refuse
  them; an unavailable store answers 503; each success, denial and failure records its audit
  event with only the changed setting keys, never the values.
- **`client/public/llms.txt`**: list `GET`/`PUT /api/agent/v1/preferences` on the grant REST
  surface (any live grant reads the grant owner's own language, time zone and date format;
  changing them needs the `send` scope and follows the same validation and clear rules as the
  person's own Settings → Region), and make line 51 truthful: an assistant also reads and
  changes the person's language, time zone and date format under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account sessions, personal invite links, company bonus reports,
ask drafts, notifications, company alerts, safety reports, account deletion and the write-once
signup-language capture are out of scope. No MCP tool change (MCP stays read plus `propose_ask`),
no schema, migration, new scope, switch, environment key, dependency, price, money, refund,
login, identity, privacy or legal-text change. The person's own `/api/account/preferences`
routes, `parsePreferencesPatch` and the preferences store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same preferences read and change the person can do in Settings → Region,
  and both see the same state and plain errors.
- **Truth:** the agent gets the store's own state (`timeZone`, `dateFormat`, `language`); the
  write-once `signupLanguage` is never returned or written; an absent key leaves a setting as
  it is and `null` clears it.
- **Money and consent:** preferences are free and change no price; the write needs the existing
  `send` scope (no new scope) and acts only on the grant owner's own account; the person can
  revoke the grant at once.
- **Failures stay honest:** missing scope, invalid body, the agent switch off, a
  revoked/expired/paused grant, a rate limit and an unavailable store each answer a typed error
  with the next step.
- **Privacy:** only the grant owner's own preferences leave the API; the audit detail never
  carries the values; no other person's data exists in this surface.

## Acceptance

- Red-first `server/seekerAgentPreferences.test.ts` fails before the routes and passes after;
  the affected agent suites (`seekerAgentPreferences`, `seekerAgentRequests`,
  `seekerAgentOutcomes`, `seekerAgents`), `server/accountPreferences.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/preferences` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant reads and changes a preference on the real server/MySQL path
  (e2e or route test, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `29163acb2`, web `194643ed1`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent
  key is not valid`); `GET https://skipwait.me/api/account/preferences` (401 `Sign in to see
  your settings`); `PUT https://skipwait.me/api/account/preferences` with `{}` (401 `Sign in to
  change your settings`); `GET`/`PUT https://skipwait.me/api/agent/v1/preferences` (404 `Not
  found`); `GET https://skipwait.me/settings?section=region` (200).
- `shared/accountPreferences.ts:5,6,10`; `server/accountPreferences.ts:18,59,64,74,96`;
  `server/_core/index.ts:324`; `server/db.ts:8246,8252`; `server/accountLanguage.ts:69,74`;
  `client/src/pages/goal/settings/RegionSection.tsx:57,77,86-91,99-101`;
  `client/src/pages/goal/settings/GoalSettings.tsx:78`;
  `client/src/components/DisplayPrefsSync.tsx:15`; `client/src/lib/useLanguageSync.ts:36,50`;
  `client/src/components/goal/GoalLanguagePicker.tsx:30`; `server/seekerAgentRoutes.ts` (66
  routes); `server/seekerAgentDeps.ts:237`; `shared/seekerAgents.ts:478`;
  `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-635, D-640,
  D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-858, D-863, D-867, D-869, D-874,
  D-885, D-889, D-895, D-085.

## Status

- AGENT-ACT-account-preferences: landed — new-provider-18/deepseekv4.1-flash-1214 · c297 — 2026-12-20 — branch agent/queue/agent-act-account-preferences, PR #4062 merged as `1e43dadc8` (required CI green on `44c999a98` after merging main). Built: `GET`/`PUT /api/agent/v1/preferences` on the same `parsePreferencesPatch` validation and preferences store as Settings → Region, grant owner's own account only, existing agent switch and `send` scope, `AGENT_ERROR.preferencesScope`, deps wiring, `llms.txt` + `scripts/llmsTxt.test.ts` pins, red-first `server/seekerAgentPreferences.test.ts` (17 pass); affected suites 212 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` clean; full vitest 27,831 pass with only the 3 pre-existing scripts process failures (same 3 fail on main) and five load flakes that pass alone. Live readback pending deploy: live API still on `e94810f76` while the deploy queue catches up with main; `GET`/`PUT /api/agent/v1/preferences` should answer 401 key-checked instead of 404 and `/llms.txt` should name the routes.

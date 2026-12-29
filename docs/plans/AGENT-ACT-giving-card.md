# AGENT-ACT-giving-card: an agent cannot read or change the person's giving-card settings (D-443, D-557)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-90000.md) · `agent/queue/agent-act-giving-card` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens `/referrer/impact` and uses the **GIVING CARD** section to see their giving card and choose whether it is shared publicly and where it appears (on their referral link, in their LinkedIn share line, beside their name for seekers). The page sends `GET` and `PUT /api/giving-card/me` with their session. An assistant acting under that person's own grant can read their verified history, change preferences and turn off push notifications, but has no route to read or change the giving-card settings — even though the store, strict schemas and owner response already exist.

## Evidence (28 Dec 2026; main `f14fc7825`; code read, existing pins, live probes)

- **The live surface.** `client/src/components/giving-card/GivingCardSettings.tsx:34` renders the owner settings (`data`/`draft` from `givingCardOwnerResponseSchema`), mounted on `/referrer/impact` in both the zero-state and private-impact views (`client/src/pages/goal/referrer/GoalReferrerImpact.tsx:18,138,174`). `:49` GETs `GIVING_CARD_ME_PATH` (`shared/givingCard.ts:9` = `/api/giving-card/me`) with credentials; `:78-82` PUTs `JSON.stringify(draft)` (`enabled`, `showOnLink`, `showOnLinkedIn`, `showBesideName`); `:127-136` renders the checkboxes and **Save giving card**; `:137` shows the saved line.
- **The person routes are session-only.** `server/givingCardRoutes.ts:276` `GET /api/giving-card/me` and `:293` `PUT /api/giving-card/me` call `deps.resolveIdentity(req)` (401 `GIVING_CARD_SIGN_IN_ERROR`), check `hasVerified(identity.account.id)` (403 `GIVING_CARD_UNVERIFIED_ERROR`), parse the PUT body with `givingCardWriteSchema` (400 `"Choose whether and where to show your giving card."`), save through `saveSettings` and answer `givingCardOwnerResponseSchema`. Registered with `{ resolveIdentity, recordActivity: db.recordOperationalActivity }` at `server/_core/index.ts:399`. No other identity path exists.
- **The store and contracts already exist.** `server/givingCardRoutes.ts:106` `loadSettingsFromDb`, `:120` `saveSettingsToDb`, `:132` `loadCardFromDb`, `:171` `resolveShareUrlFromDb`; `:269` `hasVerified` defaults to `Boolean(await getVerifiedWorkEmailAccess(userId))` (`server/db.ts:1934`). `shared/givingCard.ts:31-38` is the strict `givingCardSettingsSchema`/`givingCardWriteSchema`, `:60-66` the owner response (`settings`, `card` counts, `shareUrl`), `:68-69` the public response. The public reads (`:325,335,345,355`) are separate and unchanged.
- **The grant surface has no giving-card route.** `server/seekerAgentRoutes.ts` has 145 `/api/agent/v1/*` registrations and none is a giving-card route (`grep -c giving server/seekerAgentRoutes.ts` is 0; same in `server/seekerAgentDeps.ts` and `shared/seekerAgents.ts`). `shared/seekerAgents.ts:43` has `lookup`, `draft`, `send`; sibling routes follow "any live grant reads; a write needs `send`" (`/api/agent/v1/verified-history` `:5241-5336`, `/api/agent/v1/preferences` `:6555-6610`, `/api/agent/v1/push`). `client/public/llms.txt:51` lists acting coverage without the giving card; `:67` lists agent routes without `/api/agent/v1/giving-card`; `docs/AGENT_READY.md` §2 states the parity rule.
- **Live probes, 28 Dec 2026, `https://skipwait.me`, unknown `swa_…` (64 hex) Bearer, `Origin: https://skipwait.me` on the PUT:**

| Call | Answer |
|---|---|
| `GET /api/giving-card/me` | `401 {"error":"Sign in with your work email to manage your giving card."}` |
| `PUT /api/giving-card/me` (valid settings body) | `401 {"error":"Sign in with your work email to manage your giving card."}` |
| `GET /api/agent/v1/giving-card` | `404 {"error":"Not found"}` |
| `PUT /api/agent/v1/giving-card` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/me` (control) | `401 {"error":"This agent key is not valid"}` |

- **Nothing covers it.** Board rows on `f14fc7825` carry only `GIVING-card` (`1046`, done — the feature itself); the 63 `AGENT-ACT-*` rows name no giving-card route; open PRs checked 28 Dec 2026 touch no `givingCard`/`giving-card` file and add no giving-card agent route; no decision names a giving-card agent path.

## What to build (`owns`)

- **`server/givingCardRoutes.ts`** — export a small `createGivingCardStore()` (or equivalent `owner(userId, origin)` / `save(userId, settings, origin)` helper) built on the same `loadSettingsFromDb`, `saveSettingsToDb`, `loadCardFromDb`, `resolveShareUrlFromDb` and `getVerifiedWorkEmailAccess` check; both methods return `givingCardOwnerResponseSchema` and `null` when the person's work email is not verified. Keep the person `GET`/`PUT /api/giving-card/me` routes' messages, statuses and response shapes unchanged and single-sourced on the same store (existing dep overrides keep working).
- **`shared/seekerAgents.ts`** — reuse `givingCardOwnerResponseSchema` and `givingCardWriteSchema` from `./givingCard` (no duplicate shapes); add `AGENT_ERROR.givingCardUnavailable` ("Your giving card is unavailable right now. Try again in a moment."), `AGENT_ERROR.givingCardScope` ("This agent cannot change your giving card"), `AGENT_ERROR.givingCardInvalid` ("Choose whether and where to show your giving card.") and `AGENT_ERROR.givingCardVerifiedOnly` ("Verify your company email to share your giving card."). No new scope name.
- **`server/seekerAgentDeps.ts`** — import `createGivingCardStore` from `./givingCardRoutes`, create one `const givingCardStore = createGivingCardStore()` (like `verifiedHistoryStore`), and expose `givingCard: { owner(userId, origin), save(userId, settings, origin) }` on the source deps (`createSeekerAgentSourceDeps` Pick list) and the production wiring. The store reads no new config or key.
- **`server/seekerAgentRoutes.ts`** — extend the dep type with `givingCard` and add `GET /api/agent/v1/giving-card` and `PUT /api/agent/v1/giving-card` beside the verified-history/preferences routes:
  - `deps.enabled()` off → 404 `Not found`; `agentGuard(req, res, "agent.giving_card_read")` / `"agent.giving_card_update"`;
  - `GET`: any live grant (no scope) → `deps.givingCard.owner(grant.userId, publicOutboundOrigin(req))`; `null` → 403 `AGENT_ERROR.givingCardVerifiedOnly`; success → `noStore(res).json(givingCardOwnerResponseSchema.parse(owner))`; audit `agent.giving_card_read` with `{ userId, grantId, agentName, action, outcome }` only;
  - `PUT`: needs the existing `send` scope (`!grant.canSend` → 403 `AGENT_ERROR.givingCardScope`); parse `givingCardWriteSchema` from `req.body ?? {}` (invalid → 400 `AGENT_ERROR.givingCardInvalid`); call `save(grant.userId, parsed.data, publicOutboundOrigin(req))`; `null` → 403 `AGENT_ERROR.givingCardVerifiedOnly`; success → `noStore(res).json(givingCardOwnerResponseSchema.parse(saved))`; full settings replace is idempotent through the existing upsert (no operation id); audit `agent.giving_card_update` outcome only, never card counts or share URL;
  - missing dep/store failure → 503 `AGENT_ERROR.givingCardUnavailable`; private rate limit 30/min (`givingCardLimit`); errors/events match the sibling routes' typed codes.
- **`server/seekerAgentGivingCard.test.ts`** (new, red first; follow `server/seekerAgentVerifiedHistory.test.ts` / `seekerAgentPushNotifications.test.ts`): a live grant reads the owner's settings, card counts and `shareUrl`; `PUT` saves and reads back; missing/extra/wrong-type fields → 400 `givingCardInvalid` without saving; a `lookup`/`draft`-only grant reads but `PUT` → 403 `givingCardScope`; unverified work email → 403 `givingCardVerifiedOnly` and no save; the grant owner's scope holds (another person's settings never returned or changed); agent switch off → 404 before identity; revoked/expired/paused/over-cap grants refused as sibling routes refuse them; missing dep/store failure → 503 `givingCardUnavailable`; audit events carry no card counts or share URL; the person routes and their messages stay unchanged.
- **`client/public/llms.txt`** — `:51` adds reading and changing the person's own giving-card settings through the grant surface; `:67` adds `GET /api/agent/v1/giving-card` and `PUT /api/agent/v1/giving-card` to the route line and a paragraph (any live grant reads the owner's own settings, card counts and share URL; `PUT` needs `send`, replaces the same strict four-boolean settings as **Save giving card** on `/referrer/impact`, requires a verified work email, never reaches another person's card and never writes the public card).
- **`scripts/llmsTxt.test.ts`** — pin the new acting sentence, route line paths and paragraph (no giving-card pin exists today; follow the verified-history pin style).
- **`docs/plans/AGENT-ACT-giving-card.md`** and its row file **`docs/plans/rows/90000-AGENT-ACT-giving-card.json`** — row state only.

**Not in scope:** the public giving-card routes (`/api/giving-card/link|vanity|profile|request`), `buildGivingCard`, `GivingCardSettings.tsx`, the person `/api/giving-card/me` behaviour and copy, MCP tools, scopes (no new scope), schema, migrations, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text and ranking order.

## 10/10 precheck (D-437)

- **Any agent acting for a person:** with a live grant, an assistant reads the person's giving-card settings and preview counts and changes them; the person's `/referrer/impact` section shows the saved settings; another person's data is never reachable; a read-only grant reads but cannot write.
- **Truth (D-153):** answers are the person's own `givingCardOwnerResponseSchema` `{ settings, card, shareUrl }`; unverified work email gets the person's own sentence; no invented counts (D-086/D-087).
- **Privacy and safety (D-055, D-176):** owner scope only; never ranked or sorted; audit events carry outcome only, never card counts, share URL or company detail; no public-card write path; verified work email still required.
- **Empty, error, offline:** all-zero card returns honest zero counts; invalid body → 400 `givingCardInvalid`; read-only grant write → 403 `givingCardScope`; unverified → 403 `givingCardVerifiedOnly`; switch off → 404; missing dep/store failure → 503 `givingCardUnavailable`.

## Acceptance

- Red-first `server/seekerAgentGivingCard.test.ts` fails before the change and passes after; the focused agent + giving-card + llms suites (`server/seekerAgentVerifiedHistory.test.ts`, `server/givingCardRoutes.test.ts`, `scripts/llmsTxt.test.ts`) pass.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- Live after deploy: `GET`/`PUT https://skipwait.me/api/agent/v1/giving-card` with an unknown `swa_…` key answer `401 This agent key is not valid` (no longer `404 Not found`); with a live grant for a test account the owner's settings read and save; the person's `GET`/`PUT /api/giving-card/me` stay session-only.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `f14fc7825`: `client/src/components/giving-card/GivingCardSettings.tsx:34,49,78-82,127-137`; `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:18,138,174`; `server/givingCardRoutes.ts:106,120,132,171,269,276,293,325,335,345,355`; `server/_core/index.ts:399`; `shared/givingCard.ts:9,31-38,60-69`; `server/seekerAgentRoutes.ts:5241-5336,6555-6610`; `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts:43`; `client/public/llms.txt:51,67`.
- Live probes 28 Dec 2026 (`https://skipwait.me`, main `f14fc7825`).
- D-443, D-178, D-141, D-557, D-055, D-176, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- AGENT-ACT-giving-card: todo — registered by CEO review (D-085, D-515 stand-in, agent readiness focus: a person's action with no agent path — D-443), 28 Dec 2026, main `f14fc7825`.

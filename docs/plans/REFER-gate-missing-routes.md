# REFER-gate-missing-routes: six referrer action routes bypass the D-057/D-245 work-email session gate

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000.md) · `agent/queue/refer-gate-missing-routes` · no dependencies.

**Human:** A verified referrer signed in with a personal login (Google or personal email + password) shows their existing records, but every referrer action needs a fresh work-email code in that same session (D-057, D-245). `/queue`, `/inbox`, `/referrer` and `/conversation/:id` show the in-session work-email step-up, and the other referrer actions answer `403 work_email_code_required` until the code is confirmed. Six referrer actions never ask: on the accepted-referral conversation (`/conversation/:id`, `?from=inbox`) a session whose 12-hour proof has expired or been superseded can still read the private thread, send a message as the referrer, step back from the referral and extend the Referred deadline; it can also pause their public link on `/referrer-home` and edit the seeker rules on `/post-opportunity` (`/api/opportunities/:id/rules`), even though that handler says it checks the session proof. The client already shows the step-up for a refused message, extend or step-back (`REFER-conversation-action-stepup`, D-1361) — the server never answers the 403 that path handles.

## Evidence

The full evidence is in the decision, recorded on origin/main `99a93f3e2a` (31 Dec 2026; the three reproduced files identical at `11660e25b4`):

- **The rule.** `docs/plans/D-057-session-gate.md:34` (owner answer: "a personal-login session may show existing records, but referrer actions need a fresh work-email code in that same session"), `:224` ("every referrer action route refuses such a session on the server until a fresh step-up proof for that account and that session exists"), `:247` ("It applies to every referrer action route"). Proof lasts 12 h (`shared/referrerStepUp.ts:20-21`), one live proof per session (`server/referrerStepUp.ts:47-48`).
- **The gate runs only on `REFERRER_ACTION_ROUTES`.** `server/referrerSessionGate.ts:414-443` installs `guard(route)` for each entry of `REFERRER_ACTION_ROUTES` (`:128-165`) and answers `403 work_email_code_required` (`:436`); `:430` applies `when: "referrer_actor"` only when `gate.isReferrerOfRequest(account.id, requestId)` is true (`server/referrerStepUp.ts:211-215`, reads `referralRequests.referrerId`). The response locals `REFERRER_SESSION_LOCAL` / `REFERRER_SESSION_UNAVAILABLE_LOCAL` are set only inside the `/api/company-referrals/access` handler (`:444-460`, at `:452-453` and `:457`).
- **The six routes absent from the list**, all in `server/privateReferralRoutes.ts`:
  - `POST /api/company-referrals/:requestId/step-back` (`:2361`) — `deps.stepBackFromReferral` (`db.stepBackFromReferralForUser`, `server/db.ts:5637-5644`, ownership only).
  - `POST /api/company-referrals/:requestId/extend-referred-deadline` (`:2344`) — `deps.extendReferredDeadlineTx` (`db.extendReferredDeadlineForUser`, `server/db.ts:5646-5652`, ownership only).
  - `GET /api/company-referrals/:requestId/conversation` (`:2164`) — `deps.listReferralConversation` returns the private thread to its seeker or referrer after acceptance, no session proof.
  - `POST /api/company-referrals/:requestId/conversation` (`:2192`) — `deps.sendReferralConversationMessage`, no session proof.
  - `POST /api/referrer-fast-track/me/deactivate` (`:1648`) — `deps.deactivateReferrerFastTrackLink`; its siblings `GET /api/referrer-fast-track/me`, `PUT .../screen-name` and `POST .../resume` are listed (`server/referrerSessionGate.ts:139-143`).
  - `PUT /api/opportunities/:id/rules` (`:688`) — its comment says "the session needs the work-email proof" (`:686-687`) and the handler checks `res.locals[REFERRER_SESSION_UNAVAILABLE_LOCAL]` / `res.locals[REFERRER_SESSION_LOCAL]` (`:695-696`), but neither local is ever set on this route (only the `/access` handler sets them), so both reads are `undefined` and the check passes. `server/opportunityAskRulesStore.test.ts:166` fakes the local with its own `app.use(...)`, so its test "refuses a rules edit when the session needs the work-email code" (`:264-271`) passes without the real gate.
- **Why the pin missed them.** `server/referrerSessionGate.test.ts:34-38` (used at `:53`) only flags routes whose handler body matches a name in `REFERRER_ACTION_FUNCTIONS` (`server/referrerSessionGate.ts:117-125`); none of `stepBackFromReferral`, `extendReferredDeadlineTx`, `listReferralConversation`, `sendReferralConversationMessage`, `deactivateReferrerFastTrackLink` or `updatePosterOpportunityAskRules` is listed, so every one of the six routes reads as fine.
- **The client already expects the refusal.** `client/src/pages/ReferralConversation.tsx:108-114` `stepUpOnCodeRequired` catches `ThreadCodeRequiredError` and sets the page's step-up; it wraps `send` (`:185-189`), `extendReferredDeadline` (`:252`) and `stepBackFromReferral` (`:253`). `client/src/lib/threadApi.ts:199-205` maps a `403 work_email_code_required` to `ThreadCodeRequiredError`; `loadConversation` (`:280-283`), `sendConversationMessage` (`:285-287`), `extendReferredDeadline` (`:344-346`) and `stepBackFromReferral` (`:348-350`) all use it. `docs/plans/REFER-conversation-action-stepup.md:7` states "Every thread action raises the typed error".
- **Local reproduction (throwaway Vitest, deleted after the run)** using the `server/referrerSessionGate.requestId.test.ts` harness (`installReferrerSessionGate` + `registerPrivateReferralRoutes`, plain personal-login session with `sessionKey: "workos:session_S1"`, no `sessionAmr`, no proof, stub deps):
  - `POST /api/company-referrals/701/claim` (gated control) → `403 {"error":"Confirm your work email with a code to continue.","code":"work_email_code_required"}`
  - `POST /api/company-referrals/701/step-back` → `200 {"steppedBack":true,"reason":"stepped_back"}`
  - `POST /api/company-referrals/701/extend-referred-deadline` → `200 {"extended":true,"replayed":false}`
  - `GET /api/company-referrals/701/conversation` → `200 {"messages":[],"referenceId":null}`
  - `POST /api/company-referrals/701/conversation` `{body:"hi"}` → `201 {"message":{"id":5,"body":"hi",…}}`
  - `PUT /api/opportunities/91/rules` `{rules:[]}` → `200 {"rules":[],"rulesVersion":null}` (with `getVerifiedWorkEmailAccess` returning a verified domain)
- **Not covered** (31 Dec 2026, origin/main `99a93f3e2a`; `docs/plans/rows/`, `docs/decisions/` and all 144 open pull requests' files checked): no row, packet, decision or open PR adds these routes. `REFER-conversation-action-stepup` (D-1361) is the client-side step-up render; `REFER-inbox-home-stepup` (D-901, todo) is `/inbox` and `/referrer-home`; open PRs #6671 (gate perf) and #6473 (stale branch) touch the gate file but not the route list.

## What to do (`owns`)

`server/referrerSessionGate.ts`, `server/referrerSessionGate.test.ts`, `server/referrerSessionGate.referrerActions.test.ts` (new), `server/opportunityAskRulesStore.test.ts`, this packet and its row file.

1. **Add the six routes to `REFERRER_ACTION_ROUTES`** (`server/referrerSessionGate.ts:128-165`):
   - `{ method: "post", path: "/api/company-referrals/:requestId/step-back" }`
   - `{ method: "post", path: "/api/company-referrals/:requestId/extend-referred-deadline" }`
   - `{ method: "get", path: "/api/company-referrals/:requestId/conversation", when: "referrer_actor" }`
   - `{ method: "post", path: "/api/company-referrals/:requestId/conversation", when: "referrer_actor" }`
   - `{ method: "post", path: "/api/referrer-fast-track/me/deactivate" }`
   - `{ method: "put", path: "/api/opportunities/:id/rules" }`

   The two conversation routes are shared with the seeker, so they use the existing `when: "referrer_actor"` rule (`:151`, `:430`): the gate applies only when the caller is the ask's referrer (`referralRequests.referrerId === userId`), and a seeker's own thread or any other caller keeps the route's own participant check. A referrer on an unclaimed pending ask (`referrerId` null) is skipped by the gate and still gets the service's "only after accepted" answer. Keep `REFERRER_GATE_ALLOWLIST` unchanged.
2. **Add the called names to `REFERRER_ACTION_FUNCTIONS`** (`:117-125`): `stepBackFromReferral`, `extendReferredDeadlineTx`, `listReferralConversation`, `sendReferralConversationMessage`, `deactivateReferrerFastTrackLink`, `updatePosterOpportunityAskRules`, so the route pin (`server/referrerSessionGate.test.ts:34-38,53`) can see a route that calls any of them. The in-handler `res.locals` check in `PUT /api/opportunities/:id/rules` (`server/privateReferralRoutes.ts:694-696`) is dead once the guard runs first; leave it or remove it, no behaviour change.
3. **Red-first tests** in `server/referrerSessionGate.referrerActions.test.ts` (new; copy the harness of `server/referrerSessionGate.requestId.test.ts`): a plain personal-login session answers `403 work_email_code_required` on each of the six routes with no dependency spy called; a work-email-code session (or fresh proof) passes each; a seeker calling `GET/POST /api/company-referrals/:id/conversation` on their own accepted ask is not refused by the gate; the gate on the conversation routes applies only when `isReferrerOfRequest` is true; `deactivate` is gated like `resume` and `screen-name`.
4. **Fix the rules test.** In `server/opportunityAskRulesStore.test.ts`, stop faking `REFERRER_SESSION_LOCAL` at `:166`; drive `PUT /api/opportunities/:id/rules` through a real `installReferrerSessionGate` and assert a plain session gets `403 work_email_code_required` before `updatePosterOpportunityAskRules` is called and a code session gets 200; keep the other rules cases green.
5. **Validate.** `pnpm check`, focused Vitest on `server/referrerSessionGate*.test.ts`, `server/opportunityAskRulesStore.test.ts` and `server/referralActionRoutes.test.ts`, `pnpm build`, and required CI on the exact head.

**Not in scope:** the three other ungated referrer reads (`GET /api/referrer/thank-yous` at `server/privateReferralRoutes.ts:2257`, `GET /api/opportunities/mine` at `:544`, `GET /api/opportunities/last-rules` at `:677`) stay as they are; the gate's verdict, proof TTL, `isReferrerOfRequest`, the login rule, the service checks, response bodies, messages and copy; `server/privateReferralRoutes.ts` handler behaviour; schema, migrations, switches, environment keys, dependencies, prices, money, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`server/referrerSessionGate.referrerActions.test.ts`: on origin/main `99a93f3e2a` each of the six routes passes a plain personal-login session and reaches a stub dependency (200/201), so the `403 work_email_code_required` assertions fail; after the change they pass, and the seeker control and code-session cases stay unchanged.

## 10/10 precheck (D-437)

- **Any referrer session, any device:** a personal-login or expired-proof session is refused with the same 403 the other referrer actions answer, and the client's existing `stepUpOnCodeRequired` / `notifyWorkEmailCodeRequired` path shows the step-up; a code session or fresh proof works exactly as today on desktop and phone.
- **Truth:** no copy, layout or message changes; the refusal is the gate's existing `workEmailCodeRequiredBody()`.
- **Privacy and consent:** the private post-accept conversation, the sender identity and the poster rules are no longer readable or writable without the fresh in-session work-email proof; the seeker's own conversation path is unchanged.
- **Failure stays honest:** an unreadable guard answers the existing 503 `gateUnavailableBody()`; ownership and state refusals from the services stay as they are; no new error shape.

## Acceptance

- Red-first tests fail on origin/main `99a93f3e2a` and pass after; `server/referrerSessionGate.test.ts`, `server/referrerSessionGate.requestId.test.ts`, `server/opportunityAskRulesStore.test.ts` and `server/referralActionRoutes.test.ts` stay green.
- `pnpm check`, affected Vitest files, `pnpm build` pass on the branch merged with `origin/main`; required CI green on the exact head (D-082).
- No change to the gate's verdict logic, proof TTL, login rule, service checks, response shapes, schema, migration, switch, environment key, dependency, price, money, privacy, legal text or ranking order.

## Sources

- `docs/plans/D-057-session-gate.md:34,224,247`; `shared/referrerStepUp.ts:20-21`; `server/referrerStepUp.ts:47-48,211-215`; `server/referrerSessionGate.ts:117-125,128-165,399-401,414-443,444-460`; `server/referrerSessionGate.test.ts:34-38,53`.
- `server/privateReferralRoutes.ts:544,677,686-698,1648,2164,2192,2257,2344,2361`; `server/db.ts:5637-5652`; `server/opportunityAskRulesStore.test.ts:163-179,264-271`.
- `client/src/pages/ReferralConversation.tsx:108-114,185-189,252,253`; `client/src/lib/threadApi.ts:199-205,280-287,344-350`; `docs/plans/REFER-conversation-action-stepup.md:7`.
- Reproduction: throwaway Vitest harness (deleted), `installReferrerSessionGate` + `registerPrivateReferralRoutes`, plain personal-login session (`account.id 1`, `sessionKey "workos:session_S1"`, no `sessionAmr`, no proof), origin/main `99a93f3e2a`.
- `REFER-conversation-action-stepup` (D-1361), `REFER-inbox-home-stepup` (D-901), `REFER-conversation-stepup` (D-923), D-057, D-245, D-019, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-gate-missing-routes: built, PR open — Claude Code · db76 — 2026-12-31 — branch agent/queue/refer-gate-missing-routes — the six routes are in `REFERRER_ACTION_ROUTES` (both conversation routes with `when: "referrer_actor"`) and their six functions in `REFERRER_ACTION_FUNCTIONS`; `server/referrerSessionGate.referrerActions.test.ts` (16 tests) red first at e2e82a97f (10 failed: 200/201 where 403 was due), green after; `server/opportunityAskRulesStore.test.ts` now drives the real gate (its refusal case fails on the old gate with 404) and adds a code-session 200; the route pin fails if any of the six entries is removed (checked with step-back). Focused suites 7 files 204 passed; full `vitest run server/ shared/ client/` 1,761 files 30,120 tests passed; `tsc` 0; `pnpm build` 0. The in-handler `res.locals` check in `PUT /api/opportunities/:id/rules` is left as it is (now unreachable after the guard; `server/privateReferralRoutes.ts` is outside `owns`). Remaining: required CI on the exact head after main is green.
- REFER-gate-missing-routes: registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept) on `docs/ceo-review-refer-gate-missing-routes-20261231`. `todo`, no claim or build yet.

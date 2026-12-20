# AGENT-ACT-open-referrals: an agent acting for a seeker cannot read or change their Open to referrals consent (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-open-referrals` / Tier 2 |
| Lane / branch | `agent-act-open-referrals` / `agent/queue/agent-act-open-referrals` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `05a1e1f04` (live reads 2026-12-20), D-905 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."

Open to referrals is live (D-425, released by OPEN-release, D-497). A signed-in seeker opts in from
Settings → Privacy or right after a sent request, chooses up to 5 listed companies and up to 10 open
roles at each, previews the exact ceiling card ("The most a verified employee at <Company> can
see"), grants consent and can revoke at once. While consent is on, verified employees at those
companies can see the anonymous card and send an interest; the seeker answers interests under
"Interested in you".

D-629 (`AGENT-ACT-interests`) added the agent path for that inbox, quote and decision, and those
routes are live (`/api/agent/v1/interests`, `.../quote`, `.../decision`). The consent side stayed
session-only: the grant API has no open-referrals consent route, so an assistant acting for the
person can answer an interest but cannot read whether the person is open to referrals, list the
eligible companies and roles, preview the card, opt in or revoke. The person has to open
`/settings` (or the sent screen) and act by hand.

Live evidence, 20 Dec 2026 (main `05a1e1f04`, live API `29163acb2`, web `194643ed1`), sending a
well-formed but unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/agent/v1/interests` | `401 {"error":"This agent key is not valid"}` (interests routes live, key checked) |
| `GET https://skipwait.me/api/open-referrals/seeker/state` | `401 {"code":"unauthenticated","error":"Sign in to continue."}` (session only) |
| `GET https://skipwait.me/api/open-referrals/seeker/options?companySlug=openai` | `401 {"code":"unauthenticated","error":"Sign in to continue."}` |
| `POST https://skipwait.me/api/open-referrals/seeker/preview` with `{}` and `Origin: https://skipwait.me` | `401 {"code":"unauthenticated","error":"Sign in to continue."}` |
| `POST https://skipwait.me/api/open-referrals/seeker/consent` with `{"consent":false}` and `Origin: https://skipwait.me` | `401 {"code":"unauthenticated","error":"Sign in to continue."}` |
| `GET https://skipwait.me/api/agent/v1/open-referrals` and `.../options` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/open-referrals/preview` and `.../consent` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/open-to-referrals` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/settings` | `200` (the page is live) |

Code facts on `05a1e1f04`:

- `shared/openToReferrals.ts:9` is `OPEN_TO_REFERRALS_ENABLED = true` (D-425/D-497), `:12`
  `OPEN_REFERRAL_POLICY_VERSION = "open-referrals-v1"`, `:13-15` `OPEN_REFERRAL_LIMITS`
  (`companies: 5, rolesPerCompany: 10, anonymity: 3, interestsPerWeek: 5, interestDays: 14`),
  `:40` `openReferralProfileSchema` (`jobFunction`, `levelBand`, `preference` remote or region),
  `:45` `openReferralTargetSchema` (`companySlug`, unique `roleIds`), `:51-56` `consentFields`
  (literal `policyVersion`, `source: "after_request" | "settings"`, UUID `idempotencyKey`), `:57`
  `openReferralConsentInputSchema` (strict discriminated union on `consent`: `true` with profile
  and 1–5 targets, or `false`; no identity in the body).
- `shared/openReferralSeeker.ts:9` `openReferralPreviewInputSchema` (the consent-true body), `:12`
  `openReferralSeekerStateSchema` (`{ consent: false }` or `{ consent: true, profile, targets }`),
  `:24` `openReferralOptionsQuerySchema` (strict `{ companySlug?, page? }`), `:28`
  `openReferralOptionsSchema` (companies and role page), `:36` `openReferralPreviewSchema` (the
  exact ceiling cards, max companies × rolesPerCompany, unique per company and role).
- `server/openToReferralsSeekerRoutes.ts:20-23` are the four paths, `:83-96` `authenticated` reads
  only `deps.resolveIdentity` (session), `:98` `GET .../state`, `:113` `GET .../options`, `:130`
  `POST .../preview` and `:148` `POST .../consent` (both preview and consent require
  `isTrustedAuthPost`, `:134` and `:152`); every route answers 404 while the switch is off and
  runs a 120/min limiter.
- `server/openToReferralsStore.ts:39-40` the error codes (`identity_unavailable`,
  `consent_conflict`, `selection_unavailable`, `company_unavailable`, `own_employer`,
  `storage_unavailable`), `:55-60` `OpenReferralSeekerStore` (`options`, `state`, `preview`,
  `consent`), `:289` `createOpenReferralStore`, `:329` `state`, `:334` `preview`, `:341` `consent`
  (idempotent replay by `canonicalPersonId` + `idempotencyKey`, `consent_conflict` on a differing
  body, a new consent row closes old card grants and open interests at once, own-employer and
  selection validation, consent false revokes).
- `server/_core/index.ts:330` mounts `registerOpenToReferralsSeekerRoutes(app, { resolveIdentity })`.
- `client/src/components/requests/OpenToReferralsPrompt.tsx:23-26` calls the four routes, `:233`
  the preview-then-consent flow, `:242` consent, `:429` revoke; it is mounted in Settings Privacy
  at `client/src/pages/goal/settings/PrivacySection.tsx:56` (`source="settings"`) and after a sent
  request at `client/src/pages/explore/useAskComposer.tsx:1161` (`source="after_request"`).
- `server/seekerAgentRoutes.ts` has 66 `/api/agent/v1/*` routes; `:1291,1308,1326,1363` are the
  live agent interests routes on the same feature, and there is no open-referrals consent route.
  `server/seekerAgentDeps.ts:237,328` carries `openReferralInterests` only; `shared/seekerAgents.ts:504`
  has `interestUnavailable` and `:547` `referralProofScope`, with no open-referrals consent scope
  message. `client/public/llms.txt:51,66` lists the grant surface and the "Interested in you"
  inbox but never the consent state/options/preview/consent paths.

What a seeker hits: the person tells their assistant "am I open to referrals?" or "turn on Open to
referrals for Stripe roles" or "turn it off now". The assistant can read the person's requests,
prices and "Interested in you" inbox, but cannot read the consent state, list the eligible
companies and roles, preview the exact ceiling card, grant consent or revoke it; the person must
open `/settings` and act by hand. D-629 covered only the inbox, quote and decision; this is the
parallel missing consent half of the same live feature.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add four routes on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), the Open to referrals switch (404 when off,
  before identity, body or store work, as the interests routes do), `agentGuard` and one explicit
  route-level `rateLimit` limiter (60/min, the existing 429 handler) beside the per-grant call
  caps. Reuse the shared schemas; never duplicate their shapes.
  - `GET /api/agent/v1/open-referrals`: any live grant; returns the grant owner's own
    `openReferralSeekerStateSchema` state (the same state the person's Settings page sees),
    `private, no-store`.
  - `GET /api/agent/v1/open-referrals/options`: any live grant; parse `req.query` with
    `openReferralOptionsQuerySchema` (invalid answers 400 `{ code: "invalid_request", error:
    "Check your choices and try again." }`), call `options({ userId: grant.userId, query })` and
    answer `openReferralOptionsSchema` (listed companies excluding the grant owner's own
    employers, and the requested company's open roles page), `private, no-store`.
  - `POST /api/agent/v1/open-referrals/preview`: any live grant (read-only; the same posture as
    `requests/:id/share-link/preview` and `interests/:ref/quote`); parse the strict
    `openReferralPreviewInputSchema` body and answer `openReferralPreviewSchema` (the exact
    ceiling cards for that selection), `private, no-store`.
  - `POST /api/agent/v1/open-referrals/consent`: needs the existing `send` scope
    (`grant.canSend`); without it answer `403 { error: AGENT_ERROR.openReferralsScope }` and never
    touch the store. Parse the strict `openReferralConsentInputSchema` body. Accept only
    `source: "settings"` (an agent-requested change is the person's settings decision, never the
    post-request prompt; `after_request` answers 400 with a plain message so the D-425 funnel
    metric stays true). Call `consent({ userId: grant.userId, input })` and answer
    `openReferralSeekerStateSchema` (the same result the person's route returns): `consent: true`
    grants, `consent: false` revokes at once, an exact `idempotencyKey` replay returns the state
    without a second row. Map the store's typed errors: `consent_conflict`,
    `selection_unavailable` and `own_employer` 409, `company_unavailable` 404,
    `identity_unavailable` 403, `storage_unavailable` 503 with
    `AGENT_ERROR.interestUnavailable`; invalid input 400.
  - Record one audit event per call (`agent.open_referrals_state`, `agent.open_referrals_options`,
    `agent.open_referrals_preview`, `agent.open_referrals_consent`) with outcome `success` /
    `denied` / `failure`. The detail names only the consent boolean, the company count and the
    role pair count or the error code — never a company name, role title, job function, level
    band, country, preference or idempotency key.
- **`server/seekerAgentDeps.ts`**: add an optional `openReferrals` dep (`enabled`, `state`,
  `options`, `preview`, `consent`) to `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`,
  wire it in `createSeekerAgentSourceDeps()` to `createOpenReferralStore` from
  `./openToReferralsStore` constructed from `getDb()` exactly like the person's route (`pilot`
  defaults to the retired empty allowlist, `now` defaults to `Date`), and add `"openReferrals"`
  to the function's return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `openReferralsScope: "This agent cannot change your Open to
  referrals consent"` to `AGENT_ERROR`; reuse the shared open-referrals schemas and the existing
  `send` scope (no new scope).
- **`server/seekerAgentOpenReferrals.test.ts`**: red-first route tests — with the switch off the
  four routes answer 404 before identity or store work; with the Open to referrals switch off
  they answer 404; no or invalid bearer is refused by the existing agent guard; any live grant
  reads state, options and preview (the preview body is strict, invalid answers 400); a grant
  without `send` answers 403 `openReferralsScope` on consent and never calls the store; consent
  true grants and returns the same state, a same-key replay returns the state without a second
  store write, a differing body on the same key answers 409 `consent_conflict`, `consent: false`
  revokes, `source: "after_request"` answers 400, and `selection_unavailable`, `own_employer`,
  `company_unavailable`, `identity_unavailable` and `storage_unavailable` map to 409/409/404/403/503;
  revoked, expired, paused grants and over-cap calls are refused as the existing routes refuse
  them; the route limiter answers 429 with `Retry-After`; each outcome records the audit event
  with only the boolean/counts (no company name, role title, job function, level, country,
  preference or key).
- **`client/public/llms.txt`**: add `/open-referrals`, `/open-referrals/options`,
  `/open-referrals/preview` and `/open-referrals/consent` to the grant REST surface list, add the
  truthful rules (any live grant reads state, options and the exact ceiling preview; granting or
  revoking needs the `send` scope, the same strict policy-versioned body, the existing `settings`
  source, idempotent replay on `idempotencyKey` and immediate revocation), and make line 51
  truthful: an assistant also reads and changes the person's Open to referrals consent under
  their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines, the scope rule and the corrected acting
  sentence.
- **`docs/plans/tasks/0002-agent-act-open-referrals.json`**: this row's file under the one-file-per-new-row rule (D-849), copied into the queue.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. The person's four `/api/open-referrals/seeker/*` routes, the
`createOpenReferralStore` store, the anonymous card ceiling, the referrer card/interest routes,
the "Interested in you" agent routes, account preferences, account sessions, billing/credits
reads, notifications, company alerts, personal invite links, ask drafts, safety reports, data
erasure and the referrer side are out of scope. No MCP tool change (MCP stays read plus
`propose_ask`), no schema, migration, new scope, switch, environment key, dependency, price,
money, refund, login, identity, privacy or legal-text change; the policy version stays
`open-referrals-v1`.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can read the same consent state, options and exact ceiling preview and make the same
  opt-in or revocation the person can on `/settings`, with the same plain errors.
- **Truth:** the agent gets the store's own state and the exact ceiling cards; the response never
  claims a preview was accepted or a consent granted when the store refused; the agent route
  records the existing `settings` source, and `after_request` is refused so the funnel metric
  stays true.
- **Money and consent:** Open to referrals is free and changes no price; the consent route needs
  the existing `send` scope (no new scope), acts only on the grant owner's own canonical person
  and can be revoked at once; the person can revoke the grant at once; nothing is shown to any
  referrer by a preview and nothing is shown after revocation.
- **Failures stay honest:** missing scope, invalid query or body, an `after_request` source, a
  selection the store refuses (own employer, unlisted or closed company/role), a conflicting
  idempotency replay, the agent switch off, the Open to referrals switch off, a
  revoked/expired/paused grant, a rate limit and an unavailable store each answer a typed error
  with the next step.
- **Privacy:** only the grant owner's own consent state, eligible options and ceiling preview
  leave the API; the audit detail never carries a company name, role title, job function, level
  band, country, preference or idempotency key; no referrer or other person's data exists in this
  surface.

## Acceptance

- Red-first `server/seekerAgentOpenReferrals.test.ts` fails before the routes and passes after;
  the affected agent suites (`seekerAgentOpenReferrals`, `seekerAgentInterests`,
  `seekerAgentRequests`, `seekerAgents`), `server/openToReferralsSeeker.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/open-referrals` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant reads the state, options and ceiling preview, grants consent and
  revokes it on the real server/MySQL path (e2e or route test, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, refund,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `29163acb2`, web `194643ed1`): `GET
  https://skipwait.me/api/agent/v1/requests` and `GET https://skipwait.me/api/agent/v1/interests`
  with a well-formed `swa_` bearer (401 `This agent key is not valid`); `GET
  https://skipwait.me/api/open-referrals/seeker/state` and `.../options?companySlug=openai`
  (401 `{"code":"unauthenticated","error":"Sign in to continue."}`); `POST
  https://skipwait.me/api/open-referrals/seeker/preview` with `{}` and `Origin:
  https://skipwait.me` (401); `POST https://skipwait.me/api/open-referrals/seeker/consent` with
  `{"consent":false}` and `Origin: https://skipwait.me` (401); `GET`
  `/api/agent/v1/open-referrals`, `/api/agent/v1/open-referrals/options`,
  `/api/agent/v1/open-to-referrals` and `POST /api/agent/v1/open-referrals/preview` and
  `.../consent` (404 each); `GET https://skipwait.me/settings` (200).
- `shared/openToReferrals.ts:9,12,13-15,40,45,51-56,57`; `shared/openReferralSeeker.ts:9,12,24,28,36`;
  `server/openToReferralsSeekerRoutes.ts:20-23,83-96,98,113,130,134,148,152`;
  `server/openToReferralsStore.ts:39-40,55-60,289,329,334,341,356,407`;
  `server/_core/index.ts:330`; `client/src/components/requests/OpenToReferralsPrompt.tsx:23-26,233,242,429`;
  `client/src/pages/goal/settings/PrivacySection.tsx:56`; `client/src/pages/explore/useAskComposer.tsx:1161`;
  `server/seekerAgentRoutes.ts` (66 routes), `:1291,1308,1326,1363`; `server/seekerAgentDeps.ts:237,328`;
  `shared/seekerAgents.ts:504,547`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-425, D-497, D-629, D-471, D-437, D-547, D-085.

## Status

- AGENT-ACT-open-referrals: in progress — new-provider-19/deepseekv4.1-flash-1214 · ed38 — 2026-12-20 — branch agent/queue/agent-act-open-referrals. Built: `GET /api/agent/v1/open-referrals`, `GET .../options`, `POST .../preview` and `POST .../consent` on the same `createOpenReferralStore` the person's routes call, grant owner's own consent only, existing agent switch and Open to referrals switch (404 when off), `send` scope for consent, `settings` source only, `AGENT_ERROR.openReferralsScope`, deps wiring, `llms.txt` + `scripts/llmsTxt.test.ts` pins, red-first `server/seekerAgentOpenReferrals.test.ts` (24 pass); affected suites 194 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` clean; full vitest 27,867 pass with only the 3 pre-existing scripts process failures (same 3 fail on main) and three load flakes that pass alone (`seekerAgentRequests`, `passkeyLogin`, `workosAuth`). PR, required CI and live check pending.

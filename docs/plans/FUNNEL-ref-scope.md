# FUNNEL-ref-scope: the D-054 activation funnel's Seen, Accepted and Referred steps count views and transitions by admin-role, suspended and operator-domain accounts

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999920270102000000000000000000000000000000000000000000.md) · `agent/queue/funnel-ref-scope` · no dependencies. Implementation needs a separate assignment.

**Human:** the owner opens `/admin/flow-health` to read the D-054 activation funnel: of the requests sent in the 30-day window, how many a verified referrer saw, how many were accepted, how many ended referred. Every other number on that read excludes admin-role, suspended and operator-domain accounts (D-807, D-1000000000, D-40000000000), but the Seen, Accepted and Referred steps count a view activity row or a transition event by any actor: an admin-role, suspended or operator-domain account that viewed or acted on a real request advances the funnel.

## Evidence (1 Jan 2027, origin/main `b210b26074`; code read and temporary red-first probe)

- **The upper cohorts exclude admin, suspended and operator-domain accounts.** `shared/activationFunnel.ts:308-315` filters requests with `isDemandEligibleSeeker` (refuses `role === "admin"`, a suspended user and a suspended canonical person; `shared/companyDemand.ts:83-89`), the company operator domain and `isOperatorAccountEmail`; the sign-in loop (`:335-338`) and drafters loop (`:453`) apply the same scope with `isOperatorAccountEmail` (`:283-297`).
- **Seen, Accepted and Referred read no actor.** `shared/activationFunnel.ts:85-86` defines `SEEN_REFERRER_ACTIONS = ["claim", "approve", "review", "pass", "decline"]`; `:368-370` adds every positive `viewedRequestIds` integer in the cohort to `seenIds`; `:371-376` adds `seenIds` for any `SEEN_REFERRER_ACTION_SET` transition, `acceptedIds` for `approve`/`review` resulting `approved` and `referredIds` for `progress`/`seeker_confirmed_referred` resulting `intro_made`, filtered only by `requestIds.has(...)` and `inWindow(createdAt)`. `ActivationFunnelTransitionRow` (`:169-174`) has no field for who acted and `viewedRequestIds` (`:219-220`) is a number list.
- **Neither read selects or joins the actor account.** `server/db.ts:5191-5192` selects only `referralRequestId, action, resultingStatus, createdAt` from `referralTransitionEvents` since `activationSince`; `server/db.ts:5199-5202` selects distinct `resourceId` from `operationalActivityLogs` for `company_referral.preview_viewed` / `company_referral.claimed_detail_viewed` since `activationSince`; `server/db.ts:5226-5228` turns those into numeric `viewedRequestIds` for `buildActivationFunnel` (`:5248`). Neither has an `actorUserId` or a join to `users`/`canonicalPeople`.
- **The rows carry an actor.** View activity rows record `actorUserId: identity.account.id` (`server/privateReferralRoutes.ts:2298`, `:2324`); transition rows carry `referralTransitionEvents.actorUserId` (read for the baseline at `server/flowBaselineSource.ts:50`). `claim`/`approve`/`review`/`pass`/`decline` are referrer actions; `progress` is written by a party to the approved referral (`server/db.ts:6190`) and `seeker_confirmed_referred` by the seeker (`server/db.ts:5738`).
- **Probe (1 Jan 2027, temporary `shared/activationFunnel.probe.test.ts` on `b210b26074`, deleted after).** Fixed `nowMs`, one eligible request, `claim` + `approve` + `progress` transitions and `viewedRequestIds: [7]` returned `{"visit":null,"sign_in":0,"ask_drafted":null,"request_sent":1,"seen_by_referrer":1,"accepted":1,"referred":1}`; the transition keys are `["referralRequestId","action","resultingStatus","createdAt"]`.
- **Not covered** (1 Jan 2027, origin/main `b210b26074`; rows, decisions and the 147 open pull requests' files checked): `ADMIN-funnel-seen-referrer` (D-1405) defined Seen from view rows and claim/decision transitions; `ADMIN-flow-health-funnel-scope` (D-807), `ADMIN-activation-signin-scope` (D-1000000000) and `ADMIN-activation-operator-email-scope` (D-40000000000) scoped the request, sign-in and draft cohorts only; no row, packet or open PR names the transition or view actor scope.

## What to build (`owns`)

`shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, `server/db.ts`, this packet and its row file.

- **`shared/activationFunnel.ts`** — add optional `actorUserId`, `role`, `userSuspended`, `personSuspended` and `email` fields to `ActivationFunnelTransitionRow`; add exported `ActivationFunnelViewRow = { requestId: number; actorUserId?: number | null; role?: string | null; userSuspended?: boolean | null; personSuspended?: boolean | null; email?: string | null }` and optional `requestViews?: readonly ActivationFunnelViewRow[]` on `ActivationFunnelInput` (keep `viewedRequestIds` for callers without actor data). Add a pure `isExcludedFunnelActor(row)` helper: `isDemandEligibleSeeker(row) === false || isOperatorAccountEmail(row.email, operatorDomainList)`. In the transitions loop (`:371-376`) skip a transition whose `actorUserId != null` and `isExcludedFunnelActor(transition)` is true before it can add to `seenIds`, `acceptedIds` or `referredIds`; a transition with `actorUserId == null` counts as today. Add each `requestViews` row with a safe positive `requestId` in the cohort to `seenIds` only when its `actorUserId == null` or it is not excluded; keep the `viewedRequestIds` loop unchanged. Step order, labels, schema, `requestConversion`, `visitCounts`, `drawerCounts` and cohort filters stay unchanged.
- **`server/db.ts`** — in `getReferralFlowHealth`, left-join `users` on `referralTransitionEvents.actorUserId` and `canonicalPeople` on `users.canonicalPersonId` in the `activationTransitions` select, adding `actorUserId`, `role`, `userSuspended`, `personSuspended` and `email`; left-join the same two tables on `operationalActivityLogs.actorUserId` in the `activationRequestViews` select, selecting `resourceId`, `actorUserId`, `role`, `userSuspended`, `personSuspended` and `email` (not distinct on resourceId alone); map rows to `requestViews` and pass them to `buildActivationFunnel` instead of `viewedRequestIds`. Leave `funnelTransitions` and every other read untouched.
- **Red-first tests** — `shared/activationFunnel.test.ts`: admin-role, suspended (user and canonical person) and operator-domain actors' `claim` / `approve` / `progress` transitions add nothing to Seen, Accepted or Referred (fails before: counted 1 each); the same transitions by a normal actor or with `actorUserId: null` count as today; a view row by an excluded actor adds nothing to Seen while a normal actor's does; `viewedRequestIds` counts as today; existing seen/accepted/referred cases carry a normal actor and stay green.
- **This packet** and its row file.

**Not in scope:** `buildFlowHealthFunnel` lifetime counts, `funnelTransitions`, the request/sign-in/draft/visit steps or their cohort rules, drawer counters, `server/activationFunnelReads.ts`, labels, panel copy, the response schema, D-018 baseline, D-065 money check, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** Seen, Accepted and Referred count the same market-only actor population as the sign-in and request steps above them; an excluded account's view or transition never advances the funnel.
- **Any admin reader, desktop and phone:** no client change; the response shape and every step stay unchanged.
- **Privacy:** counts only; the reads return role, suspension flags and email only for the operator-domain check and never expose a person, address, id or per-person row.
- **Empty, error, offline:** transitions with no actor account or no joined user count as today; a view row with no actor counts as today; every existing paging and failure rule is unchanged.
- **Owner boundary:** no owner decision is required.

## Acceptance

- Red-first pins fail before and pass after: excluded actors' views and transitions add nothing to Seen, Accepted or Referred; a normal actor and an actor-less transition/view still count; `viewedRequestIds` and existing cases stay green.
- `shared/activationFunnel.test.ts`, `server/flowHealth.test.ts`, `server/flowHealthFunnel.test.ts`, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- No change to another step, another funnel, the schema, labels, routes, switches, environment keys, prices, money rules, login, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `b210b26074`: `shared/activationFunnel.ts:85-86,169-174,219-220,283-297,308-315,335-338,371-376,453`; `server/db.ts:5186-5202,5226-5228,5248`; `server/privateReferralRoutes.ts:2298,2324`; `server/companyOutcomeCounts.ts:32-45`; `server/flowBaseline.ts:33-37`; `server/flowBaselineSource.ts:50`.
- Tests: `shared/activationFunnel.test.ts` (seen/accepted/referred cases at :94-160, :248-265); `server/flowHealth.test.ts`.
- Probe: temporary `shared/activationFunnel.probe.test.ts` — `{"visit":null,"sign_in":0,"ask_drafted":null,"request_sent":1,"seen_by_referrer":1,"accepted":1,"referred":1}`; deleted after.
- Decisions: D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999920270102000000000000000000000000000000000000000000, D-054, D-1405, D-807, D-1000000000, D-40000000000, D-4000000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- FUNNEL-ref-scope: todo — registered by CEO review (D-085, D-515 stand-in, money and funnel numbers: D-018 panel, D-054 analytics, D-065 money check) — 1 Jan 2027, origin/main `b210b26074`; session `DeepSeek V4.1 Flash 1214 · 2aee`.
- FUNNEL-ref-scope: in progress — DeepSeek V4.1 Flash 1214 · f23a — 2027-01-02 — branch agent/queue/funnel-ref-scope

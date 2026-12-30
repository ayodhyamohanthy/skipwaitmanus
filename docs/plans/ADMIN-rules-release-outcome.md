# ADMIN-rules-release-outcome: the D-018 baseline and flow-health funnel count a rules request closed by its release path as a referrer decline and a recorded decision

Registered by CEO review D-180000 (D-085, D-515 stand-in, money and funnel numbers focus), 30 Dec 2026,
origin/main `2a10185ad6`. Tier 2, `syncedTo: D-180000`, `dependsOn: []`.

## Evidence, 30 Dec 2026

- **The rules release writes `declined` with a timing action.** RULES-post-release-truth (D-71000, PR #7003
  merged `54015b85c8`) closes a rules request on its release paths: `server/db.ts:5271` (`lapseClaimTx`,
  action `claim_lapse`), `:5330` (`lapseReferredTx`, action `referred_lapse`) and `:5491`
  (`stepBackFromReferral`, action `step_back`) use `toStatus: rulesPost ? "declined" : "pending"`. No
  `decline`/`pass` transition or pass row is written. A plain request keeps reopening to `pending`.
- **The D-018 baseline counts any `declined` status as a terminal referrer decline.**
  `server/flowBaseline.ts:42-50` `outcomeOf(request, wasPassed, wasHired)` returns `"declined"` for every
  `request.status === "declined"`; the weekly column is documented as "Terminal referrer declines: only
  historic rows (D-021 stopped writing them)" (`shared/flowBaseline.ts:31-32`). A released rules request
  therefore lands in `week.declined`, not `expired`.
- **The flow-health referral funnel counts every legacy `declined` status as claimed and decided.**
  `server/flowHealthFunnel.ts:22` `FLOW_HEALTH_LEGACY_DECIDED_STATUSES` includes `"declined"`, `:76-79` adds
  every such request to both `claimed` and `decided`, and `:19` `FLOW_HEALTH_TRANSITION_ACTIONS` (the filter
  the flow-health query uses at `server/db.ts:5004`) holds only claim/approve/review/pass/decline, so the
  three release actions are not loaded and cannot be told apart. A released rules request adds 1 to
  `requestsClaimed` and 1 to `decisionsRecorded` with no decision.
- **Not affected:** the activation funnel (`shared/activationFunnel.ts` counts accepted statuses
  approved/intro_made/interview/offer and decision transitions; it never reads `declined` as a decision).
- **Tests today:** `server/flowBaseline.test.ts:44,65-68` covers a historic declined row with no transition;
  `server/flowHealthFunnel.test.ts:53-56` covers an explicit rules `decline` transition and `:60-63` legacy
  approved/declined statuses with no transitions. No test covers a `declined` request whose transitions are
  `claim_lapse`/`step_back`/`referred_lapse`.
- **Not covered:** #7003/D-71000 closed the rules request and its copy/refund, not these admin numbers; no
  row, packet or open pull request names a declined rules release or touches `server/flowBaseline.ts` /
  `server/flowHealthFunnel.ts` (checked 30 Dec 2026).

## What to build (`owns`)

`server/flowBaseline.ts`, `server/flowBaseline.test.ts`, `server/flowHealthFunnel.ts`,
`server/flowHealthFunnel.test.ts`, `shared/flowBaseline.ts`, this packet and its row file.

- **`server/flowBaseline.ts`:** from the transitions already loaded (`loadTransitionsSince(windowStartMs)`),
  compute the request ids whose release transition was one of `claim_lapse`, `step_back`, `referred_lapse`
  and pass that flag to `outcomeOf`; a `status === "declined"` request closed by one of those actions counts
  in `expired` (the closest existing terminal outcome; no referrer declined), never `declined`. A historic
  `declined` with no such transition, and an explicit rules decline (`decline`/`pass` decision action), stay
  in `declined` exactly as today.
- **`server/flowHealthFunnel.ts`:** add `FLOW_HEALTH_RELEASE_ACTIONS = ["claim_lapse", "step_back",
  "referred_lapse"] as const` and include it in `FLOW_HEALTH_TRANSITION_ACTIONS` so the flow-health query
  (`server/db.ts:5004`, which reads that constant — no `server/db.ts` edit needed) loads them; in
  `buildFlowHealthFunnel`, skip the legacy decided-status branch for a `declined` request whose transitions
  include a release action and no decision action (`approve`/`review`/`pass`/`decline`). A real earlier
  `claim`/`approve` transition still counts through the normal transition loop. Explicit decline, legacy
  declined with no transitions and every other status keep today's counts.
- **`shared/flowBaseline.ts`:** update the `declined` (and `expired`, if touched) schema/comment wording to
  say a rules request closed by a release counts as expired, not a terminal referrer decline; no schema
  shape change.

## Red-first tests (each fails before the change)

- `server/flowBaseline.test.ts`: a rules request created in-window with `status: "declined"` and transitions
  `claim_lapse` / `step_back` / `referred_lapse` each count in `expired` with `declined` 0; a historic
  `declined` row with no transition stays in `declined`; a `declined` row with a `decline` decision action
  stays in `declined`.
- `server/flowHealthFunnel.test.ts`: a `declined` request with a release transition (`claim_lapse`, `step_back`
  or `referred_lapse`) adds 0 to `decisionsRecorded` (and counts as claimed only through a real `claim` /
  `approve` transition); an explicit `decline` still counts decided; a legacy `declined` row with no
  transitions stays claimed+decided; `FLOW_HEALTH_TRANSITION_ACTIONS` contains the three release actions.
- Every existing test in both files stays green.

## 10/10 precheck (D-437)

- **Truth (D-153):** the D-018 weekly Declined column means terminal referrer declines and Decisions
  recorded means an actual referrer decision; a release closure is neither.
- **Any admin entry path:** the same `/api/admin/flow-health` and `/admin/flow-health` payload values change
  only for rules requests closed by a release; the payload shape is unchanged.
- **Empty, error, offline:** pure classification; no new state or request.
- **Admin/security:** aggregate counts only, no new data, route or permission.

## Acceptance

- Red-first pins above fail before and pass after; `server/flowBaseline.test.ts` and
  `server/flowHealthFunnel.test.ts` (plus `server/postRulesDecision.test.ts` as the rules-release control)
  are green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm build` and required CI on the exact head pass
  (D-082).
- No change to the rules-release behaviour, refund, notices, routes, API shape, schema, migration, switch,
  environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `2a10185ad6`: `server/db.ts:5004,5271,5330,5491`; `server/flowBaseline.ts:41-50`;
  `shared/flowBaseline.ts:31-32`; `server/flowHealthFunnel.ts:19-26,65-92`; `server/flowBaseline.test.ts:44,65-68`;
  `server/flowHealthFunnel.test.ts:53-63`; `shared/activationFunnel.ts`.
- Related rows and decisions: D-180000, D-71000, D-517 (4), D-7100, D-637, D-018, D-086, D-153, D-437,
  D-434, D-200, D-085, D-515; `RULES-post-release-truth` (done, PR #7003), `ADMIN-flow-health-funnel`
  (D-637), `ADMIN-baseline-hired-outcome` (D-736).

## Status

- ADMIN-rules-release-outcome: done — DeepSeek V4.1 Flash · f4f0 — 2026-12-30 — branch agent/queue/admin-rules-release-outcome. Evidence — red-first: new pins failed 3 tests before the change (baseline declined vs expired, flow-health funnel claim-lapse decision count, release actions absent from `FLOW_HEALTH_TRANSITION_ACTIONS`) and `server/flowBaseline.test.ts`, `server/flowHealthFunnel.test.ts` and `server/postRulesDecision.test.ts` pass 99/99 after (related flow suites 147/147), `pnpm check`, `node scripts/design-token-audit.mjs` and `pnpm build` pass; no change to rules-release behaviour, refund, notices, routes, API shape, schema, migration, switch, env key, dependency, price, money rule, login, identity, privacy, legal text or ranking. Exact-head CI is the gate.

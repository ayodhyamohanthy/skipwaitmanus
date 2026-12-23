# ADMIN-flow-health-funnel: the admin flow-health "Referral funnel" counts personal-link asks as claimed and withdrawals and expiries as decisions

| Field | Value |
|---|---|
| Task / tier | `ADMIN-flow-health-funnel` / Tier 2 (admin metrics truthfulness) |
| Lane / branch | `admin-flow-health-funnel` / `agent/queue/admin-flow-health-funnel` |
| Depends on | none |
| Checked | main `c0cb4d6ca`, D-635 |

## Why

`GET /api/admin/flow-health` returns `health.funnel` (server/db.ts:4551-4556), shown at the top of
`/admin/flow-health` as the "Referral funnel" and summarised on `/admin`
(`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:74-78`,
`client/src/pages/goal/admin-ops/GoalAdminOverview.tsx:108`). Two of its four numbers do not mean
what their own labels say:

- **`requestsClaimed` = `requests.filter(request => Boolean(request.referrerId)).length`** (line
  4553), labelled "Requests claimed — A verified employee chose to review."
  - A personal-link / fast-track request is inserted with `referrerId: fastTrackLink?.referrerId ??
    null` while `status: "pending"` (server/db.ts:3137). D-050 says explicitly that a personal-link
    ask counts as unclaimed until that referrer claims, accepts or passes. Every waiting
    personal-link ask therefore shows as claimed even though no employee has acted.
  - A real claim that is then passed, claim-lapsed, allocation-lapsed or stepped back resets
    `referrerId: null` (server/db.ts:3485, 4744, 4769, 4799, 4956; `step_back` line 4956), so a
    request a verified employee did claim stops counting as claimed.
  - A claimed-and-passed request (status pending, referrerId null) shows 0 claimed; a waiting
    personal-link request (status pending, referrerId set) shows 1 claimed — the opposite of the
    label.
- **`decisionsRecorded` = `requests.filter(request => request.status !== "pending").length`** (line
  4554), labelled "Decisions recorded — Approved or declined, factually recorded."
  - The request statuses include `withdrawn` and `closed` (`shared/referral.ts:6`). A seeker's
    withdrawal and an unclaimed expiry (the expiry sweep closes the request) have no referrer
    decision, yet both count as decisions recorded.
  - Today's referrer decline is a `pass`: it writes a `pass` transition and resets the ask to
    `status: "pending"` (server/db.ts:3485), so a real decline is not counted at all (only legacy
    `declined` rows are). The referrer decision lives in `referralTransitionEvents`
    (`approve` / `pass` / `decline`), not in a non-pending status.
- The four fields are pinned only as fixture numbers (`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:48`,
  `server/referralOperatingSystemRoutes.test.ts:32`); nothing tests what they count. The new
  D-054 activation funnel (`shared/activationFunnel.ts`) counts its own windowed steps; this is the
  older lifetime four-number funnel shown above it and on `/admin`.

Reproduction on the current expressions with a fixture of non-sandbox rows:

| Request | Row after the action | `requestsClaimed` | `decisionsRecorded` | Truth |
|---|---|---|---|---|
| personal-link ask, nobody acted | pending, referrerId 7 | 1 | 0 | 0 / 0 |
| employee claimed, then passed | pending, referrerId null, claim+pass transitions | 0 | 0 | 1 / 1 |
| seeker withdrew before any answer | withdrawn, no transition | 0 | 1 | 0 / 0 |
| unclaimed ask expired | closed, expire transition | 0 | 1 | 0 / 0 |
| employee accepted | approved, approve transition | 1 | 1 | 1 / 1 |

The admin endpoint requires administrator sign-in and was not read live by a session; the finding
is proven from the checked code paths and the status/transition rules above.

## What to build (`owns`)

- **`server/flowHealthFunnel.ts`** (new pure module): export the four-number funnel builder
  `buildFlowHealthFunnel(requests, transitions)` over `{ id, status, referrerId }` rows and
  `{ referralRequestId, action }` transition rows:
  - `requestsCreated`: `requests.length` (unchanged).
  - `requestsClaimed`: distinct requests an employee acted on — a transition action in
    `claim`, `approve`, `pass` or `decline`, or a legacy status in `approved`, `declined`,
    `intro_made`, `interview`, `offer`.
  - `decisionsRecorded`: distinct requests with a transition action in `approve`, `pass` or
    `decline`, or a legacy status in `approved`, `declined`, `intro_made`, `interview`, `offer`.
  - `waitingForCoverage`: `status === "pending" && !referrerId` (unchanged).
  - Transitions whose `referralRequestId` is not in the passed requests are ignored (so sandbox
    requests, already excluded from `requests`, never count).
- **`server/db.ts`** (`getReferralFlowHealth`, around lines 4518-4567): add `id:
  referralRequests.id` to the requests select; read distinct transition rows
  `(referralRequestId, action)` from `referralTransitionEvents` where `action` is in
  `claim`, `approve`, `pass`, `decline`; return `buildFlowHealthFunnel(requests, transitions)` as
  `funnel`. Keep the sandbox filter, the admin-only route, `private, no-store`, the DB-less zero
  fallback and every other block unchanged.
- **`server/flowHealthFunnel.test.ts`** (new): red-first cases — the five rows of the table above;
  a claim without a decision (1/0); a pass without a prior claim (1/1); approve then withdraw
  keeps the decision (1/1); legacy approved/declined status without transitions (1/1); transitions
  for ids not in the request list ignored; `waitingForCoverage` unchanged; counts only, no
  identity fields.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No client/UI copy, API-shape, response-schema-order change (same
four numbers, same keys), schema, migration, switch, environment key, dependency, price, money,
login, identity, privacy, legal, matching or ranking change.

## 10/10 precheck (D-437)

- **Truth:** each number matches its existing label — claimed means a verified employee acted on the
  request, decisions recorded means an approve/pass/decline was recorded; a waiting personal-link
  ask is not claimed and a withdrawal/expiry is not a referral decision.
- **Any admin, desktop or phone:** same four fields, labels and panel layout; only the counts
  become truthful.
- **Edge states:** legacy rows (accepted/declined status without events) still count; transitions
  for sandbox or unknown ids are ignored; an empty table returns zeros as today.
- **No new cost or risk:** one bounded distinct read of four transition actions in the existing
  read; no new table, route, switch, provider or dependency.
- **Privacy:** aggregate counts only; no id, email or request text is added to the response.

## Acceptance

- Red-first `server/flowHealthFunnel.test.ts` fails on the old expressions (personal-link 1 vs 0,
  claimed-then-passed 0 vs 1, withdrawn/closed decisions 1 vs 0) and passes after the change;
  `server/referralOperatingSystemRoutes.test.ts` and the flow-health client suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy an administrator readback of
  `GET /api/admin/flow-health` (signed-in runner or owner) shows the four numbers consistent with
  the table above (claimed excludes waiting personal-link asks; withdrawn/closed without a
  decision do not count as decisions).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- `server/db.ts:3137` (personal-link creation with `referrerId`), `:3485` (pass resets
  `referrerId`), `:4518-4567` (`getReferralFlowHealth`), `:4744`, `:4769`, `:4799`, `:4956`
  (lapse/step-back reset `referrerId`).
- `shared/referral.ts:6` (statuses include `withdrawn`, `closed`, `declined`),
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:74-78`,
  `client/src/pages/goal/admin-ops/GoalAdminOverview.tsx:108`,
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:48`,
  `server/referralOperatingSystemRoutes.test.ts:32`.
- `shared/activationFunnel.ts` (the separate D-054 windowed funnel).
- D-050 (personal-link ask counts as unclaimed until the referrer acts), D-018, D-054, D-147,
  D-601, D-610, D-437, D-085, D-153.

## Status

- ADMIN-flow-health-funnel: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 17c3 — 2026-12-19 — branch agent/queue/admin-flow-health-funnel.
- Evidence: red-first `server/flowHealthFunnel.test.ts` failed 7/15 on the old expressions (waiting personal-link ask claimed 1 vs 0, claimed-then-passed 0 vs 1, withdrawn/expired decisions 1 vs 0) and passes 15/15 after `server/flowHealthFunnel.ts` counts `requestsClaimed` from claim/approve/review/pass/decline transitions or legacy approved/declined/intro_made/interview/offer statuses and `decisionsRecorded` from approve/review/pass/decline transitions or those legacy statuses, ignoring transitions for ids outside the filtered requests (`review` is the approval written by `server/db.ts reviewReferralRequest`, beside `approve` in `DECISION_ACTIONS` and `PUBLIC_PROOF_DECISION_ACTIONS`); `getReferralFlowHealth` now selects request `id` and distinct `(referralRequestId, action)` transition rows, keeping the sandbox filter, admin-only `private, no-store` route, DB-less zeros and every other block unchanged. Focused suites `server/flowHealthFunnel.test.ts`, `server/referralOperatingSystemRoutes.test.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` pass 45/45; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `node scripts/scope-check.mjs ADMIN-flow-health-funnel` and `pnpm build` pass. Full local vitest 24,735 passed / 59 skipped / 5 failed in 5 files outside this diff (`syncTidy`/`syncClone` macOS `/var`→`/private/var` path flakes and unrelated route/timing tests that pass alone); admin readback pending after deploy (the live-QA runner never opens `/admin`).

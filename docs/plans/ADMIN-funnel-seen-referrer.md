# ADMIN-funnel-seen-referrer: the activation funnel's "Seen by a verified referrer" step counts visibility (`coverageVisibleAt`), not a referrer who saw the ask

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1405.md) · `agent/queue/admin-funnel-seen-referrer` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads `/admin/flow-health` to see where the seeker journey drops between sign-in, a sent request and an accepted referral (D-054, D-018). The funnel's fourth measured request step is labelled **"Seen by a verified referrer"**, but it counts every ask whose `coverageVisibleAt` is set — and that column is set at creation for every ask that is not waiting for coverage. A personal-link ask sent to one employee who never opens it, or a queue ask nobody reads, shows 100% "seen"; the panel's "seen" conversion is really "became visible to a company", and the real drop from visible to opened is invisible.

## Evidence (28 Dec 2026; main `ab414b366`)

- **The label and the count.** `shared/activationFunnel.ts:60` (`ACTIVATION_FUNNEL_STEPS`) lists `seen_by_referrer`; `:175` labels it `"Seen by a verified referrer"`; `:348` computes `seen_by_referrer: requests.filter(row => row.coverageVisibleAt != null).length` over the 30-day real-ask cohort (window, sandbox, operator domains and demand-eligibility filtered at `:241-242`). The admin panel renders `step.label` and count (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:130-137`) and says "From “Seen” onward, each percentage is a share of the previous request step." (`:138`). D-054's owner wording is `visit → sign-in → ask drafted → ask sent → seen by a verified referrer → accepted → referred` (`docs/decisions/D-054.md`).
- **`coverageVisibleAt` is a visibility flag, not a view.** `server/db.ts:3438` inserts `coverageVisibleAt: isWaiting ? null : new Date(nowMs)` — every ask that is not waiting for coverage (a covered company, a personal-link/fast-track ask, a rules post) has it from creation. The coverage delivery flip writes `coverageVisibleAt: now` when a waiting ask becomes visible (`server/db.ts:4662`). Nothing changes it when an employee opens the ask.
- **A referrer's actual view is already recorded.** `GET /api/company-referrals/:requestId/preview` records `company_referral.preview_viewed`, `outcome: "success"`, `resourceType: "referral_request"`, `resourceId: requestId` (`server/privateReferralRoutes.ts:2189`, route at `:2175`); the read is guarded by `getUnclaimedCompanyReferralPreview` (`server/db.ts:3963-3965` — verified employee of the company). `GET /api/company-referrals/:requestId` records `company_referral.claimed_detail_viewed` in the same shape (`server/privateReferralRoutes.ts:2209`, route at `:2194`). The inbox fetches the preview only when a referrer opens one request (`client/src/pages/MyCompanyInbox.tsx:240-253`); email review links (`server/privateReferralRoutes.ts:1979-2019`) and decisions write `claim`/`approve`/`review`/`pass`/`decline` transitions for the request.
- **Probe** (28 Dec 2026, main `ab414b366`, temporary vitest on the pure builder, 2/2, deleted after the run):
  - `buildActivationFunnel({ nowMs: NOW, windowDays: 30, requests: [{ id: 1, jobSeekerId: 101, status: "pending", createdAt: at(1), coverageVisibleAt: at(1) }], transitions: [], authEvents: [] })` returns `{"key":"seen_by_referrer","label":"Seen by a verified referrer","measured":true,"count":1,"conversionPct":100}` — no referrer opened or acted on the ask.
  - The same request with `coverageVisibleAt: null` returns `count: 0`. With no view rows in the input the builder cannot tell the two apart.
- **Existing tests pin visibility as seen.** `shared/activationFunnel.test.ts:99,119,146,260,375,397` expect `seen_by_referrer` from `coverageVisibleAt` alone; no test feeds a view event.
- **Not covered.** Board rows (`docs/plans/rows/`) and open pull requests (#6192, #6185, #6180, #6161, #6193, #6188, #6186, #6184) checked 28 Dec 2026: no row, packet or pull request names the seen step's definition. #6161 (`ADMIN-funnel-drawer-counters`, D-1365) adds drawer counters only; `ADMIN-flow-health-funnel-scope` (D-807, done) scoped the cohort; `ADMIN-funnel-ask-drafted` (D-1325, done) measured the drafted step; `ADMIN-activation-signin-plane` (D-644, done) fixed the sign-in step.

## What to build (`owns`)

- **`shared/activationFunnel.ts`**
  - Export a closed `SEEN_REFERRER_ACTIONS` list `["claim", "approve", "review", "pass", "decline"]` and add optional `viewedRequestIds?: readonly number[]` to `ActivationFunnelInput` (distinct cohort request ids a referrer opened, from the activity rows).
  - Count a cohort request as seen when its id is in a set built from `viewedRequestIds` OR it has a transition in the window whose action is in `SEEN_REFERRER_ACTIONS`; deduplicate per request; set `seen_by_referrer` to that count. Accept only positive safe integers from `viewedRequestIds`.
  - Keep the cohort filter, the step's label, order, `measured` flag and the `conversionPct` chain, and the `accepted` / `referred` definitions unchanged.
- **`server/db.ts`** (`getReferralFlowHealth`, around `:4903-4959`)
  - Add one `selectDistinct` read in the existing `Promise.all` over `operationalActivityLogs`: `action in ["company_referral.preview_viewed", "company_referral.claimed_detail_viewed"]`, `outcome = "success"`, `resourceType = "referral_request"`, `createdAt >= activationSince`, select `resourceId`.
  - Map `resourceId` to positive safe integers (ignoring anything else) and pass the list as `viewedRequestIds` to `buildActivationFunnel` at `:4959`. A failed read fails the health read as today — never shown as zero.
- **`shared/activationFunnel.test.ts`** (red first)
  - `coverageVisibleAt` alone reports 0 seen (fails before: 1); a cohort request named once or twice in `viewedRequestIds` reports 1; a `claim` or `approve` transition with no view id reports 1; a request with `coverageVisibleAt: null` and a view id reports 1; view ids outside the cohort are ignored; update the six existing seen expectations to pass the views/decisions their fixtures imply; sandbox/operator/scope/window cases stay green.
- **`docs/plans/ADMIN-funnel-seen-referrer.md`** and **`docs/plans/rows/1650-ADMIN-funnel-seen-referrer.json`** — row state only.

**Not in scope:** no change to the panel copy or labels, the contract fields other than the new optional input, the API shape, the visit/ask-drafted/sign-in/accepted/referred steps, the referrer routes or their events, writers, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. Counts only: no person, email or request text enters the contract.

## 10/10 precheck (D-437)

- **Truth (D-153):** "Seen by a verified referrer" counts asks a verified referrer opened (`preview_viewed`, `claimed_detail_viewed`, guarded by the verified-employee check) or acted on (claim/approve/review/pass/decline); an ask that only became visible is no longer called seen.
- **Empty, error, offline:** no views and no referrer transitions in the window reports 0 only when the reads returned; a failed activity read fails the health read as today, never as a clean zero.
- **Any admin reader, desktop and phone:** the count still renders in the existing Activation funnel table with the same label and conversion sentence; no layout change.
- **Privacy:** aggregate ids in memory only; no person, email, request text or per-person row enters the response or the contract.

## Acceptance

- Red-first `shared/activationFunnel.test.ts` fails before the change (a coverage-only request reports 1 seen) and passes after; existing activation funnel and flow-health suites stay green.
- `pnpm check`, focused `pnpm vitest run shared/activationFunnel.test.ts server/flowHealth.test.ts server/flowHealthFunnel.test.ts`, and required CI on the exact head pass (D-082).
- No schema, migration, route, API shape, panel copy, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- `shared/activationFunnel.ts:60,175,241-242,348`; `server/db.ts:3438,3963-3965,4662,4903-4959`; `server/privateReferralRoutes.ts:1979-2019,2175,2189,2194,2209`; `client/src/pages/MyCompanyInbox.tsx:240-253`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:130-138`; `shared/activationFunnel.test.ts:99,119,146,260,375,397`.
- D-1405, D-054, D-018, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-funnel-seen-referrer: in progress — DeepSeek v4.1 Flash · c2c1 — 2026-12-28 — branch `agent/queue/admin-funnel-seen-referrer`: added `SEEN_REFERRER_ACTIONS` and `viewedRequestIds` to `buildActivationFunnel` (seen from referrer view activity rows or claim/approve/review/pass/decline transitions, never `coverageVisibleAt` alone) and the distinct `getReferralFlowHealth` view read; red-first `shared/activationFunnel.test.ts` 6 failed → 67/67 pass, 104 focused tests pass, `pnpm check` clean. Required CI on the exact head pending.

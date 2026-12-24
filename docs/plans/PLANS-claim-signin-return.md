# PLANS-claim-signin-return: a signed-out Claim on /plans keeps its chosen plan through sign-in and resumes its hosted checkout (D-776)

| Field | Value |
|---|---|
| Task / tier | `PLANS-claim-signin-return` / Tier 1 |
| Lane / branch | `plans-claim-signin-return` / `agent/queue/plans-claim-signin-return` |
| Checked | main `367d3d4c1`, D-776 |

## Why

Live 20 Dec 2026 (web `86a2fcbe7`, API `106450a5e`), signed out on `/plans` at 1280 and 390:

- Pressing the page's one black commit, `Claim Mid to Senior`, navigates to `https://skipwait.me/sign-in?returnTo=%2Fplans` — the chosen plan is nowhere in the target.
- Pressing `Claim Early to Mid` on `/plans?offer=early-bird` navigates to `https://skipwait.me/sign-in?returnTo=%2Fplans%3Foffer%3Dearly-bird` — the offer query survives, the plan does not.
- `GET /api/chargebee/banded/offer` answers `{"onSale":true,"memberPlan":null,"plans":[{"planId":"early_to_mid","byApplication":false,"foundingPlacesLeft":500},{"planId":"mid_to_senior","byApplication":false,"foundingPlacesLeft":250},{"planId":"senior_to_executive","byApplication":true,"foundingPlacesLeft":100}]}`.
- The sign-in page returns the seeker to `/plans`; the page renders the same `Claim …` buttons and no checkout starts. A seeker who chose a plan before signing in must find and press the plan again.
- Contrast: the `/jobs` signed-out `Alert me to new matching jobs` action sends `returnTo=%2Fjobs%3Fq%3Dengineer%26location%3DIndia`, so the chosen search survives sign-in; the plan claim is the outlier.

Cause:

- `BandedPlanAction.tsx:98` calls `sales.buyPlan(planId)`; `bandedSales.ts:133` answers a signed-out press with `input.openSignIn(); return;` and the hook type at `:111` takes no options. The same bare `input.openSignIn()` runs on a `401` at `:159`, losing the same plan.
- `openSignIn` (`client/src/_core/auth.tsx:83-88`) falls back to `window.location.href` when no `returnTo` is given; `signInPagePath` (`shared/authReturnTo.ts:47-50`) keeps that same-origin path and query.
- `PlansV2Connected.tsx:16-24` reads no claim marker and starts nothing after sign-in; `PlansV2.tsx:92` renders `BandedPlanAction` from the offer only.

## What to build (`owns`)

1. **Carry the chosen plan through sign-in.** Widen the `useBandedSales` input `openSignIn` to `useAuth`'s `(options?: { returnTo?: string }) => void`; on a signed-out `buyPlan(planId)` (and on the `401` answer in `start()` for that same plan) call `openSignIn({ returnTo: claimReturnTo(window.location.href, planId) })`. The pure helper `claimReturnTo` (new `@client/src/components/plans/claimReturn.ts`) accepts only a valid `PlanFamilyId`, keeps the same-origin `/plans` path and its existing query (`offer=early-bird`, `role`), sets one `claim=<planId>` parameter, and never builds another origin. A referrer visit (`?role=referrer`) stays read-only as today (D-055).
2. **Resume that plan's checkout once after sign-in.** In `PlansV2Connected`, when the seeker is signed in, the offer is `ready` and `onSale`, `memberPlan` is `null`, the claimed plan is not `byApplication` and has `foundingPlacesLeft > 0`, call `buyPlan(planId)` once and strip `claim` from the address with `history.replaceState` before the request, so a reload, back button or re-render never repeats the POST. Unknown, malformed, off-sale, member-plan, by-application or cap-full `claim` values are stripped with no POST and no error loop; an offer still loading waits, then decides once. The existing `Opening secure checkout…` state, failure line and retry key stay unchanged.
3. **No charge before the hosted checkout.** The flow reuses the existing banded checkout POST and its per-attempt idempotency key; no new endpoint, schema, migration, switch, env key, price, money rule, login rule, identity, privacy or legal-text change.
4. **Red-first tests.** `bandedSales.test.tsx`: signed-out `buyPlan` opens sign-in with `returnTo` carrying the plan and existing query; signed-in `buyPlan` posts as today; a `401` reuses the claim `returnTo`. `claimReturn.test.ts`: valid ids, query preservation (`offer=early-bird`, `role=referrer`), rejected malformed/foreign values. `PlansV2Connected.test.tsx`: signed-in `?claim=mid_to_senior` with a ready on-sale offer calls `buyPlan` once and strips the param; no POST for malformed, off-sale, cap-full, by-application, member-plan or referrer visits; loading offer waits and resumes once; re-render does not loop.
5. **Live readback.** After deploy, signed out on `/plans` at 390 and 1280, `Claim Mid to Senior` opens `/sign-in?returnTo=%2Fplans%3Fclaim%3Dmid_to_senior` (and `Claim Early to Mid` on `/plans?offer=early-bird` keeps both `offer` and `claim`); after a TEST-mode sign-in the same plan's hosted checkout opens once, and reloading `/plans` starts nothing.

Owns: `client/src/components/plans/bandedSales.ts`, `client/src/components/plans/bandedSales.test.tsx`, `client/src/components/plans/claimReturn.ts`, `client/src/components/plans/claimReturn.test.ts`, `client/src/pages/PlansV2Connected.tsx`, `client/src/pages/PlansV2Connected.test.tsx`, `design/goal-ui/captures/plans-claim-signin-return/`, `docs/plans/PLANS-claim-signin-return.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A seeker who chose a plan, on desktop or phone:** one tap Claim, sign in once, and the chosen plan's secure checkout opens without finding the plan again.
- **Truth:** frozen D-219 prices and founding counts unchanged; nothing is charged before the hosted page; the button reads the same; no invented urgency.
- **Failure paths:** offer loading waits; off-sale, cap-full, member or invalid claims do nothing and clear the marker; a checkout network or provider failure shows the existing honest line and keeps retry with the same key.
- **Privacy and identity:** same sign-in, same owner-scoped checkout; no new data stored or sent; referrer stays read-only.
- **Reversible:** client-only helper and one-shot resume; reverting removes the marker handling.

## Acceptance

- Signed-out `Claim Mid to Senior` and `Claim Early to Mid` carry `claim=<planId>` plus any existing offer query in `returnTo`; signed-in behavior is unchanged.
- A signed-in return with a valid `claim` on a ready, on-sale, buyable plan posts the banded plan checkout once and strips the marker; every other value strips without a POST and without a loop.
- Focused Vitest files, `pnpm check`, `node scripts/design-token-audit.mjs`, deploy-trigger check and `pnpm build` pass; 1280/390 captures and the live readback are recorded on the row.
- No schema, migration, switch, env key, dependency, price, money rule, login-rule, identity, privacy or legal-text change.

## Sources

- Live reads 20 Dec 2026 on web `86a2fcbe7`, API `106450a5e`; `client/src/components/plans/bandedSales.ts:111,133,159`; `client/src/components/plans/BandedPlanAction.tsx:98`; `client/src/_core/auth.tsx:83-88`; `shared/authReturnTo.ts:47-50`; `client/src/pages/PlansV2Connected.tsx:16-24`; `client/src/pages/PlansV2.tsx:92`; D-010, D-457, D-437, D-367, D-219, D-494, D-434, D-200, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-776 under D-200; docs-only carrier.
- 20 Dec 2026: row restored to `docs/plans/assignments.json` by D-779 after the PR #3724 merge conflict resolution dropped it; packet unchanged.
- PLANS-claim-signin-return: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/plans-claim-signin-return. Built: `claimReturn.ts` (`claimReturnTo`, `readClaim`, `withoutClaim`, `stripClaimFromLocation`), `bandedSales.ts` carries the plan in `openSignIn({ returnTo })` on signed-out buyPlan and on a 401, `PlansV2Connected.tsx` resumes the claimed plan's checkout once when signed in with a ready on-sale buyable offer and strips the marker before the POST (malformed/off-sale/cap-full/by-application/member/referrer claims strip with no POST; loading waits). Focused `claimReturn.test.ts` + `bandedSales.test.tsx` + `PlansV2Connected.test.tsx` 58/58; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` green; full local vitest 25,716 passed / 59 skipped with 7 unrelated flakes (4 macOS script tests + 3 parallel-load server tests) passing alone; 8 fictional 1280/390 captures + `results.json` in `design/goal-ui/captures/plans-claim-signin-return/` (signed-out Claim → `/sign-in?returnTo=%2Fplans%3Fclaim%3Dmid_to_senior`; offer+claim preserved; signed-in resume posts once with planId mid_to_senior and strips the marker; 0 overflow, 0 page errors, 0 unmocked routes). Live readback after deploy remains (TEST-mode sign-in and hosted checkout).
- 20 Dec 2026: row restored to `docs/plans/assignments.json` after commit `7e334e275` dropped it; implementation merged in PR #3733 (`9e3e777cb`).

# BILLING-banded-plan-label: a banded-plan member is shown "Free plan" on /billing and cannot cancel renewal

| Field | Value |
|---|---|
| Task / tier | `BILLING-banded-plan-label` / Tier 2 |
| Lane / branch | `billing-banded-plan-label` / `agent/queue/billing-banded-plan-label` |
| Packet | `docs/plans/BILLING-banded-plan-label.md` |
| Checked | main `2b5aa0659`, live API/web `709cceb70`, 22 Dec 2026 |
| Depends on | none |

## Why

A signed-in seeker on an active banded plan (`early_to_mid`, `mid_to_senior`,
`senior_to_executive` — the plans on sale since `BANDED-release`) is told on `/billing` that
their plan is Free, while `/plans` shows the same plan as **Your plan** and sends them to
Billing to manage it.

Live, 22 Dec 2026 (main `2b5aa0659`, live API/web `709cceb70`):

- Signed-in seeker with an active banded membership:
  - `GET /api/credits/summary?role=job_seeker` → 200:
    `plan: "early_to_mid"`, `subscriptionStatus: "active"`,
    `subscriptionCurrentTermEnd: "2027-01-20T23:20:57.000Z"`,
    `slots: { plan: "early_to_mid", planLabel: "Early to Mid", cap: 8, open: 0 }`,
    `ledger.creditsPerMonth: 3`.
  - `GET /api/chargebee/banded/offer` → 200: `memberPlan: "early_to_mid"`, `onSale: true`.
  - `/plans` (200) renders the Early to Mid card with **Your plan** and
    **Manage it from Billing.**
  - `/billing` (200) renders the status line **Free plan**, the next-step reason
    **"Your plan is Free. Compare plans before you change anything."**, and no
    **Cancel renewal** control anywhere.
- The other pages read correctly: the header pill says "3 referrals left"; the Plan section shows
  "0 of 8 open at once" and "3 referral requests each month" (the banded values from `slots` and
  `ledger`).

So the same member is simultaneously shown as paying (`/plans`, slot cap, included referrals) and
as Free (`/billing`), and is offered no way to stop the renewal from the page `/plans` names.

## Cause

- `client/src/components/plans/planCatalog.ts:112-115` — `activePaidPlan(summary)` accepts
  `subscriptionStatus` `active`/`non_renewing`, then returns `paidPlan(summary.plan)`, which
  (`:48-50`) searches `CATALOG_PLANS` only (`shared/planCatalog.ts:145-151`: `keep_warm`, `start`,
  `momentum`, `land_focus`, `land_sprint`, `land_concierge`). The banded ids
  (`shared/planFamily.ts:61-65`) are not in that list, so `activePaidPlan` returns `null` for every
  banded member. `hasActivePaidPlan` (`:102-104`) delegates to it and is wrong for the same reason.
- `client/src/pages/goal/plans/GoalBilling.tsx:134-155` derives all of this from `activePaidPlan`:
  `paidPlan`, `renewing`, `planLabel` (`billingPlanLabel` is never reached, so it falls back to
  `"Free plan"`), the status line, the next-step reason, and the
  `onCancelRenewal={renewing ? … : null}` passed to `PlanSection` at `:191`, which is why the
  Cancel renewal button and `GoalCancelDialog` do not render.
- The server already treats the banded plan as paid: D-968 made `planEntitlementsFor` and
  `isPaidPlanActive` recognise the banded ids and return the banded label, and
  `billingPlanLabel("early_to_mid")` already returns `"Early to Mid"`
  (`shared/planEntitlements.ts:171-202`; `shared/billingCatalog.ts:167-169`). The existing cancel
  route works for a banded wallet: `getUserSubscription` (`server/db.ts:6655-6659`) accepts any
  non-free plan with an `active`/`non_renewing` subscription and a stored subscription id.
- No open row or pull request covers this; the board has no Billing banded-label row and no
  decision exempts Billing from D-968.

## What to build (`owns`)

- **`client/src/components/plans/planCatalog.ts`**: make a banded plan id recognised as a paid
  plan when the summary is `active` or `non_renewing` (for example via `isBandedPlanId` /
  `planEntitlementsFor`), keeping retired/unknown plan ids (`pro`, `max`, `land_100`, …) reading as
  Free. Keep existing callers' types intact (`client/src/pages/Plans.tsx` passes the result of
  `activePaidPlan` to `planCards`); if `activePaidPlan` keeps returning the catalog `PaidCatalogPlan`
  only, add a banded-aware paid check (`hasActivePaidPlan` or a small helper) that `GoalBilling`
  uses, and keep `hasActivePaidPlan` truthful for banded members.
- **`client/src/pages/goal/plans/GoalBilling.tsx`**: for a banded member show:
  - the status line with the banded label: “Early to Mid · Renews <term end>” while active
    (or “Ends …” when `non_renewing`), never “Free plan”;
  - the plan's own next-step reason (no “Your plan is Free. Compare plans before you change
    anything.” while a banded plan is active);
  - the existing **Cancel renewal** control while `active` (the same `PlanSection`
    `onCancelRenewal` path, posting the unchanged `POST /api/chargebee/subscription-cancel`), with
    `GoalCancelDialog` naming the banded plan label and its term end. The `non_renewing` state keeps
    its existing honest line (“Nothing else is charged. You keep everything until the term ends.”).
  Leave Free and legacy catalog-plan rendering, prices, balances, receipts and every other line
  unchanged.
- **`client/src/pages/plansGoal.test.tsx`**: add a red-first fixture with a banded summary
  (`plan: "early_to_mid"`, `subscriptionStatus: "active"`, banded `subscriptionCurrentTermEnd`,
  `slots: slots("early_to_mid", "Early to Mid", 8)`, `ledger: ledger(3, 3)`) that asserts `/billing`
  does not say “Free plan” or “Your plan is Free”, shows “Early to Mid” and a renew date, and
  exposes **Cancel renewal** which opens the dialog naming Early to Mid and posts
  `/api/chargebee/subscription-cancel`; keep the existing Free/start/cancel tests green.
- **`client/src/components/plans/planCatalog.test.ts`**: assert a banded active summary is a paid
  plan (`hasActivePaidPlan` true, or the chosen helper) while the retired/unknown ids in the
  existing test still read as Free.
- **This packet**, **`docs/plans/tasks/1359-BILLING-banded-plan-label.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, plan contents, included-referral count, legal text, money rule, login, identity,
privacy or ranking-order change. No change to the Chargebee cancel call or Chargebee itself.

## 10/10 precheck (D-437)

- **A banded member on `/billing`** sees their own plan name, its renewal/end date and a working
  Cancel renewal control, matching `/plans` and the header.
- **A Free seeker** still sees “Free plan”, “Your plan is Free. Compare plans before you change
  anything.” and no Cancel renewal.
- **A retired/unknown plan id** still reads as Free (D-067 history stays honest).
- **A cancel error** still shows the existing plain message and changes nothing.
- **No new cost or risk:** client display and control gating only; the cancel request is the
  existing route, already tested.

## Acceptance

- Red-first tests fail on current main and pass after; existing `plansGoal.test.tsx` and
  `planCatalog.test.ts` suites stay green; `pnpm check`, token audit and `pnpm build` pass;
  required CI green on the exact head (D-082).
- Live proof on the deployed commit: with a signed-in banded member, `/billing` shows the banded
  label and Cancel renewal; a Free account still shows Free plan.
- PR body carries `Gauge: ...`, `Agent: ...` and `Human:` evidence lines where the changed surface
  requires them (D-528, D-443, D-454).

## Sources

- Live 22 Dec 2026 (main `2b5aa0659`; live API/web `709cceb70`): `/api/credits/summary?role=job_seeker`
  (`plan: "early_to_mid"`, `subscriptionStatus: "active"`,
  `subscriptionCurrentTermEnd: "2027-01-20T23:20:57.000Z"`, `slots.planLabel: "Early to Mid"`,
  `slots.cap: 8`), `/api/chargebee/banded/offer` (`memberPlan: "early_to_mid"`), `/plans` and
  `/billing` rendered snapshots.
- Code: `client/src/components/plans/planCatalog.ts:48-50,102-115`,
  `client/src/pages/goal/plans/GoalBilling.tsx:134-155,191`,
  `shared/planCatalog.ts:145-151`, `shared/planFamily.ts:61-65`,
  `shared/planEntitlements.ts:171-202`, `shared/billingCatalog.ts:167-169`,
  `server/db.ts:6655-6659`, `server/chargebeeRoutes.ts:263-281`.
- D-968, D-219, D-1037, D-153, D-437, D-434, D-200, D-085.

## Re-sync (D-202)

Re-synced by Freebuff · d9de on 22 Dec 2026 against main `37ef66937`, D-1053. Newer decisions checked:

- D-1050 registers the same row with the same ruling the packet already carries; no change to scope, owns or acceptance.
- D-1051 (REFER-queue-pass-button-dialog-state), D-1052 and D-1055 (ASK-drawer-waiting-heading), D-1053 (REFER-signin-dialog-close-label) and D-1054 (QUALITY-newer-routes-identity) are other rows and do not change this packet.
- `syncedTo` is D-1053 in `docs/plans/assignments.json` and this row's task file.

## Status

- BILLING-banded-plan-label: todo — registered by CEO review (D-1049, D-1050), 22 Dec 2026.
- Re-synced 22 Dec 2026 by Freebuff · d9de: D-1050 to D-1055 checked; only D-1050 repeats this row's registration and the packet matches it; `syncedTo` D-1053 (docs only).
- BILLING-banded-plan-label: in progress — Kimi k3.1 pro · 8972 — 2026-12-22 — branch agent/queue/billing-banded-plan-label — `hasActivePaidPlan` now reads an active/non-renewing banded plan id (`PLAN_FAMILY_IDS`) as a paid plan while retired and unknown ids still read Free; GoalBilling uses it, so a banded member sees "Early to Mid · Renews 20 Jan 2027", the plan’s own next step and the Cancel renewal control (and no "Free plan"). Red-first: 3 new tests failed on current main, then planCatalog.test.ts and plansGoal.test.tsx 43/43 pass and the five plans suites 54/54 pass; unverified: post-deploy `/billing` read as a banded member.
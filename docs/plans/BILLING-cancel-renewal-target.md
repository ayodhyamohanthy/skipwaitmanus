# BILLING-cancel-renewal-target: the /billing "Cancel renewal" control gets a 44px phone target

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2001.md) · `agent/queue/billing-cancel-renewal-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone with an active renewing plan opens `/billing` to stop the renewal. The **Cancel renewal** control is a 20 px-tall text link — under half the owner's 44x44 phone target rule — while every other control on the page and the sibling text button in `BillingHistory` already carry the 44 px box.

## Evidence (28 Dec 2026, origin/main `67a035f13`; local build probe at 390x844 and 1280x900, mocked API; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. The repo's 44 px hit mechanism is `.g-hit` (`client/src/index.css:493-494`, `--g-touch: 44px`); `GoalButton` adds `max-gdesk:h-11`/`max-gdesk:h-12` (`client/src/components/goal/GoalButton.tsx:54`).
- **The control.** `client/src/pages/goal/plans/GoalBillingPanels.tsx:65-69` renders `<button type="button" onClick={onCancelRenewal} className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Cancel renewal</button>` inside `PlanSection` when `onCancelRenewal` is non-null; `client/src/pages/goal/plans/GoalBilling.tsx:189` passes it only when `renewing` (`paid && summary.subscriptionStatus === "active"`). `text-g-meta` is 13px/20px (`client/src/index.css:378`); the button has no padding, no `min-height`, no `g-hit` and no `max-gdesk:` sizing.
- **Measured on the probe** (local `dist/public` build from main, mocked `/api` with the repo's fictional `/billing` fixture `design/goal-ui/captures/plans/active.json`: signed-in seeker on an active renewing Start plan; Playwright Chromium; 0 page errors):
  - 390x844, `/billing`: the `Cancel renewal` button measures **92.8x20** (`getComputedStyle(el, "::after").content === "none"`), the only interactive target under 44x44 on the page at phone width; the other controls pass (the primary `See plans and prices` GoalButton is 48 px tall on a phone, the header nav is hidden on phones, `Got it` is 40 px tall in the consent bar's own 44 px box);
  - 1280x900, `/billing`: the button measures **92.8x20** (the desktop box must stay unchanged by a `max-gdesk:`/`g-hit` class).
- **Sibling controls already carry the phone box.** `client/src/components/plans/BillingHistory.tsx:46` "Try again" carries `g-hit`; `client/src/pages/PlansV2.tsx:223` "How plans work" carries `g-hit`; `client/src/pages/PlansV2.tsx:212` the early-bird summary carries `g-hit flex min-h-11`; `client/src/components/plans/BandedPlanAction.tsx` action buttons carry `g-hit` + `h-10 max-gdesk:h-11`; `client/src/components/plans/BandedExtraReferrals.tsx` step buttons are `size-11` + `g-hit`; `client/src/pages/goal/premium/GoalPremium.tsx:15` links carry `min-h-11`.
- **Not covered** (28 Dec 2026, origin/main `67a035f13`; `docs/plans/rows/` and the files of the open pull requests checked): `BILLING-banded-plan-label` (row 1431, done) made the banded plan read as paid and rendered the control; `AGENT-ACT-subscription-cancel` (row 1473, done) added the agent route; the touch-target sweeps (`SEEKER-touch-targets`, D-1182/D-1183/D-1184, `REFER-conversation-touch-targets` D-1311, `REFER-journey-touch-targets` D-1350, `SEEKER-request-inline-touch-targets` D-1422, `SEEKER-onboarding-settings-targets` D-1540, `SEEKER-interest-inline-touch-targets` D-1560, `SEEKER-conversation-message-field` D-1902) name other surfaces and none names `GoalBillingPanels.tsx` or `/billing`'s `Cancel renewal`; no open pull request touches `GoalBillingPanels.tsx`, `GoalBilling.tsx` or `plansGoal.test.tsx`.

## What to build (`owns`)

`client/src/pages/goal/plans/GoalBillingPanels.tsx`, `client/src/pages/plansGoal.test.tsx`, this packet and its row file.

- Give the `Cancel renewal` button in `GoalBillingPanels.tsx:67` a 44 px phone hit area with no desktop box change — for example add `g-hit` (the same mechanism `BillingHistory.tsx:46` "Try again" uses) or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` — keeping its label, `type="button"`, `onClick`, order and the `GoalCancelDialog` flow unchanged.
- Red-first test in `client/src/pages/plansGoal.test.tsx`: in the active-plan case, assert the `Cancel renewal` button's `className` carries the phone hit area (`g-hit` or the `max-gdesk:min-h-11` phone box) — fails before — beside the existing name/click assertions; keep every existing billing test green.
- **Not in scope:** no change to copy, routes, the cancel API, `GoalCancelDialog`, `GoalBilling.tsx`, the API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the control simply reaches the owner's phone target size.
- **Any entry path and account:** the renewing paid plan at `/billing` on 390, 320 and 1280; the desktop box stays 20 px tall.
- **Accessibility and phone rules:** the `Cancel renewal` button's hit area measures at least 44x44 on a phone after the change, with the same label, role and click behaviour.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first test in `client/src/pages/plansGoal.test.tsx` fails before (the button has no `g-hit` / phone box class) and passes after; the other `plansGoal.test.tsx` cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/plansGoal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the `Cancel renewal` hit area at least 44x44; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local build probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `67a035f13` (mocked API, fictional `/billing` fixture `design/goal-ui/captures/plans/active.json`): `/billing` active renewing Start plan.
- Code on main `67a035f13`: `client/src/pages/goal/plans/GoalBillingPanels.tsx:65-69`; `client/src/pages/goal/plans/GoalBilling.tsx:189`; `client/src/components/plans/BillingHistory.tsx:46`; `client/src/pages/PlansV2.tsx:212,223`; `client/src/components/plans/BandedPlanAction.tsx`; `client/src/components/plans/BandedExtraReferrals.tsx`; `client/src/pages/goal/premium/GoalPremium.tsx:15`; `client/src/components/goal/GoalButton.tsx:54`; `client/src/index.css:378,493-494`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1350, D-1311, D-1422, D-1540, D-1560, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- BILLING-cancel-renewal-target: done — DeepSeek V4.1 Flash 1214 · a739 — 2026-12-28 — branch agent/queue/billing-cancel-renewal-target: `GoalBillingPanels.tsx` "Cancel renewal" now carries `g-hit` (44px phone hit area via `::after`, desktop box unchanged 92.8x20); red-first test in `plansGoal.test.tsx` failed before then 31/31; check 0 · token audit OK · migration lint OK · deploy triggers OK · build 0; local dist/public fixture probe 390x844: hit area 92.8x44, 0 targets under 44x44, 0 page errors; 1280x900 box 92.8x20 unchanged; no server/API/schema/env/price change. Commit cf590f3ce.

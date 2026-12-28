# PLANS-billing-link: the member's plan card says "Manage it from Billing." with no link, and /billing is unreachable

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1952.md) · `agent/queue/plans-billing-link` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in seeker on an active banded plan opens `/plans` and reads **Your plan — Manage it from Billing.** on their own plan card. The sentence is plain text with no link, and `/billing` — the page with the plan status, receipts, ledger and the **Cancel renewal** control — is linked from nowhere in the app: not from the banded `/plans` page, not from the account menu, not from the More menu. The Refund Policy even says "cancel renewal at any time from Plans", where no cancel control exists. The only way to Billing is typing the URL.

## Evidence (28 Dec 2026, origin/main `c9993a01a`; local Vite dev-server probe at 390x844 and 1280x900, mocked API; live deployed chunks read; code read)

- **The route and the flag.** `client/src/App.tsx:358-363`: `/plans` renders `<AppShell>{PLAN_FAMILY_V2_CLIENT ? <PlansV2 /> : <Plans />}</AppShell>` where `PlansV2` is `PlansV2Connected` (`App.tsx:79`); `PLAN_FAMILY_V2_CLIENT = import.meta.env.VITE_PLAN_FAMILY_V2 !== "false"` (`client/src/lib/planFamilyFlag.ts:11`), so the banded page is the default. `/billing` renders `<AppShell><Billing /></AppShell>` → `GoalBilling` (`client/src/pages/Billing.tsx:1`).
- **The member's card.** `client/src/components/plans/BandedPlanAction.tsx:81`: `if (live.memberPlan === planId) return <><Status compact={compact}>Your plan</Status><Note>Manage it from Billing.</Note></>;` — `Note` is a `<p>` (`BandedPlanAction.tsx:32-34`) with no link.
- **The only `/billing` links in the client.** `client/src/pages/Plans.tsx:106` (`PLANS · Manage plan` in the legacy page header) and `client/src/components/plans/PlanCards.tsx:69` (legacy `Manage plan` button). `PlansV2Connected.tsx:70` returns `<Plans />` only for `payment === "pending"`, and `Plans.tsx:98-100` early-returns `<PendingCheckoutReturn>` for `payment === "pending"` before the header at `:106`, so that return never shows the link either. With the default flag the legacy `Plans` body renders only when `VITE_PLAN_FAMILY_V2=false`.
- **The menus.** `client/src/components/AccountMenu.tsx:218-230`: Notifications, Direct messages, My requests, Referral proofs, Verified work history, Circles, Groups, Skippy, Internal openings, Employer dashboard, Share skipwait.me, Settings, Language, Referrer items, Give Feedback, Sign out — no Billing. `client/src/components/goal/GoalMoreMenu.tsx:17-27` `MORE_LINKS`: Referrals offered, Pricing, Plans, Help & safety, Terms, Privacy, Support — no Billing. `client/src/components/goal/nav.ts` `GOAL_NAV` / `GOAL_SIDEBAR_EXTRAS`: Find, Referrals offered, My referrals, Alerts, Queue, Inbox, Ask, Refer, My radar, Warm Paths, Agents — no Billing.
- **Measured on the probe** (signed-in seeker with an active banded plan: `GET /api/chargebee/banded/offer` → `{ onSale: true, memberPlan: "early_to_mid", plans: [...] }`, `GET /api/credits/summary?role=job_seeker` → plan `early_to_mid`, `subscriptionStatus: "active"`, `GET /api/billing/receipts` → `{ receipts: [] }`, `GET /api/credits/ledger` → `{ entries: [] }`):
  - 1280x900 and 390x844, `/plans`: the Early to Mid card shows "Your plan" and "Manage it from Billing." as a `<p>` not inside a link (`insideLink: false`); zero `a[href="/billing"]` links on the page (18 links total, none to `/billing`); the account menu lists 10 items with no Billing; the More menu lists 9 items with no Billing.
  - `/billing` on the same fixture renders "Manage your plan and referral requests.", the member's plan "Early to Mid" and the "Cancel renewal" button — the page works; it is only unreachable.
  - Live readback (28 Dec 2026): `https://skipwait.me/plans` answers 200; the deployed `assets/PlansV2Connected-C0N_uE83.js` contains "Manage it from Billing." and no anchor to `/billing`; the deployed `assets/AccountMenu-BmZ3-N1m.js` has no `/billing` and no Billing item; the index chunk registers the `/billing` route only.
- **Why it matters.** A member who wants to cancel renewal (the Refund Policy says "cancel renewal at any time from Plans", `RefundPolicy.tsx:55`), see receipts, or check the plan status has no path from the UI to `/billing`: the banded `/plans` page has no cancel control and its "Manage it from Billing." sentence is not a link, and neither the account menu nor the More menu offers Billing. The only way there is typing the URL. D-153 (zero dead links, plain words about what actually happened), D-437 (every screen's next step reachable), D-434 (no dead end in the journey).
- **Not covered** (28 Dec 2026, origin/main `c9993a01a`; `docs/plans/rows/` and the files of the open pull requests checked): `BILLING-banded-plan-label` (D-968, row 1431, done) fixed the banded label and Cancel renewal control on `/billing` itself, not the path to it; `PLANS-claim-signin-return` (D-776, row 1207) is the signed-out Claim return; `PLANS-cancelled-return-notice` (D-1357, row 1623) is the cancelled return notice; `PLANS-four-col-toggle` (D-477) is the card layout; `SCORECARD-nav-shell` (PR #4161) added Pricing and Plans to `MORE_LINKS` only; no row, packet, decision or open PR names the missing `/billing` link or the plain "Manage it from Billing." text.

## What to build (`owns`)

`client/src/components/plans/BandedPlanAction.tsx`, `client/src/components/AccountMenu.tsx`, `client/src/components/accountMenu.test.tsx`, `client/src/components/plans/bandedSales.test.tsx`, `client/src/pages/PlansV2Connected.test.tsx`, this packet and its row file.

- In `BandedPlanAction.tsx:81`, make the member's own plan note a real link to `/billing` (for example `<Link href="/billing" className="g-hit ...">Manage it from Billing</Link>` or a `GoalButton`/link with the phone 44px hit area `g-hit` or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping the "Your plan" status, the card layout and the copy unchanged.
- In `AccountMenu.tsx`, add a `Billing` item beside Settings (`onSelect={() => setLocation("/billing")}`) so `/billing` is reachable from every signed-in page, keeping the existing items, order and referrer-only items unchanged.
- Red-first tests: `client/src/components/plans/bandedSales.test.tsx` (the member fixture at `:321-327`: the Early to Mid card renders a link to `/billing` whose text includes "Manage it from Billing"; fails before because the note is a `<p>`) and `client/src/components/accountMenu.test.tsx` (the menu has a Billing item that routes to `/billing`; fails before); keep the existing member, menu and plans cases green.
- **Not in scope:** no change to prices, plan contents, checkout, refunds, the `/billing` page itself, copy elsewhere, routes, API, server, schema, migration, switch, environment key, dependency, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** "Manage it from Billing." becomes a real path to the page that manages the plan; no price, plan content or legal text changes.
- **Any entry path and account:** a signed-in member on `/plans` at 390, 320 and 1280 reaches `/billing` from their plan card; every signed-in page reaches it from the account menu; a signed-out visitor and a referrer see no purchase path added.
- **Accessibility and phone rules:** the new link and menu item are keyboard reachable with clear names and at least 44 px tall on a phone.
- **Privacy and money:** no new read, parameter or charge; `/billing` and the cancel flow are unchanged.

## Acceptance

- Red-first tests in `client/src/components/plans/bandedSales.test.tsx` and `client/src/components/accountMenu.test.tsx` fail before (the note is a `<p>`, the menu has no Billing item) and pass after; existing plans and menu suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the touched suites, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 and 1280x900 shows the member's plan card link to `/billing` and the account menu Billing item; a live readback after release confirms the deployed `/plans` chunk links `/billing` and the account menu lists Billing.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev-server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `c9993a01a` (mocked API, synthetic signed-in member with an active `early_to_mid` plan): `/plans` member card, account menu, More menu, `/billing`.
- Live chunks 28 Dec 2026: `https://skipwait.me/plans` (200), `assets/PlansV2Connected-C0N_uE83.js`, `assets/AccountMenu-BmZ3-N1m.js`, index chunk.
- Code on main `c9993a01a`: `client/src/components/plans/BandedPlanAction.tsx:32-34,81`; `client/src/pages/PlansV2Connected.tsx:65-73`; `client/src/pages/Plans.tsx:98-106`; `client/src/components/plans/PlanCards.tsx:69`; `client/src/App.tsx:79,358-363`; `client/src/lib/planFamilyFlag.ts:11`; `client/src/components/AccountMenu.tsx:218-230`; `client/src/components/goal/GoalMoreMenu.tsx:17-27`; `client/src/components/goal/nav.ts`; `client/src/pages/goal/plans/GoalBilling.tsx:189`; `client/src/pages/RefundPolicy.tsx:55`.
- D-153, D-437, D-434, D-010, D-026, D-200, D-085, D-515; rows `1431-BILLING-banded-plan-label` (done), `1207-PLANS-claim-signin-return` (done), `1623-PLANS-cancelled-return-notice` (done).

## Status

- PLANS-billing-link: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f71f — 2026-12-28 — branch agent/queue/plans-billing-link

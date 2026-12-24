# QUALITY-admin-10-evidence — 10/10 evidence for the 19 admin routes (D-528)

Collected 18 Dec 2026 (UTC) by `ZCode · 7a9f` for row `QUALITY-admin-10-evidence` (Tier 3, P2; packet [`docs/plans/QUALITY-ten.md`](../../../../docs/plans/QUALITY-ten.md)). This file is the evidence link behind the 19 admin rows of the Platform scorecard: `/admin-review`, `/admin` and its 17 child routes, plus `/admin/feedback` and the extra captured `/admin/open-referrals`. Every score below links to the signed-in local e2e capture, a pinned test or a defect row. No product code changed in this row.

## 0. D-437 precheck (written before the checks)

- **Any user:** a signed-in administrator (`qa.admin@example.com` on the isolated e2e database), keyboard-only and screen-reader users: axe WCAG 2.2 AA at 1280 and 390, the primary accessible-name check, and the global skip link as the first Tab stop on every route.
- **Any device / entry path:** direct URL to all 19 scorecard routes plus `/admin/open-referrals`, at 1280×900 and 390×844; the goal frame's doors (`Overview`, `Review queue`, `Feedback`, `Open to referrals`) and each page's own primary action are present in the marked-up screen.
- **Any location / network:** isolated local e2e server on the built branch app with the local MySQL database `skipwait_adminqa`; no production admin session exists (`QA-admin-demo-access` is the owner row for that), so production network timing and the provider-backed Chargebee catalog dry run are not claimed here.
- **Empty, error and offline states:** the synthetic seed supplies open cases where needed (a safety report, a referrer enrollment, a company suggestion, a partner module, a payment fulfillment under review, a privacy request, employer application and safety report). Empty states are shown where the seed has no rows (`/admin/feedback`, `/admin/flow-health`, `/admin/token-recovery`, `/admin/users` no selection, `/admin/users/:id/support` no failure, `/admin/open-referrals` no report loaded). Error/loading/offline states are pinned by the focused goal-page tests; `/admin/catalog-sync` exercises its error state locally because Chargebee credentials are absent. The local Express build also logs baseline CSP console messages for inline Vite bootstrap/styles on every route; these are not route-specific and no pageerror was recorded.
- **Trust and word of mouth:** every admin page states who may see the data and what its actions change, and no admin mutation (money, payment, deletion, suspend, reconcile or alert) was executed by this evidence run. A 10/10 admin experience lets the administrator find the oldest open case, the flagged payment or the failing check in one screen and know what the next action changes; the rows below record where the live screen falls short.

## 1. Evidence sources

| ID | Source | What it proves |
| --- | --- | --- |
| **A1** | Local signed-in admin capture, built branch app on local base `4c36cc1f0` (latest main merged before landing at `0e2e2de43`), isolated e2e database `skipwait_adminqa`; script [`capture.mjs`](./capture.mjs), raw facts [`captures-20261218/results.json`](./captures-20261218/results.json), 40 captures in [`captures-20261218/`](./captures-20261218/) | 20 routes × 1280/390: every route answered **200**, one `h1`, one `main`, primary accessible-name check **0 fails**, global skip link focused on first Tab, **0 pageerrors**, **0 navigation errors**. Axe WCAG 2.2 AA found **one serious violation**: `/admin/flow-health` at 390, `scrollable-region-focusable` on `.overflow-x-auto`. Horizontal overflow found on **one route**: `/admin/schema` at 390, **359 px** (`scrollWidth 749` against 390). `/admin/feedback` is live on main (`GIVE_FEEDBACK_ENABLED = true`); the scorecard's `off` row was stale. `/admin/open-referrals` was captured as an extra route. |
| **T1** | Focused Vitest suites on this branch: 20 admin goal-page files + `client/src/pages/adminBonuses.test.tsx`, run with `--maxWorkers=1` | **293 tests passed** in 21 files: all 20 admin goal suites (285 tests: overview, review, feedback, support, switches, approvals, money, ops, people, open-referrals panels) plus the 8 `/admin/bonuses` page tests. Summary in [`captures-20261218/focused-tests.txt`](./captures-20261218/focused-tests.txt). |
| **S1** | Synthetic e2e seed on isolated database `skipwait_adminqa` (never production; no real payments) | `qa.admin@example.com` administrator, `qa.referrer@acme.example`, `qa.seeker@example.com`; 42 synthetic/listed companies (used by `/admin/bonuses` and `/admin-partners` lists), one partner module, one payment fulfillment under review (`Ref-PMT-1001`), one pending employer application, one open safety report (`R-001`), one company suggestion (`C-001`), one privacy request, and one pending referrer enrollment (`V-002`). Local flags: `BONUS_PAGES_ENABLED=true`, `ENABLE_ADMIN_SMOKE_FIXTURE=true`; the e2e admin cookie was read from the local `e2e/.auth/seed.json` and is never written to this folder. |
| **L1** | Local route facts from the schema API (`GET /api/admin/schema/reconcile` in the same e2e session) | 200 with `reconciled: true` and **1,874** per-statement check results; this is what makes `/admin/schema` render a 156,401 px document at 390 (and 156,213 px at 1280). |

Environment for A1 (from `design/goal-ui/captures/quality-admin/capture.mjs` header): `E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait_adminqa E2E_PORT=3106 BONUS_PAGES_ENABLED=true ENABLE_ADMIN_SMOKE_FIXTURE=true node scripts/e2e-server.mjs start` (Node 22; fixture secret set only as a local e2e value, not recorded here), then `node design/goal-ui/captures/quality-admin/capture.mjs`. Next-step links, copy and counts below are from `results.json` and the screenshots.

## 2. Route-by-route evidence

Gauge uses [`docs/MAGIC_GAUGE.md`](../../../../docs/MAGIC_GAUGE.md): intent · win · trust · return, 0/1/2 each. `A1` is the local signed-in capture, `T1` the focused tests. Captures are in [`captures-20261218/`](./captures-20261218/). "Act 2/2 (read n/a, private)" follows the scorecard's signed-in rule: private data stays behind sign-in; accessible names, keyboard entry and server boundary checks pass.

### /admin

- **Screens:** [`admin-1280.png`](./captures-20261218/admin-1280.png) · [`admin-390.png`](./captures-20261218/admin-390.png).
- **Gauge: 8/8** — intent: opens on "See what needs a decision." with the three open queues (1 referrer enrollment, 1 safety report, 1 company suggestion) and one "Your next step" block naming the oldest open case (`Work-email enrollment @acme.example · V-002 · opened 20 min ago`) with one black commit "Open the oldest case" (A1); win: the oldest case is computed and reachable in one click, and the aggregate counts render from the API (A1); trust: the header and queues show only the internal operations counts and the admin-only session gates every read (A1, T1); return: the counts and oldest-case pointer change with real open cases and the page reloads them on each visit (`admin.goal.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390, skip link focused; named controls and loading/error states pinned by `admin.goal.test.tsx` (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `admin.goal.test.tsx` (T1); A1 counts match the seeded cases.
- **Gap row:** `QA-admin-demo-access` (production admin Live QA proof, owner).

### /admin-review

- **Screens:** [`admin-review-1280.png`](./captures-20261218/admin-review-1280.png) · [`admin-review-390.png`](./captures-20261218/admin-review-390.png).
- **Gauge: 8/8** — intent: "Decide what's waiting." lists 3 open cases (R-001, V-002, C-001), selects the first and gives one "Your next step" block ("Choose one decision and say why. The note is required and saved with the decision.") with one black commit (A1); win: the reviewer reads evidence and can decide in the same screen; the page does not require a separate search (A1); trust: it states that every decision is recorded with its note in the case's audit trail, and no decision mutation was sent by this capture (A1); return: open cases stay in the queue with their ages and selected state (`adminReview` and `adminApprovalQueue.goal.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named decision controls and required-note states pinned in `adminApprovalQueue.goal.test.tsx` (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `adminApprovalQueue.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/partners

- **Screens:** [`admin-partners-1280.png`](./captures-20261218/admin-partners-1280.png) · [`admin-partners-390.png`](./captures-20261218/admin-partners-390.png).
- **Gauge: 8/8** — intent: "Curate partner slots and sponsored roles." separates partner modules from self-serve sponsorships and opens with one "Your next step" block ("A new slot is saved inactive-ready and shows in seeker feeds as soon as it is active.") and one black commit (A1); win: an administrator can add a slot or end a sponsorship in place; the seeded synthetic slot and its `0 views · 0 clicks` are visible (A1); trust: the copy explains that a slot is inactive-ready until activated and the capture made no sponsorship change (A1); return: the list, count and sponsored roles reflect server state and the existing tests pin save/end/refusal (`partners.goal.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named form controls and refusal states pinned in `partners.goal.test.tsx` (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `partners.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/bonuses

- **Screens:** [`admin-bonuses-1280.png`](./captures-20261218/admin-bonuses-1280.png) · [`admin-bonuses-390.png`](./captures-20261218/admin-bonuses-390.png).
- **Gauge: 7/8** — intent: opens on "Keep every published referral bonus sourced and current." and explains "No figure" for each company, but **intent 1: there is no "Your next step" block and no `[data-g-primary]` commit on the page** (A1: `primaryCount 0`, `nextStepCount 0`), so the administrator must scan 42 rows to find where to start; win: each row has an Edit control that opens the sourced bonus form and open reports are listed below (A1, T1); trust: "The employer sets and pays its own programme; skipwait.me never pays referrers." and no figure is implied where the seed has none (A1); return: saved figures, stale flags and open report decisions reload from the server (`adminBonuses.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390, skip link focused; all inputs are labelled and the save/withdraw decision states pinned (`adminBonuses.test.tsx`, T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths (form flow pinned by the 8 tests in `adminBonuses.test.tsx`, T1).
- **True today:** fail — open row `ADMIN-bonuses-next-step` (missing D-150 next-step block and one black commit).
- **Gap row:** `ADMIN-bonuses-next-step` · `QA-admin-demo-access`.

### /admin/activity

- **Screens:** [`admin-activity-1280.png`](./captures-20261218/admin-activity-1280.png) · [`admin-activity-390.png`](./captures-20261218/admin-activity-390.png).
- **Gauge: 8/8** — intent: "Diagnose the referral journey." explains the minimized metadata and opens with one "Your next step" block ("Find what happened: search the events, or follow one person by account id or email.") and one black commit (A1); win: the seeded 193 recent events render immediately with search/person controls (A1); trust: the page states exactly what is not stored (no document contents, names, target URLs, OTPs, passwords, tokens, referral text, invite codes or payment credentials) and shows minimized rows (A1); return: filters and recent events reload from the API and the activity tests pin the search/person states (`activity.goal.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; 205 interactive controls are named/labelled and pinned by `activity.goal.test.tsx` (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `activity.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/approvals

- **Screens:** [`admin-approvals-1280.png`](./captures-20261218/admin-approvals-1280.png) · [`admin-approvals-390.png`](./captures-20261218/admin-approvals-390.png).
- **Gauge: 8/8** — intent: "Decide this approval." explains the one queue and one status vocabulary, shows the seeded oldest record (referrer enrollment for `acme.example`) and gives one "Your next step" block with "Open the oldest record" as the black commit (A1); win: the oldest open approval is one click away and the queue shows all statuses/filters (A1); trust: the queue says decisions and notes are recorded on the audit trail, and no approval action ran in A1 (A1); return: the queue's filters/status and record refresh states are pinned by `adminApprovalQueue.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named filters and controls pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `adminApprovalQueue.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/approvals/:kind/:id

- **Screens:** [`admin-approval-record-1280.png`](./captures-20261218/admin-approval-record-1280.png) · [`admin-approval-record-390.png`](./captures-20261218/admin-approval-record-390.png).
- **Gauge: 8/8** — intent: "Decide this approval." opens the seeded record (`referrer_enrollment/2`, `QA Referrer`, `acme.example`) with "Back to approvals", the record history and one "Your next step" block with one black commit (A1); win: the record, its history and the decision controls are on one screen with no extra navigation (A1); trust: the copy states the decision and note are recorded on the item's audit trail, and no decision was executed by A1; the seed shows the work-email verification evidence (A1); return: record and history states are pinned by `adminApprovalRecord.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named actions and missing-record/loading states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `adminApprovalRecord.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/payments

- **Screens:** [`admin-payments-1280.png`](./captures-20261218/admin-payments-1280.png) · [`admin-payments-390.png`](./captures-20261218/admin-payments-390.png).
- **Gauge: 8/8** — intent: goal `admin-money` "Keep the money truthful." puts the flagged discrepancy first; the seeded `Ref-PMT-1001` (`razorpay_test · USD 4.49 · Held for a manual check`) and one "Your next step" block with one black commit "Review the oldest flagged payment" are visible (A1); win: the oldest flagged payment is the first action and the page states every decision keeps its server call, confirm step and audit trail (A1); trust: test-mode reference is labelled `razorpay_test` and no payment mutation ran in A1; confirm-step states are pinned (`adminMoney.goal.test.tsx`, T1); return: flagged and history lists reload from server state (`adminMoney.goal.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named confirm controls and denial/error states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `adminMoney.goal.test.tsx` (T1); view-only read in A1.
- **Gap row:** `QA-admin-demo-access` (production admin Live QA; no real payment proof claimed).

### /admin/catalog-sync

- **Screens:** [`admin-catalog-sync-1280.png`](./captures-20261218/admin-catalog-sync-1280.png) · [`admin-catalog-sync-390.png`](./captures-20261218/admin-catalog-sync-390.png).
- **Gauge: 7/8** — intent: goal `admin-money` "Keep the money truthful." and "Read the dry run, then apply the same plan by typing the site. Nothing is changed until you confirm." plus one next step and one black commit (A1); **win 1: in the local sandbox `GET /api/admin/billing/catalog-sync` answers 502 because Chargebee credentials are a production-only placeholder, so the dry-run read and confirmation apply were not exercised live; the page honestly shows "The catalog did not answer. Read the dry run again before applying anything." and "Chargebee could not be read. Nothing was changed." with "Reload the dry run"** (A1); trust: the error state says nothing was changed and no apply is possible until a dry run loads (A1); return: the dry-run, stale-plan and typed-confirmation states are pinned by `adminMoney.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390, skip link focused; named controls and load error/retry states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths (honest error state; provider-backed live path unverified locally).
- **True today:** pass — `adminMoney.goal.test.tsx` (T1); error copy matches the local 502.
- **Gap row:** `QA-admin-demo-access` (production Chargebee dry run needs an admin demo session).

### /admin/privacy-requests

- **Screens:** [`admin-privacy-requests-1280.png`](./captures-20261218/admin-privacy-requests-1280.png) · [`admin-privacy-requests-390.png`](./captures-20261218/admin-privacy-requests-390.png).
- **Gauge: 8/8** — intent: "Act on people requests." explains that completion is disabled until a real erasure workflow verifies every resource step and lists the seeded Account deletion review request, with one "Your next step" block ("Pick a request to read who asked and start its review.") and one black commit (A1); win: the requested deletion review is shown with its account and requested timestamp; completing without selection is disabled (A1); trust: the page does not imply erasure is complete; copy says completion is disabled until every resource step is verified and any approved retained-data exception is resolved (A1); return: selection, review and refusal states are pinned by `adminPrivacyRequests.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named controls and loading/error states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths; no deletion action executed.
- **True today:** pass — `adminPrivacyRequests.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access` (production admin decline path remains under `QA-admin-demo-access`).

### /admin/flow-health

- **Screens:** [`admin-flow-health-1280.png`](./captures-20261218/admin-flow-health-1280.png) · [`admin-flow-health-390.png`](./captures-20261218/admin-flow-health-390.png).
- **Gauge: 8/8** — intent: "See where the referral flow needs work." explains the aggregates and the no-personal-data boundary, with one "Your next step" block ("Nothing here changes a request or a payment. Re-check pulls the same aggregates again...") and one black commit "Re-check the flow" (A1); win: the 0 requests/claims/decisions/waiting metrics, sign-in code, baseline and verified coverage by company (`acme.example 1/1/0/0`) render immediately; the table scrolls inside its panel without document overflow (A1); trust: "No candidate documents, request text, OTPs, or employee identities appear here." and "Nothing here changes a request or a payment." are on screen; the `/api/admin/companies/unmatched-domains` 404 is the expected switch-off response and is hidden by the client (A1); return: re-check and unmatched-domain toggle states are pinned by `flowHealth.goal.test.tsx` and `unmatchedCompanyDomains.test.tsx` (T1).
- **Agent: act 1/2 (read n/a, private)** — A1 axe WCAG 2.2 AA **serious `scrollable-region-focusable`** at 390 on the `[data-testid="ops-table-scroll"]` `.overflow-x-auto` region (the 520 px "Verified coverage by company" table has no focusable child, `tabIndex` is -1 and it has no role/name); 1280 axe 0; primary-name 0 fails at both widths. Open row `A11Y-admin-ops-scroll-region`.
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths; the keyboard scroll gap is named in the Agent line.
- **True today:** fail — `A11Y-admin-ops-scroll-region` open.
- **Gap row:** `A11Y-admin-ops-scroll-region` · `QA-admin-demo-access`.

### /admin/token-recovery

- **Screens:** [`admin-token-recovery-1280.png`](./captures-20261218/admin-token-recovery-1280.png) · [`admin-token-recovery-390.png`](./captures-20261218/admin-token-recovery-390.png).
- **Gauge: 8/8** — intent: goal `admin-money` "Keep the money truthful." explains the reasoned audited grant, shows the account search and one "Your next step" block ("Record one reasoned grant. The support reference, the account and your confirmation are all required; every grant stays in the audit history.") with one black commit (A1); win: the administrator can search an account and see the required fields and empty grant history immediately (A1); trust: the page says the support reference, account and confirmation are all required and every grant stays in the audit history; no grant was executed by A1 (A1); return: search, selection, confirmation and denial states are pinned by `adminMoney.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named inputs and loading/error states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `adminMoney.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/users

- **Screens:** [`admin-users-1280.png`](./captures-20261218/admin-users-1280.png) · [`admin-users-390.png`](./captures-20261218/admin-users-390.png).
- **Gauge: 8/8** — intent: "Act on people requests." lists the seeded accounts (seeker, referrer, admin) with role/company/joined facts and one "Your next step" block ("Pick an account to see its state and what can be done about it.") with one black commit (A1); win: accounts render newest first with suspension state and are one click from their support view (A1); trust: the copy says suspending removes access immediately and unsuspending restores it; no suspension was executed by A1 (A1); return: selection, suspension, refusal and founder-protection states are pinned by `adminUsers.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named controls and protected-founder error states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `adminUsers.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/users/:id/support

- **Screens:** [`admin-user-support-1280.png`](./captures-20261218/admin-user-support-1280.png) · [`admin-user-support-390.png`](./captures-20261218/admin-user-support-390.png).
- **Gauge: 8/8** — intent: "Fix one person's problem." explains that it is read-only, shows the seeded account identity and "What went wrong" ("Nothing is failing for this person.") with one "Your next step" block and one black commit "Open their activity log" (A1); win: an administrator sees whether anything is failing and the path to the existing fix without impersonating or editing the person (A1); trust: "Read-only: nothing here signs in as them or edits their data." and "Nothing is failing for this person right now." are on screen (A1); return: loading, failure and link states are pinned by `adminSupport.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named links and failure fix text pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths.
- **True today:** pass — `adminSupport.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/schema

- **Screens:** [`admin-schema-1280.png`](./captures-20261218/admin-schema-1280.png) · [`admin-schema-390.png`](./captures-20261218/admin-schema-390.png).
- **Gauge: 7/8** — intent: "Reconcile the database schema." explains the fixed allowlisted statements and opens with one "Your next step" block with one black commit "Run reconcile" (A1); **win 1: the reconciled snapshot and "Every expected column and table exists." appear, but the per-statement list renders all 1,874 check keys in a 156,401 px tall document at 390 (156,213 px at 1280) and the grid track expands to 732 px, causing 359 px of horizontal overflow at 390 (scrollWidth 749); an administrator cannot scan the results on a phone or reasonably scroll a 156k px page** (A1, L1); trust: "No free-form SQL can be submitted here." and "re-running changes nothing that already exists" are true to the allowlisted POST and tests (A1, T1); return: the snapshot, run result and error states are pinned by `schema.goal.test.tsx` (T1).
- **Agent: act 1/2 (read n/a, private)** — A1 axe 0 and primary-name 0 fails, but the page overflows horizontally by **359 px** at 390 and has a 156,401 px results list; the 1,874-item list is not usable at a phone width. Open row `ADMIN-schema-results-overflow`.
- **Journeys 1280/390:** fail at 390 — A1 signed-in capture is 200 but `scrollWidth 749` against 390 (359 px overflow) and the document is 156,401 px tall; the 1280 capture is also 156,213 px tall.
- **True today:** fail — `ADMIN-schema-results-overflow` open.
- **Gap row:** `ADMIN-schema-results-overflow` · `QA-admin-demo-access`.

### /admin/smoke

- **Screens:** [`admin-smoke-1280.png`](./captures-20261218/admin-smoke-1280.png) · [`admin-smoke-390.png`](./captures-20261218/admin-smoke-390.png).
- **Gauge: 8/8** — intent: "Open the synthetic smoke fixture." labels the isolated synthetic state ("No live users, messages, payments or files.") and gives one "Your next step" block ("Pick the plane to enter, and the fixture seeds its synthetic state for that role.") with one black commit (A1); win: the four role choices are named and the fixture boundary is explicit on first paint (A1); trust: the page says "Isolated synthetic state. No live users, messages, payments or files." and A1 did not enter a plane or seed live state (A1); return: role entry, refusal and security boundary states are pinned by `smoke.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named role buttons and sign-in/denied states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths (read-only; no fixture mutating entry sent).
- **True today:** pass — `smoke.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/money-check

- **Screens:** [`admin-money-check-1280.png`](./captures-20261218/admin-money-check-1280.png) · [`admin-money-check-390.png`](./captures-20261218/admin-money-check-390.png).
- **Gauge: 8/8** — intent: goal `admin-money` "Keep the money truthful." explains the read-only integrity check, owner-alert delivery state and abandoned-checkout preview, with one "Your next step" block ("This check reads wallet, payment, parked-payment and refund records. If it finds an issue, it sends the usual owner alert. It can run once every 5 minutes.") and one black commit (A1); win: the owner-alert state ("Not recorded" / 0 failed sends in 7 days) is readable and the check is one action (A1); trust: "read-only integrity check" is stated and A1 did not trigger a check or test alert; the check's read-only contract and denial states are pinned by `adminMoneyCheck.goal.test.tsx` (T1); return: delivery, cooldown and failure states are pinned by tests (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390; named controls and loading/error states pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths (read-only; no check run).
- **True today:** pass — `adminMoneyCheck.goal.test.tsx` (T1).
- **Gap row:** `QA-admin-demo-access`.

### /admin/skippie

- **Screens:** [`admin-skippie-1280.png`](./captures-20261218/admin-skippie-1280.png) · [`admin-skippie-390.png`](./captures-20261218/admin-skippie-390.png).
- **Gauge: 5/8** — intent 1: the page has an `<h1>Skippy</h1>` and a clear description ("Skippy can look at the money check, parked payments, scheduled jobs, deploy health and Sentry. It cannot change anything by itself..."), but it is still the legacy `AdminNav` page with **no goal frame (`data-goal-page` absent), no "Your next step" block and no `[data-g-primary]` commit** (A1); win 1: the question input and Ask button are visible, but no assistant turn was exercised here (no AI provider call or spend in evidence); trust 2: the page states Skippy cannot change anything by itself and shows an approval card before a low-risk action; the approval decision is explicit and one-use/expiry copy is present (A1); return 1: the page says every question, card and result is logged in Activity, but the page itself starts empty and does not restore a thread (A1).
- **Agent: act 1/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails and skip link focused at 1280 and 390, but the document title is the landing default `"Get referred by a verified employee — skipwait.me"` instead of its own admin tab name (WCAG 2.4.2), and the surface is the legacy `AdminNav` layout with no goal page frame. Open row `ADMIN-skippie-goal`.
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths (question form visible; no assistant call executed).
- **True today:** fail — `ADMIN-skippie-goal` open (D-120/D-150 goal surface and page-title contract).
- **Gap row:** `ADMIN-skippie-goal` · `QA-admin-demo-access`.

### /admin/feedback

- **Screens:** [`admin-feedback-1280.png`](./captures-20261218/admin-feedback-1280.png) · [`admin-feedback-390.png`](./captures-20261218/admin-feedback-390.png).
- **Gauge: 8/8** — intent: "Turn feedback into fixes." explains the inbox and keeps type/status filters and empty state "No feedback in this filter yet. Try another type or status filter." clear (A1); win: the seeded local database has no feedback rows, so the capture shows the honest empty state; when a row is selected, the page renders one "Your next step" block (`Update FB-…: choose its status, add an optional note, then save.`) with one black Save commit, pinned by `adminFeedback.goal.test.tsx` (A1, T1); trust: "Feedback stays private to administrators." is stated and no triage mutation ran in A1; return: filters, triage, screenshot, error and retry states are pinned by `adminFeedback.goal.test.tsx` (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe 0, overflow 0, primary-name 0 fails at 1280 and 390, skip link focused; document title is "Feedback · skipwait.me"; selected-item status/note/save controls are named and pinned (T1).
- **Journeys 1280/390:** pass — A1 signed-in capture 200 at both widths (empty state; selected-item flow pinned by tests).
- **True today:** pass — `adminFeedback.goal.test.tsx` (T1); `GIVE_FEEDBACK_ENABLED = true` on main (the scorecard's `off` cell was stale).
- **Gap row:** `QA-admin-demo-access`.

### Extra captured route: /admin/open-referrals

Not one of the 19 platform-scorecard admin rows, but live and reachable from the admin frame; captured with the same run. [`admin-open-referrals-1280.png`](./captures-20261218/admin-open-referrals-1280.png) · [`admin-open-referrals-390.png`](./captures-20261218/admin-open-referrals-390.png). It answers 200 at both widths with goal page `admin`, title "Open to referrals · skipwait.me", h1 "Judge Open to referrals from honest numbers.", one "Your next step" block ("Choose a 14-day UTC period and 1 to 5 directory companies, then load metrics."), one primary, axe 0, overflow 0, skip link focused, and primary-name 0 fails (A1); its panel states are pinned by `openReferralsPanel.goal.test.tsx` (T1). No defect found.

## 3. Defects found and registered (D-200)

| Defect | Evidence | Row registered |
| --- | --- | --- |
| **Admin ops table scroll region is not keyboard focusable.** At 390, `/admin/flow-health`'s "Verified coverage by company" table sits in a 324 px `.overflow-x-auto` wrapper (`data-testid="ops-table-scroll"`, `client/src/pages/goal/admin-ops/goalOpsParts.tsx:61-64`) around a 520 px table; the wrapper has `tabIndex -1`, no role and no accessible name, and the table has no focusable child. Axe WCAG 2.2 AA reports serious `scrollable-region-focusable`; at 1280 the table fits and axe is clean. | A1 (`admin-flow-health@390` result: `scrollable-region-focusable`); layout probe shows `sw 520` / `cw 324`, `tabIndex -1`, `role null`, `ariaLabel null`; `goalOpsParts.tsx:61-64`; `GoalAdminFlowHealth.tsx:114,132` and `GoalFlowBaselinePanel.tsx:33,56,83` use `OpsTable`; `ActivityTable.tsx:40` and `PersonRequestHistory.tsx:23` also have `.overflow-x-auto` wrappers | New **`A11Y-admin-ops-scroll-region`** (Tier 3, todo; packet `docs/plans/QUALITY-ten.md`) — make every OpsTable scroll wrapper keyboard-reachable and named (`tabIndex={0}`, `role="region"`, accessible label tied to the table), and audit the other admin table scroll wrappers; red-first component test, axe 0 at 1280 and 390, captures |
| **`/admin/schema` results list overflows at 390 and renders 1,874 checks in a 156k-px page.** The live schema snapshot (`reconciled: true`) contains 1,874 per-statement check results; `GoalAdminSchema.tsx` renders every one in a `ul.mt-4.grid.gap-2` list. The grid's min-content track expands to ~732 px (each `li` 716 px inside a 324 px panel) because the long check keys and `break-words` text do not constrain the auto grid track, producing `scrollWidth 749` against a 390 px viewport (359 px sideways scroll) and a 156,401 px tall document (1280: 156,213 px). `break-words`/`font-g-mono` alone did not prevent the overflow. | A1 (`admin-schema@390`: overflow 359 px, `bodyH 156401`; `admin-schema@1280` height 156,213 px); L1 (`GET /api/admin/schema/reconcile` returns 1,874 results); DOM probe: `li` 716 px, `p` 690 px, `ul` 324 px; `GoalAdminSchema.tsx:84-95` (and `server/schemaReconcile.ts:2353` fills one result per check) | New **`ADMIN-schema-results-overflow`** (Tier 3, todo; packet `docs/plans/QUALITY-ten.md`) — constrain the result list (`min-w-0`, break-all/anywhere where needed) and make the 1,874-check list usable (show failures and summary first, collapse/paginate passed checks while keeping every result reachable); no SQL/route/allowlist change; red-first component test, 0 overflow at 390, axe 0, captures at 1280 and 390 |
| **`/admin/bonuses` has no "Your next step" block or black commit.** The page exports a goal line, uses `AdminGoalFrame`/`AdminGoalHeading`, and renders 42 companies with Edit controls and Open reports, but `primaryCount` is 0 and `nextStepCount` is 0 at 1280 and 390; D-150 requires one "Your next step" block with exactly one black commit. An administrator must scan the list to find where to begin. | A1 (`admin-bonuses@1280` and `@390`: `primaryCount 0`, `nextStepCount 0`); `client/src/pages/goal/admin/GoalAdminBonuses.tsx` has no `GoalNextStep` or `[data-g-primary]`; goal page has axe 0, overflow 0, 8 passing page tests (T1) | New **`ADMIN-bonuses-next-step`** (Tier 3, todo; packet `docs/plans/QUALITY-ten.md`) — add one "Your next step" block with one black commit opening the first concrete action (e.g. edit the first listed company or focus its Edit form) while preserving the bonus source/withdraw/report behavior and no-payout copy; red-first goal test and goal-page contract, captures at 1280 and 390 |
| **`/admin/skippie` is still the legacy AdminNav page with the landing page title.** `/admin/skippie` renders `client/src/pages/AdminSkippie.tsx` (`AdminNav`, `<main className=...>` rounded/tailwind kit styling), with no `data-goal-page`, no `AdminGoalFrame`, no page title (document title stays `"Get referred by a verified employee — skipwait.me"`, WCAG 2.4.2), 0 `primaryCount`, 0 `nextStepCount`. Axe is 0, overflow 0, controls are named and the AI/approval description is truthful; no assistant call was made in the capture. | A1 (`admin-skippie@1280` and `@390`: `goalPage null`, title landing default, `primaryCount 0`, `nextStepCount 0`; full-page screenshot shows `AdminNav` chips); `client/src/pages/AdminSkippie.tsx`; `client/src/App.tsx:353` mounts it directly; `docs/plans/GOAL_UI_COVERAGE.md:162` still says "to be added by its lane packet"; `client/src/pages/goal/pageTitle.ts` has no `adminSkippie` key | New **`ADMIN-skippie-goal`** (Tier 3, todo; packet `docs/plans/QUALITY-ten.md`) — move `/admin/skippie` onto `AdminGoalFrame`/`AdminGoalHeading` with its own page title (`adminSkippie`), one "Your next step" block and one black commit to focus/start the question, preserving `/api/admin/skippie/ask`, approval-card decision calls, no-self-change wording and all states; red-first goal test, axe 0, captures at 1280 and 390; update `GOAL_UI_COVERAGE.md` |

No other real defect was found on the 19 routes: all 40 signed-in captures answered 200 with one `h1`, one `main`, primary accessible-name check 0 fails, skip link focused and 0 page errors; axe WCAG 2.2 AA was clean on 18 of 20 routes at both widths (only `/admin/flow-health` 390 serious scroll-region), and horizontal overflow was 0 on 19 of 20 routes at both widths (only `/admin/schema` 390). The `/admin/catalog-sync` 502 and `/admin/flow-health` unmatched-domains 404 are expected local switch-off/provider-placeholder responses, not defects; the local CSP console baseline is present on every route and is not admin-specific. Production admin Live QA and the provider-backed catalog dry run remain under `QA-admin-demo-access` (owner).

## 4. What changed

- This proof and its raw redacted evidence in this folder (`capture.mjs`, `captures-20261218/results.json`, 40 captures, `captures-20261218/focused-tests.txt`).
- The 19 admin scorecard rows (plus the `/admin/feedback` row, now live) and summary/status text in `docs/plans/QUALITY-ten.md`.
- Four new rows in `docs/plans/assignments.json` (`A11Y-admin-ops-scroll-region`, `ADMIN-schema-results-overflow`, `ADMIN-bonuses-next-step`, `ADMIN-skippie-goal`) and their packet sections in `docs/plans/QUALITY-ten.md`.
- No product code, switch, price, login, money, legal, identity or authority change. No admin mutation was sent; local database `skipwait_adminqa` used synthetic seed data only; production Live QA remains under `QA-admin-demo-access` (owner).

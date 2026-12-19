# SAFETY-sandbox-admin-exclusion: sandbox reports and suggestions stay out of admin totals and demand numbers (D-535, D-393)

> Registered by `QA-final-safety` under D-535 (D-481 §2.2, D-200). Tier 1, `todo`, dependsOn `[]`.
> Owns: `server/db.ts`, `server/safetyRoutes.ts`, `server/safetyRoutes.test.ts`, `server/db.sandboxExclusion.test.ts`,
> `client/src/components/admin/adminApi.ts`, `client/src/pages/goal/admin/GoalAdminOverview.tsx`,
> `client/src/pages/goal/admin/GoalAdminReview.tsx`, `client/src/pages/goal/admin/admin.goal.test.tsx`, this packet.
> No switch, migration, price, legal, login, identity or owner decision.

## 1. Defect and evidence (checked main `9be1983c4`, Dec 16 2026)

D-393 (a) says a sandbox request is invisible to every real figure, "admin funnel's real totals" included
(`server/db.ts` `getReferralFlowHealth`, secret-line 3870). D-481 §2.2 adds: "Sandbox reports and suggestions must
not count in admin totals or demand numbers (D-393). Exclude them where they do, with a test."

The QA safety mode files two sandbox rows that must stay visible to the administrator so they can be dismissed or
rejected, yet must not move real totals:

1. **Company suggestion demand votes count the demo seeker.**
   `server/db.ts` `listCompanySuggestionsAdmin` reads every `companySuggestions` row and calls
   `countCompanyDemand(rows)`, which counts every distinct `(companyName lower, submitterUserId)` pair. The fixed
   demo seeker (`seeker@reviewer.skipwait.me`, `isSandboxSeeker` in `shared/sandboxRequests.ts`) is counted like a
   real seeker: its QA suggestion shows `votes: 1` and adds one to a real company's demand when it shares the name.
   Public request demand already excludes sandbox requests (`server/companyDemand.ts` `liveRequestsAt` uses
   `sandboxSeekerUserId`), so suggestion demand is the inconsistent figure.

2. **Admin overview totals include sandbox reports and suggestions.**
   `client/src/pages/goal/admin/GoalAdminOverview.tsx` computes `openReports`, `urgent`, `openSuggestions` and
   `oldestOpenCase` from the full `GET /api/admin/safety-reports` and `GET /api/admin/company-suggestions` arrays.
   `listSafetyReportsAdmin` / `listCompanySuggestionsAdmin` return sandbox rows with no sandbox marker, so the demo
   QA report and suggestion raise the "Safety reports" and "Company suggestions" waiting counts, can be listed as the
   oldest open case, and count as urgent if the QA report is urgent. Sandbox rows cannot simply be filtered out of
   the lists: the QA safety mode needs the administrator to find and dismiss/reject them (§2.2).

## 2. Failing-test-first contract

Write these tests red first, then fix inside the owns above.

1. **Demand votes exclude the demo seeker** (`server/db.sandboxExclusion.test.ts`, real in-memory or route fixture):
   a sandbox seeker suggestion and one real seeker suggestion for the same company name → admin row `votes === 1`,
   never 2; a sandbox-only QA company → `votes === 0`. `countCompanyDemand` stays a pure row counter, or gains an
   optional sandbox predicate; choose one and pin it. A real seeker's second vote rule is unchanged.
2. **Admin rows carry a server-derived sandbox marker** (`server/safetyRoutes.test.ts` or the same new db test):
   `listSafetyReportsAdmin` and `listCompanySuggestionsAdmin` include the fixed demo seeker/report/comment rows
   with `sandbox: true` (derived from `isSandboxAccount` / `isSandboxSeeker`, never from client input or mutable
   names), and real rows with `sandbox: false`. Admin decision routes still accept and decide a sandbox row
   (dismiss/reject works, with the existing notification/audit semantics).
3. **Admin overview totals exclude sandbox rows while the review queue keeps them**
   (`client/src/pages/goal/admin/admin.goal.test.tsx`): with one sandbox and one real open report/suggestion, the
   waiting counts, urgent count and oldest open case use only the real row; the `sandbox: true` rows remain in
   `/admin-review` with a plain "QA / sandbox" marker so the administrator can dismiss or reject them.
   `adminApi.ts` schemas parse the marker; `GoalAdminReview.tsx` renders the marker without exposing any email.
4. **Public demand stays clean**: a regression asserts `loadCompanyDemand` / `loadUnlistedDemand` keep excluding
   sandbox requests (existing behaviour), and no suggestion-vote count feeds public demand.

## 3. Unchanged

No switch, migration, schema, provider, price, money, legal, login, identity, owner or founder rule. The demo
accounts remain fixed D-393 identities; the QA safety mode stays manual-dispatch only. `QA-final-safety` checks the
live `votes === 0` expectation once an administrator demo is available and fails with
`sandbox_suggestion_counted_in_demand` until this row lands.

## Status

- SAFETY-sandbox-admin-exclusion: done — d2d17da66 — DeepSeek V4.1 Flash · 5849 — 2026-12-17 — branch agent/queue/safety-sandbox-admin-exclusion — admin safety reports and company suggestions carry a server-derived sandbox marker (fixed demo accounts from stored emails, emails never returned); suggestion demand votes exclude sandbox submitters while countCompanyDemand stays pure; GoalAdminOverview excludes sandbox rows from waiting/urgent/oldest totals and GoalAdminReview keeps them with a plain "QA / sandbox" marker and decides them; focused tests 47/47, pnpm check/build/token/migration/deploy checks clean; full local vitest 21568 pass with 5 macOS-path/rate-limit-load failures (rate-limit files pass isolated); exact-head CI, MySQL contention and live admin journey unverified.

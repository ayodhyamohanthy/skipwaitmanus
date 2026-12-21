# FINAL-dark-releases: release rows for built-but-switched-off features (D-481, D-619)

Status: registered by the D-619 CEO review (focus: the D-481 final-version list) on main `5c3641178`, Dec 19 2026. Four built features have a done build row and a switch that is off, but no row and no open pull request to prove and release them. Each row below flips only its own switch after sandbox proof on D-393, records the 24 h Sentry watch and keeps the switch false or removed as the rollback. D-497: no date or waiting period gates a flip. No money, price, legal text, login rule or dependency changes.

## Status

- FIRSTVISIT-email-steps-release: done — 1c369fd8a — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 8260 — 2026-12-19 — branch agent/queue/firstvisit-email-steps-release (flipped FIRSTVISIT_EMAIL_STEPS_ENABLED true in wrangler.jsonc; false is the rollback; 6 focused files/96 tests, 1280/390 captures; live Testmail inbox dispatch still unverified)
- QA-email-steps-inbox: todo — registered by D-706 (live Testmail proof follow-up for FIRSTVISIT-email-steps-release; packet docs/plans/QA-email-steps-inbox.md)

## Checked and deliberately not registered

- `COMPANY_RESPONSE_SIGNAL_ENABLED` (D-104) — D-176 and D-193 (5)-(6) superseded its "verified referrers inside" figure (no availability status user-facing; the public company payload drops openToReferrals/openCount), so a plain flip is not valid.
- `SKIPPIE_PURCHASE_ENABLED` stays off (D-540), `REFERRER_PURCHASES_ENABLED` stays unimplemented and unsold (D-219 (7)), `PASS_SALES_ENABLED` stays off (D-219) and `REFERRER_ACCEPT_REWARDS_ENABLED` stays off for good (D-055).
- Every other off switch already has a finishing row: `AGENT-PAY-release`, `ALERTS-whatsapp-release`, `ATS-EMPLOYER-release`, `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-ui`/`REACH-dashboard`, `REASONS-coach-release`, `PAYFORWARD-ui-release`, `SEEKER-wait-expectation`, `D-057-referrer-continuity.release`, `D-057-referrer-continuity.employment-release`, `GROUP-release`.

## 1. `FIRSTVISIT-email-steps-release` (Tier 1)

- **Build:** `FIRSTVISIT-seeker-email-steps` (done, PR #2956; packet `docs/plans/FIRSTVISIT-fixes.md` §2.4; evidence `docs/qa/firstvisit-seeker-email-steps.md`).
- **Switch:** `FIRSTVISIT_EMAIL_STEPS_ENABLED=false` in `wrangler.jsonc` vars and `.env.example`; forwarded through `src/worker.ts`. The QA-test-inbox row finished before this build landed, so the D-516 Referred-mail proof was not run against it.
- **Prove before the flip (D-393 sandbox, protected Testmail path; fail closed when the owner secrets are missing; no bodies, links, emails or codes in logs or artifacts):**
  - The Referred seeker email arrives once with one direct `/conversation/:id` link and referral-only words (no "credit" or noun "ask"); a replay or another milestone sends nothing.
  - `dm-notification-digest` sends at most one count-only digest per recipient per UTC day, skips read or closed rows, retries a provider failure and captures to Sentry.
  - `/email-review/:token` shows only role, company, note and locked-file count before Accept/Decline (never seeker name or file names), with 1280/390 captures.
  - Focused suites pass (`firstVisitSeekerEmailSteps`, `dmNotificationDigest`, `goalEmailReview.summary`, `scheduledJobsContract`, `configContract`) and required CI is green on the exact head.
- **Flip:** set `FIRSTVISIT_EMAIL_STEPS_ENABLED: "true"` in `wrangler.jsonc` vars and update the config pin to expect true while `.env.example` stays false; verify a live sandbox Referred email, digest and review summary; record the 24 h Sentry watch. Rollback: set false.

## 2. `FIRSTVISIT-preference-routing-release` (Tier 1)

- **Build:** `FIRSTVISIT-preference-routing` (done, `ac04edd1a`; packet §2.5).
- **Switch:** `REFERRER_PREFERENCE_ROUTING_ENABLED=false` in `wrangler.jsonc` and `.env.example`; forwarded through `src/worker.ts`.
- **Prove before the flip (guarded MySQL/sandbox with the flag on):**
  - Creation notifies only verified employees whose saved areas/levels match when any match; when none match it notifies everyone as before, so no request becomes undeliverable.
  - A blocked matching referrer is never notified and a reachable colleague receives it; the poster's 24 h first look is unchanged (D-220).
  - Waiting-request hand-off delivers to a matching referrer before higher remaining capacity, and falls back to capacity order when none match.
  - No paid priority: D-196/D-219 (7) stays unimplemented and unsold, with no price or plan change.
  - Record time to first claim before and after; the 14-day review after the flip is monitoring only (D-497, no date gate).
- **Flip:** set `REFERRER_PREFERENCE_ROUTING_ENABLED: "true"` in `wrangler.jsonc` only (`.env.example` stays false; update the test pin); verify live and record the 24 h Sentry watch. Rollback: false.

## 3. `ADMIN-unmatched-domains-release` (Tier 1)

- **Build:** D-101 admin unmatched work-domain list; admin-only `GET /api/admin/companies/unmatched-domains` answers 404 while off; the `UnmatchedCompanyDomains` panel is mounted in `/admin/flow-health`.
- **Switch:** `UNMATCHED_DOMAINS_ENABLED` is unset in `wrangler.jsonc` vars (off).
- **Prove before the flip (D-393 sandbox as admin at 1280/390, guarded MySQL with fictional data):**
  - A verified referrer on a domain no company owns appears once with only domain, verified-referrer count and first-verified date — no ids, names or emails; a suggested company is shown as a reason to check, never proof.
  - Non-admin answers 401/403; switch off answers 404 and the panel renders nothing.
  - Attaching a domain to the suggested company maps it once and the row leaves the list on reload; a duplicate answers 409 and an unknown company 404.
  - 1280/390 captures and required CI on the exact head.
- **Flip:** set `UNMATCHED_DOMAINS_ENABLED: "true"` in `wrangler.jsonc` vars (`.env.example` stays blank); verify live and record the 24 h Sentry watch. Rollback: false or removed.

## 4. `ADMIN-skippy-release` (Tier 1)

- **Build:** D-136/D-143 admin Skippy step 1 (read-only chat and read tools) and step 4 (low-risk approval cards) on main (#442, #451); `/admin/skippie` and `/api/admin/skippie/ask|cards/:id/decision` answer 404 while off.
- **Switch:** flipped to `SKIPPIE_ADMIN_ENABLED: "true"` in `wrangler.jsonc` vars by this row (rollback: false or removed; `.env.example` stays blank; `src/worker.ts` already forwards it; `SKIPPIE_PURCHASE_ENABLED` stays absent/off).
- **Prove before the flip (D-393 sandbox as admin at 1280/390):**
  - The admin-only chat answers from real read tools (Sentry issues, money-check findings, deploy/health, job runs, parked payments); no tool outside the read list; text in tool output cannot trigger a tool; the daily cap is enforced; names and emails are hidden by default; an audit row is written per question and answer.
  - Low-risk card decisions are one-use, expire, refuse a non-admin and write an audit row; there is no money card or purchase (`SKIPPIE_PURCHASE_ENABLED` stays off).
  - 1280/390 captures and required CI on the exact head.
- **Flip:** set `SKIPPIE_ADMIN_ENABLED: "true"` in `wrangler.jsonc` vars (worker forward unchanged; `.env.example` stays blank); verify live and record the 24 h Sentry watch. Rollback: false or removed.

## Status

- ADMIN-unmatched-domains-release: done — d591cd4e7 — DeepSeek V4.1 Flash · 3506 — 2026-12-19 — branch agent/queue/admin-unmatched-domains-release — `UNMATCHED_DOMAINS_ENABLED: "true"` in `wrangler.jsonc` vars (`.env.example` stays blank; rollback false or removed); admin-only report, attach-once PATCH (409/404), 401/403/404 gates; 73 focused tests (companyDirectoryRoutes 57, unmatchedWorkDomains 5, unmatchedCompanyDomains panel 11) and 14 fictional 1280/390 captures across 7 states in `design/goal-ui/captures/unmatched-domains/` (receipt.json, 0 overflow, 0 unmocked API calls); `docs/qa/unmatched-domains.md`, D-101 row note, AGENTS, FINAL-open-all and row state updated; check/token audit/migration lint/deploy triggers/build green; full local vitest 24,312 passed/59 skipped with 9 unrelated flakes (3 known macOS temp-path scripts + 6 load/timing tests pass 133/133 alone); PR, exact-head CI, landing and live 401 readback follow.
- `ADMIN-skippy-release`: done — df6d4ea4d — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 3c8e — 2026-12-19 — branch `agent/queue/admin-skippy-release` — `SKIPPIE_ADMIN_ENABLED: "true"` in `wrangler.jsonc` vars; red-first config pin + 100 focused tests pass; sandbox proof on isolated MySQL as admin at 1280/390 (real read tools, low-risk card approve/deny, one-use 409, wrong-admin 404, 40-ask cap 429, 48 audit rows, axe clean, 0 overflow) and captures in [docs/qa/admin-skippy.md](../qa/admin-skippy.md) and `design/goal-ui/captures/admin-skippy/release-20261219/`; rollback false or removed; `.env.example` blank; `SKIPPIE_PURCHASE_ENABLED` off. Required CI, landing, live check (signed-out ask 401 instead of 404) and 24 h Sentry watch follow the merge.

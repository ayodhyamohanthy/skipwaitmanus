# QA-admin-demand-readback: add the admin wish-demand ranking readback as a leg of the manual-dispatch `admin-jobs-readback` Live QA mode

| Field | Value |
|---|---|
| Task / tier | `QA-admin-demand-readback` / Tier 2 |
| Lane / branch | `qa-admin-demand-readback` / `agent/queue/qa-admin-demand-readback` |
| Packet | `docs/plans/QA-admin-demand-readback.md` |
| Checked | main `6d1b18c84c0a05b6c326fdf136bcae09c89056fc`, D-50000000000 (CEO review, 31 Dec 2026) |
| Depends on | none |

## Why

`ADMIN-demand-ranking-joined` (row `36000000`, D-36000000) is built (PR #7358, merge `699d81f35d`) and verified (PR #7431, merge `74d7fe25ba`). Its one remaining acceptance leg is a signed-in admin readback of `GET /api/admin/company-referral-demand` and the `/admin/flow-health` demand panel with a verified employee joined at a wished company. The row carried `needsAccess: "admin-session"` because "no live QA mode reads this route" — the same premise D-1200000000 released on four other admin rows: the fixed production QA admin demo `admin@reviewer.skipwait.me` signs in with `role: "admin"` (`REVIEWER_ALLOW_ADMIN: "true"` at `wrangler.jsonc:149`; `server/_core/reviewerLogin.ts:85`), and the route gates on exactly that role (`server/companyReferralDemandRoutes.ts:382` answers `403 {"error":"Not allowed."}` when `identity.account.role !== "admin"`).

The `admin-jobs-readback` mode that landed this morning (PR #7448, `.github/workflows/live-qa.yml:953`) already signs in as the QA admin demo with the masked repository secret `REVIEWER_ADMIN_PASSWORD` and proves the four other admin legs; `scripts/liveQaAdminJobs.mjs` has no `company-referral-demand` leg (grep: no match).

## What to build (`owns`)

- **`.github/workflows/live-qa.yml`**: keep the existing manual-dispatch-only `admin-jobs-readback` job as it is (never on push, pull_request, schedule or workflow_run; masks `REVIEWER_ADMIN_PASSWORD`; runs `node scripts/live-qa-admin-jobs.mjs`; uploads the redacted summary and captures). Update the mode description line only if the leg list is restated there.
- **`scripts/liveQaAdminJobs.mjs`** and **`scripts/live-qa-admin-jobs.mjs`**: add one leg after the existing four, in the same signed-in QA admin demo run:
  1. **Demand ranking API:** `GET /api/admin/company-referral-demand` answers `200` and parses by the existing strict `adminCompanyReferralDemandResponseSchema` (`shared/companyReferralDemand.ts`); record the company count and the HTTP status. A `403` means the admin role was not reached — fail the leg with that status. Record `Cache-Control: private, no-store` as the route sets it.
  2. **Demand panel:** the `/admin/flow-health` panel titled "Companies people asked to be referred at — no verified employee yet" (`COMPANY_REFERRAL_DEMAND_TITLE`, `client/src/pages/goal/admin-ops/CompanyReferralDemandPanel.tsx:13`, mounted at `GoalAdminFlowHealth.tsx:218`) renders signed in at 1280x900, 390x844 and 320x640 with no error state, no horizontal scroll, honest loading/empty/error/retry states, and the same rows and counts the API answered. Captures are of the panel alone and redacted.
  3. **The exclusion rule (D-36000000):** every company the ranking lists has no joined verified employee, and a wished company whose verified employee has since joined is absent from the ranking. Cross-check presence with the public company read for each listed slug. When production holds no wished company with a joined verified employee, record that leg as unproven in the summary (with the reason) and keep the other two; never fail the run for missing production data.
- **`scripts/liveQaAdminJobs.test.ts`** (red first): the pure contracts — the new leg's expected status/shape, the `403` role-gate failure, the panel-title pin, the exclusion check (listed company with a joined employee fails; a joined wished company absent passes; no-data is unproven not failed), the summary shape, redaction never printing the email or password, and the manual-only workflow pin.
- **`scripts/ciMarkerSkip.test.ts`**: unchanged unless the job inventory text changes; keep it green.
- **This packet** and **`docs/plans/rows/<number>-QA-admin-demand-readback.json`**.

No other files are owned. No change to `server/companyReferralDemandRoutes.ts`, `CompanyReferralDemandPanel.tsx`, the demand routes, the four existing `admin-jobs-readback` legs, schema, migration, switch, environment key, dependency, price, money, login method, identity, privacy, legal text or ranking order.

## Never

- Never run on push, pull_request, schedule or workflow_run; never use the founder account; never fail open without `REVIEWER_ADMIN_PASSWORD`.
- Never print, capture or store the admin email or password in an artifact; redact before writing.
- Never create, delete or edit a company, wish or referral row for this leg: it is a readback only.

## Acceptance

Red-first tests pass, the workflow pins hold, and a dispatched `mode=admin-jobs-readback` run on live passes with a redacted summary recording the demand-ranking leg: the API status and company count, the panel states at 1280/390/320, and the exclusion check result (or its unproven reason).

## Status

- Registered by CEO review D-50000000000 (31 Dec 2026, main `6d1b18c84c`): new Tier 2 row; releases `ADMIN-demand-ranking-joined` from `needsAccess: "admin-session"` to `todo` depending on this row.
- QA-admin-demand-readback: in progress — DeepSeek V4.1 Flash 1214 · 18f3 — 2026-12-31 — branch agent/queue/qa-admin-demand-readback
- Evidence — QA-admin-demand-readback — DeepSeek V4.1 Flash 1214 · 18f3 — 2026-12-31
  Branch agent/queue/qa-admin-demand-readback @ 33c8a8d196 (merged with origin/main 1076a7dec1)
  Red first: scripts/liveQaAdminJobs.test.ts 11 failed before the leg; 36 tests pass after
  Added: demandRanking leg (GET /api/admin/company-referral-demand strict schema + private, no-store; 403 role-gate failure; D-36000000 exclusion cross-checked with the public company read for every listed slug and wished slug from the admin activity read; unproven when no joined wished company exists), /admin/flow-health demand panel at 1280/390/320 in ready/empty/error/retry states with panel-only redacted captures, summary completeness/markdown, workflow mode description
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest focused 88 pass (liveQaAdminJobs 36, ciMarkerSkip 52) · build 0
  Live: not dispatched yet; mode=admin-jobs-readback runs on main after landing; row left todo for verification re-sync
  Left out / follow-ups: live dispatch; ADMIN-demand-ranking-joined closes against that run

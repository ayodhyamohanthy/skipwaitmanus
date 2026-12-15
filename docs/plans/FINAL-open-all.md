# FINAL-open-all: open every unbuilt or switched-off feature, in priority order (Dec 9 2026)

Status: packet registered by a Claude session under D-481 (owner, Dec 9 2026: "we are going all in for a final version app so open anything which is not built yet. including Skippy and agent access (both switched off), employer tools, publishing an opening, suggesting a company, reporting a user, data export, account deletion and passkeys.. let agents build priority wise"). Rows live in `docs/plans/assignments.json`. Each row lands alone on green required CI (D-370). Every switch flip still proves itself on the D-393 sandbox first. Real payments, spend, prices, legal text and the founder-locked sign-in rule stay with the owner (D-434).

## Status

QA-device-cloud: GPT-6.3 Astra · a1f2 (2026-12-13), takeover after `fe20e45a5` on `agent/queue/qa-device-cloud` — manual Android/iOS runner, 90 device tests and 435 QA regressions passed locally against `9f75d22a8`. Local config scan timed out at 20 s. Required CI and real-device proof pending. No provider run or spend.

QA-test-inbox: done — b28c48216 — Hy4 flash Free · f740 — 2026-12-15 — branch agent/queue/qa-test-inbox. Evidence — §4.2: red-first import failure before the module; 24/24 inbox contract tests pass, 126/126 across five workflow suites; pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, pnpm build 0; full vitest 18469 pass with 5–7 unrelated macOS /private/var path and parallel-load flakes (no failure in owned files). No TESTMAIL secrets locally: the live inbox run is unverified; the owner adds TESTMAIL_API_KEY/TESTMAIL_NAMESPACE and dispatches mode=inbox. No spend, no body or link in logs.

## 0. Inventory (main `08083a700`, Dec 9 2026)

| Feature | Code state | Switch | Row that finishes it |
|---|---|---|---|
| Skippy (seeker assistant) | built (SKIPPY-fix/3/6/7/stepup/redteam done) | `SKIPPIE_SEEKER_ENABLED` unset; `AI_MODEL` empty | `OPS-ai-durable-caps` → `OPS-ai-model-on` (owner: provider + Privacy line) → `D-048-R-skippy` → `SKIPPY-surface` |
| Agent access (seeker agents, MCP) | built (D-178 portal, D-048-p3-agents, AGENT-PUBLIC-mcp done) | `SKIPPIE_AGENT_ENABLED` unset | `AGENT-release`, then `AGENT-PAY-contracts` … `AGENT-PAY-release` |
| Employer tools (talent, intro, billing view, sponsorship) | built and live | on | `QA-final-employer` (never tested end to end) |
| Publishing an opening (`/post-opportunity`) | built and live (D-048-p3-post, R4) | on | `QA-final-employer` |
| Claim your company (D-107) | built | `COMPANY_CLAIM_ENABLED` / `VITE_COMPANY_CLAIM` false | `D-048-K-kit-company-claim-signin` → `COMPANY-claim-release` |
| Suggesting a company (`/api/company-suggestions`) | built and live | on | `QA-final-safety` |
| Reporting / blocking a user (`/api/safety-reports`, `/report`) | built and live | on | `QA-final-safety` |
| Data export (`data-export-sweep`) | built and live | on | `QA-final-privacy` |
| Account deletion | request path live; completion built | `ERASURE_COMPLETION_ENABLED` false | `QA-final-privacy`, `PRIVACY-erasure-recovery-contracts` → `-migration` → `PRIVACY-erasure-recovery` → `PRIVACY-erasure-release` |
| Passkeys | seeker released (DEVICE-SIGNIN-seeker-release); referrer helper only | `REFERRER_PASSKEY_SIGNIN_ENABLED` false | `DEVICE-SIGNIN-referrer-passkeys` → `-release` (proof includes the existing `live-qa.yml` `passkey` mode for both sides) |

## 1. Priority order (D-019 basics first)

1. Live but untested journeys: `QA-final-privacy`, `QA-final-safety`, `QA-final-employer`. A person can reach these today; a broken one is a P0 under D-019.
2. Account deletion completion: the erasure recovery chain and `PRIVACY-erasure-release` (a legal duty).
3. The owner's build order already in the queue (bonus, packet, warm paths), with `OPS-ai-durable-caps` and `D-048-R-skippy` moved beside `SKIPPY-surface`.
4. Switched-off releases: `D-048-K-kit-company-claim-signin`, `COMPANY-claim-release`, `DEVICE-SIGNIN-referrer-passkeys`, its release, `AGENT-release`, the `AGENT-PAY-*` chain.

## 2. New rows

### 2.1 `QA-final-privacy` (Tier 2)
Add a `privacy` mode to Live QA (`.github/workflows/live-qa.yml`, `scripts/live-qa-privacy.mjs`, pure helpers in `scripts/liveQaPrivacy.mjs` with tests). Do it as the seeker demo account on 1280 and 390:
- Request a data export, wait for the sweep, download it, and check it holds only that account's records.
- Submit an account-deletion request and see the plain "request received" state. As the administrator demo, find it in `/admin` and reject it so the demo account survives. Never complete erasure on a demo account.

Each defect found is fixed in this row when it falls inside `owns`. Otherwise register a row under D-200 with a failing test. Captures go in the pull request.

### 2.2 `QA-final-safety` (Tier 2)
Add a `safety` mode to Live QA:
- The seeker demo reports the referrer demo, with the reason text marked QA. The administrator sees the report and dismisses it.
- Block, then unblock, both ways. While blocked, no notice reaches the blocked side (P0-block-delivery).
- The seeker suggests a company. The administrator rejects the suggestion.

Sandbox reports and suggestions must not count in admin totals or demand numbers (D-393). Exclude them where they do, with a test.

### 2.3 `QA-final-employer` (Tier 2)
Add an `employer` mode to Live QA:
- The employer demo opens `/employer`, talent, billing (view only: no checkout, no payment, D-065), sponsorship, and an intro request up to consent.
- The referrer demo publishes an opening on `/post-opportunity`, sees it in My openings and on the company page, then closes it.

Every number on those screens must come from the API (D-086).

### 2.4 `COMPANY-claim-release` (Tier 1)
After `D-048-K-kit-company-claim-signin` lands:
- Set `COMPANY_CLAIM_ENABLED` to `"true"` in `wrangler.jsonc` vars and `VITE_COMPANY_CLAIM: "true"` in `.github/workflows/deploy-pages.yml`.
- First prove on the sandbox the whole D-107 flow: `/for-companies` → `/company/claim` → a same-account single-use mailbox link → the aggregate-only dashboard. Current-month figures stay hidden below 3, and no per-person data appears.
- Captures at 1280 and 390, and Sentry watched for 24 h. Turning the variables back to false is the rollback.

## 3. Owner items (asked once, never blocking the build rows)
- `OPS-ai-model-on`: the AI provider, its budget alert and the Privacy-page line naming it (spend and legal text, D-434). Skippy's release waits only on this.
- Real payments stay out of every QA row (D-065). Agent payment proof uses the Chargebee TEST site only.

## 4. Student and startup tools (D-482, Dec 9 2026)

### 4.1 `QA-device-cloud` (Tier 2)
**Before dispatch**, confirm in the selected provider that sensitive inputs and cookies are masked, recording and diagnostic logs are disabled, and the entitlement is free or hard-capped with no possible charge. The runner requests these privacy settings but does not verify provider artifacts. No spend, checkout or payment (D-065).

**Run manually** from Actions → Live QA (real devices) (`.github/workflows/live-qa-devices.yml`) on `main`. Choose `browserstack` (default) or `lambdatest` (explicit fallback), then `requests` (default), `native`, `passkeys` or `all`. Set `free_confirmed` only after the checks above. It defaults to false and blocks provider contact until confirmed. Node runs Android Chrome and iOS Safari sequentially.

Use repository secrets `REVIEWER_SEEKER_PASSWORD`, `REVIEWER_REFERRER_PASSWORD` and the selected pair (`BROWSERSTACK_USERNAME`/`BROWSERSTACK_ACCESS_KEY` or `LT_USERNAME`/`LT_ACCESS_KEY`). Missing or malformed secrets stop the run before provider contact. Report only key names. Never include credential values in GitHub output.

- `requests` uses the existing `/reviewer-sign-in` form for two fixed sandbox roles (D-393). The runner checks the seeker lands on `/plans` and the referrer on `/referrer-home` with sandbox access. The seeker fills the job URL and reasons in `/ask`. After validating the displayed free quote, the runner uploads a synthetic résumé and creates the request through the sandbox API under that quote. The seeker checks `/requests`. The referrer checks `/inbox` and the private preview, opens the acceptance decision and cancels it. The seeker withdraws the request and checks the ledger for exactly one matching refund. This does not prove public OTP sign-in, the mobile file picker, a Send tap or acceptance.
- `native` checks the company page share sheet and clipboard paste into `/ask` on both platforms, plus the installed SkipWait share target on Android. iOS uses paste. Sharing from another native app needs separate evidence if unsupported in the cloud. D-486 records the owner's home-screen check as met. No new owner phone gate applies.
- `passkeys` checks the signed-out seeker and referrer sign-in screens separately. The seeker may use “More ways to sign in”. The referrer control depends on the work-email passkey switch (D-495). Only an observed native prompt counts for that role and device. A control that is off yields no device evidence. Biometric completion remains unverified.

**Evidence and recovery.** Record the run, web and API revisions and redacted results by device, role and journey. Keep `live-qa.yml` Playwright emulation as the baseline. For an unsupported native context, close the session and leave that check unverified until repeated on a supported device. After a missing response or failed cleanup, inspect the uniquely marked `QA-device-…` sandbox request and its ledger before rerunning. Stop if the match is ambiguous. Never blindly replay creation or withdrawal.

### 4.2 `QA-test-inbox` (Tier 2)
Live QA reads real emails through the testmail.app API for a D-393 sandbox seeker whose address is on the testmail namespace. It proves:
- the sign-in code email;
- the data-export-ready email;
- the "Referred" email once `FIRSTVISIT-seeker-email-steps` lands.

Each email must arrive with the right link, at most once (D-060). Without `TESTMAIL_API_KEY`/`TESTMAIL_NAMESPACE` the run fails closed. Never print an email body or link into a public log.

### 4.3 `OPS-tick-heartbeat` (Tier 2)
- The scheduled tick sends a Sentry Crons check-in (in progress, then ok or error) with its schedule, so a tick that never fires alerts the founder and the administrator.
- Add one test proving a failed tick reports `error` and a run with nothing due still checks in.
- Without a Sentry DSN, the check-in is skipped and nothing else changes.
- Use monitor slug `scheduled-jobs-tick` in the `skipwait-backend` project. Upsert the monitor from code with crontab `0 * * * *`, timezone UTC, check-in margin 5 minutes, maximum runtime 15 minutes, and an issue after 1 failed or missed run (recovery after 1). The monitor is created by the first check-in, never by hand before this row lands: a hand-made monitor with no check-ins would raise a missed-run issue every hour. All 22 jobs run inside this one hourly tick, so one monitor covers them; per-job monitors are not needed while one tick runs them.
- Owner: turn on the cron and uptime alerts in the Sentry dashboard.

## 5. Switches with no release row (Dec 9 2026 recount)

A recount of every `*_ENABLED = false` constant on `main` found that each one has an open row that turns it on, except these:
- `OPEN_TO_REFERRALS_ENABLED` is turned on by `OPEN-release`, and `COMPANY_RESPONSE_TIME_ENABLED` by `SEEKER-wait-expectation`. Both are already queued.
- `REFERRER_ACCEPT_REWARDS_ENABLED` stays off for good: referrers are never paid (D-055).
- `PROVIDER_RECON_ENABLED` had no release row. It gets one below.

### 5.1 `PROVIDER-recon-release` (Tier 1, money check, read-only)
Turn on the daily Chargebee payment comparison built by `D-100.provider-recon` (PR #1171): `PROVIDER_RECON_ENABLED = true` in `server/dailyMoneyCheck.ts`.

**Before flipping, close the open H1 items in `docs/plans/D-100-security-audit.md`:**
- Prove the check reads the same Chargebee site the banded checkout charges, the live site in production and the TEST site in the sandbox. A mismatch is a finding, never silence.
- Cover banded plan and extra-referral invoices, not only legacy packs.
- Report unknown invoice kinds as a count, never skip them silently.

**Prove it read-only:**
- Run the check against the Chargebee TEST site from a sandbox run with test-mode payments only, never real money (D-065).
- Show a clean day, one deliberate missing-receipt case reported, and a truncated read reported as `provider_recon_unavailable`.
- No Chargebee write and no money mutation anywhere.

**After flipping:** watch three daily money-check emails and Sentry. Rollback: the constant back to `false`.

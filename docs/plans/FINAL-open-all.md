# FINAL-open-all: open every unbuilt or switched-off feature, in priority order (Dec 9 2026)

Status: packet registered by a Claude session under D-481 (owner, Dec 9 2026: "we are going all in for a final version app so open anything which is not built yet. including Skippy and agent access (both switched off), employer tools, publishing an opening, suggesting a company, reporting a user, data export, account deletion and passkeys.. let agents build priority wise"). Rows live in `docs/plans/assignments.json`. Each row lands alone on green required CI (D-370). Every switch flip still proves itself on the D-393 sandbox first. Real payments, spend, prices, legal text and the founder-locked sign-in rule stay with the owner (D-434).

## Status

COMPANY-claim-release: done — 16fb86675 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cdcf — 2026-12-16 — branch agent/queue/company-claim-release. Flipped `COMPANY_CLAIM_ENABLED` (`"true"` in `wrangler.jsonc` vars) and `VITE_COMPANY_CLAIM` (`"true"` in the deploy-pages build env; `.env.example` stays false; rollback both false), pinned red-first in `server/configContract.test.ts`. Guarded-MySQL sandbox proof at 1280 and 390: `/for-companies` → `/company/claim` → same-account single-use mailbox link → aggregate-only dashboard; below 3 referrers or 3 answered asks every figure hidden; payload only `company` and `signal` with no per-person data; no role or profile mutation; captures `design/goal-ui/captures/claim-company/release-20261216/`. Local gate: `pnpm check`, token audit, migration lint, deploy triggers and build pass; full vitest 20,562 passed / 59 skipped with 3 known macOS `/private/var` script flakes (`syncTidy`, `syncClone`, `branchHygiene`). Canonical live check and the 24 h Sentry watch (monitoring, D-497) follow the deploy.

QA-final-privacy: in progress — deepseek-v4.1-flash · da0a — 2026-12-16 — branch agent/queue/qa-final-privacy, [PR #2721](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2721). Added the manual-only privacy Live QA mode (`.github/workflows/live-qa.yml`, `scripts/live-qa-privacy.mjs`, `scripts/liveQaPrivacy.mjs`, `scripts/liveQaPrivacy.test.ts`): as the demo seeker at 1280 and 390 it requests or reuses the personal-data export, waits for the hourly sweep through a bounded 75-minute poll, downloads and validates only that account's ZIP, and verifies the account-deletion confirm and plain received states; it never completes erasure and submits a deletion request only when a signed-in administrator decline path is proved, otherwise it fails closed before any mutation and captures the read-only confirm dialog. Live branch dispatch [run 49829597134](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49829597134) on stable API `c09bccc92` / web `0ee5d673e` verified the demo export (9924 bytes; only that account's sections/counts; 1280 and 390 captures) and the deletion confirm dialog at 1280 and 390, then stopped closed with `admin_credentials_missing` before submitting anything because the admin demo credential is not provisioned. 40 focused tests, related workflow/config suites, typecheck and production build pass; full local vitest 20,382 passed / 59 skipped with 3 unrelated macOS `/private/var` script flakes. Defects found outside owns are registered under D-534: `PRIVACY-erasure-decline` (admin review route cannot decline, 409) and `QA-admin-demo-access` (no production admin demo credential). Required CI on the latest head and the canonical main dispatch remain unverified.

OPS-tick-heartbeat: done — df2c9620a — DeepSeek-V4.1-Flash · 98b7 — 2026-12-16 — branch agent/queue/ops-tick-heartbeat. Evidence — §4.3: Sentry Crons heartbeat `server/scheduledJobHeartbeat.ts` (monitor `scheduled-jobs-tick`, schedule `0 * * * *`, UTC, 5 min margin, 15 min max runtime, thresholds 1/1; created by first check-in) wraps the hourly tick in `server/scheduledJobsRoutes.ts` with in_progress → ok/error and its duration; skipped entirely without a Sentry DSN and a failing check-in never breaks the tick. 10 focused heartbeat tests (failed tick reports error, nothing-due tick reports ok, unavailable store reports error, rejected token sends no check-in, inactive/throwing Sentry keeps the tick answering) plus 73 across the six scheduled-jobs/sentry suites; pnpm check 0; design-token-audit OK; migration lint OK; deploy triggers OK; pnpm build 0; full vitest 19,964 passed with 3 unrelated macOS /private/var script flakes and 2 server tests that pass alone. Live Sentry monitor creation and alerts stay with the owner (`idle tick alerts on` in the Sentry dashboard).

PROVIDER-recon-release: in progress — Claude Code · 7b00 — 2026-12-16 — branch agent/queue/provider-recon-release. H1 gaps closed: enabled the daily read-only comparison, read the same Chargebee site as banded checkout and report other-site banded rows as findings, cover banded plan and extra-referral invoices and count unknown kinds; focused 95 daily money tests (105 across the four suites), pnpm check, build and design/migration/deploy checks pass; full local suite 19,863 passed / 59 skipped / 5 unrelated local failures (3 scripts /private/var or hook, 2 companyDirectory pass alone); TEST-site sandbox run, 1280/390 captures, three-email watch and live deploy unverified.

QA-test-inbox-signin: in review — DeepSeek V4.1 Flash · e54e (takeover after Buffy · d4fd) — 2026-12-16 — branch agent/queue/qa-test-inbox-signin, PR #2592, merged with main `85de492a5`. Fixed on the way: helper role tags and namespace rule match `server/sandboxEmailTransport` (`qa-seeker`/`qa-referrer`, `[a-z0-9]{3,48}`); the wrong-role negative check offers the other fixed account's address on this role's route (it previously posted the account's own code to the other route, which would have signed in); `decodeHtmlEntities` decodes once (CodeQL); per-role capture filenames; the resend cooldown is proved in a fresh 30 s bucket and the resend waits for the server's answer; Testmail timestamps accept ms or ISO and display-name `to`, role still enforced by the exact mailbox address; `scripts/ciMarkerSkip.test.ts` counts the new inbox-signin Playwright job (10 → 11). D-516 guarded activation: the protected `TESTMAIL_NAMESPACE` binding is verified in the API deploy (run 49688476079) and `SANDBOX_EMAIL_TRANSPORT_ENABLED = true` (false is the rollback; `server/sandboxEmailTransport.test.ts`, `.env.example`, `AGENTS.md` in owns). Focused 122 transport + 24 helper tests and typecheck pass; canonical live inbox journey, redacted 1280/390 captures and owner secrets are unverified until the dispatched run.

QA-device-cloud: GPT-6.3 Astra · a1f2 (2026-12-13), takeover after `fe20e45a5` on `agent/queue/qa-device-cloud` — manual Android/iOS runner, 90 device tests and 435 QA regressions passed locally against `9f75d22a8`. Local config scan timed out at 20 s. Required CI and real-device proof pending. No provider run or spend.

QA-test-inbox: done — b28c48216 — Hy4 flash Free · f740 — 2026-12-15 — branch agent/queue/qa-test-inbox. Evidence — §4.2: red-first import failure before the module; 24/24 inbox contract tests pass, 126/126 across five workflow suites; pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, pnpm build 0; full vitest 18469 pass with 5–7 unrelated macOS /private/var path and parallel-load flakes (no failure in owned files). No TESTMAIL secrets locally: the live inbox run is unverified; the owner adds TESTMAIL_API_KEY/TESTMAIL_NAMESPACE and dispatches mode=inbox. No spend, no body or link in logs.

## 0. Inventory (main `08083a700`, Dec 9 2026)

| Feature | Code state | Switch | Row that finishes it |
|---|---|---|---|
| Skippy (seeker assistant) | built (SKIPPY-fix/3/6/7/stepup/redteam done) | `SKIPPIE_SEEKER_ENABLED` unset; `AI_MODEL` empty | `OPS-ai-durable-caps` → `OPS-ai-model-on` (owner: provider + Privacy line) → `D-048-R-skippy` → `SKIPPY-surface` |
| Agent access (seeker agents, MCP) | built (D-178 portal, D-048-p3-agents, AGENT-PUBLIC-mcp done) | `SKIPPIE_AGENT_ENABLED` unset | `AGENT-release`, then `AGENT-PAY-contracts` … `AGENT-PAY-release` |
| Employer tools (talent, intro, billing view, sponsorship) | built and live | on | `QA-final-employer` (never tested end to end) |
| Publishing an opening (`/post-opportunity`) | built and live (D-048-p3-post, R4) | on | `QA-final-employer` |
| Claim your company (D-107) | built and live | `COMPANY_CLAIM_ENABLED` / `VITE_COMPANY_CLAIM` true (released) | `COMPANY-claim-release` |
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

**Implementation and defects (D-534, Dec 16 2026).** The `privacy` mode is built in the three files above plus its workflow job (dispatch-only, ubuntu-24.04, 105-minute timeout, masked passwords, redacted artifacts). It never completes erasure. The deletion request is submitted only after a signed-in administrator preflight proves the admin role, an accessible admin queue and a decline-capable review route (probe with a nonexistent id: 404 supports decline, today's `409` does not); otherwise the run fails closed before any deletion mutation and still captures the read-only confirm dialog at 1280 and 390. Two defects outside this row's `owns` are registered under D-200 in `docs/plans/PRIVACY-erasure-decline.md`: `PRIVACY-erasure-decline` (Tier 1, todo) makes the admin decline real and audited, with the failing route test first; `QA-admin-demo-access` (Tier 1, owner) asks the owner for a scoped production admin QA credential or a manual admin decline. The optional workflow-only `REVIEWER_ADMIN_PASSWORD` is declared in `.env.example` and never forwarded. Live branch dispatch run 49829597134 (API `c09bccc92`, web `0ee5d673e`) verified the demo seeker export at 1280 and 390 (9924 bytes, exact account sections/counts, archive ownership checks and session-less download refusal) and captured the deletion confirm dialog at both widths; the unchanged admin blocker then stopped the run with `admin_credentials_missing` before any deletion request was submitted. Required CI, the canonical main dispatch and the full admin rejection journey remain unverified until those rows land.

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

**Release evidence (Dec 16 2026).** `COMPANY-claim-release` flips both switches (`"COMPANY_CLAIM_ENABLED": "true"` in `wrangler.jsonc` vars, `VITE_COMPANY_CLAIM: "true"` in the Pages build env; `.env.example` keeps both false; rollback sets both false), pinned red-first by `server/configContract.test.ts`. Local sandbox proof on a guarded MySQL database with fictional data, at 1280 and 390: `/for-companies` claim link → `/company/claim` generic account sign-in → work-email link from the captured mailbox (canonical fragment URL, token removed from history on mount) → explicit confirm bound to the requesting account (another signed-in account refused 400) → aggregate-only dashboard. Payload keys are only `company` and `signal`; names, emails and ids of seeded referrers/seekers never appear in payload or DOM; replay refused 400 and GET confirm 404; no profile or account-type change. Below the floor (2 referrers + 5 current-month answered asks) every figure stays hidden; with a third verified referrer the signal shows (5 answered, 2 days, 3 referrers); dropping answered asks to 2 hides every figure again. Captures: `design/goal-ui/captures/claim-company/release-20261216/`. The 24 h Sentry watch follows the flip as monitoring (D-497).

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

D-516 resolves the mailbox binding within D-393/D-482: the account remains the fixed reviewer identity; only its server-controlled delivery envelope reaches the protected Testmail namespace. A Testmail email address is never made into a sandbox account or verified employer. Work is split into the two prerequisites below so the P0 sign-in proof does not wait for export or referral emails.

| Row | Dependency | Owned outcome |
|---|---|---|
| `QA-sandbox-email-transport` (Tier 1) | none | Default-off server delivery boundary, ordinary OTP/canonical identity preservation, config wiring and deterministic fake-provider/real-MySQL proof. |
| `QA-test-inbox-signin` (Tier 2) | transport | Focused real-inbox reader and seeker/referrer code/link/resend/replay proof; separate guarded transport activation and canonical verification. |
| `QA-test-inbox` (existing Tier 2) | sign-in proof | Reuse the proven reader to verify seeker data-export-ready and Referred emails; retain every original email assertion. |

**10/10 target (D-437).** A seeker or referrer waiting for a code can finish from the code or link on desktop and phone, recover from a slow email or resend, and trust the account they reach. Keyboard, screen-reader, supported-language, wrong-code, expiry, 429, provider failure and offline paths retain the normal sign-in behavior. Every result distinguishes response, provider and inbox time; missing evidence stays unverified. Human: uncertainty reduction and effort saved (`docs/PSYCHOLOGY.md`); L4/L6. No new public surface, product copy, authentication method, payment or legal text.

#### 4.2.1 `QA-sandbox-email-transport` (Tier 1, D-516)

The implementation is confined to the row's exact `owns` in `assignments.json`.

- Add server-only `server/sandboxEmailTransport.ts` with source constant `SANDBOX_EMAIL_TRANSPORT_ENABLED = false`. Resolve only the normalized exact `SANDBOX_SEEKER_EMAIL` and `SANDBOX_REFERRER_EMAIL` to distinct deterministic tags under `TESTMAIL_NAMESPACE` at `inbox.testmail.app`, using Testmail's documented `{namespace}.{tag}@inbox.testmail.app` format. Strictly validate namespace syntax and length against the official contract before building any address. The namespace is not a full email/URL; no arbitrary domain, display name, CR/LF, delimiter injection or destination override is accepted. No client/body/header/query/account flag selects or changes the route.
- Change only the provider envelope recipient. Code hashes/storage keys, OTP limits and purposes, original `to` passed to code/link generation, D-406 URL-fragment email, verified aliases, canonical account/person, session and credential identity all retain the fixed reviewer address. The Testmail destination never reaches the identity resolver or work-email enrollment. Use ordinary provider send and normal code verification/consumption; no hardcoded code, code response, alternate privileged login or skipped proof.
- OTP send currently checks MX/A before calling the sender. Only while the switch and valid protected namespace admit an exact fixed account may that check use the derived sink's domain; ordinary recipients continue their existing deliverability checks. Never bypass DNS unconditionally. For `registerSeekerEmailCodeRoutes` send and verify, only the exact admitted sandbox seeker may proceed past the shared reviewer domain's `referrer_work_email` standing result. Do not change `passwordEmailStanding`, its shared-domain rule, password/social admission, arbitrary reviewer addresses, or the referrer account's work-email route.
- Off/missing/invalid routing configuration leaves reviewer delivery suppressed and grants no seeker-standing exception. Ordinary recipient suppression, including other reviewer/subdomains and reserved domains, remains. A failed or unconfigured provider gives the existing typed failure, never a synthetic successful send. There is no fallback to a real employee or other mailbox.
- Reuse D-482's existing names only. `TESTMAIL_NAMESPACE` is protected server routing configuration; `TESTMAIL_API_KEY` is Actions-only and never forwarded to Worker/container/client. Declare both with safe blank examples and scope notes in `.env.example`; validate namespace at runtime and wire it through `deploy-api.yml`, `build-deploy-secrets.mjs` and the explicit `src/worker.ts` allowlist using the existing approved release-time path. Add config-contract coverage for declaration, deployment and container forwarding, and API-key exclusion. A missing or unreadable secret is an owner provisioning/access action under D-482/D-434; no tool changes a repository secret or provider account as part of this row. No new environment name, dependency or migration.
- Red-first focused tests cover exact role binding, normalization, malformed/missing configuration, switch off, client override attempts, unchanged ordinary sends and suppression, sink DNS refusal, provider failure/refund and canonical code/link payload identity. Real-MySQL/route proof establishes that ordinary code and link sign-ins resolve to the already provisioned reviewer person/account, add no Testmail alias or person, and cannot cross the two roles. Wrong-role/address/sink/link identity and replay refuse; sandbox requests still reach only the fixed demo referrer, and no Testmail domain receives employer authority.
- Run focused suites, typecheck/build, config/deploy/quality checks and applicable required CI on the integrated head. This row lands dark; no inbox delivery or activation is claimed by its merge. Do not edit canonical identity tables/resolver or add migrations to make a test pass; a proven need is a new bounded prerequisite.

#### 4.2.2 `QA-test-inbox-signin` (Tier 2, D-516)

- Own a focused Live QA `inbox-signin` mode, CLI `scripts/live-qa-inbox-signin.mjs`, reusable pure Testmail reader/journey helpers in `scripts/liveQaInboxSignin.mjs`, and deterministic tests. Verify current official Testmail API schemas; validate every response. The original `QA-test-inbox` later imports these helpers instead of creating a second reader.
- Fail closed before sending without protected `TESTMAIL_API_KEY` and `TESTMAIL_NAMESPACE`, their valid format, the fixed demo-account readiness and the exact canonical API/web identities. Missing names may be reported; values never are. Provision/access remains the owner's step. Existing reviewer passwords may be used only through the protected workflow for initial fixed-account readiness, never as proof of OTP completion. Do not create a Testmail login/person, invent an employer or merge accounts.
- Serialize sends for the two fixed identities, including across workflow modes that use the same mailboxes. Query exact role tags with bounded start/end timestamps, collect only new message IDs, and correlate the expected in-memory code/link challenge and original fragment email. A stale email, another run's send, wrong recipient, wrong role, duplicate or missing message fails; provider acceptance or a screenshot of a code-entry screen is insufficient. Polling is bounded with a clear failed/timeout result and no blind re-send. Respect the 30-second cooldown and rate limits.
- For both seeker and referrer, complete actual code entry and a separate emailed link with explicit confirmation through the existing endpoints at 1280 and 390. Then resend and prove an older one of the last three live codes/links works, all live codes are consumed on success, and code/link replays refuse. Prove canonical user/person, verified aliases, credential/session identity, sandbox classification and own destination are unchanged; repeat wrong-role and sink/link-identity negative assertions. Retain keyboard, screen-reader, supported-language, invalid/expired/429, failed-provider, slow/offline and retry regressions.
- Record request start/end, provider timing from a real sanitized `otp_send` sample where authorized, mailbox arrival and completed sign-in separately. Use a protected read path for production logs; missing log access remains explicit and stays with `P0-email-code-server`. Never infer inbox time from `otp_send.latencyMs` or generate a sample. Compare the original authenticated account after verification, not a guessed destination alone.
- Test fake Testmail responses/failure/duplicate/stale/concurrent cases and the composed transport/code/account boundary on local MySQL with the source switch enabled only in the isolated test. The transport constant remains false in the build checkpoint. Only after these proofs, exact green required CI and verified owner-provisioned runtime namespace does this row prepare the separate constant flip, protected deployment and canonical real-inbox journey. False is the rollback; no date/watch-period wait (D-497). A failed/missing production binding never permits a guessed namespace or credential.
- No API response bodies, emails, namespace, OTPs, magic/export links, cookies, tokens, keys, HAR, sensitive screenshots or browser traces enter public logs/artifacts. Read challenges in memory only, disable sensitive tracing, redact before saving 1280/390 captures, and emit only an allowlisted summary of role/path, release SHAs, UTC timestamps, elapsed milliseconds, counts and pass/fail. Test redaction on success and every failure. No email is forwarded to another person. This row does not mark the wider inbox journey done.

#### 4.2.3 Retained `QA-test-inbox` completion

Reuse the focused sign-in reader/proof, then read the seeker data-export-ready email and the seeker-facing Referred email after `FIRSTVISIT-seeker-email-steps` lands. Each original expected message must arrive with the right link, at most once (D-060), and the same strict run correlation, namespace, fail-closed secrets and no-body/link artifact rules apply. Referrer review email remains suppressed under D-393; no real employee is notified. The full row stays open while any original export/Referred assertion is missing; the focused sign-in result alone is not completion.

**Status — GPT-6.1 Sol · e6ac — 2026-12-12 — D-516 [PR #2543](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2543), checkpoint `b53d55e06`: 204 focused tests/typecheck/registry checks pass; exact CI pending and light 7 holds landing; transport, bindings, activation and real-inbox proof remain unverified.**

- QA-sandbox-email-transport: done — 11cdbbbac — Claude Code · 2d2b — 2026-12-16 — [PR #2591](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2591) merged on green required CI (typecheck, 3 unit shards + aggregate, production build, e2e journeys with the new real-MySQL route proof, CodeQL); main CI and Release verify green. Evidence: `server/sandboxEmailTransport.ts` (switch dark), envelope routing in `emailDelivery`, sink-domain check in `workEmailOtp`, standing exemption in `seekerEmailCode`, `TESTMAIL_NAMESPACE` wiring (secrets/Worker/deploy) with `TESTMAIL_API_KEY` never forwarded; 7 focused files / 177 tests. Activation, real inbox delivery and real-phone proof remain with QA-test-inbox-signin.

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

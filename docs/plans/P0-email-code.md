# P0: sign-in email codes arrive late and resend fails (D-491)

**Owner report, Dec 9 2026:** "email code is not going. users are getting after 1 min, resend is not going."

A Claude Code session traced every email-code flow on `main` on Dec 9 2026, before [PR #2459](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2459). The historical findings are below. Sign-in methods do not change (D-030, D-406): this row fixes rate limits, verification and resend behaviour only.

## Historical diagnosis (Dec 9 2026, before PR #2459)

- **All three flows send in the request.** The seeker code (`server/_core/seekerEmailCode.ts:68`), the referrer work-email login (`server/_core/otpLogin.ts:56`) and the in-portal work-email code (`server/privateReferralRoutes.ts:715`) each call `sendCode` in `server/workEmailOtp.ts`. That runs an MX lookup (cached), consumes rate limits, then waits for ZeptoMail (`server/emailDelivery.ts`, 10 s timeout, no retry). No queue, outbox or cron sits in the path. WorkOS sends no code.
- **Every per-IP limit uses the wrong IP.** These routes pass `resolveTrustedClientIp(req)` (`server/_core/trustedClientIp.ts`). That function reads `CF-Connecting-IP` only when `TRUST_CLOUDFLARE_CONNECTING_IP === "true"`. The variable is not in `wrangler.jsonc`, and `docs/PAYMENTS_TEST_RUNBOOK.md` says "Do not set". Otherwise it returns the container's socket address, which is the same for every visitor. `server/_core/passwordLimits.ts:8-13` already records this: "without TRUST_CLOUDFLARE_CONNECTING_IP it returns the container's socket address, which would turn every per-IP lock below into a site-wide lockout". The password routes use `requestIp(req)` (`req.ip`, which the Worker sets from `CF-Connecting-IP` through `shared/clientIp.ts`). The code routes do not.
- **So the whole site shares one bucket**:
  - 5 code emails per 10 minutes (`ip10m`, `server/workEmailOtp.ts:138`). Once those are used, every other person's send or resend gets 429.
  - 20 verifies per 10 minutes (`verify-ip10m`).
  - 30 failures lock everyone out for 15 minutes.
- **A rate-limited verify looks like a wrong code.** `verifyCode` returns `false` when `OTP_RATE_LIMITED` is thrown (`server/workEmailOtp.ts:169`). The person sees "could not be verified", and the failure is then counted against the shared IP and the email.
- **Only the newest code works.** Verify selects `ORDER BY createdAt DESC, id DESC LIMIT 1`. If the first email is slow and the person presses resend, the slow email's code and link are then rejected as wrong. Each try counts toward the lockout.
- **Limits are spent before the send.** `consumeLimits` runs before ZeptoMail. A failed send still uses up the person's 3-per-10-minutes allowance and their 30-second cooldown.
- **Resend controls:**
  - Seeker (`client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:47,80`): "Send a new email" succeeds silently, since the stage is already `code`. There is no countdown and no "sent again" line, and a press within 30 s shows only a 429 sentence.
  - Referrer (`GoalReferrerCodeForm.tsx`, `GoalOtpSignIn.tsx`): there is no resend control at all. That is `AUDIT-referrer-code-help` (D-490, A3).
- **The delay after ZeptoMail accepts the email is not in our code.** Sending is synchronous. A minute between "sent" and "in the inbox" is ZeptoMail queueing or the receiving mail filter (for example link scanning). This is inferred, not proven; the logging in row 1 makes it measurable.

## Row 1: `P0-email-code-server` (Tier 1, P0)

**Owns:** `server/workEmailOtp.ts`, `server/_core/otpLogin.ts`, `server/_core/seekerEmailCode.ts`, `server/privateReferralRoutes.ts` (the two work-email OTP handlers only), `server/referrerStepUpRoutes.ts`, `server/_core/passkeyLogin.ts`, `server/_core/reviewerLogin.ts`, `server/emailDelivery.ts`, and their tests.

**Implementation steps 1–6 merged in PR #2459** (`359da08dbf884a9b8a3cb16eb246684052bd8443`); the production sample requested in step 6 and the live acceptance in step 7 remain pending. [PR #2460](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2460), head `1ac0239d83`, is the retained acceptance carrier; do not replace it or repeat the merged runtime repair.

1. **Reproduce first:** write a failing test where six different people (different `CF-Connecting-IP`, same container socket) each ask for a code inside 10 minutes. Before the repair, the sixth got 429.
2. **Use the real client IP:** every sign-in rate limit or lock that reads `resolveTrustedClientIp(req)` switches to `requestIp(req)` from `server/_core/passwordLimits.ts`. Leave `resolveTrustedClientIp` itself unchanged, and keep the other callers outside sign-in as they are unless a test proves the same bug. When the IP is `unknown`, skip the per-IP limit. The per-email, per-domain and global limits still apply, so an unknown IP never becomes one shared bucket.
3. **A rate-limited verify answers as rate-limited:**
   - `checkCode` in `server/workEmailOtp.ts` returns `Promise<OtpVerifyResult>`: `ok`, `wrong`, `rate_limited` with `retryAfterSeconds`, or `locked` with `retryAfterSeconds` and `lockedUntil`. `verifyCode` remains the boolean compatibility wrapper and throws `OtpLockedError` for a locked result.
   - Routes answer 429 with `Retry-After` and the plain sentence "Too many tries. Wait N seconds, then enter the code again."
   - A rate-limited verify is never recorded as a failure.
4. **Any live code works:**
   - Accept the code from any of the last three unexpired, unconsumed codes for that email. Each code keeps its own attempt count.
   - A successful sign-in consumes every live code for that email in the same transaction, so no code from a slow email can be used later.
   - The one-click link (D-406) follows the same rule.
5. **Spend limits only on a sent email:** if ZeptoMail fails, give back the per-email and cooldown counts in the same request. The IP and global counts stay spent so a failing provider cannot be hammered. Change the per-email limit to 5 per 10 minutes and keep the 30 s cooldown.
6. **Make the delay measurable:**
   - Log one structured line per send: plane (`s`/`r`/`w`), ZeptoMail latency in ms, outcome and the ZeptoMail request id. No email, code or link goes in the line.
   - Report a send that takes longer than 5 s, or a delivery failure, to Sentry with the same fields.
   - Add the line to `docs/plans/P0-email-code.md` with one real production sample after release.
7. **Proof:**
   - Focused Vitest: the shared-IP reproduction now passes; a rate-limited verify is not counted; an older live code works and is then dead; a failed send refunds the per-email count.
   - The rest: `server/_core/otpLogin.test.ts`, `seekerEmailCode` tests, `client/src/pages/loginRule.test.tsx` and `signIn.test.tsx` stay green.
   - After release, a live sign-in on the sandbox (D-393) by both demo accounts, with send-to-inbox time recorded.

No migration: the existing `workEmailOtpCodes` columns are enough. No new environment variable in this P0 row. D-516's separate transport prerequisite owns wiring D-482's existing protected Testmail configuration.

## Row 2: `AUDIT-referrer-code-help` widened (Tier 1)

The D-490 row also takes the seeker screen:

- **Seeker** (`GoalSeekerEmailCode.tsx`): after a resend, show "We sent a new email to <address>. Codes from earlier emails still work for 10 minutes." Add a 30-second countdown on the resend button, and give a 429 its seconds in plain words.
- **Referrer** (`GoalReferrerCodeForm.tsx`, `GoalOtpSignIn.tsx`): add the same resend control, shared with `/verify` (`GoalVerify.tsx`), plus the spam/quarantine hint from A3.
- **Shared component (D-490 A3):** `client/src/components/goal/GoalCodeHelp.tsx` owns the one 30-second countdown (`CODE_RESEND_SECONDS`), the `Resend code` button (disabled while a resend is in flight), the spam/quarantine hint (`Check spam or quarantine — some company filters hold codes.`) and the honest support step (`Still nothing? Email support` → `mailto:support@skipwait.me`). All three sign-in code screens and `/verify` use it; no sign-in method changed.
- **A refused resend (429):** the screen keeps the server's own words and appends its wait in plain seconds (`Try again in N seconds.`), then holds the resend button for that wait (never shorter than the 30-second cooldown) instead of silently re-enabling it.
- **Code-step counts (D-490 A3):** `server/signInCodeFunnel.ts` + `shared/signInCodeFunnel.ts` count `sent`, `resent` (a second send to the same recipient inside the 10-minute code lifetime), `verified`, people sent, people finished and completion % from the existing `auth.work_email_code_sent`, `auth.work_email_code_verified` and `auth.seeker_email_code` success events over 30 days. `getReferralFlowHealth` returns it as `signInCodes` (optional/nullable in the client schema) and `/admin/flow-health` shows it in the "Sign-in code step" panel. Counts only: no address, code or link; no new client tracking.
- The server prerequisite for "earlier codes still work" merged in PR #2459 (`359da08dbf`); D-516 removes the obsolete dependency on row 1's remaining live proof, consistent with #2460's pending correction. Preserve sign-in methods and the login-rule pins (D-153, D-030).

## Owner check (one minute, optional)

In the ZeptoMail dashboard, open the email logs for a slow sign-in email and compare "processed" with "delivered":

- **Both within a few seconds of the request:** the delay is the receiving mail filter, not us.
- **"Processed" itself is late:** tell the session. Row 1's latency line will show the same.

## Status

- `P0-email-code-server` — in progress — DeepSeek V4.1 Flash · b94b — 2026-12-21 — takeover on branch `agent/queue/p0-email-code-production-sample`: re-ran the authorized reader `server/_core/otpSendLog.ts`; exits 2 (`CLOUDFLARE_ACCOUNT_ID is not set`). This session has no `CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_API_TOKEN` (env unset; no `.env`; both names exist only as GitHub Actions secrets, `gh secret list`); focused reader tests 14/14 pass. No code left to build without the owner's answer. The block remains on the same one owner action: run `pnpm exec tsx server/_core/otpSendLog.ts --from <ISO> --to <ISO>` with the deployment credentials (token needs Account › Workers Observability › Read) and paste the sanitized one-line JSON here, or make those two existing deployment credentials available to the session. No runtime, switch, schema, price, money, login, identity, privacy or legal-text change.
- `P0-email-code-server` — in progress — new-provider-19/deepseekv4.1-flash-1214 · cc05 — 2026-12-21 — takeover on branch `agent/queue/p0-email-code-production-sample`; re-ran the authorized reader `server/_core/otpSendLog.ts` (exits 2: `CLOUDFLARE_ACCOUNT_ID is not set`; no `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_API_TOKEN` in this session's env, `.env`, keychain or wrangler; both exist only as GitHub Actions secrets, `gh secret list`); reader tests 14/14 pass. Blocked on the same one owner action: run `pnpm exec tsx server/_core/otpSendLog.ts --from <ISO> --to <ISO>` with the deployment credentials in env (the token needs Account › Workers Observability › Read) and paste the sanitized one-line JSON here, or make those two existing deployment credentials available to the session. No runtime, switch, schema, price, money, login, identity, privacy or legal-text change.
- `P0-email-code-server` — in progress — deepseek-v4.1-flash · 3eb4 — 2026-12-21 — branch `agent/queue/p0-email-code-production-sample` — ran the merged reader `server/_core/otpSendLog.ts`: exits 2 with `CLOUDFLARE_ACCOUNT_ID is not set`. This session has neither `CLOUDFLARE_ACCOUNT_ID` nor `CLOUDFLARE_API_TOKEN` in its environment (no local `.env`, keychain entry or wrangler auth; both names exist only as GitHub Actions secrets, `gh secret list`). Focused reader tests 14/14 pass. Blocked on one owner action: run `pnpm exec tsx server/_core/otpSendLog.ts --from <ISO> --to <ISO>` with the deployment credentials in env (the token needs Account › Workers Observability › Read) and paste the sanitized one-line JSON here, or make those two existing deployment credentials available to the session. No token, secret or permission was widened.
- `P0-email-code-server` — new-provider-19/deepseekv4.1-flash-1214 · 7f19 — 2026-12-21 — fresh carrier by D-980 (CEO review, D-373 (6)): the old branch `agent/queue/p0-email-code-live-acceptance-20261211` merged PR #2634 (2026-12-16T18:10:26Z), so the picker counted the row done and never handed out the remaining step. Row moved to `agent/queue/p0-email-code-production-sample`, `dependsOn` dropped (the QA-test-inbox-signin live proof passed in run 49722682450, 8/8), `syncedTo: D-980`. Remaining: run the authorized sanitized production `otp_send` read through `server/_core/otpSendLog.ts` with the existing deployment credentials and record only `event`, `plane`, `latencyMs`, `outcome` and a safe `requestId`; if the token lacks Account › Workers Observability › Read, name that one owner click and report blocked. No runtime, switch, schema, price, money, login, identity, privacy or legal-text change.
- `P0-email-code-server` — Claude Code (cloud session) — 2026-12-16 — back to `todo` by D-525: Live QA `inbox-signin` run 49722682450 (API `663d921eb`) passed 8/8 against real Testmail inboxes (seeker and referrer, code and link, 1280 and 390), and the owner authorized one sanitized production `otp_send` read through the PR #2634 reader with the existing deployment credentials. Remaining: land #2634, run that read, record the sample. If the token lacks Account › Workers Observability › Read, name that one owner click and report blocked.
- `P0-email-code-server` — SubQ Savant 1.4 Free · 0cab — 2026-12-14 — acceptance-only carrier: runtime merged in #2459 (`359da08db`); incident #2509 closed 2026-12-13 and its repair row done, so no landing hold; D-516 landed in PR #2543 (`QA-sandbox-email-transport` → `QA-test-inbox-signin`); QA-test-inbox done (`b28c48216`); D-518 unblocked the row and hands out `QA-sandbox-email-transport` next; production `otp_send` sample and timed sandbox inbox/sign-in proof remain pending. No new runtime in this carrier.
- `AUDIT-referrer-code-help` — DeepSeek V4.1 Flash · 2f1c — 2026-12-16 — shared `GoalCodeHelp` mounted on the referrer sign-in form, referrer dialog, seeker code screen and `/verify`: 30-second countdown, "We sent a new email to <address>. Codes from earlier emails still work for 10 minutes.", server 429 words with plain seconds, spam/quarantine hint and support link; code sent/resent/verified counts from existing auth events (`server/signInCodeFunnel.ts`), `signInCodes` on flow health and the "Sign-in code step" admin panel. Focused tests: `GoalCodeHelp.test.tsx` 8, `codeResend.test.tsx` 4, `signInCodeFunnel.test.ts` 7, flow-health 18; `loginRule.test.tsx` and `signIn.test.tsx` untouched and green. UNVERIFIED: live 1280/390 browser captures (no local database) and a paid live code email; no migration, no new env var, sign-in methods unchanged (D-030). Branch `agent/queue/audit-referrer-code-help`, PR pending.

## Remaining acceptance (D-491, execution ruling D-516)

- `QA-test-inbox-signin` — DeepSeek V4.1 Flash · e54e (takeover after Buffy · d4fd) — 2026-12-16 — on `agent/queue/qa-test-inbox-signin`, PR #2592, merged through main `85de492a5`: helper role tags/namespace aligned to `server/sandboxEmailTransport`, wrong-role negative check corrected, CodeQL double-unescape fixed, capture filenames per role, resend cooldown proved in a fresh 30 s bucket, Testmail timestamp/recipient shapes normalised, `ciMarkerSkip` Playwright job pin 10 → 11. `SANDBOX_EMAIL_TRANSPORT_ENABLED = true` now (false is the rollback); admission still requires the verified protected `TESTMAIL_NAMESPACE`. Focused transport suites 122 tests, helper 24 tests and typecheck pass; the canonical live Testmail inbox journey, redacted 1280/390 captures and owner secrets stay unverified until the dispatch run.

The repair merged in [PR #2459](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2459); [PR #2460](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2460) continues its acceptance. Its `1ac0239d83` checkpoint passed [required CI 48789247906](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48789247906), which does not establish delivery.

- **Local verification (2026-12-13, GPT-6.1 Sol · 4248):** 87 focused tests pass across two runs at `1b87af66bc`: `server/workEmailOtp.test.ts` 32 + `server/_core/otpLogin.test.ts` 19 + `server/_core/seekerEmailCode.test.ts` 17 = 68 in the original run; `client/src/pages/loginRule.test.tsx` 9 + `client/src/pages/signIn.test.tsx` 10 = 19 in the UI-only rerun. The original two UI collection failures were sparse-checkout setup: tracked `design/goal-ui/content.json` was absent, then materialized before the successful rerun; that setup failure is historical. No source or test assertions were altered. Current main `cdb128a7c3` is integrated at `b9eb0bce54` with the tested code paths unchanged. This checkpoint's authored delta is docs-only; no full build, typecheck or test rerun followed integration.
- **Canonical readiness and earlier CI evidence:** the parent session's earlier `GET https://skipwait.me/api/health/ready` returned HTTP 200 with `{ok:true,state:ready,service:skipwait-api,commitSha:cdb128a7c3a3f513c6cc08c22ba4d52a69e35667}`. Green current-main [CI run 48953898574](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48953898574) and earlier head [CI run 49053856919](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49053856919) are earlier evidence only; final checkpoint CI remains pending. Incident #2509 was closed on 2026-12-13T05:52:15Z after its repair shipped; its picker-observed landing hold no longer applies. Readiness does not prove email timing.
- **Production send log:** a sanitized actual production `otp_send` sample remains unverified. `server/_core/otpSendLog.ts` is the authorized Workers Logs reader (see "The send line" below); it needs the deployment's `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` with Observability Read, and a real send in the window. Only a step requiring the owner's own account/access reaches the owner. No public diagnostic endpoint, returned code or fabricated sample. The inbox runner's request timing cannot substitute for provider timing.
- **Transport:** new [`QA-sandbox-email-transport`](FINAL-open-all.md#421-qa-sandbox-email-transport-tier-1-d-516) owns default-off envelope routing and the exact seeker standing/DNS admission boundary. Identity stays the fixed canonical reviewer account. The protected sink never becomes an alias, login input, work email or employer proof. Its implementation and bindings remain unverified.
- **Focused sign-in proof:** new [`QA-test-inbox-signin`](FINAL-open-all.md#422-qa-test-inbox-signin-tier-2-d-516) owns the real-mail reader, both roles' code/link/resend/replay journeys, redacted captures and separate guarded activation. `P0-email-code-server` depends on this row only. The existing `QA-test-inbox` (done, `b28c48216`) retains export-ready/Referred proof afterward; those unrelated messages do not hold the urgent sign-in proof.
- **Missing configuration:** D-482's `TESTMAIL_API_KEY`/`TESTMAIL_NAMESPACE` are the only names used. The API key stays Actions-only; the namespace is protected server routing configuration. Provisioning/access stays owner-reserved; name a missing binding and its exact required action without exposing or guessing a value. A configured name alone is not delivery proof. No email was sent or provider/identity setting changed by this ruling.

### 10/10 acceptance checkpoint (all live delivery proof pending)

Apply the exact contract in [FINAL-open-all §4.2](FINAL-open-all.md#42-qa-test-inbox-tier-2), then capture both roles at 1280 and 390 including the authenticated account's own destination. Keep the canonical email in the code/key/purpose and D-406 fragment; Testmail is the envelope destination only. Prove canonical person/account, aliases, credential/session identity and sandbox isolation, including cross-role and sink-address negatives. No code, link or session credential appears in a capture or artifact.

| Authorized sandbox role | Code entry | Emailed link |
| --- | --- | --- |
| Seeker | Actual inbox email → existing seeker verify → own destination | Separate send → actual inbox link → explicit confirmation → own destination |
| Referrer | Actual inbox email → existing referrer verify → own destination | Separate send → actual inbox link → explicit confirmation → own destination |

- **Resend and replay:** for each role and path, respect the 30-second cooldown, resend, then use an older one of the last three live codes or its link. Success consumes every live code; subsequent code and link replays refuse. Keep wrong-code, expiry, 429, failed-send, slow/offline and retry regressions green. An error never counts as completed sign-in.
- **Separate clocks:** record request start, response end, actual inbox arrival and completed sign-in for each send. `otp_send.latencyMs` measures the provider leg only; report it separately from request duration and send-to-inbox time. Provider acceptance does not prove inbox delivery.
- **Run isolation:** serialize fixed-account QA sends; require exact role tag, new message id, bounded run timestamps and the matching in-memory challenge. Stale, concurrent, duplicate and wrong-role emails cannot pass. Bounded polling fails explicitly rather than re-sending blindly.
- **Sanitized proof:** retain exact API/web release identities and run/capture references, role/path, UTC timestamps and elapsed milliseconds. The production send sample contains only `event`, `plane`, `latencyMs`, `outcome` and safe provider `requestId`; publish no mailbox, namespace, body, code, link, cookie, token, key, HAR or sensitive trace. Missing permission, runner, binding, arrival or capture leaves that matrix cell unverified.

### Earlier reported live-limit evidence

Claude Code · db76 reported the following on Dec 10 2026; these are earlier builder results, not this unblock session's verified output:

- At 12:30 UTC, with no email sent, 25 wrong-code checks against `POST /api/auth/otp/verify` from one visitor IP: checks 1–20 answered 400 "That code could not be verified."; checks 21–25 answered 429 with `Retry-After` and "Too many tries. Wait 4 seconds, then enter the code again."
- An earlier run of 21 checks across five egress IPs was never limited.

### The send line (D-491 (6))

One line per code email, written with `console.info` as JSON; no email address, code or link. Format example only, not a production sample:

```json
{"event":"otp_send","plane":"s","latencyMs":1234,"outcome":"sent","requestId":"<ZeptoMail request_id>"}
```

`plane` is `s` (seeker code), `r` (referrer work-email login) or `w` (in-portal work-email code and step-up). `outcome` is `sent`, `delivery_failed`, `not_configured` or `suppressed` (an address that never receives mail, such as a demo reviewer account). A send over 5 s, or a failed or unconfigured one, also goes to Sentry with the same fields; a suppressed one does not. Production sample: still unverified after the merged repair.

**Authorized reader (D-518 (3), build-ahead in this row).** `server/_core/otpSendLog.ts` reads the newest sanitized `otp_send` line back through Cloudflare's Workers Observability telemetry query API (`POST /accounts/{account_id}/workers/observability/telemetry/query`, `view: "events"`, needle `"event":"otp_send"`, bounded timeframe and limit). It keeps only `event`, `plane`, `latencyMs`, `outcome` and a safe `requestId`, so no address, code or link can reach a report. It reads the existing deployment credentials `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` from the environment (no new environment name); the token needs Observability Read (or Workers Observability Read), and a 403 names that permission. Run it with `pnpm exec tsx server/_core/otpSendLog.ts --from <ISO|ms> --to <ISO|ms> [--limit n]` (default: the last hour). Exit 0 prints the sample, 1 means no line was in the window, 2 means a missing credential or query failure. The live sample itself is still unverified until the credentials are available and a real send has been logged.

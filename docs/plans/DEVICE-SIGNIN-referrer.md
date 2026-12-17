# DEVICE-SIGNIN seeker release and referrer passkeys (D-408)

Owner, Nov 26 2026 (D-408): "passkeys seekers and referrers can have but referrers should be work email".

## DEVICE-SIGNIN-seeker-release (Tier 1)

The seeker passkey build is on main (PR #697, `server/_core/passkeyLogin.ts`, `PASSKEY_SIGNIN_ENABLED = false`).
1. **Parked at `owner` until the owner's real-device session (D-415 (4)(d), (5)).** No preview environment exists, so the
   check runs on production with the owner present: confirm migration `0115_passkey_credentials` is applied in production,
   flip the switch (step 2), and the owner at once registers a passkey on a real phone (iOS Safari or Android Chrome) and a
   laptop (Chrome or Safari) after a normal seeker sign-in, signs out, signs in with the passkey (browser sheet and
   autofill) and removes it from the management list. Any failure: revert with `rollback.yml`; seekers keep every other method.
2. Set `PASSKEY_SIGNIN_ENABLED = true`; land on green required CI; prove on skipwait.me with captures at 1280 and 390.
3. Referrer openIds stay refused by the seeker routes until `DEVICE-SIGNIN-referrer-passkeys` releases.

## DEVICE-SIGNIN-referrer-passkeys (Tier 1, own switch, starts off)

1. Enrollment only in a session whose sign-in was the work-email code (`amr: work_email_otp`) for a `workemail_<email>`
   account; refused for any other session.
2. Passkey sign-in resolves only to that work-email account and mints a session with `amr: passkey` on it.
3. Valid only while the account's work email was verified within the last 30 days (`profiles.workEmailVerifiedAt`);
   otherwise the passkey answer is "Enter your work-email code to continue" and the code renews the window.
   The 90-day re-verification sweep and suspension apply as today.
4. Referrer surfaces (`/sign-in` Give a referral, `/referrer-setup`, `/referrer-home`, `/verify`) show "Use a passkey"
   beside the work-email code, never personal email, social login or password. No Apple.
5. Tests first: refusal outside a work-email-code session, cross-account refusal, 30-day expiry, suspension,
   `loginRule.test.tsx`/`signIn.test.tsx` pins updated for D-408 only.

## Status

- DEVICE-SIGNIN-seeker-release: done — Claude Code · a746 — 2026-12-03 — the owner's real-device check, run as asked on his own laptop and phone with a seeker account at skipwait.me/sign-in?passkeys=manage: "passkey works". The switch was already on (`PASSKEY_SIGNIN_ENABLED = true`); his production Sentry Issues the same day show no passkey or sign-in issue. Rollback stays: set the constant false (rollback.yml).

- DEVICE-SIGNIN-seeker-release: in progress — Claude Code · cb1d — 2026-12-02 — D-437 (3) completion. 10/10 precheck found three gaps, all fixed here: a seeker who signed in with Google had no way to add a passkey (management page now has 'Add a passkey on this device', and the app offers it once after any sign-in method); a 10-per-minute limit shared across every passkey action per IP would block people behind shared mobile-carrier addresses (now 60 per action per IP); passkeys showed as 'Saved passkey 1' with US-style dates (now named from the device, e.g. 'iPhone · Safari', dates as '2 Dec 2026'). Proof: the full journey (sign in, offer, add, sign out, autofill passkey sign-in, button passkey sign-in, remove) passes at 1280 and 375 against the real server and database with Chrome's virtual authenticator; 196 focused tests, typecheck, token audit and scope check pass. Next: the same journey live on skipwaitmanus as the demo seeker (follow-up live-QA row), then the owner's real-device check.
- DEVICE-SIGNIN-referrer-passkeys: in progress — Claude Code · f9ae — 2026-12-17 — MAKE GREEN takeover on `agent/queue/device-signin-referrer-passkeys-complete`: PR #2714 passed the new 10/10 evidence gate (D-528) once the body carried Gauge 8/8 and Agent 4/4 lines with linked test evidence; e2e then failed at 0145 on every PR based on main `5bd059241` because `referralOutcomeReports` was missing from the e2e deploy-owned drop list, fixed red-first in `scripts/e2eServerBase.test.ts` and `scripts/migrationGateCleanup.test.ts` with `scripts/e2e-server.mjs` (90 gate tests, `pnpm check` pass); required CI on the final head, landing and the release row's live 1280/390 journey remain unverified.
- DEVICE-SIGNIN-referrer-passkeys: done — new-provider-5/deepseek-v4.1-flash-1214-free · 9e8a — 2026-12-16 — branch `agent/queue/device-signin-referrer-passkeys-complete`; `server/_core/passkeyReferrer.ts` work-email-only WebAuthn routes behind the default-off `REFERRER_PASSKEY_SIGNIN_ENABLED` switch (work-email-code-only enrollment, sign-in resolves only to the `workemail_` account with `amr: passkey`, 30-day freshness, retired/suspended/cross-account refusal, code-required message on expiry); `ReferrerPasskeySignIn.tsx` "Use a passkey" and post-code save step wired into `GoalReferrerCodeForm`, `GoalOtpSignIn`, and the `/referrer-setup`, `/referrer-home`, `/verify` signed-out blocks; referrer route suite 24 tests, client suite 9 tests, D-408 pin assertions in `loginRule.test.tsx`/`signIn.test.tsx`; switch stays false and release acceptance (virtual-authenticator journey, 1280/390 captures, live proof) remains unverified. Takeover DeepSeek-V4.1-Flash · 814c merged origin/main (833c5f305): pnpm check, 55 focused tests, design-token audit, migration lint, deploy-trigger check and build pass; full Vitest 20282/20285 (3 pre-existing macOS path/hook script-test failures, identical on clean main). Renewal of `workEmailVerifiedAt` after a later work-email-code sign-in and a persisted bounce signal are owned by AUTH-password-everyone (D-529 (c)-(d)); the release row's 30-day renewal check depends on them.
- DEVICE-SIGNIN-referrer-passkeys-release: in progress — ZCode · 0374 — 2026-12-16 — takeover on `agent/queue/device-signin-referrer-passkeys-release`; registry repair only: the picker read the build row as done because old carrier `agent/queue/device-signin-referrer-passkeys-full` merged PR #2175 (3 checkpoint files; main has no `server/_core/passkeyReferrer.ts` routes, no referrer passkey UI, switch false), so the build moves to fresh carrier `agent/queue/device-signin-referrer-passkeys-complete` under D-373 (6)/D-504; release still waits on it plus `QA-device-cloud` and flips nothing. Supersedes stale PR #2368.
- QA-passkey-live: in progress — Claude Code · cb1d — 2026-12-02 — adds live-qa mode `passkey` (demo seeker, Chrome virtual authenticator, desktop 1280 and phone 375: sign in, offer, add, sign out, autofill sign-in, button sign-in, remove; leaves no passkey behind). Runs after DEVICE-SIGNIN-seeker-release deploys; its result is the proof shown to the owner before the real-device check.
- QA-passkey-live: run 46782276885 on skipwait.me (web/API `eeb7d6bcf`, passkeys enabled): sign-in, offer, add, sign-out, autofill sign-in and button sign-in pass on desktop 1280 and phone 375; the robot's own removal click timed out on desktop. Hardened: cookie choice set first, page text logged on any failure, removal always confirmed through the API so no test passkey is left behind. The same script passes every step locally against the real server and database.

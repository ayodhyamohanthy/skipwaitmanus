# Referrer passkeys release proof (D-408, D-555)

Branch `agent/queue/device-signin-referrer-passkeys-release-complete` flips
`REFERRER_PASSKEY_SIGNIN_ENABLED` in `shared/referrerPasskeys.ts` from `false` to `true`.
Rollback is setting that constant back to `false`.

## Automated proof

- Red first before the flip: **8 failed / 190 passed** across the updated release-pin suites.
- After the flip: **463 passed across 25 files** in the focused suite:
  `server/_core/passkeyReferrerPolicy.test.ts`, `server/_core/passkeyReferrer.test.ts`,
  `server/referrerSessionGate.test.ts`, `client/src/pages/loginRule.test.tsx`,
  `client/src/pages/signIn.test.tsx`, `client/src/pages/signInGoal.test.tsx`,
  `client/src/components/goal/PasskeyStep.test.tsx`,
  `client/src/components/auth/deviceAutoPrompt.test.tsx` and all
  `client/src/pages/goal/sign-in/` tests, plus `server/configContract.test.ts`.
- Pins now assert: the released switch is true and environment overrides cannot change it;
  enrollment is refused outside a work-email-code session (`work_email_code_required`);
  the exact `workemail_<email>` account is resolved with `amr: passkey`; work-email proof
  older than 30 days is refused with "Enter your work-email code to continue"; retired,
  suspended, changed-employer and cross-account credentials are refused; the referrer
  surfaces never offer personal email, social login or password.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `VITE_APP_ID=skipwait pnpm build` pass.

## Local real-server virtual-authenticator journey

Run against the real branch build and Express server with local MySQL (`scripts/e2e-server.mjs`,
`NODE_ENV=test`, `PASSKEY_RP_ID=localhost`, `PASSKEY_ORIGIN=http://localhost:3100`, trained
virtual authenticator over CDP) and Playwright Chromium. The synthetic account was
`qa.passkey.<timestamp>@acme.example` (no real address or personal data). Only the email-send
route was intercepted because no email provider exists locally; `/api/auth/otp/verify`,
passkey register/login endpoints, `/api/auth/passkey/referrer/list` and the session cookie
were the real server paths. All 10 checks passed:

1. Signed-out `POST /api/auth/passkey/referrer/register/options` → 403 `work_email_code_required`.
2. At 1280, `/sign-in?intent=referrer` shows **Use a passkey** beside the work-email code
   ([capture](signin-passkey-1280-full.png)).
3. Work-email-code sign-in reaches the save-passkey step
   ([capture](save-passkey-step-1280.png)).
4. Virtual authenticator saves one credential under the work-email account
   ([capture](passkey-saved-1280.png)); `/api/auth/passkey/referrer/list` answers 200 with 1.
5. Profile has fresh `workEmailVerifiedAt` and `workEmailDomain = acme.example`.
6. `/api/auth/otp/logout` clears the session.
7. **Use a passkey** signs into the same work-email account
   ([capture](passkey-signed-in-1280.png)).
8. Moving `workEmailVerifiedAt` to 31 days ago makes the passkey answer
   **"Enter your work-email code to continue"** with no session created
   ([capture](passkey-expired-1280.png)).
9. A fresh work-email code renews `workEmailVerifiedAt` to now.
10. After renewal, the same passkey signs in at 390px; the 390px sign-in page shows
    **Use a passkey** beside the mobile work-email code
    ([capture](signin-passkey-390-full.png)).

## What remains

- The 24 h Sentry watch follows the switch flip as monitoring and keeps nothing open (D-497).
- `QA-device-cloud` real-device BrowserStack coverage and the owner's own phone check remain
  separate rows (D-482); this branch does not claim a real-device check.
- Live acceptance is a post-deploy check on `skipwait.me` after the exact release lands.

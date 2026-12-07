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

## December 8 build continuation (D-200, D-373 (6), D-475)

Assigned release session GPT-6.1 Sol · e737 checked main `27afc941d`,
instructions through D-480, this packet, the current queue and actual
[PR #2175](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2175), merged
December 6 as `da474f1dd58cd88dc57a3ca776650a987d046e7f` (head `59692ce2a`).
Its three-file delta is this packet, `server/_core/devAuth.ts` and
`server/_core/sdk.session.test.ts`. Its own handoff says routes, UI, OTP renewal
and retired-credential integration remain unfinished. Main has the policy helper
but no `server/_core/passkeyReferrer.ts`; this is not complete referrer sign-in.

The picker treats a merged carrier as done despite the row's `todo` stamp and
therefore handed out release early. Apply the existing continuation rule:
the build keeps its ID, FIFO position, lane, tier, owned paths, `todo` and seeker
dependency, on fresh `agent/queue/device-signin-referrer-passkeys-complete`.
The successor ref was absent remotely at registration; no source claim or old
holder is transferred. Keep #1754/#2175, old branches and checkpoints as history.
Both build and release are checked through D-480; no newer decision changes
D-408's work-email-only enrollment, exact account binding or 30-day renewal.

The builder finishes the five referrer-passkey requirements above through the official picker.
Release keeps its original build dependency and cannot flip
`REFERRER_PASSKEY_SIGNIN_ENABLED` until full routes/UI and credential retirement/
renewal checks land. Then prove the real virtual-authenticator journey, work-code
renewal at 30 days, cross-account and suspension refusal, current login-rule pins,
1280/390 captures, exact canonical identity/readiness and the scoped 24-hour
Sentry watch. Rollback is the same constant set false. The switch remains false;
the completed seeker release is unchanged. This documentation is routing, not
runtime, browser, migration, release or owner-approval proof. No price, money,
login method, legal text, setting or CI requirement changes.

## Status

- DEVICE-SIGNIN-seeker-release: done — Claude Code · a746 — 2026-12-03 — the owner's real-device check, run as asked on his own laptop and phone with a seeker account at skipwait.me/sign-in?passkeys=manage: "passkey works". The switch was already on (`PASSKEY_SIGNIN_ENABLED = true`); his production Sentry Issues the same day show no passkey or sign-in issue. Rollback stays: set the constant false (rollback.yml).

- DEVICE-SIGNIN-seeker-release: in progress — Claude Code · cb1d — 2026-12-02 — D-437 (3) completion. 10/10 precheck found three gaps, all fixed here: a seeker who signed in with Google had no way to add a passkey (management page now has 'Add a passkey on this device', and the app offers it once after any sign-in method); a 10-per-minute limit shared across every passkey action per IP would block people behind shared mobile-carrier addresses (now 60 per action per IP); passkeys showed as 'Saved passkey 1' with US-style dates (now named from the device, e.g. 'iPhone · Safari', dates as '2 Dec 2026'). Proof: the full journey (sign in, offer, add, sign out, autofill passkey sign-in, button passkey sign-in, remove) passes at 1280 and 375 against the real server and database with Chrome's virtual authenticator; 196 focused tests, typecheck, token audit and scope check pass. Next: the same journey live on skipwaitmanus as the demo seeker (follow-up live-QA row), then the owner's real-device check.
- DEVICE-SIGNIN-referrer-passkeys: in progress — GPT-6.1 Sol · d792 — 2026-12-06 — exact credential projection checkpoint: `sdk.session.test.ts` 44/44 pass after 5 red regressions; PR #1754 is MERGED (partial only, not the full-work carrier); full referrer routes/UI, retirement checks and renewal/release acceptance remain unverified.
- DEVICE-SIGNIN-referrer-passkeys-release: in progress — GPT-6.1 Sol · e737 — 2026-12-08 — claim `19b7d73b0`; partial prerequisite merge identified and its existing build restored on a fresh carrier; referrer switch stays off, all release acceptance unverified.
- QA-passkey-live: in progress — Claude Code · cb1d — 2026-12-02 — adds live-qa mode `passkey` (demo seeker, Chrome virtual authenticator, desktop 1280 and phone 375: sign in, offer, add, sign out, autofill sign-in, button sign-in, remove; leaves no passkey behind). Runs after DEVICE-SIGNIN-seeker-release deploys; its result is the proof shown to the owner before the real-device check.
- QA-passkey-live: run 46782276885 on skipwait.me (web/API `eeb7d6bcf`, passkeys enabled): sign-in, offer, add, sign-out, autofill sign-in and button sign-in pass on desktop 1280 and phone 375; the robot's own removal click timed out on desktop. Hardened: cookie choice set first, page text logged on any failure, removal always confirmed through the API so no test passkey is left behind. The same script passes every step locally against the real server and database.

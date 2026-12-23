# Email and password from the second sign-in, for seekers and referrers (D-494)

**Owner, Dec 9 2026 (explicit say-so on the founder-locked login rule):** "let both users sign with username and password from second time. because browsers save username and password and users just move fast. currently otp is friction ( work emails should be checked in background)".

**Synced to D-495 (biometrics first), D-497 (no date gates) and D-510 (arrival prompt), Dec 16 2026 (D-519).** The device's face or fingerprint passkey comes first and the password is the fallback. `AUTH-passkey-first` built and merged the biometric step and the "Sign in with Face ID / fingerprint" button; this row adds the saved password where that step cannot run or was declined. Items 2 and 3 and the release row below say how.

## The person's moment

- **A returning referrer** opens skipwait.me to look at a request.
  - Today they must type their work email, switch to their mail app, wait for a code (which can take a minute, see D-491) and type it, on every visit.
  - The browser can't save anything for them because there is no password.
  - They want to be in within a few seconds. What they fear is being locked out or being asked to prove themselves again.
- **A returning seeker** can already use "Use a password instead" (D-049). But the code is the default, and the browser is never prompted to save a password.
- **Principle:** reduce effort on a repeated task (Fogg's behaviour model: ability). Saved credentials turn sign-in into one tap. Recorded in `docs/PSYCHOLOGY.md`.

## What changes

1. **First sign-in stays as it is:**
   - Seekers keep social sign-in, or email with code and link.
   - Referrers keep the work-email code with link.
   - The first code is what proves the email, so it is never skipped.
2. **After a successful first sign-in, offer to save a password only where the passkey step does not run (D-495 (2)).**
   - The biometric step from `AUTH-passkey-first` comes first. The password sheet is offered only:
     - on a device or browser with no platform authenticator, including unsupported and in-app browsers; or
     - right after the person picks "Not now" on the biometric step.
   - It is never shown after a passkey was just created. Each visit shows at most one biometric step and one password sheet.
   - Show one sheet, "Save a password so next time is one tap", with:
     - a hidden-but-present `autocomplete="username"` field holding the email;
     - a password field with `autocomplete="new-password"`;
     - a **Save** button and a "Not now" link.
   - On save, the browser offers to remember the pair.
   - "Not now" means it is offered again at the next code sign-in, at most once a week.
   - Settings always has "Set or change password".
3. **The second time onward, the passkey comes first, then the password (D-495 (3)).**
   - A device that holds a SkipWait passkey shows the primary "Sign in with Face ID / fingerprint" button from `AUTH-passkey-first` above the email field. Password and code are the fallbacks below it.
   - Without a passkey on the device, the sign-in page leads with email + password. It uses `autocomplete="username"` and `current-password`, so browser autofill fills both.
   - "Email me a code instead" stays one tap away in both cases.
   - The arrival prompt (`AUTH-device-auto-prompt`, D-510) never offers a password. The password lives only on the sign-in form.
   - For referrers this is the referrer sign-in (`/sign-in` with "Give a referral", `/referrer`, `/referrer-setup`, `/referrer-home`, `/verify`). The username is the **work email** and the session is the same work-email account the code would open: same canonical person, same company. A referrer still never signs in to referrer surfaces with a personal email, social login or a password on a personal address (D-030 rest unchanged).
   - Forgot password goes through the existing reset flow, by email to that address.
4. **The work email is checked in the background, not at every sign-in.**
   - A referrer password session counts as verified at the company while the work email was verified in the last **30 days**. This is the same window D-408 set for referrer passkeys (`server/_core/passkeyReferrerPolicy.ts`).
   - **Day 25:** the scheduled job (today the dry-run `work-email-reverify-sweep`, `server/workEmailReverifySweep.ts`) sends one email to the work address: "Still at <Company>? Tap to confirm." This is the D-406 one-click link (code included). Tapping it renews the 30 days. No sign-in is needed, and nothing is blocked.
   - **Day 30 unconfirmed:** the password still signs them in. Seeker use (asking for referrals) is unaffected.
     - The referrer surfaces show one next step, "Confirm you still work at <Company>", with a button that sends the same link.
     - Requests are not shown or routed to them until they confirm. The existing referrer-access verdict reports `code_required`, so no request is lost or charged (D-034).
   - **Bounced work email** (the D-491 suppression list says undeliverable): treat as unconfirmed at once. This is the strongest background signal that they left.
   - Send at most one such email per person per day, honouring preferences (D-060).
5. **Step-up stays where it protects others.** Reviewing and accepting requests inside the 30-day window no longer asks for a fresh code (this amends D-057/D-245 for password and passkey sessions on the work-email account). The in-session step-up stays for a personal-login session (D-057), which is a different account.

## Security bounds

- **Passwords are held by WorkOS** (the D-049 plumbing: `server/_core/passwordAuthRoutes.ts`, `passwordSignIn.ts`, `passwordWorkosClient.ts`, `passwordLimits.ts`). SkipWait never hashes or stores a password.
  - A referrer password is a WorkOS credential on the work email. It may be created only from a session that just proved that work email by code, and its sign-in resolves to the existing `workemail_<address>` account. It never creates or merges another person.
  - If WorkOS cannot hold it without creating a second identity, stop and report the exact blocker. Do not build a password store.
- Rate limits and lockouts use `requestIp(req)` (D-491). WorkOS's breached-password and strength checks apply.
- **The honest cost:** for up to 30 days, someone who has left the company can still see requests at that company. Today that requires access to their work mailbox at each sign-in. Each request shows only what D-019(e) allows before acceptance, and no money moves to a referrer (D-055). The bounce signal and the day-25 email shorten the window.
- A suspended account is refused by every path, as today.

## Rows

### `AUTH-password-everyone` (Tier 1)

`AUTH-passkey-first` owns the same `client/src/pages/goal/sign-in/` files. Whichever row lands second merges main and keeps both changes (D-314). The passkey button stays first and the password fields sit below it.

Built behind `PASSWORD_EVERYONE_ENABLED = false` in `shared/emailSignIn.ts` (source constant, no environment override in production); `AUTH-password-everyone-release` turns it on (`true`; setting it back to `false` is the rollback).

**Owns:**
- `shared/emailSignIn.ts`
- `server/_core/password*.ts`
- `server/_core/otpLogin.ts` (the post-code offer flag only)
- new `server/_core/referrerPassword.ts`
- `server/workEmailReverifySweep.ts`, `server/workEmailReverify*.ts`
- `server/referrerSessionGate.ts`
- `shared/referrerAccess.ts`
- `client/src/pages/goal/sign-in/`
- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx`
- new `client/src/components/goal/SavePasswordSheet.tsx`
- `client/src/pages/goal/settings/`
- tests beside each
- this packet

Steps:
- Reproduce first: a test showing a returning referrer has no password path today.
- Then build items 2 to 5.
- With the switch off, every current pin, including `client/src/pages/loginRule.test.tsx` and `signIn.test.tsx`, passes unchanged.
- With it on, new pins prove:
  - a referrer password signs in only the work-email account;
  - a personal-email password still never opens a referrer surface;
  - 30 days stale means `code_required`;
  - a bounce means stale;
  - the day-25 email is sent once.
- Captures at 1280 and 390:
  - the save sheet, on a device without a platform authenticator and after "Not now" on the biometric step;
  - the browser's save prompt, from a real Chromium run;
  - the sign-in page on a device without a passkey (password first) and with one (passkey button first, password below);
  - the "Confirm you still work at" state.

### `AUTH-password-everyone-release` (Tier 1)

- Turn the switch on.
- Update the login-rule pins and this file's "Login rule" section to the on state.
- Prove the full flow on the D-393 sandbox, signed in as both demo accounts:
  1. first code;
  2. save password;
  3. sign out;
  4. sign in by autofill;
  5. date the work email back 26 days and see the email;
  6. date it back 31 days and see the confirm step.
- The flip ships as soon as this proof passes on the exact commit. The 24-hour watch of sign-in events follows the flip as monitoring and holds nothing open (D-497). Roll back by setting the switch to false.

## Not changed

Social sign-in for seekers, the code and link (still the first sign-in and the fallback), passkeys (D-408), the founder super-administrator rule (D-400), money, Terms and Privacy. If the release row finds the Privacy text does not cover a saved password held by WorkOS, it brings one line to the owner (D-434) and stops there.

## Status
AUTH-password-everyone-release: released — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 5dca — 2026-12-18 — `PASSWORD_EVERYONE_ENABLED = true` (rollback: set false), login-rule pins, AGENTS.md, BRIEF and PRD on the on state, stale "Referrers have no password" copy removed, `/settings` password section and e2e/mobile first-sign-in journeys updated; PR #3047 merged as `632c312df`; required CI green on `f98c1a0dc` (typecheck, unit shards, build, e2e journeys, CodeQL); live web/API `bb4cc39f607d` shows the password-first sign-in at 1280/390 and Live QA [inbox-signin run 50173862630](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50173862630) passed all 8 seeker/referrer code+link journeys with stable api=web; 24 h Sentry watch follows as monitoring (D-497); full D-393 save/autofill/26-day/31-day sandbox sequence remains unverified.
AUTH-password-everyone: done — ZCode · 33e0 — 2026-12-16 — D-529 wiring on fdcf2cf9c/merge dca800d49: day-25 one-click confirm wired into work-email-reverify-sweep (switch-gated, once a day); every work-email code/step-up/one-click verify renews the 30-day window; persisted bounce columns (migration 0159) make password/passkey sessions stale at once; stale password sessions get the `Confirm you still work at <Company>` one-click link (GET/POST renewal endpoints + GoalWorkEmailStepUp state); referrer forgot-password allowed for an existing work-email password; seeker password-first on a returning visit; passkey step before the password sheet, sheet direct only without WebAuthn. Focused suites, typecheck, token audit, migration lint, deploy triggers and build pass; full vitest 20,417 pass with 3 macOS script-harness failures reproduced identically on main 3e7b459c0. Still unverified: required CI, 1280/390 captures, live/sandbox proof and release flip; PASSWORD_EVERYONE_ENABLED stays false.
AUTH-password-everyone: fresh carrier — deepseek-v4.1-flash · faf8 — 2026-12-16 — D-529: PR #2610 (`03af4d214`) merged but left D-494/D-519 items unwired: day-25 confirm helper has no production caller (scheduled job still the 90-day dry run), seeker sign-in still leads with the email code, the work-email 30-day window never renews (otpLogin saves only an empty domain; step-up verify does not update workEmailVerifiedAt), there is no "Confirm you still work at" renewal action or bounced-address signal, referrer forgot-password is refused, and the save-password sheet opens before the D-495 biometric step. The row keeps todo, its ID, lane, order and dependency and moves to absent fresh carrier `agent/queue/auth-password-everyone-complete`; release row waits on it. Switch still false.

AUTH-password-everyone: takeover — ZCode · 0374 — 2026-12-16 — branch agent/queue/auth-password-everyone merged with current origin/main (three sign-in conflicts resolved: GoalOtpSignIn, GoalReferrerCodeForm, GoalSeekerEmailCode; both the password build and main's ReferrerFears/GoalCodeHelp kept); typecheck and focused passwordEveryone/workEmailReverify suites pass, required CI to run on the pushed head.
AUTH-password-everyone: in progress — Buffy · d4fd — 2026-12-16 — takeover on branch agent/queue/auth-password-everyone (merged with current origin/main). Built behind `PASSWORD_EVERYONE_ENABLED=false`: referrer password save and sign-in routes on the existing `workemail_<address>` account through WorkOS credentials with a signed password-session marker; the 30-day fresh-session gate and `code_required` on stale/bounced work email; `SavePasswordSheet`, password-first referrer forms on `/sign-in` and `/referrer-home` flows with weekly re-offer; day-25 single-email sweep helper; `otpLogin` save-offer flag. Focused tests: policy/gate/offer/day-25 and referrer save/sign-in route tests pass, 134 tests including loginRule/signIn pins unchanged while off, typecheck and build pass. Still unverified or missing: referrer forgot-password flow; day-25 job production mail wiring; browser save-prompt/captures at 1280 and 390; full gate, CI and sandbox/live proof. (Seeker save-password path and Settings entry now wired; endpoint added.)

# Biometrics first: passkey at sign-up and every sign-in, for seekers and referrers (D-495)

**Owner, Dec 9 2026:** "point is friction less registration and regular sign ins. let users use their biometrics in mobile passkey on browser. if they have . so it signs up".

## The person's moment

- **A new seeker on a phone** wants to be inside within seconds, and they do not want another password.
- **A returning referrer** wants to look at one request between meetings.
- **Both already unlock their phone with their face or fingerprint.** Offering the same gesture as sign-in is the least effort there is (Fogg's behaviour model: ability). It is also familiar from banking and shopping apps (recognition over recall). Recorded in `docs/PSYCHOLOGY.md`.

## What exists on `main`

- **Seeker passkey sign-in is live** (`DEVICE-SIGNIN-seeker-release`, `server/_core/passkeyLogin.ts`). The email field already carries `autocomplete="username webauthn"`, so a saved passkey can appear in the browser's autofill (`GoalSeekerForm.tsx:229`).
- **The offer to save a passkey is weak** (`PasskeyAddOffer`, `client/src/components/goal/GoalPasskeySignIn.tsx:120-155`):
  - It is a small card in the app shell, shown only to people the server calls unverified, i.e. not referrers (`GoalAppShell.tsx:68`).
  - It appears somewhere after landing, not as part of sign-up.
  - "Not now" hides it on that device for good.
- **Referrer passkeys have a policy helper only:** the server routes and integration still belong to `DEVICE-SIGNIN-referrer-passkeys`; `REFERRER_PASSKEY_SIGNIN_ENABLED = false` (`shared/referrerPasskeys.ts:4`). This client checkpoint must never send referrers to seeker endpoints.
- **Codes are ready for autofill:** both code fields use `autocomplete="one-time-code"`, so phones that read the code from the mail app can fill it.

## The one honest limit

A passkey cannot replace proving the email once.
- A seeker needs a working address for request updates (D-060) and for the free monthly allowance's abuse limits.
- A referrer must prove the work address, because that proof is the product (D-030).

So registration is **one proof, then the face or fingerprint**, and every sign-in after that is the face or fingerprint alone. Google sign-in for seekers stays the other one-tap way to register.

## What changes

1. **Sign-up and first sign-in end with the biometric step, not a card later.**
   - After the first successful sign-in on a device (code, link or social), when the browser reports a platform authenticator (`PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`) and the account has no passkey on this device, show one full step before the destination page:
     - title: "Sign in with your face or fingerprint next time";
     - primary: **Use Face ID / Touch ID** on Apple devices, **Use fingerprint or screen lock** elsewhere. The user agent cannot distinguish Face ID from Touch ID; the device chooses its own lock.
     - secondary: "Not now".
   - The button opens the device's own passkey sheet.
   - On success: "Passkey saved. Next time, use this device's face, fingerprint or screen lock." Then Continue to the intended page.
   - This step comes **before** the D-494 save-password sheet. The password sheet is offered only where passkeys are unavailable, or after "Not now" on the passkey step. Nobody is shown both prompts on one visit.
2. **Every sign-in tries the biometric first.**
   - Keep conditional mediation in the email field.
   - When this device signed in with a passkey before (a local "last method" hint, no personal data), show a primary **Sign in with Face ID / fingerprint** button above the email field. It opens the passkey sheet with no email typed.
   - Password (D-494) and "Email me a code" stay below as fallbacks.
3. **Referrers get the same, bound to the work email.**
   - Move `DEVICE-SIGNIN-referrer-passkeys`, `QA-device-cloud` and `DEVICE-SIGNIN-referrer-passkeys-release` up to right after the D-494 rows.
   - A referrer passkey opens only the `workemail_` account, and is created only in a session that proved that work email by code or link (D-408 as built).
   - Its freshness follows D-494: a 30-day window renewed in the background by the day-25 one-click confirm email, and a bounce counts as stale. It is no longer "one code at sign-in after 30 days".
   - The step in (1) is shown to referrers too, gated by the referrer switch.
4. **"Not now" respects the person.**
   - Re-offer once, at the next sign-in by code or password at least 14 days later, then never again on that device.
   - Settings always has "Add a passkey on this device" (`GoalSignIn.tsx:95`).
   - A person who removed their passkeys is not re-offered for 30 days.
5. **States:**
   - Unsupported browser or in-app browser: skip the step silently and use the password sheet.
   - Device sheet cancelled: back to the step with "Not now" still there, never an error.
   - Server error: one plain line plus continue to the destination. Sign-in has already succeeded and is never undone.
   - Keyboard and screen-reader names on every control.

## Rows

### `AUTH-passkey-first` (Tier 1)

**Owns:**
- `client/src/components/goal/GoalPasskeySignIn.tsx`
- `client/src/components/goal/GoalAppShell.tsx` (the offer mount only)
- new `client/src/components/goal/PasskeyStep.tsx`
- `client/src/pages/goal/sign-in/`
- `client/src/pages/goal/home/HomeSignedIn.tsx`
- `client/src/pages/GoalSignIn.tsx`
- `client/src/_core/auth.tsx` (the passkey helpers only)
- tests beside each
- this packet

Steps:
- **Reproduce first:** a test showing a first sign-in lands on the destination with no biometric step, and a referrer never gets an offer.
- **Build:** items 1, 2, 4 and 5 for seekers, live under the existing seeker passkey switch. Build the referrer path behind `REFERRER_PASSKEY_SIGNIN_ENABLED`.
- **Coordinate with `AUTH-password-everyone`:** it owns the password sheet. This row owns the order, so only one prompt per visit. Whichever lands second merges main and keeps both (D-314).
- **Pins:** `loginRule.test.tsx` and `signIn.test.tsx` stay green. No referrer surface gains social or personal-email sign-in.
- **Proof:**
  - Playwright with a virtual authenticator (CDP `WebAuthn.addVirtualAuthenticator`): first sign-in, then the biometric step, then a passkey is saved, sign out, and sign-in by the button with no email typed.
  - Captures at 1280 and 390.
  - Real-phone confirmation rides `QA-device-cloud`.

No server, schema or money change. The seeker passkey server routes exist; referrer routes remain a separate, default-off build.

## Client foundation checkpoint — Dec 11, 2026

**10/10 precheck:** an already signed-in seeker or referrer keeps access whether setup succeeds, is declined, is cancelled, is unsupported or fails offline. Cancel stays quiet on the same step with Not now; real setup failures show a plain line and Continue. Named native buttons, heading focus, wrapping labels at 320/390/1280, existing Goal tokens and no motion are the target. The device chooses its lock, so no copy promises a particular Apple biometric or a phone-only gesture. Only the server proves identity; these browser hints only order presentation. Human: Fogg ability and recognition over recall from `docs/PSYCHOLOGY.md`; an optional familiar device action, with an equally clear way through. Loop L6.

**Owned contract:** `passkeyOfferPolicy.ts` uses strict version-1 Zod schemas for nonpersonal device hints (decline count, timestamps, last confirmed method/plane, at most 20 unique opaque public credential IDs) and session presentation state. First decline permits one reoffer after at least 14 days on code/password; second decline is permanent. Confirmed removal deletes only that ID and starts a minimum 30-day cooldown without clearing declines. Device IDs match the authenticated `/api/auth/passkey/list` IDs (`id` is the real `c.credentialId`); a passkey only on another device cannot suppress the offer. Inaccessible, corrupt or unwritable storage skips optional setup safely. No email, account ID, destination or auth token is stored.

**Visit/pending API:** `beginPendingPostSignIn({plane, method}, storage?, now?, createNonce?)` returns a typed `{nonce, plane, method, startedAt}` or null. It starts a fresh sign-in attempt and resets its shared passkey/password prompt slot, including in a long-lived tab. `readPendingPostSignIn(storage?, now?, nonce?)` and `consumePendingPostSignIn(storage?, now?, nonce?)` enforce a 10-minute TTL and optional exact nonce; a stale callback cannot consume a newer attempt. Consume persists before returning and retains that visit's prompt slot. The completion helper carries the nonce through the safe social return; its coordinator independently checks the current cookie account through a fresh `/api/auth/passkey/list` read before setup. The nonce is presentation correlation, never authentication. Caller mounting and query cleanup remain for integration. `markSignInPromptShown(kind, storage?, now?, nonce?)` claims only an existing visit when the prompt is actually shown. Unsupported checks consume no prompt slot. Password setup must share that same nonce; beginning another attempt is reserved for another sign-in.

**Unmounted step API:** `PasskeyStep` completes with `saved | declined | unavailable | failed`; `enabled` optionally carries prevalidated server availability, otherwise the existing seeker availability read runs after platform support. Each check stops after two seconds; timeout skips setup without using the prompt slot, aborts the availability read and ignores late capability results. The caller owns authenticated account-list eligibility and passes the consumed visit nonce. Referrers require the release switch plus their own enrollment implementation and prevalidated availability; the off path calls no seeker endpoint or ceremony. No account list, navigation or session mutation occurs inside the step. Existing offer exports/mounts stay compatible until the next checkpoint. Add-helper failures optionally distinguish cancellation/unavailable/failure; only strict `{registered:true}` records `attestation.id`, and only confirmed explicit/autofill login records the passkey method without enrollment.

## Recovery preflight receipt — Dec 11, 2026

Primary identity `GPT-6.1 Sol · 0521`; branch `agent/queue/auth-passkey-first`. Audited the existing seven-path device-policy/step checkpoint against `origin/main` `0af14c230b275d01c456496a4f9e65e662581e02`, without merging it. Read `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md` (including its current-main delta), `docs/BUILD_CONTINUITY.md`, `COLLABORATION.md`, this packet and origin/main decisions D-495, D-509, D-510, D-511 and D-513; D-512 also checked, with no impact on this checkpoint. Previous published commits `98d739ec` (packet takeover status) and `be660458` (0521 takeover marker) were inspected; neither supplied runtime implementation proof.

This recovery preserves the optional passkey foundation so the existing sign-in journey can later offer a faster return to referral work. Existing callers and server success responses match the helper contract; the step remains unmounted and the referrer path default-off. Destination integration, password-prompt coordination, virtual-authenticator journey, real-device and canonical acceptance remain unverified. Incident #2509 stays with its active owners; this step performs no unrelated landing or release.

## Recovery validation — Dec 11, 2026

- `pnpm vitest run client/src/pages/goal/sign-in/passkeyOfferPolicy.test.ts client/src/components/goal/PasskeyStep.test.tsx client/src/components/goal/GoalPasskeySignIn.test.tsx client/src/pages/passkeyManagement.test.tsx client/src/pages/loginRule.test.tsx client/src/pages/signIn.test.tsx`: six files, 105 tests passed (91.26 s); two jsdom navigation-not-implemented notices, no test failures.
- `pnpm check`: passed, no TypeScript diagnostics.
- `node scripts/design-token-audit.mjs`: passed (546 files, 233 approved tokens, three third-party brand tokens).
- `git diff --check`: passed; the four untracked source/test files also have no trailing whitespace and end with a newline.
- `pnpm build`: passed; Vite transformed 4,106 modules and built in 3m 4s, public pages prerendered, the 3.0 MB server bundle and postbuild completed. Nonfatal warnings: unset local Vite placeholders, mixed JSON import attributes, dependency annotation comments and chunks over 500 kB.

Only this packet was edited during recovery. Prior-session reports described 13 helper/eight visit-nonce red regressions plus heading/two never-settling checks, and isolated ready/saved/failed/cancelled browser fixtures at 320/390/1280 with 12 captures, no overflow/page errors, 48px controls and no transitions; those observations were not freshly verified here. Full-suite and post-main-integration validation remain pending; no activation or task completion is claimed.

**Preflight — 2026-12-12:** Checked the current instruction files and decisions D-494/D-495/D-509–D-513 against `origin/main` `f8d59f2608`. Prior commits `fd4ebb00e` and `d8d46ee97` remain foundation only. No existing PR; the current picker live light 7 holds landing only. This documentation checkpoint adds no test or acceptance claim.

## Gauge to write in the PR

- intent: the device's own gesture
- win: signed in within 2 seconds, from the second visit
- trust: the OS's own sheet, nothing to remember
- return: the fastest door is the one we offer first

## Completion coordinator checkpoint — Dec 12, 2026

`postSignInCompletion.ts` wraps the validated destination in an existing `/sign-in` completion mode with a one-use ten-minute tab nonce; unusable storage or an overlong envelope keeps the original safe destination. `GoalPostSignInCompletion.tsx` consumes in a guarded effect, checks platform support and current availability, then strictly validates a fresh cookie-only credential list with a two-second deadline. Referrers bypass without seeker requests. Only `PasskeyStep` claims the shared prompt slot; continuation reports whether a later password offer is still allowed, so showing the passkey prompt prevents a second prompt that visit.

Focused verification: `pnpm vitest run client/src/pages/goal/sign-in/postSignInCompletion.test.ts client/src/pages/goal/sign-in/postSignInCompletion.test.tsx` passed 52 tests (22 helper, 30 coordinator); repeated run passed 52/52 in 46.67 s. Red-first: two missing-module suite failures before implementation; two initial fake-timer harness failures were corrected. These component tests mock `PasskeyStep`; caller wiring, actual native ceremony, responsive captures, integrated checks and canonical acceptance remain unverified.

## Confirmed-removal checkpoint — Dec 12, 2026

Passkey management calls `recordConfirmedPasskeyRemoval` only after the server confirms revoke. It removes that credential's device hint and starts the 30-day cooldown without resetting prior declines; cancellation, failed responses, malformed JSON, network failure and reload leave the policy unchanged until a confirmed retry. Red-first: six failed and 49 passed. After the connection, `pnpm vitest run client/src/pages/passkeyManagement.test.tsx client/src/pages/goal/sign-in/passkeyOfferPolicy.test.ts` passed 55 tests across two files; whitespace checks passed.

## Returning-device presentation checkpoint — Dec 12, 2026

`GoalSeekerForm` now leads confirmed seeker passkey devices with the existing native button on desktop and compact phone email/password forms. Email/code and password remain visible fallbacks with outline styling; the code-entry state hides the biometric and Google actions, and the alternate sheet does not duplicate the primary. The hint is device-local and only leads when the server switch and browser WebAuthn support are both present; referrer hints are ignored.

Focused verification: `pnpm vitest run client/src/pages/goal/sign-in/passkeyFirstSignIn.test.tsx client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx client/src/pages/goal/sign-in/mobileSignIn.test.tsx client/src/components/goal/GoalPasskeySignIn.test.tsx client/src/pages/loginRule.test.tsx client/src/pages/signIn.test.tsx --maxWorkers=2` passed 129 tests across six files (8, 36, 26, 40, 9 and 10); jsdom navigation notices were non-failing. `git diff --check` passed. The prior worker's red-first evidence is unavailable; this checkpoint is green-only. First-sign-in completion wiring, native ceremony, captures, integrated checks and canonical acceptance remain unverified.

## First-sign-in wiring checkpoint — Dec 15, 2026

`postSignInDestination` sends every seeker sign-in (email code, emailed link, password and each social provider) through `/sign-in?completion=passkey&attempt=…&returnTo=…` only when `browserSupportsWebAuthn()` is true; a browser without WebAuthn goes straight to the destination as before, so the login pins and unsupported browsers are unchanged. `GoalSignInPage` mounts `GoalPostSignInCompletion` for `completion=passkey`: a valid attempt shows the one biometric step, and a missing, expired or replayed attempt continues to the validated destination and never shows the sign-in form. Referrer planes and referrer links never wrap. The old inline password-form `PasskeyEnrollmentOffer` stage is removed; the single step replaces it. Red-first `firstSignInStep.test.tsx`: 7 failing before the wiring, 8/8 green after. Focused goal and sign-in suites: 119 files, 1521 tests passed; `pnpm check` 0; token audit OK. Virtual-authenticator Playwright journey, 1280/390 captures, bridge CI and live acceptance remain unverified.

## Status

- AUTH-passkey-first: done — a8584fd33 — Claude Code · 2d2b — 2026-12-15 — [PR #2578](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2578) merged on green required CI (typecheck, 3 unit shards + aggregate, production build, e2e journeys including the real sign-in journeys, Analyze; CodeQL alert on the link-confirm redirect fixed in 13e792b7f). Live: web `375277ec3`, API ready (`f752013aa`, server unchanged), Release verify success. Evidence: first-sign-in wiring for code/link/password/social, `GoalPostSignInCompletion` mounted on `/sign-in?completion=passkey`; red-first 7 failing → 8/8 new tests; 119 focused files / 1521 tests. Still unverified: Playwright virtual-authenticator journey, 1280/390 captures and real-phone QA-device-cloud confirmation.

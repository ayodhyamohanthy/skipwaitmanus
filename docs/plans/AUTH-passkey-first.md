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
- **Referrer passkeys are built-to-spec but parked:** `DEVICE-SIGNIN-referrer-passkeys` and its release sit at queue position 99, behind `QA-device-cloud`. `REFERRER_PASSKEY_SIGNIN_ENABLED = false` (`shared/referrerPasskeys.ts:4`).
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
     - primary: **Use Face ID** on Apple devices, **Use fingerprint or screen lock** elsewhere, chosen from the platform and never claimed falsely;
     - secondary: "Not now".
   - The button opens the device's own passkey sheet.
   - On success: "Done. Next time, just look at your phone." Then continue to the page they were going to.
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

No server, schema or money change. The passkey server routes exist.

## Gauge to write in the PR

- intent: the device's own gesture
- win: signed in within 2 seconds, from the second visit
- trust: the OS's own sheet, nothing to remember
- return: the fastest door is the one we offer first

## Status

- AUTH-passkey-first: in progress — takeover ZCode GPT-6.1 Sol · 80d5 — 2026-12-11 — prior claim/status work preserved; integrated head 4a120f72d; implementation/tests/virtual-authenticator/captures/live acceptance remain unverified.

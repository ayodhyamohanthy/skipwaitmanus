# AUTH-device-auto-prompt: the device offers its saved account from the first visit (D-510)

**The owner, Dec 10 2026:** "i want users to login automatically with their device saved credentials. ( like alibaba,flipkart popus up signed in device saved emails and user just clicks on email and biometric face id or thumbprint) starting from first visit".

**Who and when.** A seeker opens skipwait.me on their phone or laptop, often from a link. They don't want to type an email or wait for a code. They trust a sheet their own device or Google shows more than a form on a site they have just met.

## Build (seeker surfaces, signed out)

1. **A device that already has a SkipWait passkey.** On any signed-out page load, request it with WebAuthn mediation `conditional` on every email field. Where the browser offers it (Chrome's `immediate` mediation, with a feature check), the device's own passkey sheet appears on arrival. Face ID or a fingerprint signs in; no email is typed. This builds on the released seeker passkey sign-in (`DEVICE-SIGNIN-seeker-release`) and `AUTH-passkey-first`.
2. **A device with no passkey yet, including the very first visit.** Show the browser's own account chooser for Google (Google Identity Services One Tap, using FedCM where the browser supports it): "Continue as <email>". One tap signs in. Google sign-in is already a seeker method (D-030). Verify the Google ID token on the server (signature, audience, `email_verified`) and finish through the existing WorkOS user and canonical-person path (D-030, the identity rules in AGENTS.md: exact alias first, verified email only). Never create a second identity store. Right after, `AUTH-passkey-first`'s step offers Face ID or a fingerprint for next time.
3. **Browser-saved passwords** (D-494) keep `autocomplete="username"` and `current-password`, so the browser's saved-account chooser also works on the form.
4. **Never pester.** Show the prompt at most once per visit. After a dismissal, show nothing for 14 days on that device (FedCM's own cooldown also applies). Never on a page where a seeker is mid-request. Never while signed in.

## Referrers (login rule, D-030 and D-408)

No Google, password or personal email on any referrer surface. A referrer's device gets only its work-email passkey prompt (`DEVICE-SIGNIN-referrer-passkeys`), and only on referrer surfaces. A device with no referrer passkey sees no automatic prompt there.

## Owner steps (provider dashboard, D-434)

Create a free Google Cloud OAuth web client ID for One Tap with authorised origins `https://skipwait.me` and `https://www.skipwait.me`. Its public client ID becomes `VITE_GOOGLE_ONE_TAP_CLIENT_ID`; the server checks the same audience. No secret is involved and nothing is spent. Build and test everything with a test client ID first; the switch `DEVICE_AUTO_PROMPT_ENABLED` starts off.

## Proof

- Playwright virtual-authenticator journeys: a returning passkey on arrival, conditional autofill, and the 14-day dismissal.
- One Tap token verification tests: wrong audience, expired token, `email_verified: false`, a known alias and a new person, each landing on the right canonical person.
- Login-rule pins (`client/src/pages/loginRule.test.tsx`, `signIn.test.tsx`) green, with a new pin: no One Tap or FedCM on any referrer surface.
- Captures at 390 and 1280.
- A real-device check by the owner (iPhone Face ID, Android fingerprint) before the release row flips the switch.

## Status

- `AUTH-device-auto-prompt`: unverified — GPT-6.1 Sol · 52fd — 2026-12-11 — [official takeover and local-environment handoff](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7608615096); prior checkpoint `5bdc965bb` is status-only, shared Vitest execution denied (`EPERM`/126), intermittent `ENOSPC` prevented reliable edits; no runtime, tests, captures or activation claimed.
- `AUTH-device-auto-prompt-release`: todo

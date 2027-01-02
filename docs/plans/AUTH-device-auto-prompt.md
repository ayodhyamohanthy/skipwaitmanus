# AUTH-device-auto-prompt: the device offers its saved account from the first visit (D-510)

**The owner, Dec 10 2026:** "i want users to login automatically with their device saved credentials. ( like alibaba,flipkart popus up signed in device saved emails and user just clicks on email and biometric face id or thumbprint) starting from first visit".

**Who and when.** A seeker opens skipwait.me on their phone or laptop, often from a link. They don't want to type an email or wait for a code. They trust a sheet their own device or Google shows more than a form on a site they have just met.

## Build (seeker surfaces, signed out)

1. **A device that already has a SkipWait passkey.** On any signed-out page load, request it with WebAuthn mediation `conditional` on eligible email fields, subject to the browser's UI; this is the supported automatic path. Face ID or a fingerprint signs in; no email is typed. This builds on the released seeker passkey sign-in (`DEVICE-SIGNIN-seeker-release`) and `AUTH-passkey-first`.

   **Documented browser limit, not a change to the owner's arrival goal.** [Chrome's Immediate UI documentation](https://developer.chrome.com/docs/identity/immediate-ui-mode), curl-read Dec 11 2026, specifies `getClientCapabilities().immediateGet` and `credentials.get({ publicKey, uiMode: 'immediate' })`, not `immediate` mediation. It requires an explicit user gesture, cannot run on arrival or probe passkey existence, and does not support `AbortSignal` cancellation. It can serve an explicit passkey button where supported. Browser capability support never proves a saved passkey is present, and no prompt never proves one is absent. Arrival selection between conditional WebAuthn and One Tap/FedCM, including how the 14-day dismissal rule is observed when FedCM withholds dismissal information, still needs bounded composed policy proof; never infer support → passkey presence.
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

## Implementation and proof receipt — Dec 11 2026

- **Baseline and prior history.** GPT-6.1 Sol · 592d integrated main `82f16f0f` at `f5b547fcc`; the preflight checked current instructions and decisions through D-513. Prior `5bdc965bb` / `a7a8be0de` were docs-only checkpoints; the previous session recorded Vitest denied (`EPERM`/126) and intermittent `ENOSPC`, without runtime proof.
- **Local verifier checkpoint.** The unmounted Google verifier exports `createGoogleOneTapVerifier({ clientId, getKey?, clock? }).verify({ credential, nonce })`. Real local RS256 tests: 78 passed in 3.81 s. The initial missing-module red run failed 1 file and ran 0 tests. This checkpoint mounts no route and issues no session.
- **Suppression and storage checkpoint.** `classifyDevicePromptSurface` and `canAttemptDeviceAutoPrompt` keep the source switch off and protect referrer intent, request handoffs and an explicitly active composer. `createDevicePromptStorage` reserves the visit synchronously and records only a marker and explicit-dismissal timestamp; denied or malformed storage stays quiet. The initial two missing-module suites failed; the focused rerun passed 154 tests (113 policy, 41 storage) in 8.45 s. Live intent/composer registration and provider coordination remain unimplemented.
- **Public-key config checkpoint — Dec 12 2026.** Declared blank `VITE_GOOGLE_ONE_TAP_CLIENT_ID` with its audience purpose, forwarded it explicitly through the Worker, and wired the Pages build to `${{ vars.VITE_GOOGLE_ONE_TAP_CLIENT_ID }}`. The focused config-contract selection passed 3 tests; no live value, activation/source-flag environment variable, route/client integration or browser proof was added.
- **WorkOS mapping checkpoint.** `createGoogleOneTapIdentityResolver({ client }).resolve(proof)` checks the documented global native Google-subject lookup before the reserved, hashed WorkOS external ID. Authoritative mailbox proof is required; conflicting mappings and email-only records refuse and require ordinary OAuth linking. `createGoogleOneTapWorkosClient` bounds and validates management replies. Its 54 mocked boundary tests passed in 7.01 s after an initial missing-module failure and a corrected parameterized-test fixture. No live management call was made. D-510 authorizes the Google authentication proof; management records supply identity mapping only. The [source/finalizer coordination question](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7616760048) remains a question, not a decision. Route/session composition is in progress and unverified.
- **Remaining proof.** Optional `pnpm check` timed out / was stopped with no compiler result. Integrated typecheck, build, required CI, browser journeys/captures and live acceptance remain incomplete. Referrer passkey runtime and `AUTH-passkey-first` are upstream work, unbuilt as inspected. `DEVICE_AUTO_PROMPT_ENABLED` stays `false` until composed proof, including the arrival/dismissal policy above and the existing owner real-device acceptance, passes; the release row remains `todo`.

## Status

- `AUTH-device-auto-prompt`: done — Buffy · d4fd — 2026-12-15 — landed in [PR #2581](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2581) (`fcceaa8f`) from `agent/queue/auth-device-auto-prompt`: added the availability + One Tap ceremony/verify routes (`server/_core/workosAuth.ts`, `index.ts`), the client coordinator (`client/src/components/auth/DeviceAutoPrompt.tsx`, mounted in `_core/auth.tsx`, live role intent from `GoalSignInPage.tsx`), conditional WebAuthn on eligible email fields (Chrome rejects `immediate` mediation), CSP allowlists for `https://accounts.google.com/gsi/` in the server and Pages middleware, route/orchestration/login-rule tests and `e2e/device-auto-prompt.e2e.ts`; switch stays off (`DEVICE_AUTO_PROMPT_ENABLED = false`). On `56d56e8e9`, e2e journeys, typecheck, production build, CodeQL and unit shards 2/3 passed; shard 1 hit an unrelated `postSignInCompletion.test.tsx` failure that passes alone. 390/1280 captures and live/real-device checks are unverified in this session.
- `AUTH-device-auto-prompt-release`: owner — DeepSeek V4.1 Flash · 4cf5 — 2026-12-16 — parked at `owner` (D-520 (2), D-434 (3)): the flip waits on owner-only items. (1) Create the free Google Cloud OAuth web client ID for One Tap with origins `https://skipwait.me` and `https://www.skipwait.me`, set it as the `VITE_GOOGLE_ONE_TAP_CLIENT_ID` repository variable (currently unset; Pages reads `vars.VITE_GOOGLE_ONE_TAP_CLIENT_ID`). (2) The owner's real-device check (iPhone Face ID, Android fingerprint). Checking the build: `AUTH-device-auto-prompt` landed in PR #2581 (`fcceaa8f`); the device-auto-prompt e2e runs in CI with the test client ID; flipping `DEVICE_AUTO_PROMPT_ENABLED` with an empty client ID is a no-op (the client returns before Google init), so the switch stays `false` and no branch change was made. Returns to todo in the change that records the owner's action.
- `AUTH-device-auto-prompt-release`: todo — Claude Code (cloud session) — 2026-12-16 — back to `todo` by D-525: the owner reports `VITE_GOOGLE_ONE_TAP_CLIENT_ID` set (unverified here: the proxy refuses the Actions variables API). First prove it from the next Pages build (a Google client ID in the built bundle), then run the virtual-authenticator and One Tap journeys with it; the owner's real-device check (iPhone Face ID, Android fingerprint) is the last step before `DEVICE_AUTO_PROMPT_ENABLED` turns on.
- AUTH-device-auto-prompt-release: switched on — Claude Code agent — 2026-12-17 — D-538 (owner: turn on what is built); proved the client ID live first (the live Pages bundle `/assets/index-B-tRIUr-.js` on https://skipwait.me bakes `5631685241-pcdph6cvnbdgft7bkn8rti3fo67cruld.apps.googleusercontent.com` into the One Tap coordinator), set `DEVICE_AUTO_PROMPT_ENABLED = true` in `shared/deviceAutoPrompt.ts`, and gave the API container the same public audience as the `VITE_GOOGLE_ONE_TAP_CLIENT_ID` wrangler var (it reached the server through no other path, so `/api/auth/one-tap/ceremony` would have answered 503); "ships off" tests became "ships on" with the `enabled: false` rollback path kept, plus a config pin on the wrangler audience; 20 focused vitest files (564 passed, 3 skipped, including the login-rule pins) and `pnpm check` passed. The owner's iPhone Face ID / Android fingerprint check, live captures and the 24 h Sentry watch follow the deploy; rollback is the switch back to false.
- AUTH-device-auto-prompt-release: done — f0417fb85 — DeepSeek V4.1 Flash · 0f24 — 2026-12-17 — takeover of Claude Code agent under D-538: merged origin/main through `7c263a314` (clean, including the e2e 0145 deploy-owned-table fix), added main's D-538 own entries, and supplied the Gauge/Agent evidence links ten-gate requires; scope-check 13/13 owned, `pnpm check`, design-token/migration-lint/deploy-trigger audits and focused suites green (194 node + 31 jsdom on Node 22); full local vitest 21002 passed with 3 pre-existing macOS env script failures; required CI on the merged head follows, live 1280/390 captures, Sentry watch and the owner's iPhone Face ID / Android fingerprint check follow the deploy (D-538); rollback is `DEVICE_AUTO_PROMPT_ENABLED = false`.
- TECH-one-tap-sign-in-fix: done — DeepSeek V4.1 Flash · 94aa — 2026-12-17 — branch `agent/claude/one-tap-sign-in-fix` (merged head `7394bd48b`): keeps main's #2918 real WorkOS email→identities exact GoogleOAuth lookup; an existing-account conflict answers 409 with an internal `/api/auth/workos/sign-in?provider=google&login_hint=<email>&returnTo=<safe>` continuation; every client failure path now shows why (ceremony, script load, initialize, verify, network) and follows `redirectTo` conflicts; cookie-consent dialogs no longer count as a request in progress; `itp_support: true` lets Safari show the prompt; the 14-day quiet starts only on an explicit dismissed moment (never a skipped moment, a returned credential or a passkey cancel); includes TECH-one-tap-provider-code (closed Sentry `stage`/`upstream` on each 503). Focused suites 290 tests and `pnpm check` pass; required CI, 1280/390 captures, live check and owner device checks follow the merge (unverified here).

## ONE-TAP-phone-tap-first (2 Jan 2027, owner): on a phone the prompt waits for the Sign in tap

The owner chose the recommended option on 2 Jan 2027 at 16:21 IST, after the phone prompt was reported covering the
search field: **on a phone the Google One Tap prompt no longer appears on its own; it waits until the visitor taps
Sign in, so the hero search field is never covered. Desktop keeps the automatic prompt.** The decision file is
`docs/decisions/D-PENDING-one-tap-phone-tap-first.md` (id assigned at land).

What it changes in this packet's build:

- **A phone** is the width this app already calls a phone, `(max-width: 640px)`, or a viewport 500px or shorter
  (a phone turned sideways): `isPhoneViewport` in `shared/deviceAutoPrompt.ts`. `oneTapPromptAllowed` is the one
  place the rule is applied.
- **On a phone a signed-out arrival asks Google for nothing** - no availability call, no ceremony nonce, no script,
  no prompt - and spends no visit, so the tap later in the same visit can still start it. The tap on a Sign in control
  arms the prompt, and it starts on the page that tap opens; a direct load of `/sign-in` counts as the tap.
- **Desktop (641px and wider, taller than 500px) is unchanged**, including once per visit and the 14-day quiet.
- **The 23 Dec floor stands**: below 390px no prompt is asked for, tap or no tap.
- **The saved-passkey path is unchanged**: conditional WebAuthn on an eligible email field is the browser's own UI and
  cannot cover the search field.

Proof in the same change: `shared/deviceAutoPrompt.test.ts` and `client/src/components/auth/deviceAutoPrompt.test.tsx`
(the policy, the coordinator, and the mounted component starting on the tap rather than on arrival) and
`e2e/device-auto-prompt.e2e.ts` (a 390px first paint with the search field visible and no Google script, nonce or
prompt, then the tap and the prompt on the sign-in page). The owner's real-device check from this packet is unchanged.

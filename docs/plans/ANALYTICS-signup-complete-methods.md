# ANALYTICS-signup-complete-methods: the signup_complete journey event fires only for email-code and password sign-ins, missing email link, social, passkey and the device auto prompt (D-839)

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-signup-complete-methods` / Tier 2 |
| Lane / branch | `analytics-signup-complete-methods` / `agent/queue/analytics-signup-complete-methods` |
| Depends on | none (shares no owned file with an open row, checked 20 Dec 2026, D-839) |
| Tracked issue | none (measured live on 20 Dec 2026; D-715, D-054) |
| Checked | main `c51c326aa` (web `6c6d5c739`, API `4834fab27`), D-839 |

## Why

D-715 (owner's 19 Dec 2026 "Use" direction, D-054 analytics) defines four journey events, including
`signup_complete`: "A seeker sign-in completed. `method` is the closed method label (code,
password, google, passkey)." The event is the signup step of the client-side funnel the owner's
experiments table reads.

Only two of the seven real seeker sign-in completion paths send it. Email code
(`GoalSeekerEmailCode.tsx:86`) and email + password (`GoalSeekerForm.tsx:221`) call
`trackSignupComplete`. The other paths complete without any `signup_complete` event:

- **Email one-click link**: `GoalEmailLinkConfirm.tsx:31-35` signs in with `method: "link"` and
  navigates; the component does not import `journeyEvents`.
- **Social OAuth** (Google, Microsoft, GitHub, LinkedIn, Slack): `GoalSeekerForm.tsx:37-38` sends
  the visit to the provider through `postSignInDestination({ plane: "seeker", method: "social" })`
  and the return lands on `GoalPostSignInCompletion.tsx:82-115`, which finishes with no
  `journeyEvents` import.
- **Passkey button and browser autofill**: `GoalPasskeySignIn.tsx:191-207,215-234` verifies the
  assertion, records the device hint and navigates; the module does not import `journeyEvents`.
- **Device auto prompt**: `DeviceAutoPrompt.tsx:230-237` (conditional passkey) and `:302-306`
  (Google One Tap) verify and navigate with no `journeyEvents` import.

`client/src/lib/journeyEvents.ts:72-78` accepts any string as `method` (`trackSignupComplete(method:
string)`), while the sign-in completion contract already has a closed list:
`["code", "link", "password", "social"]` plus `"passkey"` (`passkeyOfferPolicy.ts:11-12`).

Live on 20 Dec 2026 (web `6c6d5c739`, API `4834fab27`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/` | `git-commit` `6c6d5c73966f6d2880d04136a61e23720aeae11c`, bundle `assets/index-EscqVnfy.js` |
| Live `assets/journeyEvents-UlhUVnIv.js` | carries all four event names: `landing_view`, `signup_start`, `signup_complete`, `first_qualified_action` |
| Live `assets/SignIn-C2IRiP50.js` | imports `journeyEvents` and calls the `signup_complete` helper only with `"code"` and `"password"`; no call with `"link"` or `"social"` |
| Live `assets/GoalPasskeySignIn-aNdqzDMO.js` | imports no `journeyEvents` chunk |
| Live `assets/index-EscqVnfy.js` (holds `DeviceAutoPrompt` and `/api/auth/one-tap/verify`) | imports no `journeyEvents` chunk |

Source on main `c51c326aa`:

- `client/src/lib/journeyEvents.ts:13-18` — the four event names; `:72-78` —
  `trackSignupComplete(method: string)` with no closed label type.
- `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:86` — `trackSignupComplete("code")` (the
  only code path); `:95` routes through `postSignInDestination`.
- `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:37-38` — social redirect with
  `method: "social"`; `:221` — `trackSignupComplete("password")`.
- `client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx:31-35` — `signedIn` with
  `method: "link"`, no event.
- `client/src/pages/goal/sign-in/GoalPostSignInCompletion.tsx:82-115` — consumes the completion
  attempt and calls `finish()`; no `journeyEvents` import.
- `client/src/pages/goal/sign-in/signInCompletionNavigation.ts:12-14` — the completion URL is used
  only when `browserSupportsWebAuthn()`; otherwise the destination is returned bare.
- `client/src/pages/goal/sign-in/passkeyOfferPolicy.ts:11-12` — the closed sign-in method list
  `code`, `link`, `password`, `social` plus `passkey`.
- `client/src/components/goal/GoalPasskeySignIn.tsx:191-207,215-234` — passkey verify success
  (`recordSuccessfulSignIn({ plane: "seeker", method: "passkey" })` at `:204`, `:231`) and
  navigation, no `journeyEvents` import.
- `client/src/components/auth/DeviceAutoPrompt.tsx:230-237,302-306,374-380` — conditional passkey
  and Google One Tap success on seeker surfaces; the referrer surface uses the referrer-only runner
  at `:378`.

No open row or pull request covers this: `ANALYTICS-mixpanel-release` owns only the Pages workflow,
config-contract pin and QA note; `ANALYTICS-mixpanel-consent` is done; `D-054-activation-funnel`
and `ADMIN-flow-health-funnel-scope` are the server-side admin funnel; no row owns
`journeyEvents.ts`, `GoalPostSignInCompletion.tsx`, `GoalEmailLinkConfirm.tsx`,
`GoalPasskeySignIn.tsx` or `DeviceAutoPrompt.tsx`.

## What to build (`owns`)

- **`client/src/lib/journeyEvents.ts`**: type `method` with one closed label union
  `SIGNUP_COMPLETE_METHODS = ["code", "link", "password", "social", "google", "passkey"] as const`
  (so every completed seeker sign-in path has one label, and `"google"` is the Google One Tap
  label the `journeyEvents.ts:72` comment already names); keep the privacy rules unchanged (no
  id, email, free text or token; `trackMixpanel` still drops pre-consent events with no replay).
- **`client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx`**: on a seeker `signedIn` result
  (`link.plane !== "r"`), fire `trackSignupComplete("link")` once before navigating; a referrer
  link (`plane === "r"`) sends no seeker signup event.
- **`client/src/pages/goal/sign-in/GoalPostSignInCompletion.tsx`**: when the consumed completion
  attempt has `method: "social"`, fire `trackSignupComplete("social")` exactly once per attempt
  (for example in `finish` guarded by the existing `finished` ref) before navigating; code,
  password and link completions must not fire again here because their verify steps already fire
  them. A social sign-in in a browser without WebAuthn bypasses the completion page today
  (`signInCompletionNavigation.ts:13`); route social through the completion URL in that case too
  if it keeps the page safe and the existing completion tests pass, otherwise record that honest
  limit in the packet Status.
- **`client/src/components/goal/GoalPasskeySignIn.tsx`**: in `authenticateWithPasskey` (success at
  `:204-205`) and in `PasskeyAutofill` (success at `:231-232`), fire
  `trackSignupComplete("passkey")` once before navigating. This module is seeker-only.
- **`client/src/components/auth/DeviceAutoPrompt.tsx`**: on a seeker conditional-passkey success
  (`plane === "seeker"`, `:233-237`) fire `trackSignupComplete("passkey")`, and on a successful
  Google One Tap verify (`:302-306`) fire `trackSignupComplete("google")`. Never fire on the
  referrer surface (`:374-380`).
- **Tests (red first):**
  - `client/src/lib/mixpanel.test.ts`: `trackSignupComplete("code")` sends `signup_complete` with
    the closed `method` and the four journey dimensions; the closed method list is pinned; pre-consent
    and crawler events still drop.
  - `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx`: a seeker email-link sign-in fires
    `signup_complete` once with `"link"`; a referrer link fires none.
  - `client/src/pages/goal/sign-in/postSignInCompletion.test.tsx`: a `social` completion fires
    `signup_complete` with `"social"` once per attempt; a `code` or `password` completion fires
    none from this component.
  - `client/src/components/goal/GoalPasskeySignIn.test.tsx`: passkey button and autofill success
    each fire one `signup_complete` with `"passkey"`; a failed or dismissed ceremony fires none.
  - `client/src/components/auth/deviceAutoPrompt.test.tsx`: seeker conditional passkey success
    fires `"passkey"`, seeker One Tap success fires `"google"`, a failed verify fires none, and the
    referrer surface fires none.
  - Keep every existing test's intent unchanged; mock the journey event sink or Mixpanel as those
    suites already do.
- **`docs/plans/ANALYTICS-signup-complete-methods.md`** and **`docs/plans/assignments.json`**: this
  packet and the row.

No schema, migration, switch, environment key, dependency, price, money-rule, login-rule,
identity, privacy-text, legal-text, ranking-order or server API change.

## 10/10 precheck (D-437)

- **Any seeker, any sign-in method:** code, link, password, social, passkey and the device auto
  prompt each send exactly one `signup_complete` with one closed method label; a referrer sign-in
  never sends a seeker signup event.
- **Truth:** the signup step counts what it was named for; the method distribution reflects every
  sign-in path; no path double counts (code/password/link fire at verify, social at completion).
- **Failure stays honest:** a failed, dismissed or cancelled ceremony sends nothing; events still
  drop before "Accept all" and for crawlers.
- **Privacy unchanged:** no account id, email, free text or token in any event; the closed labels
  are the only new values.
- **No new cost or risk:** client code and tests only; the sink still loads only after consent and
  only with the owner's `VITE_MIXPANEL_TOKEN`.

## Acceptance

- Red-first tests above pass on the exact head; focused sign-in, Mixpanel and DeviceAutoPrompt
  suites pass; `pnpm check`, design-token audit and `pnpm build` pass; required CI green (D-082).
- After deploy (with the Mixpanel project token set by `ANALYTICS-mixpanel-release`, or a local
  test-token build): a consenting seeker sign-in through each path sends one `signup_complete` with
  its method label; before consent and on a referrer sign-in none is sent.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Rollback

Revert the branch. No server, schema, config or data change; the Mixpanel sink and its consent
gate are unchanged.

## Sources

- Live reads 2026-12-20 (web `6c6d5c739`, API `4834fab27`): `GET https://skipwait.me/` meta
  `git-commit`; `assets/index-EscqVnfy.js`, `assets/SignIn-C2IRiP50.js`,
  `assets/GoalPasskeySignIn-aNdqzDMO.js`, `assets/journeyEvents-UlhUVnIv.js`.
- Main `c51c326aa`: `client/src/lib/journeyEvents.ts:13-18,72-78`;
  `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:86,95`;
  `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:37-38,221`;
  `client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx:31-35`;
  `client/src/pages/goal/sign-in/GoalPostSignInCompletion.tsx:82-115`;
  `client/src/pages/goal/sign-in/signInCompletionNavigation.ts:12-14`;
  `client/src/pages/goal/sign-in/passkeyOfferPolicy.ts:11-12`;
  `client/src/components/goal/GoalPasskeySignIn.tsx:191-207,215-234`;
  `client/src/components/auth/DeviceAutoPrompt.tsx:230-237,302-306,374-380`.
- D-715, D-054, D-204 (3), D-153, D-437, D-434, D-200, D-085.

## Status

- ANALYTICS-signup-complete-methods: done — bfa830346 — DeepSeek V4.1 Flash · 6bea — 2026-12-20 — branch agent/queue/analytics-signup-complete-methods. `SIGNUP_COMPLETE_METHODS` closes the six labels; `GoalEmailLinkConfirm` fires `link` for a seeker link, `GoalPostSignInCompletion` fires `social` once per consumed seeker completion (code, password and link keep firing at their verify steps and never again here), `GoalPasskeySignIn` fires `passkey` from the button and autofill, and `DeviceAutoPrompt` fires `passkey` for a seeker conditional passkey and `google` for a successful seeker One Tap; referrer links/completions and failed, dismissed or cancelled ceremonies send none, and the pre-consent and crawler drops are unchanged. Red first: 11 new expectations failed before the implementation. Red-first tests: `mixpanel.test.ts` (closed labels, payload and consent/crawler gate), `emailLinkSignIn.test.tsx` (seeker link once; referrer none), `postSignInCompletion.test.tsx` (social once per attempt; code/link/password from this component none; referrer none), `GoalPasskeySignIn.test.tsx` (button/autofill once; failed/dismissed none), `deviceAutoPrompt.test.tsx` (seeker conditional passkey, seeker One Tap, failed/referrer none); broader focused sign-in, Mixpanel and DeviceAutoPrompt run 25 files / 407 tests pass. Gate: `pnpm check` 0, design-token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0. Honest limit: social is recorded on the existing completion page after the provider returns; a browser without WebAuthn still takes the existing safe direct route and sends no `signup_complete` (the existing no-WebAuthn social navigation tests in `signInGoal.test.tsx` and `firstSignInStep.test.tsx` require that direct route; routing it was tried and reverted), and the completion builder's existing safe fallback for unavailable presentation storage or an over-length URL has the same effect. Required CI, landing and live readback pending.

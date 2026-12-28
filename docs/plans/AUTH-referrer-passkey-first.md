# AUTH-referrer-passkey-first: a returning referrer's sign-in never leads with their passkey

| Field | Value |
|---|---|
| Task / tier | `AUTH-referrer-passkey-first` / Tier 2 |
| Lane / branch | `referrer-passkey-first` / `agent/queue/referrer-passkey-first` |
| Depends on | none (shares the sign-in files with the open `REFER-surface-signin-intent` row, D-792) |
| Tracked issue | none (measured live on 20 Dec 2026; D-495, D-494, D-408, D-030) |
| Checked | main `3454f7120` (live read 2026-12-20), D-792 |

## Why

D-495 (owner, Dec 9 2026): "every later sign-in leads with 'Sign in with Face ID / fingerprint',
password and code as fallbacks" — for seekers and referrers (item 4: "Referrers get the same, bound to
the work email"). D-494 added the work-email password from the second sign-in; the referrer passkey
switch is released (`REFERRER_PASSKEY_SIGNIN_ENABLED = true`, `shared/referrerPasskeys.ts:4`; live
`GET https://skipwait.me/api/auth/passkey/referrer/availability` answers `{"enabled":true}`).

Live on 20 Dec 2026 (main `3454f7120`, live web `88412eeff`, API `11510de60`):

| Read | Answer |
|---|---|
| Signed-out `/sign-in?intent=referrer` at 1280 with a remembered work email (returning referrer) | "Sign in with your work email and password" form: Work email, Password, Forgot password?, Sign in, "Email me a code instead" — **no Use a passkey button** |
| Same page at 390 (compact) | "Sign in with your work email." → "You chose I can refer someone" → the same password form — **no Use a passkey button** |
| Same page after "Email me a code instead" at 1280 | "Company email" field, the five employer-rules lines, then **Use a passkey** as an outline button below the field, then "Send sign-in code" and "Sign in with password instead" |
| Same page after "Email me a code instead" at 390 | "Work email" field, the fears lines, then **Use a passkey** as an outline button, then "Send my code" and "Sign in with password instead" |
| `GET https://skipwait.me/api/auth/passkey/referrer/availability` | `{"enabled":true}` |

Source on main `3454f7120`:

- `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:30` — `mode` starts as `"password"` whenever
  `passwordEveryoneEnabled && hasSignedInBefore(rememberedSignInEmail("referrer"), "referrer")`, so a
  returning referrer lands on `ReferrerPasswordForm`.
- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:43-69` — the password form has no passkey
  button at all (only Work email, Password, Forgot password?, Sign in, "Email me a code instead").
- `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:123` — the code form renders
  `<ReferrerPasskeyButton enabled={referrerPasskeysEnabled && passkeyAvailability.enabled} onSignedIn={onSignedIn} />`
  without `primary`, below the email field (`:116-120`) and the fears block (`:122`).
- `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx:114` — `ReferrerPasskeyButton` defaults
  `primary = false` (outline).
- `client/src/pages/goal/sign-in/passkeyOfferPolicy.ts:106` — `shouldLeadWithPasskey(plane)` exists and
  `recordSuccessfulSignIn({ plane: "referrer", method: "passkey" })` (`ReferrerPasskeySignIn.tsx:80`)
  writes the referrer hint, but `shouldLeadWithPasskey` is only called in `GoalSeekerForm.tsx:104` with
  `"seeker"`; no referrer file reads it.
- `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:104,110,180-181` — the seeker form leads a confirmed
  passkey device with `PasskeySignInButton enabled primary` above the email field; the referrer form
  has no equivalent.
- `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:85` — after a work-email code verify the
  save-passkey step is offered (`setMode("save-passkey")`), so referrers do save passkeys; the next
  visit still never offers the passkey first.

No open row or pull request covers this: `AUTH-passkey-first` (D-495) built the seeker leading button
and the first-sign-in step; its own checkpoint says "referrer hints are ignored" and "Referrer planes
and referrer links never wrap". `DEVICE-SIGNIN-referrer-passkeys` / `-release` (D-408, D-555) built the
referrer passkey routes and the code-form button. `REFER-surface-signin-intent` (D-721) is the
AppShell/find-candidates sign-in link intent. `AUTH-password-everyone` (D-494) is the password form
itself.

## What to build (`owns`)

- **`client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx`**: show the referrer passkey button above
  the work-email field when the server says passkeys are available and the browser supports WebAuthn —
  primary when `shouldLeadWithPasskey("referrer")` is true (the device's last confirmed sign-in was a
  referrer passkey), outline otherwise; keep Work email, Password, Forgot password?, Sign in and
  "Email me a code instead" as the fallbacks below. Never call a seeker passkey route (D-408 (2)).
- **`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`**: in the code form, when
  `shouldLeadWithPasskey("referrer")` is true, render `ReferrerPasskeyButton` with `primary` above the
  email field (and keep the outline button below the field otherwise); keep the existing availability
  gate (`REFERRER_PASSKEY_SIGNIN_ENABLED` + `useReferrerPasskeyAvailability`).
- **`client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx`**: reuse `ReferrerPasskeyButton` /
  `signInWithReferrerPasskey`; no new route, no seeker endpoint.
- **`client/src/pages/goal/sign-in/passkeyOfferPolicy.ts`**: no change unless a helper is needed;
  `shouldLeadWithPasskey("referrer")` already exists.
- **Tests**: red-first in `client/src/pages/goal/sign-in/` (a returning referrer with
  `skipwait_passkey_device_policy_v1` lastSignIn `{plane:"referrer", method:"passkey"}` sees a primary
  "Use a passkey" button above the work-email field on the password form and the code form; a device
  without the hint sees the outline button on the code form and the password form's button is outline;
  availability off hides it; no seeker passkey route is called; `loginRule.test.tsx` and
  `signIn.test.tsx` stay green).
- **`docs/plans/AUTH-referrer-passkey-first.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer** returning on a device that signed in with a passkey sees "Use a passkey" first,
  above the work-email field, with password and code as fallbacks; a referrer on a device without a
  passkey hint still sees the outline "Use a passkey" on the code form and the password form.
- **Truth:** the button only appears when the server says passkeys are enabled and the browser supports
  WebAuthn; it opens only the referrer work-email passkey routes; no personal email, social login or
  seeker passkey route.
- **Phone and desktop:** the compact 390 form and the 1280 form both show the button; keyboard and
  screen-reader names are the existing "Use a passkey".
- **Failure stays honest:** a cancelled sheet stays quiet; an unavailable server hides the button; the
  password and code paths are unchanged.
- **No new cost or risk:** one button placement in the existing referrer sign-in components; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first tests; affected sign-in suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `/sign-in?intent=referrer` at 1280 and 390 with a remembered work email shows the
  passkey button above the work-email field (primary when the device's last confirmed sign-in was a
  referrer passkey); the code form keeps its button; `GET /api/auth/passkey/referrer/availability`
  still gates it.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `3454f7120`, live web `88412eeff`, API `11510de60`): signed-out
  `/sign-in?intent=referrer` at 1280 and 390 with a remembered work email; the same page after
  "Email me a code instead"; `GET https://skipwait.me/api/auth/passkey/referrer/availability` →
  `{"enabled":true}`.
- `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:30,85,116-123`;
  `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:43-69`;
  `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx:80,114`;
  `client/src/pages/goal/sign-in/passkeyOfferPolicy.ts:106`;
  `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:104,110,180-181`; `shared/referrerPasskeys.ts:4`;
  `shared/emailSignIn.ts:50`.
- D-495, D-494, D-408, D-030, D-153, D-437, D-434, D-200, D-085.

## Status

- AUTH-referrer-passkey-first: done — 20ef347ef — DeepSeek V4.1 Flash · 6bea — 2026-12-20 — branch agent/queue/referrer-passkey-first — a returning referrer whose last confirmed sign-in was a referrer passkey now gets one primary "Use a passkey" above the work-email field on the password form and on the code form at 1280 and 390; a device without the hint keeps the outline button (above on the password form, below on the code form) and Sign in/Send primary; availability, WebAuthn and the confirmed hint still gate it, and the password/code fallbacks and referrer-only routes are kept. Red first: 5 new presentation cases failed (5 failed / 13 passed); the file is 18/18 and all 16 sign-in files are 240/240. Gate: pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, pnpm build 0; full local vitest 25,981 passed / 70 skipped with 4 host-load flakes in untouched script/server tests, all 4 files rerun 92/92. Required CI, landing and live readback at 1280/390 remain pending.

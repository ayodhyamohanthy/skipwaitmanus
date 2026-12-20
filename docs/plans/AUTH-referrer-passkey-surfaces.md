# AUTH-referrer-passkey-surfaces: the remaining referrer sign-in surfaces still do not lead with the passkey

| Field | Value |
|---|---|
| Task / tier | `AUTH-referrer-passkey-surfaces` / Tier 2 |
| Lane / branch | `referrer-passkey-surfaces` / `agent/queue/referrer-passkey-surfaces` |
| Depends on | none (shares the sign-in files with the open `REFER-surface-signin-intent` row, D-721) |
| Tracked issue | none (measured live on 20 Dec 2026; D-495, D-494, D-408, D-030) |
| Checked | main `aa5903a03` (live read 2026-12-20), D-817 |

## Why

D-495 (owner, Dec 9 2026): "every later sign-in leads with 'Sign in with Face ID / fingerprint',
password and code as fallbacks" — for seekers and referrers (item 4: "Referrers get the same, bound to
the work email"). D-792 (`AUTH-referrer-passkey-first`, commit `80b1007f4`) fixed only
`ReferrerPasswordForm.tsx` and `GoalReferrerCodeForm.tsx`. The remaining referrer sign-in surfaces
still never lead with the passkey:

- the `/referrer` page's sign-in dialog (auto-opened for a signed-out visitor) hosts `GoalOtpSignIn`,
  whose code form renders "Use a passkey" as an outline button below the email field and the five
  employer-rules lines, with "Send my code" primary;
- the signed-out gates on `/referrer-home`, `/referrer-setup` and `/verify` render
  `ReferrerPasskeySignInLink` as an outline button beside a primary "Sign in with work email" link;
- the `/referrer/impact` signed-out gate has no passkey button at all.

Live on 20 Dec 2026 (main `aa5903a03`, API `68af2fde3`):

| Read | Answer |
|---|---|
| Signed-out `/referrer` at 1280 and 390, dialog after "Email me a code instead" | "Work email", the five employer-rules lines ("What SkipWait does with your work email" / "The five things SkipWait does and does not do"), then **Use a passkey** (outline), "Not you? Forget this email", "Send my code" (primary), "Sign in with password instead" |
| Signed-out `/referrer-home` at 1280 and 390 | "Your next step": "Sign in with work email" (primary link) and **Use a passkey** (outline button) |
| Signed-out `/referrer-setup` at 1280 | "Your next step": "Sign in with work email" (primary link) and **Use a passkey** (outline button) |
| Signed-out `/verify` at 1280 | "Your next step": "Sign in with work email" (primary link) and **Use a passkey** (outline button) |
| Signed-out `/referrer/impact` at 1280 | "Sign in with work email" link only — **no Use a passkey button** |
| `GET https://skipwait.me/api/auth/passkey/referrer/availability` | `{"enabled":true}` |

Source on main `aa5903a03`:

- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:125` — renders
  `<ReferrerPasskeyButton enabled={referrerPasskeysEnabled && passkeyAvailability.enabled} onSignedIn={onSignedIn} />`
  without `primary`, below the email field (`:118-123`) and `ReferrerFears` (`:124`); `:128` "Send my
  code" is `variant="primary"`; the file never imports `shouldLeadWithPasskey`.
- `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx:148-152` — `ReferrerPasskeySignInLink`
  renders `<ReferrerPasskeyButton enabled onSignedIn={...} />` without `primary`.
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:212`,
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:187` and
  `client/src/pages/goal/verify/GoalVerify.tsx:261-263` — the "Sign in with work email" link is
  `variant="primary"` beside `ReferrerPasskeySignInLink`.
- `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:93` — renders only the "Sign in with work
  email" link; no passkey link.
- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:25` and
  `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:43` — the D-792 fix, which reads
  `shouldLeadWithPasskey("referrer")` (`passkeyOfferPolicy.ts:106`), written by
  `recordSuccessfulSignIn({ plane: "referrer", method: "passkey" })` (`ReferrerPasskeySignIn.tsx:80`).

No open row or pull request covers it: `AUTH-referrer-passkey-first` (D-792) is done and its packet
named only `ReferrerPasswordForm.tsx` and `GoalReferrerCodeForm.tsx`; `REFER-surface-signin-intent`
(D-721) is the AppShell/find-candidates sign-in link intent; `REFER-fears-signin` (D-511) is the
fears copy; `AUTH-password-everyone` (D-494) is the password form itself.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalOtpSignIn.tsx`**: import `shouldLeadWithPasskey` and
  `browserSupportsWebAuthn`; compute `passkeyLeading = shouldLeadWithPasskey("referrer")` and
  `passkeyReady = referrerPasskeysEnabled && passkeyAvailability.enabled && browserSupportsWebAuthn()`;
  when `passkeyLeading && passkeyReady`, render `ReferrerPasskeyButton` with `primary` above the
  email field and make "Send my code" outline; otherwise keep the outline button below the field and
  "Send my code" primary.
- **`client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx`**: in `ReferrerPasskeySignInLink`,
  render the passkey button `primary` when `shouldLeadWithPasskey("referrer")` is true (and
  availability is enabled), outline otherwise.
- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`**,
  **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`**,
  **`client/src/pages/goal/verify/GoalVerify.tsx`** and
  **`client/src/pages/goal/referrer/GoalReferrerImpact.tsx`**: when the passkey leads, make the
  "Sign in with work email" link outline (or place the passkey primary above it); add
  `ReferrerPasskeySignInLink` to the `/referrer/impact` gate.
- **Tests**: red-first in `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx` (or a new
  test beside it) for the `GoalOtpSignIn` code form with the hint (primary passkey above the email
  field, "Send my code" outline), without the hint (outline below the field), availability off
  (hidden), and the gates (passkey primary when the hint is set, outline otherwise); no seeker
  passkey route is called; `loginRule.test.tsx` and `signIn.test.tsx` stay green.
- **`docs/plans/AUTH-referrer-passkey-surfaces.md`** and **`docs/plans/assignments.json`**: this
  packet and the row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer** returning on a device that signed in with a passkey sees "Use a passkey" first on
  the `/referrer` dialog's code form and on the `/referrer-home`, `/referrer-setup`, `/verify` and
  `/referrer/impact` gates, with password and code as fallbacks; a device without the hint keeps the
  outline button and the email link primary.
- **Truth:** the button only appears when the server says passkeys are enabled and the browser
  supports WebAuthn; it opens only the referrer work-email passkey routes; no personal email, social
  login or seeker passkey route.
- **Phone and desktop:** the 390 and 1280 dialog and gates both show the button; keyboard and
  screen-reader names are the existing "Use a passkey".
- **Failure stays honest:** a cancelled sheet stays quiet; an unavailable server hides the button; the
  password and code paths are unchanged.
- **No new cost or risk:** button placement and one missing link in existing components; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first tests; affected sign-in suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `/referrer` at 1280 and 390 with the passkey hint shows the primary "Use a
  passkey" above the email field on the dialog's code form; `/referrer-home`, `/referrer-setup`,
  `/verify` and `/referrer/impact` show the passkey primary when the hint is set and outline
  otherwise; `GET /api/auth/passkey/referrer/availability` still gates it.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `aa5903a03`, API `68af2fde3`): signed-out `/referrer` at 1280 and 390
  (dialog password form and code form after "Email me a code instead"); `/referrer-home` at 1280 and
  390; `/referrer-setup`, `/verify` and `/referrer/impact` at 1280;
  `GET https://skipwait.me/api/auth/passkey/referrer/availability` → `{"enabled":true}`.
- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:118-129`;
  `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx:80,114,148-152`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:212`;
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:187`;
  `client/src/pages/goal/verify/GoalVerify.tsx:261-263`;
  `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:93`;
  `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:25`;
  `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:43`;
  `client/src/pages/goal/sign-in/passkeyOfferPolicy.ts:106`.
- D-495, D-494, D-408, D-030, D-153, D-437, D-434, D-200, D-085.

## Status

- AUTH-referrer-passkey-surfaces: done — 596abd265 — new-provider-19/deepseekv4.1-flash-1214 · 8d1f — 2026-12-20 — branch agent/queue/referrer-passkey-surfaces. `GoalOtpSignIn` imports `shouldLeadWithPasskey` and `browserSupportsWebAuthn` and, when the device's last confirmed sign-in was a referrer passkey and passkeys are ready, renders the primary "Use a passkey" above the work-email field with "Send my code" outline (outline below the field and "Send my code" primary otherwise; availability off or an unsupported browser hides it). `ReferrerPasskeySignInLink` renders the passkey primary when the hint is set and outline otherwise; `useReferrerPasskeyLead` lets the signed-out gates on `/referrer-home`, `/referrer-setup`, `/verify` and `/referrer/impact` make the "Sign in with work email" link outline when the passkey leads, and `/referrer/impact` now shows the passkey link. Red-first tests in `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx` (32/32); related sign-in and gate suites 221/221; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full local vitest 26,313 passed / 70 skipped with 7 pre-existing/environmental failures (3 macOS script process tests failing on origin/main too, 4 load flakes passing in isolation); live readback after deploy.

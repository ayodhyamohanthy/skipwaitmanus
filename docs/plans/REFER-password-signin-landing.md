# REFER-password-signin-landing: password sign-in on the /referrer dialog lands on /referrer-home and leaves the one-shot OTP landing marker set

| Field | Value |
|---|---|
| Task / tier | `REFER-password-signin-landing` / Tier 2 |
| Lane / branch | `refer-password-signin-landing` / `agent/queue/refer-password-signin-landing` |
| Packet | `docs/plans/REFER-password-signin-landing.md` |
| Checked | main `4ab702cff`, D-913 |
| Depends on | none |

## Why

The signed-out `/referrer` page opens its work-email sign-in dialog (`GoalSignInDialog`,
`client/src/pages/goal/referrer/GoalReferrer.tsx:107-136`). On mount the dialog sets the one-shot
session marker `skipwait:referrer-otp-landing` (`markReferrerOtpLanding(true)`, line 112; marker
module `client/src/components/referrer/ReferrerSignInDialog.tsx:1-29`), and after sign-in the page
effect consumes it and sends the referrer to `safeReturnTo || "/inbox"` (lines 383-386). The dialog
renders `<GoalOtpSignIn />` with no `onSignedIn` prop (line 134).

Under D-494 a returning referrer on a remembered device is password-first: `GoalOtpSignIn` starts in
`mode === "password"` when `hasSignedInBefore(rememberedSignInEmail("referrer"), "referrer")`
(`client/src/pages/goal/referrer/GoalOtpSignIn.tsx:27`). The code, passkey and password-save paths
all reload the page when `onSignedIn` is absent (`GoalOtpSignIn.tsx:88,96,99`), so `/referrer`
reloads, consumes the marker and follows its landing. The password path is the exception:

- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:93` — the `ReferrerPasswordForm` `onSignedIn`
  callback is `() => { if (onSignedIn) onSignedIn(); else window.location.assign("/referrer-home"); }`.
  With no `onSignedIn` (the `/referrer` dialog) a successful password sign-in navigates to
  `/referrer-home` instead of reloading `/referrer`, so the dialog's landing (`/inbox`, or
  `returnTo=/post-opportunity`) is skipped.
- The marker is never cleared on that path: `markReferrerOtpLanding(false)` runs only on dialog
  close/Escape (`GoalReferrer.tsx:117,123`), and the navigation unmounts the dialog without calling
  `close()`. The key stays `"1"` in sessionStorage, so a later visit to `/referrer` in the same tab
  consumes the stale marker and redirects to `/inbox` unexpectedly (for example from
  `/referrer/impact`'s `GoalWorkspaceNav` Overview link).
- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:31-38` posts `{ email, password }` with no
  `returnTo` and passes the server's `redirectTo` to `onSignedIn`; the server's referrer password
  route returns `safeSignInReturnTo(body.returnTo, origin) ?? "/referrer-home"`
  (`server/_core/referrerPassword.ts:197`), and the `GoalOtpSignIn` wrapper ignores that argument.
- `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:97` carries the same fallback, but every
  `/sign-in` caller passes `onSignedIn` (`client/src/pages/goal/sign-in/GoalSignInPage.tsx:157,205`),
  so the `/referrer` dialog is the live path.

What a referrer hits: a returning referrer opens `/referrer` (or a coverage link
`/referrer?company=...&invite=...`), sees the password-first form, signs in with their saved
password, and lands on `/referrer-home` instead of the inbox or the `returnTo` destination; later,
opening `/referrer` in the same tab bounces to `/inbox` because the one-shot marker was left set.
Code and passkey sign-in from the same dialog land on `/inbox` (or `returnTo`).

No open row or pull request covers it: `AUTH-referrer-passkey-surfaces` (D-817) and
`AUTH-referrer-passkey-first` (D-792) are passkey ordering, `REFER-phone-referrer-home-link` (D-894)
is the phone account-menu entry, `REFER-conversation-rules` (D-886) and `REFER-email-review-rules`
(D-893) are rules on the conversation and review-email pages, and the other open referrer rows
cover other surfaces (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalOtpSignIn.tsx`**: on the password path (line 93), when
  `onSignedIn` is absent, reload the page (`window.location.reload()`) exactly like the code,
  passkey and password-save paths, so `/referrer` consumes its one-shot marker and follows its
  landing (`safeReturnTo || "/inbox"`); keep calling `onSignedIn()` when it is provided (the
  `/sign-in` page passes its own `returnTo` navigation). Do not change the code, passkey or save
  paths, copy, or the server contract.
- **`client/src/pages/goal/referrer/GoalOtpSignIn.test.tsx`** (new, red first): with
  `passwordEveryoneEnabled` and a remembered signed-in-before referrer, submitting the password form
  with no `onSignedIn` calls `window.location.reload()` and never `window.location.assign("/referrer-home")`;
  with `onSignedIn` provided it calls `onSignedIn` and does not reload; the code/passkey paths keep
  their existing behavior.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep `ReferrerPasswordForm`, `GoalReferrerCodeForm`, the server password route, the marker module
and every other sign-in surface unchanged. No server, API shape, schema, migration, switch,
environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any returning referrer:** password, code and passkey sign-in from the `/referrer` dialog all
  follow the same landing (`/inbox` or `returnTo`) and leave no stale marker.
- **Truth:** the fix only makes the password path match the other three paths; no new promise or
  destination is invented.
- **Keyboard and screen reader:** no control, label or focus behavior changes.
- **No new cost or risk:** one client-side navigation call; no fetch, no server change.

## Acceptance

- Red-first `client/src/pages/goal/referrer/GoalOtpSignIn.test.tsx`; affected sign-in suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a returning referrer on a remembered device signs in with password on `/referrer`
  at 1280 and 390 and lands on `/inbox` (or the `returnTo` destination); a later `/referrer` visit
  in the same tab stays on `/referrer`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 20 Dec 2026 (main `4ab702cff`):
  `client/src/pages/goal/referrer/GoalReferrer.tsx:107-136,383-386`;
  `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:27,88,92-100`;
  `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:31-38`;
  `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:96-98`;
  `client/src/pages/goal/sign-in/GoalSignInPage.tsx:157,205`;
  `client/src/components/referrer/ReferrerSignInDialog.tsx:1-29`;
  `server/_core/referrerPassword.ts:197`.
- D-494, D-495, D-817, D-792, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-password-signin-landing: done — 6602aebaf — new-provider-18/deepseekv4.1-flash-1214 · 6722 — 2026-12-20 — branch agent/queue/refer-password-signin-landing. Built: the password path in `GoalOtpSignIn` reloads the page when `onSignedIn` is absent (like the code, passkey and password-save paths) instead of assigning `/referrer-home`, so `/referrer` consumes its one-shot landing marker and follows its landing; `onSignedIn` is still called when provided. Red-first `client/src/pages/goal/referrer/GoalOtpSignIn.test.tsx` 4/4 (password reloads and never assigns; `onSignedIn` calls it without reload; code and passkey paths unchanged); affected sign-in suites 16 files 218/218; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; required CI and live check pending.

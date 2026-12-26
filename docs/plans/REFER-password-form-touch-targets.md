# REFER-password-form-touch-targets: the referrer password sign-in form's Forgot password? link and Email me a code instead button are below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `REFER-password-form-touch-targets` / Tier 2 |
| Lane / branch | `refer-password-form-touch-targets` / `agent/queue/refer-password-form-touch-targets` |
| Packet | `docs/plans/REFER-password-form-touch-targets.md` |
| Checked | main `d1a2bdb0f`, D-1229 |
| Depends on | none |

## Why

`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026) says every interactive target on a
phone is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything
inside a list row", and its check is to measure each target's box on the route and report the count.

The referrer password form (`ReferrerPasswordForm`, the default sign-in view for a returning
referrer whose work email the browser remembers, D-494) breaks that rule on its two recovery
controls:

- the "Forgot password?" link is **111x16** at 390 and 320;
- the "Email me a code instead" button is **150x20** at 390 and 320.

Live 24 Dec 2026 (web/API `7cd82f1f6a652f914b559f375ce37d14f34943fa`), measured with Playwright on
`https://skipwait.me/sign-in?intent=referrer&returnTo=%2Freferrer-setup`:

| route / viewport | target | box |
|---|---|---|
| `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, 390x844 | Forgot password? link | 111x16 (x 33, y 491), no `::after` hit area |
| `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, 390x844 | Email me a code instead button | 150x20 (x 121, y 538), no `::after` hit area |
| `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, 320x568 | Forgot password? link | 111x16 |
| `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, 320x568 | Email me a code instead button | 150x20 |

Every other control on the same page meets the rule: Switch 59x44, Use a passkey 324x44 at 390
(254x44 at 320), Sign in 76x44, and Terms / Privacy Policy carry `g-hit` (44x44 `::after`). The
referrer code form (`Email me a code instead` clicked) and `/referrer`, `/queue`, `/referrer-setup`,
`/verify`, `/referrer-home`, `/referrer/impact`, `/forgot-password?intent=referrer` and `/refer`
measured no other target below 44x44 at 390.

Code read (main `d1a2bdb0f`):

- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:66-68` — `<Link
  href="/forgot-password?intent=referrer" className="text-g-meta text-g-ink underline
  decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Forgot password?</Link>`;
  `:75` — `<button type="button" className="text-g-meta font-semibold text-g-ink underline
  underline-offset-2" onClick={() => onUseCode(email)}>Email me a code instead</button>`. Neither
  carries `.g-hit` (`client/src/index.css:489-490`, `--g-touch: 44px`) or `min-h-11` /
  `max-gdesk:min-h-11`.
- The form is rendered by `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:119` (the password
  mode of the referrer code form) and `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:119` (the
  /referrer dialog's password mode).
- `REFER-signin-touch-targets` (D-1084, PR #4594) fixed the /referrer dialog's close buttons, the
  five employer-rules summaries, "How it works", "Not you? Forget this email" and "Sign in with
  password instead" — but not `ReferrerPasswordForm`'s two text controls, which were not measured
  because the default view was the code form.

No open row or pull request covers it (board and open PRs checked 24 Dec 2026):
`REFER-password-reset-intent` (done) carried the work-email intent through forgot/reset;
`AUTH-referrer-passkey-first` and `AUTH-referrer-passkey-surfaces` (done) are the passkey order;
`REFER-signin-touch-targets` (done) is the dialog and summaries; no row names these two controls.

## What to build (`owns`)

- **`client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx`**: give the "Forgot password?" link
  (`:66-68`) and the "Email me a code instead" button (`:75`) a 44px phone hit area with the repo's
  existing mechanism — add `g-hit` to both class lists (the `::after` expands the hit area to
  `--g-touch: 44px`), or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` if the
  layout needs the box itself. Desktop stays unchanged; copy, submit, passkey, error and redirect
  behaviour stay unchanged.
- **`client/src/pages/goal/sign-in/referrerPasswordFormTouchTargets.test.tsx`** (new, red first):
  render `ReferrerPasswordForm` (with `onUseCode` and `onSignedIn` spies, passkeys disabled) and
  assert the "Forgot password?" link and the "Email me a code instead" button each carry the 44px
  phone hit-area class (`g-hit`, or the `max-gdesk:min-h-11` pair); assert the existing
  `Forgot password?` href `/forgot-password?intent=referrer` and the `onUseCode(email)` click still
  work.
- **This packet**, **`docs/plans/tasks/1458-REFER-password-form-touch-targets.json`** and
  **`docs/plans/assignments.json`**: row state only.

Not in scope: the form's copy, submit, passkey, error or redirect behaviour; the code form's own
controls; any server, API shape, schema, migration, route, switch, environment key, dependency,
price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on a phone who forgot their password or wants a code:** both recovery controls are
  at least 44x44 and easy to hit, matching every other control on the sign-in screen.
- **Truth (D-153):** the two controls keep their exact labels, href and click behaviour; nothing new
  is promised.
- **Accessibility:** the hit area is the existing `.g-hit` mechanism used across the repo; the link
  and button keep their roles and accessible names.
- **No regression:** desktop layout is unchanged and the existing sign-in tests stay green.

## Acceptance

- Red-first `client/src/pages/goal/sign-in/referrerPasswordFormTouchTargets.test.tsx` fails before
  the change and passes after; the existing sign-in suites (`mobileSignIn.test.tsx`,
  `passwordEveryoneSignIn.test.tsx`, `ReferrerPasskeySignIn.test.tsx`, `signIn.test.tsx`,
  `loginRule.test.tsx`) stay green.
- Live 390x844 and 320x568 measurements of `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`
  show "Forgot password?" and "Email me a code instead" each >= 44x44 (with the `::after` hit area
  counted) and no other control regressed.
- `pnpm check`, design-token audit and `pnpm build` pass; required CI green on the exact head
  (D-082).
- No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
  login, identity, privacy, legal or ranking-order change.

## Sources

- `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:66-68,75`;
  `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:119`; `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:119`;
  `client/src/index.css:489-490`; `client/src/pages/goal/referrer/referrerTouchTargets.test.tsx`.
- Live 24 Dec 2026: `https://skipwait.me/sign-in?intent=referrer&returnTo=%2Freferrer-setup` at
  390x844 and 320x568; `GET https://skipwait.me/api/health` → `commitSha 7cd82f1f6a652f914b559f375ce37d14f34943fa`.
- D-1229, D-1084, D-437, D-153, D-434, D-515, D-200, D-085.

## Status

- REFER-password-form-touch-targets: done — 63533a1b5 — Claude Sonnet 4.5 · b607 — 2026-12-25 — both recovery controls are 44px phone boxes (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center`; no overlap with the password field), red-first test plus 6 sign-in suites 101/101 pass, local production build boxes 110.78x44 and 149.89x44 at 390 and 320 with 1280 unchanged 16/20, gate green on merged main; live 390/320 readback pending deploy.

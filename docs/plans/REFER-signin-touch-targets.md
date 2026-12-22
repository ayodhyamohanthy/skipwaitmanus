# REFER-signin-touch-targets: the referrer sign-in surfaces' disclosure summaries and the /referrer dialog's close button are below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `REFER-signin-touch-targets` / Tier 2 |
| Lane / branch | `refer-signin-touch-targets` / `agent/queue/refer-signin-touch-targets` |
| Packet | `docs/plans/REFER-signin-touch-targets.md` |
| Checked | main `a6218275a`, D-1084 |
| Depends on | none |

## Why

`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026) says every interactive target on a
phone is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything
inside a list row", and its check is to measure each target's box on the route and report the count.
The referrer sign-in surfaces break that rule:

- the `/referrer` sign-in dialog's close button is **32x32** (`h-8 w-8`);
- the five employer-rules disclosures (`ReferrerFearsMarks`) are **20px tall** on `/referrer`,
  `/sign-in?intent=referrer`, `/verify` and the `/refer` band (`ReferDoorBand`);
- the dialog's "How it works" disclosure is **20px tall**, and its two text actions ("Not you? Forget
  this email", "Sign in with password instead") are **20px tall**.

Live 22 Dec 2026 (web `d4bf1111f`, API `62eec4c47`), measured with Playwright on
`https://skipwait.me/referrer` signed out (the dialog opens on load) and on the other signed-out
referrer surfaces:

| route / viewport | target | box |
|---|---|---|
| `/referrer` dialog, 390x844 | Close button | 32x32 (top 37) |
| `/referrer` dialog, 390x844 | How it works summary | 93x20 (top 260) |
| `/referrer` dialog, 390x844 | five employer-rules summaries | 274x20 (tops 513, 557, 601, 645, 709) |
| `/referrer` dialog, 390x844 | Sign in with password instead | 184x20 (top 854) |
| `/referrer` dialog, 320x568 | Close button | 32x32 (top 37) |
| `/referrer` dialog, 320x568 | How it works summary | 93x20 (top 285) |
| `/referrer` dialog, 320x568 | five employer-rules summaries | 204x20/40 (tops 580, 624, 668, 732, 796) |
| `/referrer` dialog, 320x568 | Sign in with password instead | 184x20 (top 941) |
| `/sign-in?intent=referrer&returnTo=%2Fqueue`, 390 | five employer-rules summaries | 332x20 |
| `/sign-in?intent=referrer&returnTo=%2Fqueue`, 390 | Sign in with password instead | 184x20 |
| `/sign-in?intent=referrer&returnTo=%2Fqueue`, 320 | five employer-rules summaries | 262x20/40 |
| `/refer`, 390 | five band summaries | 316x20 |
| `/refer`, 320 | five band summaries | 246x20/40 |

Code read (main `0d3961778`):

- `client/src/pages/goal/referrer/GoalReferrer.tsx:131` — sign-in dialog close button
  `className="absolute right-4 top-4 grid h-8 w-8 ..."` (32x32); `:188` — setup dialog close button,
  same `h-8 w-8`.
- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:142` — `<summary className="w-fit cursor-pointer
  font-semibold text-g-ink underline underline-offset-2">How it works</summary>`; `:159` — "Not you?
  Forget this email" text button; `:162` — "Sign in with password instead" text button.
- `client/src/components/refer/ReferrerFears.tsx:33` — `<summary className="cursor-pointer
  text-g-meta font-semibold text-g-ink">{point.title}</summary>` (the five employer-rules points,
  D-511).
- `client/src/components/refer/ReferDoorBand.tsx:34` — `<summary className="cursor-pointer
  text-g-label text-g-ink">{point.title}</summary>` (the same five points on `/refer`).
- The repo's 44px mechanisms: `GoalIconButton` is `size-9` on desktop and `max-gdesk:size-11` (44px)
  on phones (`client/src/components/goal/GoalIconButton.tsx:27`); `GoalButton` is `max-gdesk:h-11`
  (44px) on phones (`client/src/components/goal/GoalButton.tsx:54`); `GoalFilterChip` carries `g-hit`,
  whose `::after` expands the hit area to `--g-touch: 44px` (`client/src/index.css:406,473-474`).
  None of the controls above carries `g-hit`, `min-h-11` or a 44px phone size.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REFER-signin-dialog-close-label` (D-1053, PR #4539) is the close button's `aria-label`, not its
size; `REFER-signin-dialog-phone-action` (D-1078) is the phone fold of `Send my code` (its sticky
footer does not give the password link a 44px target); `REFER-door-referrer-pages` (D-973, PR #4198)
is the `/refer` door routing; `REFER-door-remaining-entries` (D-1017, PR #4452) is the remaining door
entries; `REFER-fears-signin` (D-511) is the fears copy; `AUTH-referrer-passkey-surfaces` (D-817) is
the passkey order; `REFER-password-reset-intent` (D-PENDING) is the reset intent. No row in
`docs/plans/assignments.json` references `DEVICE_PRINCIPLES` or `44x44`.

## The ruling

On a phone every interactive target on the referrer sign-in surfaces is at least 44x44 CSS px
(DEVICE_PRINCIPLES §1 rule 2, owner 21 Dec 2026). Rated 6/10 (changeable): the controls still work
with a careful tap and the dialog scrolls, but the close button is 32x32 and the five trust
disclosures are 20px tall at the top of the referrer supply funnel (`/referrer` is the first page a
signed-out referrer sees, D-064, D-462, D-437).

Strongest counterargument: many other targets on the site are also under 44px (footer links, the
workspace nav), so this fixes only the sign-in surfaces and leaves the rule unmet elsewhere. Those
surfaces are the first thing a signed-out referrer sees and the D-511 trust answer sits at the
decision point, so they are the right first slice; the rest stay separate rows.

## What to build (`owns`)

- **`client/src/components/refer/ReferrerFears.tsx`**: give each `ReferrerFearsMarks` `<summary>` a
  44px-tall phone target (for example `flex min-h-11 items-center` or `g-hit`); keep the copy, the
  closed-by-default `<details>` and the list markup unchanged.
- **`client/src/components/refer/ReferDoorBand.tsx`**: the same for the five band summaries.
- **`client/src/pages/goal/referrer/GoalOtpSignIn.tsx`**: give the "How it works" `<summary>` and the
  "Not you? Forget this email" and "Sign in with password instead" text buttons a 44px-tall phone
  target (`min-h-11 inline-flex items-center` or `g-hit`); keep the copy, order and behaviour
  unchanged. `REFER-signin-dialog-phone-action` (D-1078) also owns this file and moves the password
  link into a sticky footer; whoever lands second merges current main and keeps both changes.
- **`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`**: the `/sign-in?intent=referrer` form
  has its own "Not you? Forget this email" and "Sign in with password instead" text buttons
  (`:132`, `:138`) with the same 20px height; give them the same 44px phone target (`g-hit`); keep
  the copy, order and behaviour unchanged.
- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: give the sign-in dialog's close button
  (`:131`) and the setup dialog's close button (`:188`) a 44px phone target (for example
  `max-gdesk:h-11 max-gdesk:w-11`, or `GoalIconButton`); keep the desktop 32x32 box and the labels
  unchanged. `REFER-signin-dialog-close-label` (D-1053, PR #4539) changes the sign-in button's
  `aria-label` on the same line; whoever lands second merges current main and keeps both changes.
- **Tests**: a focused red-first test (`client/src/pages/goal/referrer/referrerTouchTargets.test.tsx`)
  pinning the phone target classes on the summaries, the close buttons and the text buttons on both
  forms; the existing referrer sign-in, verify and refer-door suites stay green.
- **`design/goal-ui/captures/refer-signin-touch-targets/`**: the 320x568, 390x844 and 1280x900
  captures, the measurement script and `PROOF.md` with the measured target counts.
- **This packet**, **`docs/plans/tasks/1373-REFER-signin-touch-targets.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer, any phone, any entry:** on `/referrer` (dialog open), `/refer`,
  `/sign-in?intent=referrer` and `/verify` at 320x568 and 390x844 every interactive target is at
  least 44x44 CSS px (box or `g-hit` hit area); the desktop 1280 layout is unchanged.
- **Truth:** no copy changes; the trust lines and five points stay word for word (D-511, `docs/TRUST.md`).
- **Failure stays honest:** no new error path; the dialog still closes by button, Escape and backdrop.
- **No new cost or risk:** CSS/classes and tests only; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first test fails on the old 20px/32px targets and passes after; the affected referrer sign-in,
  verify and refer-door suites and `pnpm check`, design-token audit, migration lint, deploy-trigger
  check and `pnpm build` pass; required CI green on the exact head (D-082).
- Captures at 320x568 and 390x844 of `/referrer` (dialog open), `/refer` and
  `/sign-in?intent=referrer` showing every interactive target's measured box >= 44x44 (or its
  `g-hit` pseudo-element) with the count, and a 1280 capture showing the desktop layout unchanged
  (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 22 Dec 2026 (web `d4bf1111f`, API `62eec4c47`), Playwright on `https://skipwait.me/referrer`,
  `/refer` and `/sign-in?intent=referrer&returnTo=%2Fqueue` at 390x844 and 320x568.
- Code read 22 Dec 2026 (main `0d3961778`): `client/src/pages/goal/referrer/GoalReferrer.tsx:131,188`;
  `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:142,159,162`;
  `client/src/components/refer/ReferrerFears.tsx:33`; `client/src/components/refer/ReferDoorBand.tsx:34`;
  `client/src/components/goal/GoalIconButton.tsx:27`; `client/src/components/goal/GoalButton.tsx:54`;
  `client/src/components/goal/GoalFilterChip.tsx:13`; `client/src/index.css:406,473-474`.
- `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026); D-437, D-153, D-434, D-200, D-085.

## Status

- REFER-signin-touch-targets: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/refer-signin-touch-targets.
- Implementation: `ReferrerFearsMarks` and `ReferDoorBand` summaries, the `GoalOtpSignIn` "How it works" summary and both text buttons, and the `GoalReferrerCodeForm` text buttons carry `.g-hit` (44px hit area, layout unchanged); both `/referrer` dialog close buttons keep `h-8 w-8` on desktop and add `max-gdesk:size-11` (44x44 on phones).
- Red-first test `client/src/pages/goal/referrer/referrerTouchTargets.test.tsx` failed 6/6 before the change and passes 6/6 after; the 9 affected referrer sign-in, verify, refer-door and login-rule suites pass 101/101.
- Captures and measured boxes: `design/goal-ui/captures/refer-signin-touch-targets/` (`PROOF.md`, `results.json`): at 320x568 and 390x844 every scoped target on `/referrer` (dialog open, 11 targets), `/refer` (5 band summaries) and `/sign-in?intent=referrer` (9 targets) passes 44x44 (box or `.g-hit`), 0 failures, 0 overflow; at 1280x900 the close button stays 32x32 and the summaries stay 20px tall.
- Gate: `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 29,554 passed / 70 skipped with 17 failed files that are the 4 known macOS script flakes, 11 load flakes that pass alone (bothRolesSheet, explore, jobAsk, universalSearch, exploreDrawer, postOpportunity, locationFiltering, openToReferralsReferrerRoutes, referralCircles, seekerAgentSafetyReports, wallCareersPicksRoutes) and 2 pre-existing main failures unrelated to this branch (goalUiCoverage QuietBoundary.tsx, goalPagesBoundary JobsResultsPage -> SystemStates).

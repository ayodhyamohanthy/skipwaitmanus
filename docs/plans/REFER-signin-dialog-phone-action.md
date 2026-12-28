# REFER-signin-dialog-phone-action: the /referrer sign-in dialog's primary action is below the fold on a phone

| Field | Value |
|---|---|
| Task / tier | `REFER-signin-dialog-phone-action` / Tier 2 |
| Lane / branch | `refer-signin-dialog-phone-action` / `agent/queue/refer-signin-dialog-phone-action` |
| Packet | `docs/plans/REFER-signin-dialog-phone-action.md` |
| Checked | main `cd02c061b`, D-1076 |
| Depends on | none |

## Why

A referrer who opens `/referrer` signed out gets the work-email sign-in dialog (`GoalSignInDialog`,
`client/src/pages/goal/referrer/GoalReferrer.tsx:130`, auto-opened by the effect at `:374`). On a phone
the dialog's primary action, **Send my code**, is pushed below the dialog's visible area by the trust
block (`ReferrerFears`) that sits between the work-email field and the button.

Live 22 Dec 2026 (web `d4bf1111f`, API `62eec4c47`), measured with Playwright on
`https://skipwait.me/referrer` (the dialog opens on load; viewports 390x844 and 320x568):

| viewport | dialog visible area | dialog content | work-email field | Send my code | result |
|---|---|---|---|---|---|
| 390x844 | top 20, bottom 824 (clientHeight 802) | scrollHeight 878 | 324–372 | 798–842 | button clipped by the dialog's bottom edge (only its top ~24px is visible); "Sign in with password instead" is below the fold |
| 320x568 | top 20, bottom 548 (clientHeight 526) | scrollHeight 965 | 349–397 | 885–929 | button is 337px below the dialog's visible bottom; the user must scroll ~439px inside the dialog to reach it |

The same form on `/sign-in?intent=referrer&returnTo=%2Fqueue` at 390 has **Send my code** at 479–523,
inside the 844px viewport; only the `/referrer` dialog is affected.

Code read (main `cd02c061b`):

- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:151` — the work-email field.
- `:157` — `<ReferrerFears />` (`client/src/components/refer/ReferrerFears.tsx:42-48`: the "What SkipWait
  does with your work email" region with the two lines and the five disclosures, D-511).
- `:161` — the primary `Send my code` button; `:162` — the `Sign in with password instead` link.
- `client/src/pages/goal/referrer/GoalReferrer.tsx:130` — the dialog is `max-h-[calc(100dvh-40px)]
  overflow-y-auto`, so the content scrolls inside the dialog and the button is clipped at 390 and far
  below the fold at 320.

No open row or pull request covers this (board and open PRs checked 22 Dec 2026):
`REFER-signin-dialog-close-label` (D-1053, PR #4539) is the close button label; `REFER-door-referrer-pages`
(D-973, PR #4198) is the `/refer` door before the work email; `REFER-surface-signin-intent` (D-721) is the
work-email intent on referrer surfaces; `REFER-otp-landing-repeat` (D-990, PR #4526) is the one-shot
landing marker; `AUTH-referrer-passkey-first` / `AUTH-referrer-passkey-surfaces` are the passkey order;
`REFER-queue-email-promise` (D-824) is the queue empty-state copy. None is the phone fold of the sign-in
dialog's primary action.

## The ruling

On a phone the primary action of the referrer sign-in dialog must be visible without scrolling inside
the dialog, while the trust content stays beside the work-email field in reading order (D-511 (2)).
Rated 7/10 (changeable): the dialog scrolls and Enter in the email field submits, so a determined
referrer can still sign in; but the primary button is visibly cut in half at 390 and 337px below the
fold at 320, and `/referrer` is the top of the referrer supply funnel (D-064, D-462, D-437).

Strongest counterargument: the trust block is the answer to referrers' fears and D-511 puts it beside
the work-email field, so moving it below the button would weaken the trust answer at the decision
point. The fix therefore keeps `ReferrerFears` where it is and makes the action visible instead of
reordering the trust copy.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalOtpSignIn.tsx`**: in the email stage, keep the work-email field
  and `ReferrerFears` in their current order, and make the primary action visible on a phone without
  scrolling inside the dialog. Proposed: put the error alert, the `Send my code` button and the
  `Sign in with password instead` link in a sticky footer at the bottom of the dialog's scrollport on
  phones (`sticky bottom-0` with the dialog's surface background and a top hairline, negative margins
  to span the dialog's padding), and keep the footer in normal flow on desktop (`gdesk:static` and
  reset the margins/padding/border/background) so the 1280 layout is unchanged. The footer must not
  cover the last trust row when scrolled to the end (add bottom padding to the scroll content equal to
  the footer height, or place the footer after the content in the flow on desktop). If a sticky footer
  is not workable, an equivalent layout that keeps `ReferrerFears` beside the field and shows the
  primary action at 320x568 and 390x844 without scrolling is acceptable; say which in the packet
  Status.
- **`client/src/pages/goal/referrer/GoalOtpSignIn.test.tsx`**: add a focused test that pins the email
  stage order and the footer: the work-email field, then `ReferrerFears`, then the action footer
  containing `Send my code` and `Sign in with password instead`; the footer carries the phone sticky
  classes and the desktop reset; the error alert renders inside the footer when `send` fails. (The
  layout itself is proved by the 320/390/1280 captures below, not by jsdom.)
- **This packet**, **`docs/plans/tasks/1370-REFER-signin-dialog-phone-action.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No login method, sign-in page, server, route, API shape, schema, migration, switch, environment key,
dependency, price, money, identity, privacy or legal-text change. `GoalReferrer.tsx` is in `owns` only
if the dialog container needs a padding/scroll adjustment for the sticky footer.

## 10/10 precheck (D-437)

- **Any referrer, any phone, any entry:** `/referrer` signed out at 320x568 and 390x844 shows the
  work-email field and the primary `Send my code` button without scrolling inside the dialog; the
  trust block stays beside the field and remains readable by scrolling; desktop 1280 is unchanged.
- **Truth:** no copy changes; the trust lines and five points stay word for word (D-511, `docs/TRUST.md`).
- **Failure stays honest:** a send error is visible in the footer without scrolling; offline and
  error states unchanged.
- **No new cost or risk:** CSS/layout only; no new dependency, provider, table, key or paid service;
  no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first `GoalOtpSignIn.test.tsx` test for the footer/order; the affected referrer sign-in suites
  and `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- Captures at 320x568, 390x844 and 1280x900 of `/referrer` signed out with the dialog open, showing
  the `Send my code` button fully visible at 320 and 390 and the desktop layout unchanged; measured
  button rect inside the dialog's visible area at 320 and 390 (D-547).

## Status

- Registered by CEO review (D-PENDING), 22 Dec 2026, main `cd02c061b`; build pending.
- REFER-signin-dialog-phone-action: in progress — new-provider-18/deepseekv4.1-flash-1214 · 0834 (takeover) — 2026-12-22 — branch `agent/queue/refer-signin-dialog-phone-action`.
- Implementation: `GoalOtpSignIn.tsx` email stage wraps the error alert, `Send my code` and `Sign in with password instead` in a `referrer-signin-action-footer` that is `sticky bottom-0` with `-mx-6 -mb-6 px-6 pb-6 pt-4`, a top hairline and `bg-g-surface` on phones, and `gdesk:static gdesk:mx-0 gdesk:mb-0 gdesk:mt-0 gdesk:border-t-0 gdesk:bg-transparent gdesk:p-0` on desktop; the work-email field and `ReferrerFears` keep their order and copy (D-511). No `GoalReferrer.tsx` change was needed.
- Red-first `GoalOtpSignIn.test.tsx` test failed 2/6 before the change and passes 6/6 after; the 24 affected referrer sign-in suites pass 334/334.
- Captures and measured rects: `design/goal-ui/captures/refer-signin-dialog-phone-action/` (`PROOF.md`, `results.json`): at 320x568 `Send my code` is 422–466 inside dialog 20–548 (0 px clipped); at 390x844 it is 698–742 inside dialog 20–824 (0 px clipped); at 1280x900 it is 750–790 with the footer `static` (desktop flow unchanged). Scrolled to the end the last trust row stays above the footer at all three widths; a send error alert renders inside the footer and visible without scrolling.
- Gate: `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI on the exact head is the remaining proof.

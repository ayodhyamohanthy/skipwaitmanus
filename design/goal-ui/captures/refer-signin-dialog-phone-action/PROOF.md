# REFER-signin-dialog-phone-action proof (D-1088)

**Session:** new-provider-18/deepseekv4.1-flash-1214 · 0834 · **Branch:** `agent/queue/refer-signin-dialog-phone-action` · **Date:** 22 Dec 2026
**Task:** the `/referrer` sign-in dialog's primary `Send my code` button sits below the fold on a phone.

## What changed

- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx`: the email stage now wraps the error alert, `Send my code` and `Sign in with password instead` in a `data-testid="referrer-signin-action-footer"` footer. On phones it is `sticky bottom-0` with the dialog's surface background, a top hairline and `-mx-6 -mb-6 px-6 pb-6 pt-4` to span the dialog's `p-6` padding; on desktop (`gdesk:`) it is `static` with `mx-0 mb-0 mt-0 border-t-0 bg-transparent p-0`, so the 1280 layout is the original flow. The work-email field and `ReferrerFears` keep their order and copy (D-511).
- `client/src/pages/goal/referrer/GoalOtpSignIn.test.tsx`: red-first test pinning the order (work-email field → `ReferrerFears` → footer), the footer's phone sticky classes and desktop reset, both actions inside the footer, and the send error alert inside the footer.
- No change to `GoalReferrer.tsx`: the dialog's `p-6` / `gdesk:p-8` and `overflow-y-auto` already match the footer's negative margins and reset.
- No login method, sign-in page, server, route, API shape, schema, migration, switch, environment key, dependency, price, money, identity, privacy or legal-text change.

## Measured (Playwright, built `dist/index.js` served on loopback, `/referrer` signed out, dialog auto-opened)

Full JSON: `results.json`. Rects are viewport pixels.

| viewport | dialog | client / scroll height | work-email field | `Send my code` | `Sign in with password instead` | footer | button fully inside | clipped |
|---|---|---|---|---|---|---|---|---|
| 320x568 | 20–548 | 526 / 982 | 349–397 | **422–466** | 478–498 | 405–523, `sticky` | yes | 0 px |
| 390x844 | 20–824 | 802 / 895 | 324–372 | **698–742** | 754–774 | 681–799, `sticky` | yes | 0 px |
| 1280x900 | 44–856 | 810 / 810 | 328–368 | **750–790** | 802–822 | 750–823, `static` | yes | 0 px |

- **Scrolled to the end:** the last trust row stays above the footer at every width (320: row 331–369, footer 405–523; 390: row 607–645, footer 681–799; 1280: row 656–694, footer 750–823) — `lastRowAboveFooter: true`.
- **Send error:** a failed `POST /api/auth/otp/send` renders the alert inside the footer and visible without scrolling (320: alert 336–410 in dialog 20–548; 390: alert 612–686 in dialog 20–824; 1280: alert 722–772 in dialog 20–880) — `alertInsideFooter: true`, `alertVisibleWithoutScroll: true`.
- **Desktop unchanged:** the footer is `static` at 1280 and the button sits at 750–790 with the password link at 802–822, the same flow as before the change (the footer adds no margin, padding, border or background on desktop).

## Captures

`design/goal-ui/captures/refer-signin-dialog-phone-action/` (animations disabled):

- `referrer-dialog-320x568.png`, `referrer-dialog-390x844.png`, `referrer-dialog-1280x900.png` — dialog open, top of the scroll.
- `referrer-dialog-{320x568,390x844,1280x900}-scrolled.png` — dialog scrolled to the end; last trust row above the footer.
- `referrer-dialog-{320x568,390x844,1280x900}-error.png` — send error alert inside the footer.

## Automated checks (this branch, 22 Dec 2026)

| Check | Result |
| --- | --- |
| `client/src/pages/goal/referrer/GoalOtpSignIn.test.tsx` | red-first 2 failed / 4 passed before the change; **6/6 passed** after |
| Referrer sign-in suites (`client/src/pages/goal/referrer/`, `referrer.otp.test.tsx`, `referrerGoal.test.tsx`, `client/src/pages/goal/sign-in/`) | **334/334 passed** (24 files) |
| `pnpm check` | pass |
| `node scripts/design-token-audit.mjs` | pass (733 files, no legacy/off-brand hexes) |
| `bash scripts/lint-deploy-migrations.sh` | pass |
| `node scripts/check-deploy-triggers.mjs` | pass |
| `pnpm build` | pass (client PWA, prerender and server bundle) |

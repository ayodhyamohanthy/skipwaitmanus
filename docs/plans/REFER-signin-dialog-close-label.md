# REFER-signin-dialog-close-label: keep the close button specific to setup

| Field | Value |
|---|---|
| Task / tier | `REFER-signin-dialog-close-label` / Tier 2 |
| Lane / branch | `refer-signin-dialog-close-label` / `agent/queue/refer-signin-dialog-close-label` |
| Packet | `docs/plans/REFER-signin-dialog-close-label.md` |
| Checked | main `6a0fe88e1`, D-1130 |
| Depends on | none |

## What changed

D-1053 recorded that both the sign-in and setup dialogs used “Close setup” on `935c38b34`.
The initial fix in `af02200f2` renamed the sign-in control on the task branch. Meanwhile,
[PR #4198](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4198) merged as
`75d911ebc` and removed `GoalSignInDialog` from `/referrer` (D-973). The
[landing note](REFER-door-referrer-pages.md#status) covers D-1053 explicitly.
Only the signed-in setup dialog remains in `client/src/pages/goal/referrer/GoalReferrer.tsx`.
Keep the employer-policy step before work-email sign-in (D-508, D-511).

## Acceptance and evidence

- Signed out, `/referrer` opens the overview without a dialog or an email field. Both next steps
  lead through `/refer?returnTo=%2Freferrer`. `e2e/referrer-width.e2e.ts` covers this path,
  the work-email form and reload at 320, 360, 390 and 1280 pixels.
- Signed in, the button's accessible name is **Close setup** on the private profile and on the
  work-email step opened directly with `?setup=work-email`. Closing restores the overview
  and focus to the setup button (D-153, D-437, D-1094). `client/src/pages/referrer.otp.test.tsx`
  and `client/src/pages/referrerGoal.test.tsx` scope the name checks to each dialog.

### Earlier evidence — `69853ebe2` (GPT-6.3 Astra · 10b8, takeover `2cef5e2f9`)

- Substituting “Close sign in” for “Close setup” in memory failed four tests, including both
  changed cases. The real component passed all 83 tests across the two suites, referrer touch
  targets, login rules and sign-in. No runtime, login method, API, schema or switch changes.
- Local Playwright against the built server and isolated MySQL 8: the seeded verified referrer
  closed setup using Enter and Escape at 320, 390 and 1280 pixels. The background was inert,
  focus returned to the opener, and the phone close targets measured 44 × 44 CSS pixels.
  All three signed-in checks and the four signed-out width checks passed.
- Live web `a4f3ebfaa` includes `75d911ebc`. At 390 and 1280 pixels, the setup link opened
  the policy page and preserved the return path. The deployed `GoalReferrer-DtR483kU.js`
  contained one “Close setup” label and no sign-in dialog title.

### Make-green evidence — `78d5d9c08`

- In [failed run 51203516928](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51203516928), “Job link” matched two elements in `reasons-coach`; `mobile-v2-release` timed out waiting for “Search companies”.
  Integrating main `6a0fe88e1` brings the E2E fixes already merged in #4825 and #4826.
- D-1094: disabling focus restoration failed the direct work-email close test. With restoration enabled,
  83/83 tests passed on `78d5d9c08` (report `42484ba87`).

## Status

- REFER-signin-dialog-close-label: done on branch — `75d911ebc` removed the sign-in dialog (D-973). GPT-6.3 Astra (Xingchi 4) · c3e1 — 2026-12-23 — claim `37d032f75` (previous takeover `d62fa6fac`). [PR #4539](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4539): integrated checks, required CI, BrowserStack real-device verification and landing pending.

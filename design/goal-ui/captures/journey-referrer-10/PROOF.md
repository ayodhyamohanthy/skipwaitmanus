# Referrer journey proof: historical run 1 (JOURNEY-referrer-10, D-462)

**Current verdict remains not yet 10/10. Do not start warm referrer outreach.** See the [December 6 re-run](rerun-2026-12-06/PROOF.md) for the current evidence and outstanding gates. The remainder of this file preserves the December 4 run: every step then driveable by live QA passed, while three confusing screens and untested journey steps required the fix rows in `docs/plans/JOURNEY-referrer-fixes.md`.

Release under test, Dec 4 2026: API `8be76b71f`, web `0d8b6e085`.

## Evidence

| Source | What it drove | Result |
|---|---|---|
| Local Playwright, signed out (this folder: `entry-sign-in-referrer-{320,390,1280}.png`) | `https://skipwait.me/sign-in?intent=referrer` as a message link would open it. 320 and 390 on the network mode's slow-4G profile (150 ms, 200 kB/s down), 1280 unthrottled. Keyboard Tab to the email field; axe WCAG 2.2 AA. | 200 at all three widths, no sideways scroll, axe clean. The field is usable in 4.3 s at 320 and 4.0 s at 390, inside the 5 s commit budget (`NETWORK_BUDGET`). Keyboard reaches the field in 4 Tabs on phones and 6 on desktop. Finding F1. |
| Live QA navigate, run [47258701847](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47258701847) | Demo referrer signed in through the QA path: `/referrer-home`, `/queue`, `/referrer/impact`, `/inbox`, `/invite`, `/profile`, `/settings`, plus the account menu | 14 of 14 clean at 1280 and 390. Finding F2. |
| Live QA a11y, run [47258978721](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47258978721) | Referrer sign-in intent, home, queue, inbox and this run's delivered demo request, with axe, primary-name checks and keyboard-only steps (choose work-email sign-in, open the request, reach Accept, reach Pass) | 10 of 10 clean, every keyboard step passes at 1280 and 390. This run also closed #1950, #2064 and #2065. Finding F3. |
| Live QA journeys, run [47259469746](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47259469746) | Through the API: a seeker request is delivered to the referrer's inbox, then the referrer claims, accepts, opens the resume, steps back and passes. Privacy, document access, money and the cross-role guard are checked, with captures at 1280 and 390. | 45 of 45 steps pass. Ledger and wallet are consistent, and cleanup is complete. |

## The journey, step by step

| Step (row note) | Proven by | 320 | 390 | 1280 | Keyboard and screen reader | Slow network | Result |
|---|---|---|---|---|---|---|---|
| Open the sign-in link from a message | local check | yes | yes | yes | keyboard, axe | yes | pass, except F1 |
| Verify by code | CI only (OTP route tests) | - | - | - | - | - | **unverified live**: agents cannot read a work inbox (G7) |
| Land on home | navigate, a11y | no | yes | yes | axe | no | pass, except F2; 320 and slow network missing (G4, G5) |
| See a delivered request | journeys (API), a11y | no | yes | yes | keyboard, axe | no | pass, except F3 |
| Accept | journeys (API), a11y (reach only) | no | yes | yes | reach only | no | **gap**: never pressed in the UI (G6) |
| Mark referred | none | - | - | - | - | - | **gap** (G1) |
| Pass privately | journeys (API), a11y (reach only) | no | yes | yes | reach only | no | **gap**: never chosen in the UI with a reason (G6) |
| Pause | none (button present in captures) | - | - | - | - | - | **gap** (G2) |
| Use the own link | none (link and Copy shown in captures) | - | - | - | - | - | **gap** (G3) |

## Findings (each a fix row)

- **F1, confusing (1280).** With "Give a referral" selected from `?intent=referrer`, the sign-in footer still says "3 free referrals every month; extra referral requests use your balance." A referrer has no balance and never pays (D-055). Row `JOURNEY-ref-signin-footer`.
- **F2, confusing (390 and 1280).** On referrer home, the header pill reads "3 referrals left" ("3 referrals" on phones), right beside "Monthly capacity remaining 3/3". The pill is the person's seeker allowance, but on a referrer page it reads as "3 more people I can refer". Row `JOURNEY-ref-allowance-pill`.
- **F3, visual (390).** On the request screen the section labels "Referral request" and "Conversation" use the numeral style `g-num`, whose `word-spacing: -0.2em` squeezes them to "REFERRALREQUEST" at 390. Row `JOURNEY-ref-label-spacing`.

Checked and not findings:
- "Replied within 3 days 100%" beside 0 introductions is true. It counts decisions, passes included, and shows "—" when there are none (`server/db.ts` `repliedWithin3DaysPct`).
- "Decline or ask for context" is true. The fixable pass reason "Not enough context" asks the seeker to add context (`shared/passReasons.ts`).

## Gaps (one QA row: `QA-referrer-journey-live`)

- **G1.** Mark referred is never exercised live.
- **G2.** Neither pause control is exercised: pausing referral requests and pausing the link.
- **G3.** The own link is never copied or opened.
- **G4.** No signed-in capture at 320.
- **G5.** No slow-network budget measured for referrer pages; network mode covers public pages and the seeker only.
- **G6.** Accept and Pass are never pressed in the UI. Journeys uses the API, and a11y reaches the buttons without pressing them.
- **G7.** Code verification can be proved live only with a real work inbox. That is the founder's first-hand check, not something an agent can do. It stays listed as unverified until he does it.

## Re-run

When the four rows land, run Live QA in `navigate`, `a11y`, `journeys` and the new referrer-journey mode on one release, and re-run the local entry check. Pass means every cell above reads pass, with no dead end, no confusing screen and no untrue sentence (D-430). Then report "referrer journey 10/10".

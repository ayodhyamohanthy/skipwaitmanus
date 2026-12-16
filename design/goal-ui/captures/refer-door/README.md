# REFER-door captures (D-508 (2), D-511)

The referrer's door at `/refer`: the policy question asked out loud before any work email, the drawn
request with Accept and Pass, and the five employer-rules points. Packet: `docs/plans/LANDING-link-first.md`
§2. Fears brief: `docs/TRUST.md`.

Taken on Dec 15 2026 from the production build of this branch (`pnpm build`, including
`scripts/prerender-public-pages.tsx`), served as static files, in headless Chrome (Playwright
`channel: "chrome"`, 1.62.1) with reduced motion at 1280 by 800, 390 by 664 and 320 by 568.

File names are `<width>-reduced-<state>.png`.

| State | What it shows |
|---|---|
| `first-screen` | As a new visitor meets it: the goal line, the policy question with Yes / Not sure / No, "Your next step", the single black "Continue with work email", and the request picture. The work-email note sits under the commit. |
| `yes` | Yes chosen: "You refer through your company's own process.", and the commit stays. |
| `no` | No chosen: "Then pass. Your policy wins." The commit and the work-email note are gone, and the next step says "Pass. Nothing to sign up for, and nothing you owe anyone." |
| `full-page` | The whole page, with the merit band and the five marks closed. |
| `band` | The merit/spray pictures and the five employer-rules points, with Yes chosen, Accept pressed and the first mark open. Every mark's sentence is in the HTML even while closed. |
| `1280-reduced-landing-entry` | The landing's referral entry, which now points at `/refer` instead of straight to the work-email field. |

Measured on the same run:

- No width scrolls sideways: `scrollWidth` equals `innerWidth` at 1280, 390 and 320.
- The policy question and the black commit are both on the first screen at every width: the question
  ends at 257, the commit at 421 (1280 and 320) and 425 (390) of 800, 568 and 664.
- The landing's `data-testid="landing-referrer-link"` reads `href="/refer"`.

Keyboard pass (same build, 1280): Tab order is skipwait.me home → Explore companies → Pricing → For
companies → Sign in → the breadcrumb "Home" → Yes → Not sure → No. Enter on "Yes" sets
`data-answer="yes"` and `aria-pressed="true"` on that chip only. The commit's href is
`/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, i.e. `referrerSignInHref()` unchanged (D-030).

Not checked here: Safari, Firefox, a physical phone, and a screen-reader pass by a person. A no-JavaScript
read of the page is covered by `scripts/prerenderOutput.test.ts` against the served `refer.html`.

Live on `2c6218be4` (PR #2586, Pages deploy): `https://skipwait.me/refer` answers 200 with the policy
question and all five rules. The landing entry reads `href="/refer"` and lands on it; Yes gives the
commit above; No removes it and shows the pass line. No sideways scroll at 1280 or 390, and the commit
ends at 425 of 664 on a 390 phone. `live-1280-refer-{first-screen,yes,no}.png` and
`live-390-refer-first-screen.png` are from that check, taken in the same headless Chrome with reduced
motion.

# LANDING-explain-above-field: the landing says what it does above the field, and what an account is for

Owner review of the public landing page, iMessage, 2 Jan 2027 10:00 IST
(`phonemsg-01MBAAK1E1KAM67JGV1RWW2AM5`, conversation `phoneconv-01M293K2H1ENERN9WSP2W33SPT`), his words:

> I reviewed the public landing page only. "Job title or job link" made it immediately clear I could paste a role
> I'd already found. The 40% vs 3% headline tells me why referrals matter, but I had to read below the search box to
> understand what skipwait actually does. Try putting "Find a job and ask a verified employee for a referral" above
> the field. Beside "Create a free account," explain which step needs an account and what I'll see after signing up.
> That would give me a concrete reason to register.

Two copy changes on the landing, and nothing else.

## What changed

1. **Above the field.** `GLOBAL_LANDING.barLead`, the owner's sentence verbatim, rendered as the first element of
   the search block (`client/src/pages/goal/home/LandingBar.tsx`), above the input and above the commit. It is the
   same block the island prerenders, so the served HTML carries it before the bundle runs.
2. **Beside the account door.** `GLOBAL_LANDING.createAccountNote`, on the line under the door row that holds
   "New here? Create a free account": "No account needed to search. You sign in to send: the request opens with your
   job link, you add your résumé and a short note, and you follow it from your account." Every clause is a fact of
   the product: searching is open (PROGRESSIVE_SIGNIN_AND_OPPORTUNITIES.md), `/ask` renders the form signed out and
   waits for sign-in at send (`client/src/pages/Ask.tsx`), the sign-in handoff reopens `/ask` with the pasted link
   (`readAskPrefill`), and the sent request is listed under `/requests`.

Both strings live in `shared/landingContent.ts` and its es and pt-BR twins, so the three locales cannot drift and the
prerendered snapshot and the mounted page render the same words. Styles are two rules in `client/src/index.css`
(`.sw-bar-lead`, `.sw-account-note`).

## The phone first screen

The lead costs the phone hero one line, and the approved concept keeps both audience actions on the first screen on
desktop (1280x720) and phone. Measured against the served stylesheet with the two new elements in place, the referrer
door ended 46px lower on a 390 phone and the 360 and 375 phones were pushed further past a fold they were already over.
The hero gives the line back rather than the copy taking it:

- The globe's height budget rises from 416px to 540px (floor 120px to 110px), so it shrinks before the field does.
  The consent band is still paid out of the same budget, and `client/src/components/CookieConsent.placement.test.tsx`
  pins the new numbers.
- The hero's top padding, the bar's own gap and the hero grid gap give back the rest.
- On a short phone (`max-height: 820px` inside the phone breakpoint) the globe is dropped and the headline returns to
  the concept's own `clamp(32px, 10.26vw, 54px)` at line-height 1.125. The trigger is the globe's own budget, not a
  width: at 360x640 and 375x667 the six cards no longer fit (the cards near the top of the 680x660 viewBox are cropped
  by the stage and the rest draw at about 6px of type), while at 390x844 the same six sit cleanly and stay.

| viewport | referrer door, before | after | fold | globe |
| --- | --- | --- | --- | --- |
| 1280x720 | 673 | 706 | 720 | kept |
| 390x844 | 813 | 736 | 844 | kept |
| 375x667 | 716 | 492 | 667 | dropped |
| 360x640 | 681 | 484 | 640 | dropped |

Both doors end inside the fold at all four sizes, and on the two short phones the account note is fully visible too.

## Proof

- `client/src/pages/goal/home/globalLanding.test.tsx`: the lead is the bar's first element and precedes the input;
  the note follows the create-account link inside the same bar; both appear in the served island HTML. Red on
  `176687c0` before the copy existed, green after.
- `shared/landingContent.test.ts`, `shared/landingContentEs.test.ts`, `shared/landingContentPtBr.test.ts`: the
  English bytes pinned, the two twins pinned in their own words.
- `client/src/pages/home.snapshotParity.test.tsx`: both lines added to the copy the snapshot and the page must both
  carry.
- Live readback of `https://skipwait.me/` after deploy, with a 1280 and a 390 capture.

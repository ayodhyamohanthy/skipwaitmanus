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
The hero gives the line back, in the order it has room: the globe's height budget (416px to 540px, floor 120px to
110px, consent band still paid out of it), the phone headline (clamp(30px, 9.6vw, 54px), line-height 1.06), the hero's
top padding and the bar's own gap, and the hero grid gap.

| viewport | referrer door, before | after | fold |
| --- | --- | --- | --- |
| 1280x720 | 673 | 706 | 720 |
| 390x844 | 813 | 736 | 844 |
| 375x667 | 716 | 619 | 667 |
| 360x640 | 681 | 613 | 640 |

Both doors end inside the fold at all four sizes. `client/src/components/CookieConsent.placement.test.tsx` pins the new
budget and floor, so the consent band keeps being paid out of it.

## What did not change

No heading, no field label, no placeholder, no button, no route, no server, API, schema, migration, switch, env key,
dependency, price, money, login rule, identity, privacy or legal text. The h1 and its Ashby attribution stay as they
are; the field still takes a title or a link and still switches destination in place; the referrer door, the account
door's destination and the qualifier line are untouched.

## Proof

- `client/src/pages/goal/home/globalLanding.test.tsx`: the lead is the bar's first element and precedes the input;
  the note follows the create-account link inside the same bar; both appear in the served island HTML. Red on
  `176687c0` before the copy existed, green after.
- `shared/landingContent.test.ts`, `shared/landingContentEs.test.ts`, `shared/landingContentPtBr.test.ts`: the
  English bytes pinned, the two twins pinned in their own words.
- `client/src/pages/home.snapshotParity.test.tsx`: both lines added to the copy the snapshot and the page must both
  carry.
- Live readback of `https://skipwait.me/` after deploy, with a 1280 and a 390 capture.

---
id: D-PENDING
date: 2027-01-02
status: active
affects: AUTH-device-auto-prompt, AUTH-device-auto-prompt-release
---
**On a phone the Google One Tap prompt no longer appears on its own: it waits until the visitor taps Sign in, so the hero search field is never covered. Desktop keeps the automatic prompt unchanged.**

## The instruction

Attributed to that message id and timestamp rather than to an unsourced "(owner)" line: the quote is his own words on his own channel, and a decision record that cannot be checked is not a record.

He answered on iMessage, conversation `phoneconv-01M293K2H1ENERN9WSP2W33SPT`, message `phonemsg-01MBB0DFJMQZTKQB74AGXJ5ER0`, at 16:21:35 IST on 2 Jan 2027, in reply to the question of whether the prompt should keep appearing automatically on phones:

> Take recommended solutions which are user back

What he was sent, and liked, was: "Phone: the prompt waits for a tap on Sign in, so the search field is never covered. Desktop keeps the automatic prompt, where it is not in the way."

**Amendment, 2 Jan 2027, the operator's call, not his.** The first cut treated any viewport 500px or shorter as a phone, which would also have made a 900x480 desktop window wait for a tap - a desktop change nobody asked for. The short-viewport branch now also requires a coarse pointer, so a sideways phone (844x390, coarse) waits for the tap and a short desktop window (900x480, fine) keeps the automatic prompt. A width of 640px or less is still a phone whatever the pointer.

So the rule is his choice of the recommended option, in the words he approved. It amends D-510's arrival prompt on phones only; D-510's rule that the prompt is offered from the first visit, once per visit, quiet for 14 days after a dismissal, never mid-request and never signed in, is otherwise unchanged.

## What was wrong

`DeviceAutoPrompt` runs once on a signed-out page load and asks Google for the One Tap prompt wherever the 240px iframe fits, which since ONE-TAP-narrow-phone (23 Dec 2026) is any viewport 390px or wider. 390px is a phone, so on a phone the prompt rendered over the hero search field on the first paint and stayed there until dismissed - the one control the landing page exists to offer.

## The rule

- **A phone** is the width this app already calls a phone, `(max-width: 640px)` (`client/src/components/goal/mobileAppShell.ts`, `Home.tsx`, `installSupport.ts`, `GoalSignInPage.tsx`), or a viewport too short to hold the prompt (500px or less), which is a phone turned sideways. `isPhoneViewport` in `shared/deviceAutoPrompt.ts` is the one definition.
- **On a phone the prompt waits for a Sign in tap.** A phone arrival asks Google for nothing and spends no visit: no availability call, no ceremony nonce, no script. The visitor's tap on a Sign in control arms it, and the prompt starts on the page that tap opens. A direct load of the sign-in page counts as the tap.
- **Desktop is unchanged.** Above 640px wide and taller than 500px the automatic prompt stays exactly as it was, including the once-per-visit reservation and the 14-day quiet after a dismissal.
- **The 23 Dec floor stands.** Below 390px the prompt is never asked for, tap or no tap, because the iframe still covers the form there.
- **The saved-passkey path is unchanged.** Conditional WebAuthn on an eligible email field is the browser's own UI, cannot cover the search field, and is offered on phones as before.

## The case against

Waiting for a tap costs the prompt on the phone visitor who would have tapped "Continue as <email>" on arrival, which is the friction D-510 was built to remove. The owner weighed that against a prompt that hides the product's main control on the screen most of his visitors use, and chose the search field. The phone prompt is not lost, only sequenced after an explicit sign-in intent, and the sign-in page keeps every method.

## Evidence and tests

- `shared/deviceAutoPrompt.ts` (`PHONE_MAX_VIEWPORT_WIDTH`, `isPhoneViewport`, `oneTapPromptAllowed`), `client/src/components/auth/DeviceAutoPrompt.tsx` (the coordinator's phone gate and the Sign in tap that arms it), with `shared/deviceAutoPrompt.test.ts` and `client/src/components/auth/deviceAutoPrompt.test.tsx` covering: a phone arrival at 320/360/390 and a sideways phone asks Google for nothing and spends no visit; 641 and 1280 still prompt; the tap in the same visit starts it; a direct load of `/sign-in` starts it; 320 stays without a prompt even after the tap; the mounted component starts on the tap and not on arrival.
- `e2e/device-auto-prompt.e2e.ts`: a 390px first paint with the search field visible and no Google script, no nonce and no prompt, then the tap and the prompt on the sign-in page.
- `AUTH-device-auto-prompt.md` records the same rule for the packet.

## Read receipt

- Current main at this change: `8087070f7afc1fad761a09183c401796bd913843` (2 Jan 2027, 05:52 -0500).
- Read `AGENTS.md`, `docs/BRIEF.md`, `docs/decisions/README.md`, `docs/plans/AUTH-device-auto-prompt.md`, `shared/deviceAutoPrompt.ts`, `client/src/components/auth/DeviceAutoPrompt.tsx`, `client/src/components/auth/devicePromptStorage.ts`, `client/src/_core/auth.tsx`, `client/src/pages/goal/home/GlobalLandingHero.tsx`, `client/src/pages/goal/home/LandingBar.tsx`, `client/src/components/goal/mobileAppShell.ts`, and the existing unit and e2e prompt tests.
- Goal contribution: a phone visitor's first paint shows the search field they came for, and the saved-account prompt arrives when they ask to sign in.

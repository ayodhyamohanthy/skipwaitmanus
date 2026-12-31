# REFER-desk-consent-band: the /referrer desk clears the consent card on its signed-out commit

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/refer-desk-consent-band` · no dependencies.

**Human:** a verified employee opens the referral desk (`/referrer`) on a phone they have not used SkipWait on before — from an organic search, a colleague's link or an old tab — and the first thing the page asks them to press is `Preview incoming referral requests`. On a first visit the cookie notice's pinned card sits over that one black button: at 390x844 the button is fully under the card on first paint (y 679.8–723.8 under card 666–780, `elementFromPoint` returns the card), and at 375x667, 360x640 and 320x568 the browser's own bring-into-view (`scrollIntoView({ block: "nearest" })`) lands the button behind the card. The notice publishes this band as `--sw-consent-height`, the sibling signed-out referrer gates already carry band rows (`REFER-signin-consent-band`, `REFER-door-setup-verify-consent-band`, `REFER-signedout-gates-consent-band`) and `/queue` and `/conversation/:id` pay it; `/referrer` itself does not.

## Evidence

The full evidence is in the decision, recorded on origin/main `0404397543` (1 Jan 2027), measured on local Vite at `c119851692` (measured files unchanged at `0404397543`):

- `client/src/App.tsx:352-354` mounts `/referrer` inside `AppShell`; `client/src/App.tsx:444` mounts `<CookieConsent/>` on every route; `client/src/components/CookieConsent.tsx:177` is the fixed phone sheet (`CARD_FLOATING`), `:284` sets body `paddingBottom`, `:289-290` publishes `--sw-consent-height`, `:276-283` rides it above the shell's sticky bottom bar, `:326` wide-window yield only.
- `client/src/pages/goal/referrer/GoalReferrer.tsx:93-124` `GoalOverview`; `:94` label `Preview incoming referral requests`; `:98` `GoalNextStep`; `:110-112` the one black commit `GoalButton variant="primary"` (`data-g-primary="true"` from `client/src/components/goal/GoalButton.tsx:46`); `:603-608` signed-out branch renders `<GoalOverview nextHref={doorHref} inviteCompany={…}/>` (`:607`); no `--sw-consent-height`, `scroll-mb` or `pb` band in the file.
- Probe measurements (headless Chromium, no `skipwait:cookie-consent`, `document.fonts.ready` + 1500 ms, `data-g-primary="true"`, `elementFromPoint` at the control's centre):
  - 390x844: card y 666–780 — `Preview incoming referral requests` y 679.8–723.8 fully under the card; centre (171.3, 701.8) hits `P` inside `[data-cookie-consent]`; `scrollIntoView({ block: "nearest" })` leaves scrollY 0 still covered; `center` (scrollY 308) clears.
  - 375x667: card y 489–603 — button y 679.8–723.8 at scrollY 0 (below fold); after `nearest` (scrollY 113) y 566.8–610.8, centre (171.3, 588.8) hits `DIV` inside the card; `center` (scrollY 396) clears.
  - 360x640: card y 462–576 — button y 679.8–723.8 at scrollY 0; after `nearest` (scrollY 140) y 539.8–583.8, centre (171.3, 561.8) hits `DIV` inside the card; `center` (scrollY 410) clears.
  - 320x568: card y 370–504 — button y 739–797 at scrollY 0; after `nearest` (scrollY 285) y 454–512, centre (160, 483) hits `DIV` inside the card; `center` (scrollY 512) clears.
  - 1280x900: floating card y 729–876, button y 481.9–521.9 free. Stored choice (`essential`): no card, today's rects (y 679.8–723.8), 0 horizontal overflow at 320x568.
- Siblings: `/explore` (`Explore.tsx:518,529`), `/pricing` (`GoalPricing.tsx:101-103`, D-10002), `/queue` (`MyCompanyInbox.tsx:757-776`, D-1331), `/conversation/:id` (`ReferrerConversation.tsx:150,334,345`, D-1304/D-1331), `ClaimedReview.tsx:104-119` (D-10000000000000000000000000); rows `REFER-signin-consent-band` (sign-in routes), `REFER-door-setup-verify-consent-band` (`/refer`, `/referrer-setup`, `/verify` signed-out) and `REFER-signedout-gates-consent-band` (`/verify`, `/referrer-home`, `/referrer-setup`, `/referrer/impact` signed-out, explicitly "No change to … GoalReferrer.tsx").
- Not covered: no row, packet, decision or open PR names the consent band on `/referrer` / `GoalReferrer.tsx`; rows `REFER-door-setup-verify-consent-band` and `REFER-signedout-gates-consent-band` exclude it from their owns and packets; open row `REFER-otp-landing-repeat` owns `GoalReferrer.tsx` for the OTP landing loop only; no open PR touches `GoalReferrer.tsx`.

## What to do (`owns`)

`client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/goal/referrer/referrerDeskSignedOut.consentBand.test.tsx` (new), this packet and its row file.

1. **Pay the band on the signed-out gate.** Collapse the signed-out `GoalOverview` block's vertical spacing by `var(--sw-consent-height,0px)` at `max-gdesk:` (the pattern `Explore.tsx:518,529` and `GoalPricing.tsx:101-103` use) and/or pin its commit row above the band with `sticky bottom-[var(--sw-consent-height,0px)]`, and give the primary control `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`. On `/referrer` signed out the primary `data-g-primary` `Preview incoming referral requests` control's bottom must sit at or above the card top at first paint at 390x844, and after `scrollIntoView({ block: "nearest" })` its centre must return the control at 375x667, 360x640 and 320x568. Keep the `Set up as a referrer` outline link, the coverage-invite banner path (`signedOutInvite`) and its copy, the `/refer?returnTo=` `doorHref`, `ReferrerPasskeySignInLink` and every `returnTo`/`invite` parameter in place; with no card (`--sw-consent-height` 0) or a stored choice the layout is today's exactly; 0 horizontal overflow at 320x568.
2. **Red-first tests.** `client/src/pages/goal/referrer/referrerDeskSignedOut.consentBand.test.tsx` (follow the sibling band tests): the signed-out `GoalReferrer` (`GoalOverview`) carries the band classes and/or the band-aware commit-row placement and `scroll-mb` on the primary; it fails on current main (no band expression in `GoalReferrer.tsx`) and passes after. Existing `referrerGoal.test.tsx`, `referrer.otp.test.tsx`, `referrer.verifyGate.test.tsx` and (from `REFER-signedout-gates-consent-band`) `referrerSignedOutGates.consentBand.test.tsx` stay green on the merged branch.
3. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. First-visit phone readback at 390x844, 375x667, 360x640 and 320x568 with the numbers recorded in the packet Status.

**Not in scope:**
- `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, the login rule (D-030/D-049/D-057/D-494/D-495), copy, the `returnTo`/`invite` carriers, the routes, the sign-in/OTP API handlers, `GoalReferrerHome.tsx`, `GoalReferrerSetup.tsx`, `GoalVerify.tsx`, `GoalReferrerImpact.tsx`, `ReferDoor.tsx`, `PolicyCheck.tsx` (their bands are `REFER-signedout-gates-consent-band` and `REFER-door-setup-verify-consent-band`).
- Any change to schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.
- Re-opening `REFER-signin-consent-band`, `REFER-door-setup-verify-consent-band`, `REFER-signedout-gates-consent-band`, `REFER-claimed-review-consent-band` or `REFER-email-review-consent-band`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** the signed-out desk's one commit is tappable on a first-visit phone at every listed viewport; copy, invite banner and the work-email-only rule are unchanged.
- **Privacy and consent:** the cookie notice itself is unchanged; it just no longer sits over the commit.
- **No surprise:** with no consent card (a returning visitor) the layout is today's exactly; the band collapses when the choice is made.

## Acceptance

- Red-first `referrerDeskSignedOut.consentBand.test.tsx` asserts the band on the signed-out `GoalReferrer`/`GoalOverview` primary and the existing referrer-desk suites stay green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- First-visit phone readback at 390x844, 375x667, 360x640 and 320x568: `elementFromPoint` at the primary control's centre returns the control (at first paint on 390x844, after `nearest` on the smaller viewports); stored-choice rects identical to today; 0 horizontal overflow at 320x568.
- Required CI is green on the exact head.

## Status

- REFER-desk-consent-band: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-desk-signedout-consent-20270101`. `todo`, no claim or build yet.
- REFER-desk-consent-band: in progress — ZCode DeepSeek V4 · 15ca — 2027-01-01 — branch agent/queue/refer-desk-consent-band.

# REFER-stepup-band: the in-session work-email step-up clears the consent card on its commit

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999998.md) · `agent/queue/refer-stepup-band` · no dependencies.

**Human:** a verified referrer signs in with a personal login (D-057 continuity) and opens the queue, conversation, review or setup. The D-057/D-245 in-session work-email step-up asks for one code to their work email before anything opens, and its one black button is `Send code`. On a first-visit phone the cookie notice's pinned card sits over that button: on `/referrer-setup` at 390x844 it is fully under the card on first paint (y 678–722 under card 666–780, `elementFromPoint` returns the card), and at 375x667, 360x640 and 320x568 the browser's own bring-into-view (`scrollIntoView({ block: "nearest" })`) lands its centre behind the card on `/referrer-setup` (y 567–611 / 540–584 / 468–512), `/queue` (same y bands) and `/referrer` (y 567.1–611.1 / 540.1–584.1 / 467.7–511.7, and 744.1–788.1 under card 666–780 at 390x844). The notice publishes this band as `--sw-consent-height` and the surrounding gates carry band rows; the shared step-up panel does not.

## Evidence

The full evidence is in the decision, recorded on origin/main `580f2b1db9` (1 Jan 2027), measured on local Vite at `c472c95455` (measured files unchanged at `580f2b1db9`):

- `client/src/App.tsx:444` mounts `<CookieConsent/>` on every route; `client/src/components/CookieConsent.tsx:177` is the fixed phone sheet (`CARD_FLOATING`), `:284` sets body `paddingBottom`, `:289-290` publishes `--sw-consent-height`, `:276-283` rides it above the shell's sticky bottom bar, `:326` wide-window yield only.
- `client/src/components/goal/GoalWorkEmailStepUp.tsx` — the D-057/D-245 in-session work-email step-up shown for `access.status === "code_required"` (`client/src/hooks/useReferrerAccess.ts:80-84`): renewal section `:109` with primary `Email me a confirmation link` `:118`; code step-up section `:126` (`g-scope mx-auto grid w-full max-w-[520px] gap-5 px-4 py-8 gdesk:py-12`), `<form>` `:133`, primary `Send code` `:137`, `Confirm` `:146`; no `--sw-consent-height`, `scroll-mb` or `pb` band in the file.
- Hosts: `/referrer-setup` (`GoalReferrerSetup.tsx:266`), `/queue` (`MyCompanyInbox.tsx:534`), `/referrer` (`GoalReferrer.tsx:615`), `/inbox` (`GoalInbox.tsx:184`), `/email-review/:linkToken` (`GoalEmailReviewAction.tsx:160`), `/conversation/:id` (`ReferralConversation.tsx:161`), `/alerts`, the drives and the Ask invite links.
- Probe measurements (headless Chromium, no `skipwait:cookie-consent`, `document.fonts.ready` + 1500 ms, signed-in fixture with `{ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", codeRequired: true }`, `data-g-primary="true"`, `elementFromPoint` at `Send code`'s centre):
  - `/referrer-setup`: 390x844 card y 666–780 — `Send code` y 678–722 at scrollY 0, centre (195, 700) hits `P` inside `[data-cookie-consent]`, `nearest` leaves scrollY 0 still covered; 375x667 card 489–603 — after `nearest` (scrollY 135) y 567–611 centre hits the card; 360x640 card 462–576 — after `nearest` (scrollY 162) y 540–584 centre hits the card; 320x568 card 370–504 — after `nearest` (scrollY 306) y 468–512 centre hits the card; 1280x900 clear (y 642–682, centre returns the button).
  - `/queue`: 390x844 free (y 615–659 vs card top 666); 375x667 after `nearest` (scrollY 72) y 567–611 under card 489–603; 360x640 after `nearest` (scrollY 99) y 540–584 under 462–576; 320x568 after `nearest` (scrollY 215) y 468–512 under 370–504; 1280x900 clear (y 551–591).
  - `/referrer`: 390x844 after `nearest` (scrollY 136) y 744.1–788.1 under card 666–780; 375x667 after `nearest` (scrollY 337) y 567.1–611.1 under 489–603; 360x640 after `nearest` (scrollY 388) y 540.1–584.1 under 462–576; 320x568 after `nearest` (scrollY 522) y 467.7–511.7 under 370–504; 1280x900 clear (y 695.7–735.7 centre returns the button).
  - 0 horizontal overflow at 320x568 on every viewport; `/inbox` 390x844 free (y 570–614).
- Siblings: `Explore.tsx:518,529`, `GoalPricing.tsx:101-103` (D-10002), `MyCompanyInbox.tsx:757-776` (D-1331), `ReferrerConversation.tsx:150,334,345` (D-1304/D-1331), `ClaimedReview.tsx:104-119`, `GoalEmailReviewAction.tsx:442`; rows `REFER-signin-consent-band`, `REFER-door-setup-verify-consent-band`, `REFER-signedout-gates-consent-band`, `REFER-desk-consent-band`, `REFER-claimed-review-consent-band`, `REFER-email-review-consent-band`, `REFER-pending-actions-consent-band`, `REFER-queue-accept-consent-band`, `REFER-accepted-actions-consent-band`.
- Not covered: no row, packet, decision or open PR names the consent band on `GoalWorkEmailStepUp.tsx`; the sibling rows own other files; open row `REFER-inbox-home-stepup` owns `GoalInbox.tsx` and `GoalReferrerHome.tsx` for the missing step-up display, not this file or property; open rows 0091/0596/1309/1526 mention the component for other, done work; no open PR touches `GoalWorkEmailStepUp.tsx`.

## What to do (`owns`)

`client/src/components/goal/GoalWorkEmailStepUp.tsx`, `client/src/components/goal/goalWorkEmailStepUp.consentBand.test.tsx` (new), this packet and its row file.

1. **Pay the band inside the panel.** Collapse the two sections' vertical padding by `var(--sw-consent-height,0px)` at `max-gdesk:` (the pattern `Explore.tsx:518,529` and `GoalPricing.tsx:101-103` use) and/or pin the commit above the band with `sticky bottom-[var(--sw-consent-height,0px)]`, give the section `pb-[var(--sw-consent-height,0px)]`, and give the primary controls (`Send code`, `Confirm`, `Email me a confirmation link`) `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`. On `/referrer-setup`, `/queue` and `/referrer` in the `code_required` state the primary `data-g-primary` control's bottom must sit at or above the card top at first paint at 390x844 on the measured `/referrer-setup` pair, and after `scrollIntoView({ block: "nearest" })` its centre must return the control at 375x667, 360x640 and 320x568. Keep the two-step code form, the renewal panel, `Use a code instead`, `Use another address`, `Send a new code`, all copy and the D-057/D-245 session-gate behaviour in place; with no card (`--sw-consent-height` 0) or a stored choice the layout is today's exactly; 0 horizontal overflow at 320x568.
2. **Red-first tests.** `client/src/components/goal/goalWorkEmailStepUp.consentBand.test.tsx` (follow the sibling band tests): the step-up section, the code form's `Send code` primary and the renewal primary carry the band classes and `scroll-mb`; it fails on current main (no band expression in `GoalWorkEmailStepUp.tsx`) and passes after. Existing `GoalWorkEmailStepUp.test.tsx`, `goalReferrer.stepUp.test.tsx`, `myCompanyInbox.stepUp.test.tsx`, `emailReviewAction.stepUp.test.tsx`, `referralConversation.stepup.test.tsx` and `goalAlerts.stepUp.test.tsx` stay green on the merged branch.
3. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. First-visit phone readback at 390x844, 375x667, 360x640 and 320x568 on `/referrer-setup`, `/queue` and `/referrer` (`code_required`) with the numbers recorded in the packet Status.

**Not in scope:**
- `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, host pages, the login rule (D-030/D-049/D-057/D-494/D-495), copy, the `returnTo`/`invite` carriers, routes, API handlers.
- Any change to schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.
- Re-opening `REFER-signin-consent-band`, `REFER-door-setup-verify-consent-band`, `REFER-signedout-gates-consent-band`, `REFER-desk-consent-band`, `REFER-claimed-review-consent-band`, `REFER-email-review-consent-band`, `REFER-pending-actions-consent-band`, `REFER-queue-accept-consent-band`, `REFER-accepted-actions-consent-band` or `REFER-inbox-home-stepup`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** the in-session step-up's one commit is tappable on a first-visit phone at every listed viewport; copy and the D-057 session-gate behaviour are unchanged.
- **Privacy and consent:** the cookie notice itself is unchanged; it just no longer sits over the commit.
- **No surprise:** with no consent card (a returning visitor) the layout is today's exactly; the band collapses when the choice is made.

## Acceptance

- Red-first `goalWorkEmailStepUp.consentBand.test.tsx` asserts the band on both sections and the step-up primaries, and the existing step-up suites stay green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- First-visit phone readback at 390x844, 375x667, 360x640 and 320x568: `elementFromPoint` at the primary control's centre returns the control (first paint at 390x844 on `/referrer-setup`, after `nearest` on the smaller viewports); stored-choice rects identical to today; 0 horizontal overflow at 320x568.
- Required CI is green on the exact head.

## Status

- REFER-stepup-band: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-stepup-consent-20270101`. `todo`, no claim or build yet.
- REFER-stepup-band: in progress — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-01 — branch agent/queue/refer-stepup-band

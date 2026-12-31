# REFER-email-review-consent-band: the private review email page clears the consent card on its decision block

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000000000000000000000000000000.md) · `agent/queue/refer-email-review-consent-band` · no dependencies.

**Human:** a verified employee opens the private review link from the email (`/email-review/<token>`) on a phone they have not used SkipWait on before. The page shows the request and the one decision — the vouch answer, the official-process tick, Accept & connect, and the decline choices — but the cookie notice's pinned card sits over the bottom of the screen. At 390x844 the two decline buttons are under the card; at 320x568 both vouch choices and the ethics tick are under it; on a 1280 desktop the floating card covers two of the declines. Tapping a covered control presses the cookie notice's text (or its “Got it” button) instead of the decision. The queue, the conversation and the claimed-review page either pay the consent band or have a row doing so; this page does not.

## Evidence

The full evidence is in the decision, recorded on origin/main `664ea45927` (31 Dec 2026):
- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:103-112` — `GoalFrame` is `<main className="grid min-h-dvh place-items-center ... p-5">` inside a `max-w-[560px]` section; no `--sw-consent-height`, `pb` band or `scroll-mb`.
- `:426-517` — the review state: `VouchChoice` `:438`, ethics tick label `:439-447`, `NoShowConsequence` `:449`, `GoalNextStep` + `Accept & connect` `:450-463`, `PostRulesDeclineChoices` `:465`, the three decline buttons `:466-476`.
- `client/src/components/CookieConsent.tsx:177,238-242,284,289,326` — fixed phone sheet / floating wide card; publishes `--sw-consent-height` and body padding-bottom that does not lift controls at scrollY 0; `client/src/App.tsx:444` mounts it on every route.
- Probe measurements (no consent choice, Chromium, `document.fonts.ready` + 800ms):
  - 390x844: card y 730–844; `Decline - role not a fit` y 750–794 centre hits the cookie card; `Decline - can’t support` y 802–846 centre hits “Got it”; Accept & connect y 677–721 free.
  - 320x568: card y 434–568; both vouch labels y 412–500, ethics checkbox y 518–534 and Accept y 757–801 covered at scrollY 0; clearing only after `scrollIntoView({block:"center"})`.
  - 1280x900: floating card y 729–876; `Decline - can’t support` y 721–761 and `Decline - not now` y 769–809 covered.
- Siblings: `/queue` (`MyCompanyInbox.tsx:757-776`, D-1331), `/conversation/:id` (`ReferrerConversation.tsx:150,334,345`, D-1304/D-1331); claimed review has row `REFER-claimed-review-consent-band` (PR #7686, `ClaimedReview.tsx` only).
- Not covered: no row, packet, decision or open PR names the consent band on `/email-review/:linkToken`; no open PR touches `GoalEmailReviewAction.tsx` or `client/src/pages/goal/email-review/`.

## What to do (`owns`)

`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`, `client/src/pages/goal/email-review/goalEmailReview.consentBand.test.tsx`, this packet and its row file.

1. **Pay the band on the review state.** Give the decision block the same classes the sibling accept surfaces use: the vouch fieldset, ethics tick label, `Accept & connect`, `PostRulesDeclineChoices` and the three decline buttons get `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`; the decision block (or the `GoalFrame` section, matching how the band's bottom padding is applied on `/queue` and `/conversation`) gets `pb-[var(--sw-consent-height,0px)]` so the controls clear the pinned card when brought into view and the spacing collapses to today's when no card is shown. Change no order (D-700000000000), copy or handler, and do not edit `CookieConsent.tsx`.
2. **Red-first tests.** `client/src/pages/goal/email-review/goalEmailReview.consentBand.test.tsx` (follow `client/src/components/referrer/claimedReview.test.tsx`): in the review state the vouch fieldset, ethics tick, Accept & connect, `PostRulesDeclineChoices` and the three decline buttons carry the band scroll margin and the decision block/section carries `pb-[var(--sw-consent-height,0px)]`; it fails on the current page (no band class in `GoalEmailReviewAction.tsx`). Existing `goalEmailReview.phoneOrder.test.tsx`, `GoalEmailReviewAction.rules.test.tsx`, `GoalEmailReviewAction.evidence.test.tsx`, `goalEmailReview.noShow.test.tsx`, `goalEmailReview.deadline.test.tsx` and `goalEmailReview.test.tsx` stay green.
3. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. A first-visit phone readback at 390x844 and 320x568 on the released page is the acceptance readback (fixture probe or D-393 sandbox; record the numbers).

**Not in scope:**
- The page order or decision copy (D-700000000000), `CookieConsent.tsx`, the queue, conversation or claimed-review files, the review-link API or routes.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `REFER-claimed-review-consent-band` or `REFER-email-review-phone-decision`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** every decision control on the private review page is tappable on a first-visit phone; the page order and copy are unchanged.
- **Privacy and consent:** the cookie notice itself is unchanged; it just no longer sits over the decision.
- **No surprise:** with no consent card (a returning visitor) the spacing is today's layout exactly; the band collapses when the choice is made.

## Acceptance

- Red-first `goalEmailReview.consentBand.test.tsx` asserts the band on the review state's decision block and controls, and the existing email-review suites stay green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- First-visit phone readback at 390x844 and 320x568: `elementFromPoint` at the centre of the vouch labels, the ethics tick each decline and Accept & connect returns the control, not the cookie card.
- Required CI is green on the exact head.

## Status

- REFER-email-review-consent-band: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-email-review-consent-band-20261231`. `todo`, no claim or build yet.

# REFER-door-setup-verify-consent-band: the `/refer` door, `/referrer-setup` and `/verify` signed-out sign-in commits clear the first-visit consent card on phones

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/refer-door-setup-verify-consent-band` · no dependencies.

**Human:** a verified employee follows a waiting-request email or opens skipwait.me on a phone they have not used before. The `/refer` door asks the employer-policy question and then shows its one commit, "Continue with work email"; `/referrer-setup` (the default referrer sign-in landing) and `/verify` (the verify gate) each show "Sign in with work email". On a first visit the cookie notice's pinned card sits over that commit: at 320x568 all three are covered (`elementFromPoint` returns `[data-cookie-consent]`), and at 360x640 `/verify`'s link is covered on first paint. The person has to dismiss or scroll past the cookie notice before they can start signing in, while the sibling consent-band rows already fixed the same collision on `/sign-in`, `/email-review`, the claimed review, the queue and the conversation.

## Evidence

The full evidence is in the decision, recorded on origin/main `379a5c6584` (1 Jan 2027), measured with a local Vite dev server (`127.0.0.1:48911`), headless Chromium signed out, first visit (no stored `skipwait:cookie-consent`), `document.fonts.ready` + 400-600 ms:

- `client/src/pages/ReferDoor.tsx:52,69` renders `PolicyCheck` inside `GoalStaticFrame`; `client/src/components/refer/PolicyCheck.tsx:70-86` holds the next-step section and the `a[data-testid="refer-commit"]` "Continue with work email" commit (`:80-85`).
- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:46` (`INTENT_RETURN_TO.referrer = "/referrer-setup"`); `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:223-233` signed-out block (`:229` `GoalButton asChild` → `referDoorHref("/referrer-setup")` "Sign in with work email"); `client/src/pages/goal/verify/GoalVerify.tsx:399-413` signed-out block (`:407` "Sign in with work email" → `referDoorHref(…/verify)`).
- `client/src/components/CookieConsent.tsx:177` fixed phone sheet, `:238-242` (no yield on phones), `:284` body `paddingBottom`, `:289-290` `--sw-consent-height`, `:419` `[data-cookie-consent]`.
- Measurements (card top/bottom in viewport px; control box in viewport px at the stated scroll; `elementFromPoint` at the control centre):
  - `/refer?returnTo=%2Freferrer-setup`, 320x568, after answering Yes: card 455-568; commit 469-513 → `cookie-consent`; `scrollIntoView({block: "nearest"})` leaves `scrollY` 0 and still covered (docH 2829).
  - `/referrer-setup`, 320x568: card 391-504; "Sign in with work email" 453-501 → `cookie-consent`; `scrollIntoView` leaves `scrollY` 0 and still covered (docH 735).
  - `/verify`, 320x568: card 391-504; link starts 574.6-622.6; after `scrollIntoView` (`scrollY` 111) 463.6-511.6 → `cookie-consent` (docH 857).
  - `/verify`, 360x640: card 463-576; link 502.6-550.6 → `cookie-consent`; `scrollIntoView` leaves `scrollY` 0 and still covered (docH 785). `/refer` commit (441-485) and `/referrer-setup` link (397-445) clear the card on 360x640.
  - 390x844: all three clear (card 731-844; commit 441-485, setup link 397-445, verify link 502.6-550.6). 1280x900: card floats below the fold; all clear.
- Siblings paying the band: `MyCompanyInbox.tsx:757-776` (D-1331), `ReferrerConversation.tsx:150,334,345` (D-1304/D-1331), `/`, `/explore`, `/pricing` (D-10002), and the open rows `REFER-signin-consent-band` (`D-1000000000000000000000000000000000000000000000000000000000000`), `REFER-claimed-review-consent-band` (`D-10000000000000000000000000`), `REFER-email-review-consent-band` (`D-100000000000000000000000000000000000000000`). Those rows own `GoalAuthFrame.tsx`/`GoalSignInPage.tsx`/the sign-in forms, `GoalEmailReviewAction.tsx` and `ClaimedReview.tsx` only.
- **Not covered** (origin/main `379a5c6584`; rows, decisions and all open PRs' files read): no row, packet, decision or open PR names the consent band on `ReferDoor.tsx`/`PolicyCheck.tsx`, `GoalReferrerSetup.tsx` or `GoalVerify.tsx`'s signed-out block. Open PR #4852 (mobile cookie-button 44px box) touches `PolicyCheck.tsx` and `GoalReferrerSetup.tsx`, and #4173 touches `GoalReferrerSetup.tsx` — neither for the consent band; merge main and keep both (D-314).

## What to do (`owns`)

`client/src/pages/ReferDoor.tsx`, `client/src/components/refer/PolicyCheck.tsx`, `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`, `client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/entryConsentBand.test.tsx` (new), this packet and its row file.

1. **Pay the band at `max-gdesk:` on the three signed-out blocks.**
   - `/refer`: on the `PolicyCheck` next-step section (`PolicyCheck.tsx:70-86`) give the `refer-commit` anchor the band scroll margin (`scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`) and collapse the section's top spacing by `var(--sw-consent-height,0px)` (the `Explore.tsx:518,529` / `GoalPricing.tsx:101-103` pattern) or pin the commit above the band, so at 320x568 it clears the card on first paint and after focus.
   - `/referrer-setup`: in the signed-out block (`GoalReferrerSetup.tsx:223-233`) give the `GoalNextStep`/link the same band treatment so "Sign in with work email" is clear at 320x568.
   - `/verify`: in the signed-out block (`GoalVerify.tsx:399-413`) do the same, so "Sign in with work email" is clear at 320x568 and 360x640 on first paint.
   - Keep desktop (1280x900), copy, aria, routes, `returnTo`/`invite` carriers, the door's `No` answer (`hideSignIn`/`hideActions`) and every link target unchanged; with no card (returning visitor) the layout matches today.
2. **Red-first tests.** New `client/src/pages/goal/entryConsentBand.test.tsx`: mount `PolicyCheck` (answer yes so the commit shows), the `/referrer-setup` signed-out block and the `/verify` signed-out block (or assert their rendered source classes), and pin the band classes / band-aware placement on the `refer-commit` anchor and the two sign-in links; the assertions fail on current main (no `--sw-consent-height` in these components) and pass after; `client/src/pages/referDoor.test.tsx`, `client/src/pages/goal/verify/verifyGoal.test.tsx`, `client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx` and the full `goalReferrer` / `referrerGoal` suites stay green.
3. **Validate.** `pnpm check`, the new/updated suites and the door/verify/setup/referrer suites, `pnpm build`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, and required CI on the exact head (D-082).

**Not in scope:** `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, the sign-in form files owned by `REFER-signin-consent-band` (`GoalAuthFrame.tsx`, `GoalSignInPage.tsx`, `GoalReferrerCodeForm.tsx`, `ReferrerPasswordForm.tsx`, `GoalForgotPassword.tsx`, `GoalResetPassword.tsx`), `GoalOtpSignIn.tsx`, the claimed/email review components, copy, routes, `returnTo`/`invite` carriers, the login rule (D-030/D-049/D-057/D-494/D-495), any server code, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`entryConsentBand.test.tsx` asserts the band classes / band-aware placement on the `/refer` commit and the `/referrer-setup` and `/verify` signed-out sign-in links; on origin/main `379a5c6584` none of `PolicyCheck.tsx`, `GoalReferrerSetup.tsx`'s signed-out block or `GoalVerify.tsx`'s signed-out block carries a `--sw-consent-height` class, so the assertions fail; after the change they pass and the existing door/verify/setup suites stay green. The fixture probe (decision §1) reproduces the overlap itself.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a first-visit phone at 320x568 and 360x640 the primary sign-in commit on `/refer`, `/referrer-setup` and `/verify` is clear of the pinned card on first paint and after focus; 390x844, desktop and returning visitors are unchanged.
- **Truth (D-153):** the pages keep their copy, links and destinations; only spacing/placement classes change.
- **No surprise:** the band space exists only while `--sw-consent-height` is set; once the choice is stored the variable is 0 and the layout matches today.

## Acceptance

- Red-first `entryConsentBand.test.tsx` fails on origin/main `379a5c6584` and passes after; `referDoor.test.tsx`, `verifyGoal.test.tsx`, `goalReferrerSetup.test.tsx` and the `goalReferrer*`/`referrerGoal*` suites stay green.
- `pnpm check`, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`; required CI green on the exact head (D-082).
- First-visit phone readback once released: at 320x568 and 360x640 `elementFromPoint` at the centre of each sign-in commit returns the control, not `[data-cookie-consent]`; 390x844 and 1280x900 unchanged.

## Sources

- `client/src/pages/ReferDoor.tsx:52,69`; `client/src/components/refer/PolicyCheck.tsx:70-86`; `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:223-233`; `client/src/pages/goal/verify/GoalVerify.tsx:399-413`; `client/src/pages/goal/sign-in/GoalSignInPage.tsx:32,46,207-209`; `client/src/components/CookieConsent.tsx:177,238-242,284,289-290,419`; `client/src/pages/Explore.tsx:518,529`; `client/src/pages/goal/pricing/GoalPricing.tsx:101-103`; `client/src/pages/conversation/ReferrerConversation.tsx:150,334,345`; `client/src/pages/MyCompanyInbox.tsx:757-776`.
- `docs/plans/CONSENT-first-step-band.md` (D-10002), `REFER-pending-actions-consent-band` (D-1331), `REFER-accepted-actions-consent-band` (D-1304), `REFER-signin-consent-band`, `REFER-claimed-review-consent-band`, `REFER-email-review-consent-band`; D-437, D-153, D-434, D-200, D-085, D-515, D-508, D-511.

## Status

- REFER-door-setup-verify-consent-band: registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept) on `docs/ceo-review-refer-door-setup-verify-consent-20270101`. `todo`, no claim or build yet.
- REFER-door-setup-verify-consent-band: in progress — DeepSeek · 591d — 2027-01-01 — branch agent/queue/refer-door-setup-verify-consent-band

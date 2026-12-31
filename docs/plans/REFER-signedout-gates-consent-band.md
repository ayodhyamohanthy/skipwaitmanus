# REFER-signedout-gates-consent-band: the signed-out referrer home and impact gates clear the consent card on their commit

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/refer-signedout-gates-consent-band` · no dependencies.

**Human:** a verified employee follows the referrer home link or a shared impact link to `/referrer-home` or `/referrer/impact` on a phone they have not used SkipWait on before. The signed-out gate shows one black button — `Sign in with work email` — and on a first visit the cookie notice's pinned card sits over it: at `/referrer-home` 320x568 (y 477–525 under the card 391–504, centre hits the cookie card) and at `/referrer/impact` 375x667 (y 576–620 under the card 490–603, centre hits the cookie card). The notice publishes this band as `--sw-consent-height`, and the goal sign-in routes (`REFER-signin-consent-band`), `/explore`, `/pricing`, `/queue` and `/conversation/:id` pay it; these two gates do not.

**Scope reconciled 1 Jan 2027.** The concurrent registration `REFER-door-setup-verify-consent-band` (D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000, PR #7755 merged 45 s after this row's PR #7758) owns `/refer`, `/referrer-setup` and `/verify`. This row keeps `/referrer-home` and `/referrer/impact` only; its owners no longer include `GoalVerify.tsx` or `GoalReferrerSetup.tsx`.

## Evidence

The full evidence is in the decision, recorded on origin/main `ac22291fd` (1 Jan 2027):
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:321-333`, container `:323` (`g-scope mx-auto w-full max-w-[1120px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8`), `GoalNextStep` `:326`, primary `Sign in with work email` `:327`.
- `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:43-52` (`Frame`: `page-content bg-g-canvas font-g-sans text-g-ink`), signed-out branch `:91-102`, card `:94`, primary `Sign in with work email` `:98`.
- Neither contains `--sw-consent-height`, a `pb` band or a `scroll-mb`. `client/src/App.tsx:444` mounts `<CookieConsent/>` on every route; `client/src/components/CookieConsent.tsx:177` fixed phone sheet above the shell bottom bar (`bottom-14`), `:284` body `paddingBottom`, `:289-290` publishes `--sw-consent-height`, `:326` wide-window yield only.
- Probe measurements (headless Chromium, no `skipwait:cookie-consent`, `document.fonts.ready` + 800 ms, `data-g-primary="true"`, `elementFromPoint` at the control's centre at `scrollY 0`; shell bottom bar top y 611 at 375x667, 512 at 320x568):
  - 375x667: card y 490–603 — `/referrer/impact` primary y 576–620 covered; `/referrer-home` primary y 397–445 free.
  - 320x568: card y 391–504 — `/referrer-home` primary y 477–525 covered; `/referrer/impact` primary y 601–645 below the fold, not the card.
  - 390x844: card y 667–780 — both primaries free (`/referrer-home` 397–445, `/referrer/impact` 542–586); 360x640: `/referrer-home` 397–445 free, `/referrer/impact` 576–620 sits under the shell bottom bar (top 584); 1280x900 floating card y 730–876 clear.
  - `scrollIntoView({ block: "center" })` clears the covered controls (375x667 `/referrer/impact` scrollY 182; 320x568 `/referrer-home` 191); stored choice (`essential`) renders today's rects with no card (375x667 both hit button; 320x568 home hits button, impact below fold).
  - The `/verify` and `/referrer-setup` measurements (375x667, 360x640, 320x568) are recorded in `REFER-door-setup-verify-consent-band`'s decision and packet; they are that row's files, not this one's.
- Not covered: `REFER-signin-consent-band` (D-1000000000000000000000000000000000000000000000000000000000000) owns the goal sign-in routes only; `REFER-door-setup-verify-consent-band` owns `/refer`, `/referrer-setup` and `/verify`; `REFER-inbox-home-stepup` owns `GoalReferrerHome.tsx` for the step-up change; open PR #4173 edits the three referrer pages for a skip landmark (other lines) — merge main and keep both (D-314); no other row, packet, decision or open PR names the consent band on `/referrer-home` or `/referrer/impact`.

## What to do (`owns`)

`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `client/src/pages/goal/referrer/GoalReferrerImpact.tsx`, `client/src/pages/goal/referrer-home/referrerSignedOutGates.consentBand.test.tsx` (new), this packet and its row file.

1. **Pay the band on the two signed-out gates.** Collapse the gate container's vertical spacing by `var(--sw-consent-height,0px)` at `max-gdesk:` (the pattern `Explore.tsx:518,529` and `GoalPricing.tsx:101-103` use) and/or pin the commit row above the band with `sticky bottom-[var(--sw-consent-height,0px)]`, and give the primary row/control `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`. On `/referrer-home` 320x568 and `/referrer/impact` 375x667 the primary `data-g-primary` control's bottom must sit at or above the card top at first paint, with `elementFromPoint` at its centre returning the control; pairs clear at 390x844 (both), 375x667 and 360x640 (`/referrer-home`) stay clear; with no card (`--sw-consent-height` 0) or a stored choice the layout is today's exactly; 0 horizontal overflow at 320x568. Keep `GoalIntro`, the `GoalNextStep` copy, the `referDoorHref(...)` targets and the passkey links in place; do not change `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, `GoalReferrer.tsx`, `GoalReferrerSetup.tsx`, `GoalVerify.tsx` or any API handler.
2. **Red-first test.** `client/src/pages/goal/referrer-home/referrerSignedOutGates.consentBand.test.tsx`: the signed-out gate of `GoalReferrerHome` and `GoalReferrerImpact` renders with the band classes (or the band-aware commit-row placement); it fails on current main (no band expression in `GoalReferrerHome.tsx` or `GoalReferrerImpact.tsx`) and passes after. Existing referrer-home and `referrerGoal.test.tsx` suites stay green (do not rely on editing `GoalReferrerSetup.tsx`'s tests).
3. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. First-visit phone readback at 390x844, 375x667, 360x640 and 320x568 on `/referrer-home` and `/referrer/impact` with the numbers recorded in the packet Status.

**Not in scope:**
- `/verify` (`GoalVerify.tsx`) and `/referrer-setup` (`GoalReferrerSetup.tsx`) and the `/refer` door — owned by `REFER-door-setup-verify-consent-band` (D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000); do not edit those files here, so two builders never touch the same gate.
- `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, `GoalReferrer.tsx`, the login rule (D-030/D-049/D-057/D-494/D-495), copy, the `referDoorHref`/`returnTo` carriers, the routes, the API handlers.
- Any change to schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.
- Re-opening `CONSENT-first-step-band` (D-10002), `REFER-signin-consent-band` (D-1000000000000000000000000000000000000000000000000000000000000), `REFER-claimed-review-consent-band` or `REFER-email-review-consent-band`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** each signed-out gate's commit is tappable on a first-visit phone; copy, disclosures and the work-email-only rule are unchanged.
- **Privacy and consent:** the cookie notice itself is unchanged; it just no longer sits over the commit.
- **No surprise:** with no consent card (a returning visitor) the layout is today's exactly; the band collapses when the choice is made.

## Acceptance

- Red-first `referrerSignedOutGates.consentBand.test.tsx` asserts the band on the two signed-out gates and the existing referrer-home / `referrerGoal.test.tsx` suites stay green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- First-visit phone readback at 390x844, 375x667, 360x640 and 320x568: `elementFromPoint` at the centre of each primary control returns the control on `/referrer-home` 320x568 and `/referrer/impact` 375x667, not the cookie card; stored-choice rects identical to today; 0 horizontal overflow at 320x568.
- Required CI is green on the exact head.

## Status

- REFER-signedout-gates-consent-band: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-signedout-gates-20270101` (PR #7758, merge `c4d4af08fd`). Scope reconciled on `docs/reconcile-signedout-gates-consent-scope-20270101`: `/verify` and `/referrer-setup` are owned by `REFER-door-setup-verify-consent-band` (PR #7755, merge `c52676d0a`); this row keeps `/referrer-home` and `/referrer/impact`. `todo`, claimed for build.

# REFER-signedout-gates-consent-band: the signed-out referrer gates clear the consent card on their commit

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/refer-signedout-gates-consent-band` · no dependencies.

**Human:** a verified employee follows a verification email, a shared impact link, the referrer home link or a colleague invite to `/verify`, `/referrer-home`, `/referrer-setup` or `/referrer/impact` on a phone they have not used SkipWait on before. The signed-out gate shows one black button — `Sign in with work email` — and on a first visit the cookie notice's pinned card sits over it: at `/verify` 375x667 and 360x640, at `/referrer-home` and `/referrer-setup` 320x568, and at `/referrer/impact` 375x667. The notice publishes this band as `--sw-consent-height`, and the goal sign-in routes (`REFER-signin-consent-band`), `/explore`, `/pricing`, `/queue` and `/conversation/:id` pay it; these four gates do not.

## Evidence

The full evidence is in the decision, recorded on origin/main `ac22291fd` (1 Jan 2027):
- `client/src/pages/goal/verify/GoalVerify.tsx:114-125` (`Frame`: `g-scope mx-auto w-full max-w-[1120px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8`) and signed-out branch `:399-415`, primary `Sign in with work email` `:406-408`.
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:321-333`, container `:323`, `GoalNextStep` `:326`, primary `:327`.
- `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:223-234`, container `:225`, `GoalNextStep` `:228`, primary `:229`.
- `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:43-52` (`Frame`: `page-content bg-g-canvas font-g-sans text-g-ink`), signed-out branch `:91-102`, card `:94`, primary `:98`.
- None contains `--sw-consent-height`, a `pb` band or a `scroll-mb`. `client/src/App.tsx:444` mounts `<CookieConsent/>` on every route; `client/src/components/CookieConsent.tsx:177` fixed phone sheet above the shell bottom bar (`bottom-14`), `:284` body `paddingBottom`, `:289-290` publishes `--sw-consent-height`, `:326` wide-window yield only.
- Probe measurements (headless Chromium, no `skipwait:cookie-consent`, `document.fonts.ready` + 800 ms, `data-g-primary="true"`, `elementFromPoint` at the control's centre at `scrollY 0`; shell bottom bar top y 611 at 375x667, 584 at 360x640, 512 at 320x568):
  - 375x667: card y 490–603 — `/verify` primary y 503–551 covered; `/referrer/impact` primary y 576–620 covered; home and setup primaries y 397–445 free.
  - 360x640: card y 463–576 — `/verify` primary y 503–551 covered; home and setup primaries y 397–445 free; `/referrer/impact` primary y 576–620 sits under the bottom bar (top 584), not the card.
  - 320x568: card y 391–504 — `/referrer-home` primary y 477–525 covered; `/referrer-setup` primary y 453–501 covered; `/verify` primary y 575–623 and `/referrer/impact` y 601–645 below the fold, not the card.
  - 390x844: card y 667–780 — all four primaries free (503–551, 397–445, 397–445, 542–586); 1280x900 floating card y 730–876 clear.
  - `scrollIntoView({ block: "center" })` clears every covered control (375x667 `/verify` scrollY 137, `/referrer/impact` 182; 360x640 `/verify` 145; 320x568 `/referrer-home` 191, `/referrer-setup` 167); stored choice (`essential`) renders today's rects with no card.
- Not covered: `REFER-signin-consent-band` (D-1000000000000000000000000000000000000000000000000000000000000) owns the goal sign-in routes only; open rows `REFER-inbox-home-stepup` (`GoalReferrerHome.tsx`) and `REFER-verify-done-return` (`GoalVerify.tsx`) are other changes; open PRs #4173 (skip landmark on the three referrer pages) and #4852 (cookie buttons' 44 px box on `GoalReferrerSetup.tsx`) touch shared files on other lines — merge main and keep both (D-314); no row, packet, decision or open PR names the consent band on these signed-out gates.

## What to do (`owns`)

`client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `GoalReferrerSetup.tsx`, `client/src/pages/goal/referrer/GoalReferrerImpact.tsx`, `client/src/pages/goal/verify/verifySignedOutGate.consentBand.test.tsx` (new), `client/src/pages/goal/referrer-home/referrerSignedOutGates.consentBand.test.tsx` (new), this packet and its row file.

1. **Pay the band on each signed-out gate.** Collapse the gate container's vertical spacing by `var(--sw-consent-height,0px)` at `max-gdesk:` (the pattern `Explore.tsx:518,529` and `GoalPricing.tsx:101-103` use) and/or pin the commit row above the band with `sticky bottom-[var(--sw-consent-height,0px)]`, and give the primary row/control `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`. On each measured-covered pair — `/verify` 375x667 and 360x640, `/referrer-home` 320x568, `/referrer-setup` 320x568, `/referrer/impact` 375x667 — the primary `data-g-primary` control's bottom must sit at or above the card top at first paint, with `elementFromPoint` at its centre returning the control; pairs clear at 390x844 and 1280x900 stay clear; with no card (`--sw-consent-height` 0) or a stored choice the layout is today's exactly; 0 horizontal overflow at 320x568. Keep `GoalIntro`, the `GoalNextStep` copy, the `referDoorHref(...)` targets and the passkey links in place; do not change `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, `GoalReferrer.tsx` or any API handler.
2. **Red-first tests.** `verifySignedOutGate.consentBand.test.tsx` and `referrerSignedOutGates.consentBand.test.tsx`: the signed-out gate of each page renders with the band classes (or the band-aware commit-row placement); they fail on current main (no band expression in `GoalVerify.tsx`, `GoalReferrerHome.tsx`, `GoalReferrerSetup.tsx` or `GoalReferrerImpact.tsx`) and pass after. Existing `verifyGoal.test.tsx`, `goalReferrerSetup.test.tsx`, the referrer-home and `referrerGoal.test.tsx` suites stay green.
3. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. First-visit phone readback at 390x844, 375x667, 360x640 and 320x568 on `/verify`, `/referrer-home`, `/referrer-setup` and `/referrer/impact` with the numbers recorded in the packet Status.

**Not in scope:**
- `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, `GoalReferrer.tsx`, the `/refer` door, the login rule (D-030/D-049/D-057/D-494/D-495), copy, the `referDoorHref`/`returnTo` carriers, the routes, the API handlers.
- Any change to schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.
- Re-opening `CONSENT-first-step-band` (D-10002), `REFER-signin-consent-band` (D-1000000000000000000000000000000000000000000000000000000000000), `REFER-claimed-review-consent-band` or `REFER-email-review-consent-band`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** each signed-out gate's commit is tappable on a first-visit phone; copy, disclosures and the work-email-only rule are unchanged.
- **Privacy and consent:** the cookie notice itself is unchanged; it just no longer sits over the commit.
- **No surprise:** with no consent card (a returning visitor) the layout is today's exactly; the band collapses when the choice is made.

## Acceptance

- Red-first `verifySignedOutGate.consentBand.test.tsx` and `referrerSignedOutGates.consentBand.test.tsx` assert the band on the four signed-out gates and the existing verify / referrer-home / referrer-setup suites stay green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- First-visit phone readback at 390x844, 375x667, 360x640 and 320x568: `elementFromPoint` at the centre of each primary control returns the control on every measured-covered pair, not the cookie card; stored-choice rects identical to today; 0 horizontal overflow at 320x568.
- Required CI is green on the exact head.

## Status

- REFER-signedout-gates-consent-band: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-signedout-gates-20270101`. `todo`, no claim or build yet.

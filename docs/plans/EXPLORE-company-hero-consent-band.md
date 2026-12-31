# EXPLORE-company-hero-consent-band: the company page's primary "Ask for a referral" button is covered by the first-visit cookie notice at 320x568

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/explore-company-hero-consent-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A first-time phone visitor opens a company page from search (`/explore/block`, `/explore/stripe`, `/explore/deliveroo`) with no cookie consent choice stored yet. The page's one black commit, `Ask for a referral` (`data-g-primary="true"`), sits at the bottom of the first screen — under the pinned cookie consent card. At the repo's own 320x568 check width (DESIGN.md:130) the card covers 38 of the button's 48 px on Block and Stripe and all 48 px on Deliveroo (a two-line h1); the tap hits "Cookies, honestly." instead of the primary action. `/explore`'s own first step pays the published band and is clear; the company page does not read it.

## Evidence (1 Jan 2027; origin/main `afdcd1a869`; live web probe ~20:50 UTC; code, tests, rows and open pull requests read)

- **The surface.** `/explore/<slug>` renders the company page (`client/src/pages/ExploreCompany.tsx:300` screen div; hero `:302-323`): `<GoalNextStep>` (`:320`) with the primary `GoalButton variant="primary"` `Ask for a referral` (`:321`, `data-g-primary="true"`).
- **The card.** `client/src/components/CookieConsent.tsx` keeps the card fixed on phones (`CARD_FLOATING` `:177`) and publishes the covered band as `--sw-consent-height` (`:289-290`). At 320x568 the card measures 133 px (y 371-504); the phone bottom nav fills y 504-568.
- **Measured overlap on live web (signed out, fresh Chromium context, no `skipwait:cookie-consent`; `document.fonts.ready` then ~5 s):**
  - **320x568 `/explore/block`:** card y 371-504; button y 361-409; **38 of 48 px covered**; `elementFromPoint` at centre (185,385) returns `STRONG` “Cookies, honestly.” inside `[data-cookie-consent]`.
  - **320x568 `/explore/stripe`:** card y 371-504; button y 361-409; **38 of 48 px covered**; centre hit consent.
  - **320x568 `/explore/deliveroo`:** card y 371-504; button y 397-445 (two-line h1); **48 of 48 px covered**; centre hit consent `P`.
  - **Clear in the same run:** 320x640 (card 443-576; button 361-409 / 397-445), 360x640 (443-576; 341-389), 375x667 (470-603; 341-389), 390x844 (647-780; 341-389), 1280x900 (730-876; 313-353) — centre hit returns the button. The overlap is the 320x568 first paint and does not depend on the company.
- **Cause.** `ExploreCompany.tsx:300` has fixed phone top spacing (`max-gdesk:pt-4`; header `mt-4` `:302`; next-step wrapper `mt-6` `:316`) and reads `--sw-consent-height` nowhere (0 matches). `/explore` pays the band: container `max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]` (`Explore.tsx:518`) and the search card `max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] max-gdesk:pb-[var(--sw-consent-height,0px)]` (`:529`) — fixed by CONSENT-first-step-band (D-10002).
- **The rule.** DESIGN.md:130: “One goal per screen. The screen fits one viewport (check 390x664 and 320x568) with one primary action in thumb reach.” D-430 / XP-cookie-notice: “The cookie notice never covers the page's primary action … the search box and black commit are fully visible with the notice open.” CONSENT-first-step-band (D-10002) fixed the same collision on `/`, `/explore` and `/pricing`.
- **Not covered.** No row, packet, decision or open PR names the company page's consent band; CONSENT-first-step-band (12002, D-10002) owns `/`, `/explore` and `/pricing` only; open PR #2052 touches `ExploreCompany.tsx` for unrelated price-check/location work.

## What to build (`owns`)

`client/src/pages/ExploreCompany.tsx`, `client/src/pages/exploreCompany.consentBand.test.tsx` (new), this packet and its row file `docs/plans/rows/100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-EXPLORE-company-hero-consent-band.json`.

- **`client/src/pages/ExploreCompany.tsx`** — make the hero's first step pay the published consent band on phones so the primary `Ask for a referral` button is fully above the fixed card on first paint at 320x568 for one-line and two-line company names (Block, Stripe, Deliveroo): collapse the phone top spacing by `var(--sw-consent-height)` the way `/explore` does (`Explore.tsx:518,529`) or an equivalent band-aware layout, and give the hero commit `max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]` so focus/`scrollIntoView` stays clear too. Keep the desktop layout, reading order, copy, aria, focus order and every control's behaviour unchanged; no other page changes.
- **`client/src/pages/exploreCompany.consentBand.test.tsx`** (red first) — assert the container/hero block carries the band classes (`--sw-consent-height` in the phone top-spacing / scroll-margin pins, as `explore.test.tsx` / `pricing.test.tsx` pin their first-step band); fails on current main (0 matches in `ExploreCompany.tsx`), passes after; existing `exploreCompany.*` tests stay green.
- **This packet** and its row file.

**Not in scope:** the notice's words, two choices, `Essential only`/`Accept all` behaviour, stored `skipwait:cookie-consent`, its pinned shape and the wide-window yield; any other page's layout (`/`, `/explore`, `/pricing`, `/ask`, `/jobs`, `/refer`); no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order change.

## 10/10 precheck

- **Any user, any device:** the band layout serves every company page on a phone; desktop stays exactly as it is; labels, focus order and controls are unchanged.
- **Empty, error, old answer:** the band is 0 px when the notice is closed or a choice is stored, so a returning visitor sees today's layout; no new network read or state.
- **Trust and truth:** the page's primary action is tappable on the first visit; no copy, number or promise changes.

## Acceptance

- Red first: the new `exploreCompany.consentBand.test.tsx` pin fails before the change and passes after.
- Focused `exploreCompany.*`, `explore.test.tsx`, `companySeo.test.tsx` suites pass; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI pass on the exact head (D-082).
- Live readback after the web deploy: first-visit signed-out `/explore/block`, `/explore/stripe` and `/explore/deliveroo` at 320x568 show `Ask for a referral` fully clear of `[data-cookie-consent]` (`elementFromPoint` at its centre returns the button) on first paint; 320x640, 360x640, 375x667, 390x844 and 1280x900 unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `afdcd1a869`: `client/src/pages/ExploreCompany.tsx:300,302,316,320-321`; `client/src/pages/Explore.tsx:518,529`; `client/src/components/CookieConsent.tsx:177,289-290`; `DESIGN.md:130`.
- Live probe (1 Jan 2027, ~20:50 UTC): signed-out fresh Chromium at `/explore/block`, `/explore/stripe`, `/explore/deliveroo` at 320x568, 320x640, 360x640, 375x667, 390x844, 1280x900.
- Related rows and packets: CONSENT-first-step-band (12002, D-10002), REFER-claimed-review-consent-band (D-10000000000000000000000000), REFER-email-review-consent-band, REFER-signin-consent-band, REFER-pending-actions-consent-band (D-1331), REFER-accepted-actions-consent-band (D-1304).
- Decisions: D-10002, D-430, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- EXPLORE-company-hero-consent-band: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 72e9 — 2027-01-01 — branch agent/queue/explore-company-hero-consent-band — band-aware phone spacing in ExploreCompany.tsx + red-first exploreCompany.consentBand.test.tsx; focused 7 files 142 tests, check/token/migrations/deploy-triggers/build pass; local 320x568 probe clears block/stripe/deliveroo and stored-choice spacing is unchanged; full vitest 2023 files passed, 17 env-failing server/scripts files (loopback bind, /private/var, date-bound); PR and live readback pending.

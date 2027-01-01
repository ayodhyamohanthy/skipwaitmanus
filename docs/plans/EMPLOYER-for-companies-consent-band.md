# EMPLOYER-for-companies-consent-band: the /for-companies demo commit is covered by the first-visit consent card on phones

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2027010150000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000042601.md) · `agent/queue/employer-for-companies-consent-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A first-time phone visitor reaches `/for-companies` with no cookie consent choice stored yet. The page's only commit, the black `Request a demo` in the demo form (`data-g-primary="true"`), is covered by the pinned cookie consent card: at 390x844 on first paint the card covers 33 of 48 px (69%), and after `scrollIntoView({block:"nearest"})` (what a keyboard focus does) it is 48 of 48 px covered at 375x667, 360x640 and 320x568. `/explore`, `/pricing`, the company page, `/start` and the referrer gates pay the published `--sw-consent-height` band and stay clear; `GoalForCompanies.tsx` never reads it.

## Evidence (1 Jan 2027; origin/main `a97fbd5a4e`; live web `3fb41a73a5`; Chromium probe ~10:50-11:00 UTC; code, tests, rows and open pull requests read)

- **The surface.** `/for-companies` renders `GoalForCompanies` (`client/src/pages/goal/for-companies/GoalForCompanies.tsx:133-170`); the demo form (`:109-123`) holds the page's one primary commit, `GoalButton type="submit" variant="primary"` "Request a demo" (`:122`, the only `data-g-primary` control), inside `<GoalNextStep>` (`:109-129`) wrapped by `GoalStaticFrame` (`:137`) and a `grid gap-6` column (`:138`).
- **The card.** `client/src/components/CookieConsent.tsx:177` keeps the card fixed on phones and publishes `--sw-consent-height` (`:289-290`). Measured band: `133px` at every phone width; `170px` at 1280x900 (card floats y 730-876).
- **Measured overlap on live web (signed out, fresh Chromium context, no `skipwait:cookie-consent`, `document.fonts.ready` + 2.5 s; run twice with identical readings):**
  - 390x844 first paint: card y 711-844; button y 696-744; **33 of 48 px covered (69%)**; centre `elementFromPoint` returns `P` "Cookies, honestly. Essential only…" inside `[data-cookie-consent]`; scrollY 0.
  - 375x667 after `scrollIntoView({block:"nearest"})`: card y 534-667; button y 619-667; **48 of 48 px covered (100%)**; centre hit `Essential only` inside the card.
  - 360x640 after `scrollIntoView({block:"nearest"})`: card y 507-640; button y 592-640; **48 of 48 px covered**; centre hit the card.
  - 320x568 after `scrollIntoView({block:"nearest"})`: card y 435-568; button y 520-568; **48 of 48 px covered**; centre hit the card.
  - Clear in the same run: `scrollIntoView({block:"center"})` at all four phone widths (390x844 button 398-446, card top 711, centre hits the button, scrollY 298); 1280x900 (button 596-636, card 730-876, 0 px covered, centre hits the button). At 375x667, 360x640 and 320x568 the button is below the fold on first paint (y 696-744, scrollY 0).
- **Cause.** `GoalForCompanies.tsx` reads `--sw-consent-height` nowhere (0 matches) and the demo form/section reserves no band at `max-gdesk`, so the fixed card covers the commit and the scroll-into-view resting position. Sibling surfaces pay the band: `Explore.tsx:518,529` (CONSENT-first-step-band, D-10002), `ExploreCompany.tsx` (EXPLORE-company-hero-consent-band), `GoalStart.tsx` (START-consent-band) and the referrer gates.
- **The rule.** DESIGN.md:130 ("One goal per screen. The screen fits one viewport (check 390x664 and 320x568) with one primary action in thumb reach"); D-430 / `XP-cookie-notice` (`docs/plans/XP-first-experience.md:24`): "The cookie notice never covers the page's primary action … the search box and black commit are fully visible with the notice open."
- **Not covered.** No row, packet, decision or open PR names the `/for-companies` consent band; `EMPLOYER-for-companies-form-targets` (done, D-6200) covers demo-form control heights only; CONSENT-first-step-band owns `/`, `/explore` and `/pricing` only; `START-consent-band`, `EXPLORE-company-hero-consent-band` and the `REFER-*` rows are other surfaces; no open PR touches `GoalForCompanies.tsx`.

## What to build (`owns`)

`client/src/pages/goal/for-companies/GoalForCompanies.tsx`, `client/src/pages/goal/for-companies/forCompanies.consentBand.test.tsx` (new), this packet and its row file `docs/plans/rows/2027010150000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000042601-EMPLOYER-for-companies-consent-band.json`.

- **`client/src/pages/goal/for-companies/GoalForCompanies.tsx`** — make the demo commit pay the published consent band on phones so `Request a demo` is fully clear of the fixed card at 390x844 on first paint (69% covered today) and after `scrollIntoView({block:"nearest"})` at 375x667, 360x640 and 320x568 (100% covered today): give the demo form/commit `max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`, reserve the band as phone bottom padding on the page column or demo section (`max-gdesk:pb-[var(--sw-consent-height,0px)]`), and lift the commit above the card at 390x844 first paint (collapse the column's phone top spacing/gap by `var(--sw-consent-height)` or an equivalent band-aware layout). Keep desktop, copy, aria, focus order and every control's behaviour unchanged; no other page changes.
- **`client/src/pages/goal/for-companies/forCompanies.consentBand.test.tsx`** (red first) — assert the demo commit/section carries the band expression (`--sw-consent-height` in the phone bottom padding/scroll-margin pins, as `explore.test.tsx`, `pricing.test.tsx`, `exploreCompany.consentBand.test.tsx` and `startConsentBand.test.tsx` pin theirs); fails on current main (0 matches in `GoalForCompanies.tsx`), passes after; existing `forCompanies.goal.test.tsx` stays green.
- **This packet** and its row file.

**Not in scope:** the notice's words, two choices, `Essential only`/`Accept all` behaviour, stored `skipwait:cookie-consent`, its pinned shape and the wide-window yield; any other page's layout (`/`, `/explore`, `/pricing`, `/ask`, `/jobs`, `/start`, `/explore/<slug>`, `/refer`); `GoalStaticFrame.tsx` or `CookieConsent.tsx`; the demo-form control heights (D-6200); no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order change.

## 10/10 precheck

- **Any user, any device:** the band layout serves `/for-companies` on every phone; desktop and the stored-choice layout stay exactly as they are; labels, focus order and controls are unchanged.
- **Empty, error, offline:** the band is 0 px when the notice is closed or a choice is stored, so a returning visitor sees today's layout; no new network read or state.
- **Trust and truth (D-153):** the page's only commit is reachable on a first-visit phone; no copy, number or promise changes.

## Acceptance

- Red first: the new `forCompanies.consentBand.test.tsx` pin fails before the change and passes after; focused `/for-companies` and related goal suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI green on the exact head (D-082).
- Live readback after the web deploy: first-visit signed-out `/for-companies` at 390x844, 375x667, 360x640 and 320x568 shows `Request a demo` fully clear of `[data-cookie-consent]` on first paint and after `scrollIntoView({block:"nearest"})` (centre `elementFromPoint` returns the button); 1280x900 and a stored consent choice are unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `a97fbd5a4e`: `client/src/pages/goal/for-companies/GoalForCompanies.tsx:109-129,122,133-170`; `client/src/components/CookieConsent.tsx:177,289-290`; `client/src/pages/Explore.tsx:518,529`; `client/src/pages/goal/useConsentBand.ts`; `DESIGN.md:130`; `docs/plans/XP-first-experience.md:24`.
- Live probe (1 Jan 2027, ~10:50-11:00 UTC): signed-out fresh Chromium at `/for-companies` at 390x844, 375x667, 360x640, 320x568 and 1280x900, first paint and `scrollIntoView({block:"nearest"})` / `{block:"center"}`.
- Related rows and packets: CONSENT-first-step-band (12002, D-10002), EXPLORE-company-hero-consent-band, START-consent-band, REFER-claimed-review-consent-band, REFER-email-review-consent-band, REFER-signin-consent-band, REFER-pending-actions-consent-band, REFER-accepted-actions-consent-band, EMPLOYER-for-companies-form-targets (D-6200).
- Decisions: D-085, D-430, D-10002, D-153, D-437, D-434, D-200, D-515.

## Status

- EMPLOYER-for-companies-consent-band: in progress — GPT-6 Astra · 3307 — 2027-01-01 — branch `agent/queue/employer-for-companies-consent-band`.
- EMPLOYER-for-companies-consent-band: built — deepseek-v4.1-flash · d97a — 2027-01-02 — takeover; branch `agent/queue/employer-for-companies-consent-band` — red-first `client/src/pages/goal/for-companies/forCompanies.consentBand.test.tsx` fails on the pre-fix file (hero has no band classes) and passes after (2/2); focused for-companies + explore/goal-entry suites 6 files 119/119; `pnpm check`, design-token audit, lint-deploy-migrations.sh, check-deploy-triggers.mjs and `pnpm build` pass; local readback on the built bundle (headless Chromium, signed out, fresh context, no `skipwait:cookie-consent`, `document.fonts.ready` + 2.5 s, local band 113px): 390x844 first paint button 632-680, card top 731, 0 px covered, centre hits `Request a demo`; after `scrollIntoView({block:"nearest"})` clear at 375x667 (494-542 vs card 554-667), 360x640 (467-515 vs 527-640) and 320x568 (395-443 vs 455-568), centre hits the button; 1280x900 unchanged (596-636, card 730-876); stored `essential` choice unchanged (390x844 696-744, 1280x900 596-636). Live readback pending the web deploy.

# DRIVE-create-consent-band: the /drives/new gate's primary is covered by the first-visit consent card at 320x568

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2027010250000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000042602.md) · `agent/queue/drive-create-consent-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A first-time phone visitor opens `/drives/new` ("Share the roles your team is hiring for.") with no cookie consent choice stored yet. The signed-out gate's only commit, the black `Verify your work email` (`data-g-primary="true"`), is covered by the pinned cookie consent card at the repo's own 320x568 check width (card y 371-504, button y 369-417: 46 of 48 px covered, 96%; `elementFromPoint` returns the card's "Cookies, honestly." heading; `scrollIntoView({block:"nearest"})` does not clear it). It is clear at 375x667, 390x844 and 1280x900. The sibling referrer gates pay the published `--sw-consent-height` band; `GoalCreateDrive.tsx` never reads it.

## Evidence (2 Jan 2027; origin/main `97e700c805`; live web `8fd3b357cc`; Chromium probe ~19:00 UTC; code, tests, rows and open pull requests read)

- **The surface.** `/drives/new` renders `GoalCreateDrive` (`client/src/pages/goal/drives/GoalCreateDrive.tsx`): signed out (`:221-232`) the page is the `header` (h1 "Share the roles your team is hiring for." `:207`) and a `GoalNextStep` whose only commit is `GoalButton variant="primary" touch="large" asChild` → `<a href={referDoorHref("/drives/new")}>Verify your work email</a>` (`:227`, the only `data-g-primary` control). Unverified access renders the same primary through `<Link href="/verify?returnTo=...">Verify your work email</Link>` (`:291-292`).
- **The card.** `client/src/components/CookieConsent.tsx:177` keeps the card fixed on phones and publishes `--sw-consent-height` (`:289-290`). Measured: card 133 px tall on phones (371-504 at 320x568; 647-780 at 390x844), 146 px at 1280x900 (730-876), band 197 px at 320/390 and 170 px at 1280.
- **Measured overlap on live web (signed out, fresh Chromium context, no `skipwait:cookie-consent`, `document.fonts.ready` + 2.5 s; run twice with identical readings):**
  - 320x568 first paint: card y 371-504; button y 369-417; **46 of 48 px covered (96%)**; centre `elementFromPoint` returns `STRONG` "Cookies, honestly." inside `[data-cookie-consent]`; scrollY 0; `scrollIntoView({block:"nearest"})` leaves the same overlap.
  - Clear: 375x667 (button 349-397 vs card 470-603), 390x844 (349-397 vs 647-780), 1280x900 (button 301-341 vs card 730-876) — centre hits the `A` "Verify your work email".
  - Stored choice (`essential`) at 320x568: no card, band null, button 369-417, 0 px covered, centre hits the `A` — unchanged.
- **Cause.** `client/src/pages/goal/drives/GoalCreateDrive.tsx` reads `--sw-consent-height` nowhere (0 matches in `client/src/pages/goal/drives/`): the header has fixed `pt-6` (`:206`) and the next step block `my-5` (`:225,290`), so the 320x568 first paint places the only commit inside the 133 px card. Sibling gates pay the band: `GoalAuthFrame.tsx`, `ReferDoor.tsx`, `GoalReferrerSetup.tsx`, `GoalVerify.tsx`, `GoalReferrerHome.tsx`, `GoalReferrerImpact.tsx`, `GoalReferrer.tsx`.
- **The rule.** DESIGN.md:130 ("One goal per screen. The screen fits one viewport (check 390x664 and 320x568) with one primary action in thumb reach"); D-430 / `XP-cookie-notice` (`docs/plans/XP-first-experience.md:24`): "The cookie notice never covers the page's primary action … the search box and black commit are fully visible with the notice open." CONSENT-first-step-band (D-10002) fixed the same collision on `/`, `/explore` and `/pricing`.
- **Not covered.** No row, packet, decision or open PR names the `/drives/new` consent band; `DRIVE-referrer-gate` (done, D-936) gated the drive pages on referrer access and error codes, not the band; `DRIVE-ui` (done, D-177/D-476) is the page build; CONSENT-first-step-band owns `/`, `/explore` and `/pricing` only; the `REFER-*`, `START-consent-band` and `EXPLORE-company-hero-consent-band` rows are other surfaces; no open PR touches `GoalCreateDrive.tsx` for the band.

## What to build (`owns`)

`client/src/pages/goal/drives/GoalCreateDrive.tsx`, `client/src/pages/goal/drives/driveCreateConsentBand.test.tsx` (new), this packet and its row file `docs/plans/rows/2027010250000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000042602-DRIVE-create-consent-band.json`.

- **`client/src/pages/goal/drives/GoalCreateDrive.tsx`** — make the signed-out/unverified gate's primary pay the published consent band on phones so `Verify your work email` is fully clear of the fixed card at 320x568 first paint (96% covered today) and after `scrollIntoView({block:"nearest"})`: collapse the phone top spacing of the header/next-step by `var(--sw-consent-height)` the way `/explore` does (`Explore.tsx:518,529`), give the gate block `max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]` and reserve the band as bottom padding (`max-gdesk:pb-[var(--sw-consent-height,0px)]`), or an equivalent band-aware layout that keeps the commit fully above the card. Keep desktop, copy, aria, focus order and every control's behaviour unchanged; no other page changes.
- **`client/src/pages/goal/drives/driveCreateConsentBand.test.tsx`** (red first) — assert the header/gate block carries the band expression (`--sw-consent-height` in the phone top-spacing/scroll-margin pins, as `explore.test.tsx`, `pricing.test.tsx`, `exploreCompany.consentBand.test.tsx` and `startConsentBand.test.tsx` pin theirs); fails on current main (0 matches in `GoalCreateDrive.tsx`), passes after; existing `referralDrives.test.tsx` stays green.
- **This packet** and its row file.

**Not in scope:** the notice's words, two choices, `Essential only`/`Accept all` behaviour, stored `skipwait:cookie-consent`, its pinned shape and the wide-window yield; any other page's layout (`/referrer`, `/referrer-home`, `/referrer/impact`, `/referrer-setup`, `/verify`, `/refer`, `/wall`, `/ask`); `GoalStaticFrame.tsx` or `CookieConsent.tsx`; drives' API routes, store, gates or error copy; no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order change.

## 10/10 precheck

- **Any user, any device:** the band layout serves `/drives/new` on every phone; desktop and the stored-choice layout stay exactly as they are; labels, focus order and controls are unchanged.
- **Empty, error, offline:** the band is 0 px when the notice is closed or a choice is stored, so a returning visitor sees today's layout; no new network read or state.
- **Trust and truth (D-153):** the gate's only commit is reachable on a first-visit small phone; no copy, number or promise changes.
- **Accessibility:** layout only; the notice stays answerable and the commit target stays 48 px tall.

## Acceptance

- Red first: the new `driveCreateConsentBand.test.tsx` pin fails before the change and passes after; focused drives suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI green on the exact head (D-082).
- Live readback after the web deploy: first-visit signed-out `/drives/new` at 320x568 shows `Verify your work email` fully clear of `[data-cookie-consent]` on first paint and after `scrollIntoView({block:"nearest"})` (centre `elementFromPoint` returns the control); 375x667, 390x844, 1280x900 and a stored consent choice are unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `97e700c805`: `client/src/pages/goal/drives/GoalCreateDrive.tsx:206-232,290-296`; `client/src/components/CookieConsent.tsx:177,289-290`; `client/src/pages/Explore.tsx:518,529`; `DESIGN.md:130`; `docs/plans/XP-first-experience.md:24`.
- Live probe (2 Jan 2027, ~19:00 UTC): signed-out fresh Chromium at `/drives/new` at 320x568, 375x667, 390x844 and 1280x900, first paint and `scrollIntoView({block:"nearest"})`, plus a stored `essential` choice at 320x568.
- Related rows and packets: CONSENT-first-step-band (12002, D-10002), EXPLORE-company-hero-consent-band, START-consent-band, REFER-claimed-review-consent-band, REFER-email-review-consent-band, REFER-signin-consent-band, REFER-pending-actions-consent-band, REFER-accepted-actions-consent-band, REFER-desk-consent-band, REFER-signedout-gates-consent-band, REFER-door-setup-verify-consent-band, DRIVE-referrer-gate (D-936), DRIVE-ui (D-177/D-476).
- Decisions: D-085, D-430, D-10002, D-153, D-437, D-434, D-200, D-515.

## Status

- DRIVE-create-consent-band: todo — registered by CEO review (D-085, D-515 stand-in) on origin/main `97e700c805`, 2 Jan 2027; packet and row only, no runtime change yet.

# START-consent-band: the `/start` page's one black `Continue` commit is covered by the first-visit cookie card on phones

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-20270101010101000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/start-consent-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A first-time phone visitor reaches `/start` ("Paste the job link.") from `/jobs`' "Paste a job link" or `/wall`'s primary "Request a referral" with no cookie consent choice stored yet. The page's only commit, the black `Continue` in the bottom footer (`data-g-primary="true"`), sits completely under the pinned cookie consent card at every phone width measured — 390x844, 375x667, 360x640 and 320x568 — and a tap where the button is hits the card instead. `/explore`'s first step and the company page's hero pay the published `--sw-consent-height` band and stay clear; `/start` never reads it.

## Evidence (1 Jan 2027; origin/main `,`; live web probe ~21:05 UTC; code, tests, rows and open pull requests read)

- **The surface.** `/start` → `Onboarding` → `GoalStart` (`client/src/pages/goal/start/GoalStart.tsx:168-289`): `<main data-skipwait-screen="onboarding" data-testid="goal-start" className="g-scope flex min-h-dvh flex-col …">` (`:168`), centred section `flex flex-1 flex-col justify-center py-6` (`:174`), and footer `shrink-0 border-t border-g-hairline pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4` (`:276`) holding `GoalButton variant="primary"` `Continue` (`:278-285`, `data-g-primary="true"`). Inbound links: `JobsResultsPage.tsx:443` (`Paste a job link` → `/start`), `GoalJobs.tsx:118,137`, `GoalWall.tsx:215,273` (`Request a referral`), `GoalShareCard.tsx:68`, `LinkFrame.tsx:65`, `SeekerCreditsCard.tsx:179`.
- **The card.** `client/src/App.tsx:444` mounts `<CookieConsent/>` for every route. On a phone the card is fixed edge to edge at the bottom (`CARD_FLOATING`, `client/src/components/CookieConsent.tsx:177`), 133 px tall at 320, 360, 375 and 390 widths, publishes the covered band as `--sw-consent-height` (`:289-290`) and adds a body `paddingBottom` (`:284`); only a wide window yields (`:326`).
- **Measured overlap on live web (signed out, fresh Chromium context, no `skipwait:cookie-consent`, `document.fonts.ready` then 4 s; boxes are y ranges):**

| Viewport | Consent card | Continue | Covered | `elementFromPoint` at centre |
| --- | --- | --- | --- | --- |
| 390x844 | 711-844 | 788-832 | 44 of 44 px (100 %) | consent card |
| 375x667 | 534-667 | 611-655 | 44 of 44 px (100 %) | consent card |
| 360x640 | 507-640 | 584-628 | 44 of 44 px (100 %) | consent card |
| 320x568 | 435-568 | 512-556 | 44 of 44 px (100 %) | consent card |
| 1280x900 | 924-1070 (below the fold) | 848-888 | 0 px | Continue (`primary`) |

  `--sw-consent-height` is `133px` at each phone width and unset at 1280x900. `scrollIntoView({block:"center"})` clears the card (390x844: Continue to 490-534, card top 711, centre hit `primary`, `scrollY` 298).
- **Cause.** `GoalStart.tsx` reads `--sw-consent-height` nowhere (0 matches) and has no `scroll-mb` (0 matches); the footer's bottom padding is only `max(0.75rem, env(safe-area-inset-bottom))` (`:276`), so the `min-h-dvh` column's footer (`:168`) sits at the viewport bottom where the pinned card is. `/explore` pays the band (`Explore.tsx:518,529`), as do `/pricing`, the job page dock, `/queue`, `/conversation/:id`, the company page (`EXPLORE-company-hero-consent-band`, registered 1 Jan 2027) and the referrer gates and sign-in routes.
- **The rule.** D-430 / `XP-cookie-notice` (`docs/plans/XP-first-experience.md:24`): “The cookie notice never covers the page's primary action … the search box and black commit are fully visible with the notice open.” D-414 / `DESIGN.md:130`: “One goal per screen. The screen fits one viewport (check 390x664 and 320x568) with one primary action in thumb reach.” CONSENT-first-step-band (D-10002) fixed the same collision on `/`, `/explore` and `/pricing`.
- **Not covered.** No row, packet, decision or open PR names the `/start` consent band: `CONSENT-first-step-band` (12002, D-10002) owns `/`, `/explore` and `/pricing` only; `EXPLORE-company-hero-consent-band` owns `ExploreCompany.tsx` only; the `REFER-*` consent-band rows are referrer surfaces only; the `START-*` rows (`START-catalog-preview`, `START-jobs-request-handoff`, `START-fresh-link-wins`, `START-*-preview`) concern previews, handoff and the catalog; no open PR touches `client/src/pages/goal/start/GoalStart.tsx`.

## What to build (`owns`)

`client/src/pages/goal/start/GoalStart.tsx`, `client/src/pages/goal/start/startConsentBand.test.tsx` (new), this packet and its row file `docs/plans/rows/20270101010101000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-START-consent-band.json`.

- **`client/src/pages/goal/start/GoalStart.tsx`** — make the footer commit clear the published consent band on phones so `Continue` is fully above the fixed card on first paint at 390x844, 375x667, 360x640 and 320x568: lift the footer (or reserve the band in the layout) by `var(--sw-consent-height, 0px)` on phones — for example the footer's bottom padding adds the band at `max-gdesk:` (e.g. `max-gdesk:pb-[calc(max(0.75rem,env(safe-area-inset-bottom))+var(--sw-consent-height,0px))]` or `max-gdesk:mb-[var(--sw-consent-height,0px)]`), or an equivalent band-aware footer/section layout that keeps the commit fully above the card — and give the `Continue` commit `max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]` so focus/`scrollIntoView` stays clear too. Keep the desktop layout, copy, aria, focus order, autofocus and every control's behaviour unchanged; no other page changes.
- **`client/src/pages/goal/start/startConsentBand.test.tsx`** (red first) — assert the footer/commit carries the band expression (`--sw-consent-height` in the phone bottom padding / scroll-margin pins, as `explore.test.tsx` / `pricing.test.tsx` pin their first-step band); fails on current main (0 matches in `GoalStart.tsx`), passes after; existing start/onboarding tests stay green.
- **This packet** and its row file.

**Not in scope:** the notice's words, two choices, `Essential only`/`Accept all` behaviour, stored `skipwait:cookie-consent`, its pinned shape and the wide-window yield; any other page's layout (`/`, `/explore`, `/pricing`, `/ask`, `/jobs`, `/refer`, `/explore/<slug>`); `CookieConsent.tsx`; no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order change.

## 10/10 precheck

- **Truth (D-153):** the page's only commit is reachable on a first-visit phone; no copy, number or promise changes.
- **Any user, any device:** the band layout serves `/start` on every phone; desktop and the stored-choice layout stay exactly as they are; labels, focus order, autofocus and controls are unchanged.
- **Empty, error, offline:** the band is 0 px when the notice is closed or a choice is stored, so a returning visitor sees today's layout; no new network read or state.
- **Accessibility:** layout only; the notice stays answerable and the `Continue` target stays 44 px.

## Acceptance

- Red first: the new `startConsentBand.test.tsx` pin fails before the change and passes after; focused start/onboarding suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI green on the exact head (D-082).
- Live readback after the web deploy: first-visit signed-out `/start` at 390x844, 375x667, 360x640 and 320x568 shows `Continue` fully clear of `[data-cookie-consent]` (`elementFromPoint` at its centre returns the button) on first paint; 1280x900 and a stored consent choice are unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `,`: `client/src/pages/goal/start/GoalStart.tsx:168,174,276,278-285`; `client/src/pages/Onboarding.tsx`; `client/src/App.tsx:444`; `client/src/components/CookieConsent.tsx:177,284,289-290,326`; `client/src/pages/Explore.tsx:518,529`; `client/src/pages/jobs/JobsResultsPage.tsx:443`; `client/src/pages/goal/discovery/GoalJobs.tsx:118,137`; `client/src/pages/goal/discovery/GoalWall.tsx:215,273`; `DESIGN.md:130`; `docs/plans/XP-first-experience.md:24`.
- Live probe (1 Jan 2027, ~21:05 UTC): signed-out fresh Chromium at `/start` at 390x844, 375x667, 360x640, 320x568 and 1280x900, plus `scrollIntoView({block:"center"})` at 390x844.
- Related rows and packets: CONSENT-first-step-band (12002, D-10002), EXPLORE-company-hero-consent-band (1 Jan 2027), REFER-claimed-review-consent-band, REFER-email-review-consent-band, REFER-signin-consent-band, REFER-signedout-gates-consent-band, REFER-door-setup-verify-consent-band, REFER-pending-actions-consent-band (D-1331), REFER-accepted-actions-consent-band (D-1304).
- Decisions: D-430, D-414, D-10002, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- START-consent-band: in progress — DeepSeek V4.1 Flash 1214 · 0a15 — 2027-01-01 — branch agent/queue/start-consent-band
- START-consent-band: built — DeepSeek V4.1 Flash 1214 · 0a15 — 2027-01-01 — branch agent/queue/start-consent-band — red-first `client/src/pages/goal/start/startConsentBand.test.tsx` fails on the pre-fix file (footer bottom padding and commit carry no `--sw-consent-height`) and passes after (2/2); focused start/onboarding suites 6 files 72/72; `pnpm check`, design-token audit, `lint-deploy-migrations.sh`, `check-deploy-triggers.mjs` and `pnpm build` pass; full `LANG=en_US.UTF-8 pnpm vitest run` 38305 passed with 8 env-only files failing on this Mac (4 script tests on `/var` vs `/private/var` and git hooks, 2 server loopback-alias `EADDRNOTAVAIL 127.0.0.x`, 2 flaky files that pass serially). Local readback on the built bundle (Playwright chromium, signed out, fresh context, no `skipwait:cookie-consent`, `document.fonts.ready` + 800 ms, `elementFromPoint` at the commit's centre, band 113px): 390x844 card top 731 commit 675-719, 375x667 card 554 commit 498-542, 360x640 card 527 commit 471-515, 320x568 card 455 commit 399-443 — coveredPx 0, centre hit the commit, scrollY 0, no horizontal overflow; stored choice (`essential`) has no card and today's rects (390x844 commit 788-832, footer 73px); 1280x900 card below the fold, commit 848-888, band unset. PR opened; landing and CI evidence in the picker report, not a follow-up PR (D-520).

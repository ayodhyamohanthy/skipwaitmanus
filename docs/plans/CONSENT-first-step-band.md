# CONSENT-first-step-band: the pinned first-visit consent card covers the first screen's commit on `/`, `/explore` and `/pricing` (D-10002)

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10002.md) · `agent/queue/consent-first-step-band` · no dependencies. Implementation needs a separate assignment.

**Human:** A first-time phone visitor opens the landing page (or `/explore`, or `/pricing`) with no consent choice stored yet. The consent card is pinned to the bottom of the screen, 133 px tall, and it sits over the one black button the page asks them to press: on `/` at 360x640, 375x667 and 320x640 the whole search field and Search button are behind it; at 390x844 its bottom 2 px are; on `/explore` at 320x640 33 of the Search button's 48 px are; and on `/pricing` at 390x844 41 of the 48 px of See plans and prices are. The notice already publishes this band as `--sw-consent-height`, and the job page dock, `/queue` and `/conversation` pay it; the three pages here do not.

## Evidence (29 Dec 2026, origin/main `3b1fdc9d4d`; live web and API `69667b0de6`; headless Chromium, signed out, first load with `skipwait:cookie-consent` cleared)

- **The rule.** D-430's first-experience bar and the `XP-cookie-notice` acceptance (`docs/plans/XP-first-experience.md:24`): "The cookie notice never covers the page's primary action … Acceptance: at 390 x 844 on `/` and `/explore` the search box and black commit are fully visible with the notice open." The page's one black commit is DESIGN.md rule 1, marked `data-g-primary="true"`: the landing Search (`client/src/pages/goal/home/LandingBar.tsx:144`), and any primary `GoalButton` (`client/src/components/goal/GoalButton.tsx:46`) — `/explore`'s Search (`client/src/pages/Explore.tsx:548`) and `/pricing`'s See plans and prices (`client/src/pages/goal/pricing/GoalPricing.tsx:98`).
- **The card is pinned on every phone page.** `client/src/App.tsx:444` mounts `<CookieConsent/>` once for every route (`CONSENT-shell-mount`, D-1244). On a phone the card is fixed edge to edge at the bottom (`CARD_FLOATING`, `CookieConsent.tsx:177`: `max-gdesk:inset-x-0 max-gdesk:bottom-0`), 133 px tall at 320, 360, 375 and 390 widths, and the layout effect returns before any yield on a non-wide window (`CookieConsent.tsx:326`: `if (!isWideWindow()) return;` — the CONSENT-visible change of 24 Dec 2026, commit `3b08313411`, PR #5189).
- **The band is published; three surfaces pay it.** While visible the card sets `--sw-consent-height` to `window.innerHeight - box.top` (`CookieConsent.tsx:289-290`) and adds a body `paddingBottom` at the end of the document (`:284`, which does not move the first screen). Only the job page dock (`client/src/pages/jobs/JobsResultsDetail.tsx`), the `/queue` accept step (`client/src/pages/MyCompanyInbox.tsx:641-660`) and the `/conversation/:id` rows (`client/src/pages/conversation/ReferrerConversation.tsx:135`) consume it (D-1304, D-1331, `REFER-queue-accept-consent-band`).
- **Measured overlap, live web `69667b0de6`** (boxes as [left, top, right, bottom]):

| Route | Viewport | Consent card | Commit | Covered |
| --- | --- | --- | --- | --- |
| `/` | 390x844 | 0,711–390,844 | Search 316,669–360,713 | 2 of 44 px |
| `/` | 360x640 | 0,507–360,640 | form 24,531–336,587; input 54,537–282,581; Search 286,537–330,581 | whole form, 44 of 44 px of the button |
| `/` | 375x667 | 0,534–375,667 | form 24,566–351,622; input 54,572–297,616; Search 301,572–345,616 | whole form, 44 of 44 px |
| `/` | 320x640 | 0,507–320,640 | form 20,508–300,564; input 50,514–246,558; Search 250,514–294,558 | whole form, 44 of 44 px |
| `/explore` | 320x640 | 0,443–320,576 | Search 42,428–278,476 | 33 of 48 px |
| `/pricing` | 390x844 | 0,711–390,844 | See plans and prices 37,704–353,752 | 41 of 48 px |

- **Clear in the same run.** `/explore` 390x844 (42,384–348,432 against the card 0,647–390,780); `/ask` 390x844 and 320x640; `/how-it-works` 390x844; `/refer` 390x844 and 320x640; `/plans` 375x667; 1280x800 on `/` and `/explore`.
- **Why it happens.** The landing fits the first screen by shrinking the globe to `calc(100svh - 520px)` with a 260 px floor (`client/src/index.css:316`; a 190 px floor under 360 wide at `:325`), so the search form lands at the viewport's lower edge where the pinned card sits, and none of `GlobalLandingHero.tsx`, `Explore.tsx` or `GoalPricing.tsx` reads `--sw-consent-height`.
- **Not covered** (29 Dec 2026, origin/main `3b1fdc9d4d`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): D-1304, D-1331 and `REFER-queue-accept-consent-band` are `/conversation/:id` and `/queue` only; D-430's `XP-cookie-notice` fixed the notice's shape; D-1244's `CONSENT-shell-mount` moved the mount; commit `3b08313411` (PR #5189) pinned the phone card; open PR #5196 (`agent/ui/consent-one-shape`) changes no first-step layout. No row, packet, decision or open PR names the landing, `/explore` or `/pricing` first-step band.

## What to build (`owns`)

`client/src/index.css`, `client/src/pages/goal/home/GlobalLandingHero.tsx`, `client/src/pages/Explore.tsx`, `client/src/pages/goal/pricing/GoalPricing.tsx`, `client/src/components/CookieConsent.placement.test.tsx`, `client/src/pages/goal/home/globalLanding.test.tsx`, `client/src/pages/explore.test.tsx`, `client/src/pages/pricing.test.tsx`, this packet and its row file.

- **`/`** — make the hero's first-screen height budget account for the band while the notice is open, so the search form stays fully above the card at 390x844, 375x667, 360x640 and 320x640. The smallest change is in `client/src/index.css`: subtract `var(--sw-consent-height, 0px)` from the `.sw-globe-stage` `calc()` at `:316` and `:325` (both floors included), lowering the floor only as far as the measured fit needs; keep the wide-window layout untouched.
- **`/explore`** — give the first step (the search form and its Search commit row around `Explore.tsx:520-560`) the band reservation the sibling rows use: `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]` (or an equivalent that keeps the commit clear at 320x640 and 390x844).
- **`/pricing`** — the same reservation on the Next step block that holds See plans and prices (`GoalPricing.tsx:98`), so the commit clears the card at 390x844.
- **Not in scope:** the notice's words, two choices, `Essential only`/`Accept all` behaviour, stored `skipwait:cookie-consent`, its pinned shape (`CONSENT-visible`) and the wide-window yield (BUG-2387) stay exactly; no change to `/ask`, `/how-it-works`, `/refer` or `/plans` layout; no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the notice and the first-step commits keep their words and actions.
- **Any phone:** the measured overlap at 320x640, 360x640, 375x667 and 390x844 is closed; nothing overflows horizontally.
- **Accessibility:** only layout (padding / a height budget); focus order, labels and the 44 px targets stay; the notice stays a non-modal dialog with two answerable choices.
- **Empty, error, offline:** layout only; no fetch or state added; with consent already stored (`--sw-consent-height` absent → 0px) the pages render as they do today.

## Acceptance

- Red-first pin in the named test files (for example `CookieConsent.placement.test.tsx` asserting the band expression on the landing hero's height budget, the `/explore` first step and the `/pricing` next step, or a new `consentFirstStepBand.test.tsx`): fails on origin/main `3b1fdc9d4d` and passes after; the existing placement, landing, explore and pricing assertions stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the named files, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release: first load with `skipwait:cookie-consent` cleared at 390x844, 375x667, 360x640 and 320x640 on `/`, `/explore` and `/pricing` shows no overlap between the consent dialog and `[data-g-primary="true"]`, and `/ask`, `/how-it-works`, `/refer`, `/plans` and 1280x800 are unchanged.
- No change to copy, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on origin/main `3b1fdc9d4d`: `client/src/App.tsx:444`; `client/src/components/CookieConsent.tsx:120-146,177,284,289-290,326`; `client/src/pages/goal/home/LandingBar.tsx:144`; `client/src/pages/goal/home/GlobalLandingHero.tsx:244-298`; `client/src/index.css:147-148,195-197,314-325`; `client/src/pages/Explore.tsx:520-560`; `client/src/pages/goal/pricing/GoalPricing.tsx:98`; `client/src/pages/jobs/JobsResultsDetail.tsx`; `client/src/pages/MyCompanyInbox.tsx:641-660`; `client/src/pages/conversation/ReferrerConversation.tsx:135`.
- Live `https://skipwait.me`, 29 Dec 2026, web and API `69667b0de6`: headless Chromium first load with `skipwait:cookie-consent` cleared at 390x844, 375x667, 360x640, 320x640 and 1280x800 on the routes above.
- D-430, D-1244, D-1304, D-1331, D-153, D-437, D-434, D-200, D-085, D-515; commit `3b08313411` (PR #5189); open PR #5196.

## Status

- CONSENT-first-step-band: done — bbf85f0f5 (impl; pins 118169fa9) — DeepSeek V4.1 Flash 1214 · d4c8 — 2026-12-29 — branch agent/queue/consent-first-step-band — `/` hero globe budget in `client/src/index.css` subtracts `var(--sw-consent-height,0px)` at the 520px and 416px phone rules (small-phone floor 190px→120px only while the band is set, stored choice keeps today's size); `/explore`'s screen top padding and next-step gap collapse by the band and the first-step block plus the Search commit carry the band scroll margin/padding; `/pricing`'s next-step block gets the same reservation and `.goal-pricing-grid` closes its 24px gaps by the band at `(max-width:640px) and (min-height:825px)`, keeping shorter screens as they were. Red-first pins in CookieConsent.placement.test.tsx, explore.test.tsx and pricing.test.tsx failed 5/5 before and pass (146/146 across the four named suites). Local Playwright fixture probe (vite dev with production flags, two-choice banner, consent cleared): no overlap between the consent dialog and `[data-g-primary=true]` at 390x844, 375x667, 360x640 and 320x640 on `/`, `/explore`, `/pricing` (e.g. `/` 360x640 Search 436–480 vs card top 507; `/explore` 320x640 384–432 vs 443; `/pricing` 390x844 632–680 vs 711), no horizontal overflow, `/ask`, `/how-it-works`, `/refer`, `/plans` and 1280x800 unchanged, stored-choice rects identical to main. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 35,359 passed / 5 failed in host-environment script tests (branchHygiene, syncClone, syncTidy: /var vs /private/var temp paths and git hook files) and workosAuth.test.ts (2 timing failures; 64/64 alone), unrelated to this diff; exact-head CI and post-release live readback pending.

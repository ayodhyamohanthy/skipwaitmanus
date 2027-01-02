# CONSENT-320-ask-how: at 320x568 the pinned first-visit consent card still covers the first action on `/how-it-works` and `/ask`

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zavzvlsy0bshqea28tt1ohcgus0595nptr7i08p27woa4bp1sne1h0fm5v774huahfmt7rnyrpus1w4ilsk45ymq3tq4md3927h3h4vpd8ylarrax4j1sexc99kz654towsefacnexnmrnfrwsuvvc55gkte5nw9xvlkqpzlq5dgil6dl0z388qb8o0qli8kraz0c2f91q5yghrsv4ahab3o09smqji6dvlguzlofbc3x8bjakwebr04xs.md) · `agent/queue/consent-320-ask-how` · no dependencies. Implementation needs a separate assignment.

**Human:** A first-time small-phone visitor (320x568, the repo's own second check width in `DESIGN.md` mobile rule 1) opens `/how-it-works` or `/ask` with no cookie consent choice stored yet. The consent card is pinned to the bottom of the screen, 133 px tall — on `/ask` it docks above the 56 px bottom tab bar so its top is at y 371 — and it sits over the first action: on `/how-it-works` the "Find your company" commit is 65% covered (7626 of 11808 px), and on `/ask` the "Paste the job posting link…" field is 100% covered (12192 of 12192 px). The sibling registration `CONSENT-first-step-320` (PR #8134) covers `/` and `/explore` at 320x568; this row covers the remaining two routes that pay no band.

## Evidence (2 Jan 2027; origin/main `291263d7ac`; live web and API `9e48ba8ca3`; Chromium probe ~23:45-03:40 UTC; code, tests, rows and open pull requests read)

- **The rule.** `DESIGN.md:130` (mobile rule 1): "One goal per screen. The screen fits one viewport (check 390x664 and 320x568) with one primary action in thumb reach. Anything longer moves to a sheet or the next screen; never a long scroll." `DESIGN.md:133` (mobile rule 4): "Notices are slim. The cookie notice is a one-line bottom bar; it never covers the primary action." D-430 / `XP-cookie-notice` (`docs/plans/XP-first-experience.md:24`): "The cookie notice never covers the page's primary action … the search box and black commit are fully visible with the notice open." `CONSENT-first-step-band` (D-10002, done) fixed the same class on `/`, `/explore` and `/pricing` at 320x640, 360x640, 375x667 and 390x844 only (`client/src/index.css:371-373`).
- **The card.** `client/src/components/CookieConsent.tsx:176-177` keeps the card fixed on phones (`CARD_SURFACE`, `CARD_FLOATING`: `max-gdesk:inset-x-0 max-gdesk:bottom-0 … max-gdesk:[body:has([data-goal-bottom-bar])_&]:bottom-14`) and publishes the covered band as `--sw-consent-height` (`:289-290`). Measured (fresh Chromium context, no `skipwait:cookie-consent`, 320x568): `0,435-320,568` on `/how-it-works` (`--sw-consent-height` `133px`, no bottom bar) and `0,371-320,504` on `/ask` (`--sw-consent-height` `197px`; the 56 px bottom tab bar sits at `0,512-320,568`).
- **Measured overlap on live web** (signed out, fresh Chromium context, 320x568, isMobile, no `skipwait:cookie-consent`, `document.fonts.ready` + 1.5 s; run twice with identical readings):
  - **`/how-it-works`:** consent `0,435-320,568`; "Find your company" `BUTTON[data-g-primary="true"]` x 37-283, y 418-466 — **7626 of 11808 px covered (65%)**, `elementFromPoint` at its centre returns the consent card.
  - **`/ask`:** consent `0,371-320,504`; job-link input `[data-ask-send-field="link"]` x 33-287, y 425-473 — **12192 of 12192 px covered (100%)**, centre returns the card; `Sign in and send` sits at y 2485 (below the fold).
  - **Clear in the same run (320x568):** `/start` Continue x 16-304, y 379-423 vs card 435-568 (0%); `/pricing` See plans and prices below the fold (y 772-820, 0% on first paint). At 390x844 `/how-it-works` and `/ask` measured 0% covered.
- **Cause.** `client/src/pages/goal/how-it-works/GoalHowItWorks.tsx:21-33` and `client/src/pages/Ask.tsx:126,253-276` read `--sw-consent-height` nowhere (0 matches): the how-it-works section (`:21-25`) has fixed `pt-10` and its `GoalNextStep` block `mt-6` with the `GoalButton` at `mt-3` (`:26-32`); the ask screen (`:126`) has fixed `max-gdesk:pt-6` and its `AskFields` (`:253`) job-link `GoalTextInput` (`:269-276`) carries no band reserve or scroll margin.
- **Not covered** (2 Jan 2027; `docs/plans/rows/`, `docs/decisions/` and every open PR's files and titles checked): no row, packet, decision or open PR names the 320x568 consent band on `/how-it-works` or `/ask`. `CONSENT-first-step-320` (PR #8134, open) names `/` and `/explore` only; `CONSENT-first-step-band` (D-10002, done) names 320x640/360x640/375x667/390x844 only; open PR #8052 covers `/for-companies`; `PLANS-claim-band` (merged, PR #8099) covers `/plans`; `START-consent-band` and `EXPLORE-company-hero-consent-band` cover `/start` and `/explore/<slug>`.

## What to build (`owns`)

`client/src/pages/goal/how-it-works/GoalHowItWorks.tsx`, `client/src/pages/Ask.tsx`, `client/src/pages/goal/howItWorksConsentBand.test.tsx` (new), `client/src/pages/ask.consentBand.test.tsx` (new), this packet and its row file.

- **`/how-it-works`** — give the first section and its `GoalNextStep` / `GoalButton` the published band: phone top spacing, bottom padding and the commit's band scroll margin, as `START-consent-band` did on `/start`, so "Find your company" clears the card on first paint at 320x568; 390x844 and wider stay unchanged.
- **`/ask`** — give the ask screen's first step (the `AskFields` job-link field and its container) the published band: phone top spacing, bottom padding and the field's band scroll margin, so the field clears the card on first paint at 320x568; desktop stays unchanged.
- **Red-first tests** pin the band expressions, as `startConsentBand.test.tsx`, `plansV2.consentBand.test.tsx` and `pricing.test.tsx` pin theirs: add `howItWorksConsentBand.test.tsx` and `ask.consentBand.test.tsx`; each fails on current main (`--sw-consent-height` appears 0 times in both components) and passes after.

**Not in scope:** `/` and `/explore` at 320x568 (the sibling `CONSENT-first-step-320`, PR #8134), `/plans`, `/for-companies`, `/start`, `/explore/<slug>`, `/jobs`, `/referrer`, `/queue` layout; the notice's words, two choices, `Essential only`/`Accept all` behaviour, stored `skipwait:cookie-consent`, its pinned shape and the wide-window yield; `CookieConsent.tsx`; prices, plans, checkout, copy; no route, API, server, schema, migration, switch, environment key, dependency, money, login rule, identity, privacy, legal text or ranking order change.

## Red-first test (fails before the change)

On origin/main `291263d7ac`, `GoalHowItWorks.tsx` and `Ask.tsx` contain zero `--sw-consent-height` reads, so the band-class assertions fail; after the change they pass. Run with `./node_modules/.bin/vitest run client/src/pages/goal/howItWorksConsentBand.test.tsx client/src/pages/ask.consentBand.test.tsx --maxWorkers=1`.

## 10/10 precheck (D-437)

- **Any phone:** the measured overlap at 320x568 is closed on `/how-it-works` and `/ask` (first paint; centre `elementFromPoint` is the control); nothing overflows horizontally; 390x844, 390x664 and a stored consent choice are unchanged.
- **Truth (D-153):** no copy changes; the notice and the first-step actions keep their words and behaviour.
- **Accessibility:** only layout (padding / scroll margin / spacing); focus order, labels and ≥44 px phone targets stay; the notice stays a non-modal dialog with two answerable choices.
- **Empty, error, offline:** layout only; no fetch or state added; with consent already stored (`--sw-consent-height` absent → 0px) the pages render as they do today.

## Acceptance

- Red-first pins in the named test files fail on origin/main `291263d7ac` and pass after; the existing placement, how-it-works and ask assertions stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the named files, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release: first load with `skipwait:cookie-consent` cleared at 320x568 shows no overlap between `[data-cookie-consent]` and `/how-it-works`'s "Find your company" commit and `/ask`'s job-link field (centre `elementFromPoint` returns the control); 390x844, 390x664 and a stored consent choice are unchanged.
- No change to copy, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on origin/main `291263d7ac`: `client/src/components/CookieConsent.tsx:176-177,289-290`; `client/src/index.css:362,371-374`; `client/src/pages/goal/how-it-works/GoalHowItWorks.tsx:21-33`; `client/src/pages/Ask.tsx:126,253,269-276`; `client/src/App.tsx:234,378`.
- Live `https://skipwait.me`, 2 Jan 2027, web and API `9e48ba8ca3`: headless Chromium first load with `skipwait:cookie-consent` cleared at 320x568, run twice with identical readings; sweep at 390x844 and 390x664 across nine seeker routes.
- D-430, D-10002, D-153, D-437, D-434, D-200, D-085, D-515; `DESIGN.md:130,133`; `docs/plans/XP-first-experience.md:24`; `docs/plans/CONSENT-first-step-band.md`; sibling PR #8134 (`CONSENT-first-step-320`); rows `START-consent-band`, `PLANS-claim-band`, `EXPLORE-company-hero-consent-band`.

## Status

- CONSENT-320-ask-how: registered by CEO review (D-085, D-515 stand-in — the seeker journey (search, request, pay) on desktop and phone) — 2 Jan 2027.
- CONSENT-320-ask-how: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 0a4c — 2027-01-02 — branch agent/queue/consent-320-ask-how; phone band classes on `/how-it-works` (hero top spacing, GoalNextStep block, commit scroll margin) and `/ask` (page/heading/form margins, AskFields card padding, job-link field scroll margin); red-first tests 4/4 pass; local 320x568 probe: 0% overlap on both (was 67%/100%), centre elementFromPoint is the control, 390x844/390x664 first-visit and 320 stored-choice layouts unchanged; gate pending.
- CONSENT-320-ask-how: done — b4f50079bd — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 0a4c — 2027-01-02 — branch agent/queue/consent-320-ask-how — gate on merged main `82aa049a62`: tsc 0 · token audit OK · migration lint OK · deploy triggers OK · focused 43/43 (howItWorksConsentBand, ask.consentBand, howItWorksLandmark, ask.test) · build 0. Local Chromium 320x568 first visit: 0% overlap and centre elementFromPoint is the control on both (was 67% / 100%); 390x844 and 390x664 first visit 0% overlap and stored-choice 320 layout unchanged (commit y418 / field y425); live readback follows the deploy.

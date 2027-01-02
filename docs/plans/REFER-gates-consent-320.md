# REFER-gates-consent-320: the signed-out `/verify`, `/referrer-setup` and `/queue` sign-in commits are still covered by the first-visit consent card at 320x568

**Row:** `REFER-gates-consent-320` · Tier 2 · lane `refer-gates-consent-320` · branch `agent/queue/refer-gates-consent-320` · decision D-4025 · registered 2 Jan 2027 by CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone).

**In one line:** on a first-visit phone at the repo's own 320x568 check width, the pinned cookie consent card still covers the primary sign-in commit on the signed-out `/verify` (37 of 48 px, 78%) and `/referrer-setup` (34 of 48 px, 71%) gates after `REFER-door-setup-verify-consent-band` (PR #7785), and `/queue`'s signed-out "Use company email" commit (22 of 44 px, 50%) where no band code exists — `elementFromPoint` at each centre returns the consent card, although the done row's own acceptance said it must return the control.

## Evidence (2 Jan 2027 18:49–18:50 UTC; live web/API `5fb584fcb39847c8247f4756ce9a89198c3d0e5a`; origin/main `9d07dbcc50499171b4de5ba7a3258a0404a677d5`; live Chromium probe + local main Vite probe)

- **Live, first visit, 320x568** (headless Chromium Playwright 1.62.1, fresh context with no stored `skipwait:cookie-consent`, `isMobile`/`hasTouch`, 3 s after `domcontentloaded`):
  - `/referrer-setup`: "Sign in with work email" `[33, 357, 183, 48]`, card `[0, 371, 320, 133]`, `--sw-consent-height: 197px` → **34 of 48 px covered (71%)**, centre `elementFromPoint` = the card ("Cookies, honestly. Essential ones keep y…").
  - `/verify`: "Sign in with work email" `[33, 467, 207, 48]`, card `[0, 371, 320, 133]` → **37.4 of 48 px covered (78%)**, centre hit = the card's "Essential only" button.
  - `/queue`: "Use company email" `[16, 349, 160, 44]`, card `[0, 371, 320, 133]` → **22 of 44 px covered (50%)**, centre hit = the card ("Cookie choices").
  - `/refer` is clear at 320x568 ("Continue with work email" `[20, 333, 200, 44]`, card top 435, band 133 px); 360x640 and 390x844 are clear for all three.
- **Current main reproduces it.** Local Vite dev `127.0.0.1:49731` from a detached worktree at origin/main `9d07dbcc50`, same first-visit 320x568 context: `/verify` commit `[33, 467, 196, 48]` centre hit = the card's "Accept all" row; `/queue` `[16, 349, 152, 44]` centre hit = the card (card `[0, 370, 320, 134]`, band 198px).
- **Why the done fix misses.** The band is paid only by collapsing top spacing (`GoalVerify.tsx:130,139,420-422`; `GoalReferrerSetup.tsx:225,231,233`: `max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]`, `max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]`, …) plus `scroll-mb`/`pb` on the commit. With `--sw-consent-height: 197px` every term is at its 0px floor and the content above still passes the card's top at 371: `/verify` h1 `[16,56,288,72]`, lede `[16,140,288,96]`, "Your next step" `[33,301,254,28]`, reason `[33,337,254,60]`, "Sign in to verify" `[33,397,254,28]`, note `[33,425,254,42]`, commit `[33,467,207,48]`; `/referrer-setup` 4-line h1 `[16,56,288,144]`, lede `[16,200,288,48]`, money line `[16,248,288,40]`, "Your next step" `[33,289,254,28]`, reason `[33,317,254,40]`, commit `[33,357,183,48]`. `MyCompanyInbox.tsx:527-538` has no `--sw-consent-height` at all (`GoalEmptyState` then the button row `[16,349,160,44]` over a 725px document). `scrollIntoView({block:"nearest"})` leaves `scrollY` 0 and the commit covered on all three, because the browser counts a button inside the viewport as visible.
- **Done acceptance unmet.** `docs/plans/REFER-door-setup-verify-consent-band.md` acceptance: "First-visit phone readback once released: at 320x568 and 360x640 `elementFromPoint` at the centre of each sign-in commit returns the control, not `[data-cookie-consent]`." Today it returns the consent card on all three. `client/src/pages/goal/entryConsentBand.test.tsx` pins class strings only, never a measured box, so the merge passed green with the collision present.
- **Working sibling pattern.** `/referrer-home` and `/referrer/impact` pin their signed-out commit block above the band (`CONSENT_BAND_DOCK_STUCK` in `client/src/pages/goal/useConsentBand.ts:47`, used at `GoalReferrerHome.tsx:329-339`, `data-consent-commit-dock`) and measure clear at 320x568.
- **Not covered** (2 Jan 2027, origin/main `9d07dbcc50`; `docs/plans/rows/`, `docs/decisions/` and every open PR's files checked): no open row, decision or PR names this overlap. `CONSENT-320-seeker-gates` (todo, PR #8271) owns `MyRequests.tsx`, `GoalProfile.tsx`, `RegionSection.tsx`; `REFER-queue-skeleton-block` (todo, open PR #8313) owns `MyCompanyInbox.tsx` only for the loading gate (`loadInbox`'s `Promise.all`); `REFER-door-setup-verify-consent-band` (done, PR #7785) and `REFER-signedout-gates-consent-band` (done, PR #7804, narrowed to `/referrer-home` + `/referrer/impact`) are the prior fixes this amends; no open PR touches `GoalVerify.tsx` or `GoalReferrerSetup.tsx`.

## What to build (`owns`)

- **`client/src/pages/goal/verify/GoalVerify.tsx`** — in the signed-out block (`:415-433`), while the band is present, pin the commit block above `--sw-consent-height` (the `CONSENT_BAND_DOCK_STUCK` / `data-consent-commit-dock` pattern of `GoalReferrerHome.tsx:329-339`, or an equivalent placement that puts the commit's bottom at or above the card's top on first paint at 320x568 and keeps it hittable after focus). With `--sw-consent-height` absent (0px) the layout is today's; 360x640, 390x844 and desktop unchanged.
- **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`** — the same for the signed-out block (`:225-235`).
- **`client/src/pages/MyCompanyInbox.tsx`** — the signed-out branch (`:527-538`) gets the same band treatment; it currently reads `--sw-consent-height` nowhere. Shared with `REFER-queue-skeleton-block` (open PR #8313, loading gate): merge `origin/main` and keep both changes.
- **Red-first tests.** Extend `client/src/pages/goal/entryConsentBand.test.tsx` and add `client/src/pages/goal/referGatesConsent320.test.tsx`: with `--sw-consent-height: 197px` the three signed-out commits carry the band-pinned placement (dock/sticky above the band, or the measured contract the fix uses); with no band the classes resolve to today's layout. Because class assertions alone let this ship, also record a measured browser readback in the builder evidence: at 320x568 first visit `elementFromPoint` at each commit's centre returns the control, not `[data-cookie-consent]`, and `scrollIntoView({block:"nearest"})` keeps it clear.
- **This packet** and its row file.

**Not in scope:** `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, `GoalSignInPage.tsx` and the sign-in forms, `ReferrerConversation.tsx`, `/referrer-home` and `/referrer/impact` (already clear), copy, routes, `returnTo`/`invite` carriers, the login rule (D-030/D-049/D-057/D-494/D-495), `/queue`'s loading gate (REFER-queue-skeleton-block), any server code, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`referGatesConsent320.test.tsx` asserts the band-pinned placement on the signed-out `/verify`, `/referrer-setup` and `/queue` commits while `--sw-consent-height` is set: today those commits carry only band-collapsed spacing (or nothing on `/queue`), so the assertion fails; after the fix it passes and the existing verify/setup/queue suites stay green. The measured browser probe (live or local Vite) reproduces the overlap itself before the fix.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a first-visit phone at 320x568 the primary sign-in commit on `/verify`, `/referrer-setup` and `/queue` is clear of the pinned card on first paint and after focus; 360x640, 390x844, desktop and returning visitors (0px band) are unchanged.
- **Truth (D-153):** copy, `returnTo`/`invite` carriers and link targets unchanged; only spacing/placement classes change.
- **No surprise:** the band space exists only while `--sw-consent-height` is set; once the choice is stored the variable is 0 and the layout matches today.
- **Privacy, login, money:** untouched (same routes, same work-email-only sign-in).

## Acceptance

- Red-first `referGatesConsent320.test.tsx` + extended `entryConsentBand.test.tsx` fail on origin/main `9d07dbcc50` and pass after; `verifyGoal.test.tsx`, `goalReferrerSetup.test.tsx`, `myCompanyInbox.*.test.tsx` stay green.
- `pnpm check`, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`; required CI green on the exact head (D-082).
- Measured browser readback (local Vite probe or live after release): at 320x568 first visit `elementFromPoint` at the centre of each sign-in commit returns the control, not `[data-cookie-consent]`; 360x640, 390x844 and 1280x900 unchanged. Record the box numbers (commit rect, card rect, covered px) in the packet Status.

## Sources

- Decision: [D-4025](../decisions/D-4025.md) (CEO review, D-085, D-515 stand-in — referrer journey: sign-in, review, accept).
- Code on origin/main `9d07dbcc50`: `client/src/pages/goal/verify/GoalVerify.tsx:116,130,139,415-433`; `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:46,48,225-235`; `client/src/pages/MyCompanyInbox.tsx:527-538`; `client/src/pages/goal/useConsentBand.ts:43-47`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:329-339`; `client/src/pages/goal/entryConsentBand.test.tsx`; `docs/plans/REFER-door-setup-verify-consent-band.md`.
- Prior fixes: PR #7785 (`a6ef60afbf`, build `203514a933`), PR #7804, PR #7777.
- Probes: live Chromium 1.62.1 first-visit contexts at 320x568, 360x640, 390x844 on `https://skipwait.me`; local Vite `127.0.0.1:49731` from origin/main `9d07dbcc50`.

## Status

- REFER-gates-consent-320: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey focus), 2 Jan 2027, origin/main `9d07dbcc50499171b4de5ba7a3258a0404a677d5`, decision D-4025, row file `docs/plans/rows/202701030020-REFER-gates-consent-320.json`. Built: not yet.

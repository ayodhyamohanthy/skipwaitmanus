# CONSENT-320-inbox-alerts: at 320x568 the pinned first-visit consent card still hides the sign-in options on `/inbox` and `/alerts`

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zzzjr8isvokjq7yc3m6wdeul58o8q4hd6d2adec9oc1roqexh3v3sboywpjaeoem1tj1vm4v7q8azrvhkjoq09il4d3qflaxd8i5woy827h4ihxwb788m39139j3x2xem1356yr1saslsdx8jo3fowr3trrayx2t96p1ru3db04cabb6diirrs4vr0wojlksablquit5yoqj0vdl21rfqbunq3knb1gp2b07nxs9mjabixft0y5jzldybk.md) · [Row](rows/202701020800-CONSENT-320-inbox-alerts.json)

**Human:** A first-time small-phone visitor (320x568, the repo's own second check width in `DESIGN.md` mobile rule 1) taps **Alerts** or **Inbox** in the bottom tab bar, with no cookie consent choice stored yet. The consent card is pinned to the bottom of the screen, 133 px tall, sitting above the 56 px tab bar (`0,371-320,504`) on both gates. On `/inbox` it covers the bottom 10 px of the page's only black commit "Sign in", hides **all** of "sign in with your work email" and leaves "Use a passkey" between the card and the tab bar (its centre lands on the Alerts tab); on `/alerts` it covers 86% of "Use a passkey" and all of the work-email link, and clips the bottom of "Sign in". A tap on those controls at first paint lands on the cookie card instead.

## Evidence (2 Jan 2027; origin/main `3a685352e5c500bdcc652873aec179bba49d34f1`; live web and API `291263d7ac70de72e727ffea19f67186ce4f543d`; Chromium probe 06:00-07:30 UTC; code, tests, rows and open pull requests read)

- **The rule.** `DESIGN.md:130` (mobile rule 1): "One goal per screen. The screen fits one viewport (check 390x664 and 320x568) with one primary action in thumb reach." `DESIGN.md:133` (mobile rule 4): "Notices are slim. The cookie notice is a one-line bottom bar; it never covers the primary action." D-430 / `XP-cookie-notice` (`docs/plans/XP-first-experience.md:24`).
- **The card.** `client/src/components/CookieConsent.tsx:177` keeps the card fixed edge to edge at the bottom on phones and `:289-290` publishes `--sw-consent-height`; on both gates `body:has([data-goal-bottom-bar])` lifts the card to `0,371-320,504`.
- **Measured on live web** (signed out, fresh Chromium context, 320x568, isMobile, no `skipwait:cookie-consent`, `document.fonts.ready` + 1.5 s; run twice, identical readings; boxes `[left,top,right,bottom]`):
  - **`/inbox`:** primary `Sign in` (`GoalInbox.tsx:153`, `data-g-primary="true"`) `33,337-133,381` (100x44) — **1000 of 4400 px covered (23%)**, centre `(83,359)` returns the button; "sign in with your work email" (`:158`) `16,435-187,479` (171x44) — **7524 of 7524 px covered (100%)**, centre `(102,457)` returns the card; `Use a passkey` (`:161`) `16,491-304,535` (288x44) — **3744 of 12672 px covered (30%)** and centre `(160,513)` returns the tab bar's Alerts link. scrollY 0; after `scrollIntoView({ block: "nearest" })` on the primary, unchanged; `scrollHeight` 808 vs viewport 568; 0 px horizontal overflow.
  - **`/alerts`:** primary `Sign in` (`GoalAlerts.tsx:47`) `53,329-129,373` (76x44) — **152 of 3344 px covered (5%)**, centre `(91,351)` returns the button; work-email link (`:51`) `53,410-224,454` (171x44) — **7524 of 7524 px covered (100%)**, centre `(139,432)` returns the card; `Use a passkey` (`:54`) `53,466-267,510` (214x44) — **8132 of 9416 px covered (86%)**, centre `(160,488)` returns the card. scrollY 0; after `scrollIntoView({ block: "nearest" })` unchanged; `scrollHeight` 775; 0 px horizontal overflow.
  - **Clear:** both gates at 390x664 (0% on all three controls each); `/wall` and `/premium` at 320x568 (0% on first paint).
- **Cause.** `GoalInbox.tsx` and `GoalAlerts.tsx` read `--sw-consent-height` nowhere (0 matches each): `GoalInbox.tsx:83` header `px-4 pt-6`, gate `:149-163` `mx-4 my-5` with `GoalNextStep` `:152`; `GoalAlerts.tsx:39-56` header `:41` `px-4 pt-6`, section `:44` `mx-4 my-5 border … p-4`, `div.mt-4` `:47`, link row `:49-55`. Neither gate pays the band (top spacing collapse, bottom reserve, band scroll margin) the sibling gates do.
- **Sibling and not covered.** `CONSENT-320-seeker-gates` (open PR #8175) registers `/requests`, `/profile`, `/settings` only and lists `/inbox` 23% and `/alerts` 5% in its "Out of scope" line from the primary commit's centre alone; this row covers those two gates and adds the measured hidden sign-in alternatives. No row, packet, decision or open PR names the 320x568 band on `/inbox` or `/alerts`.

## What to build (`owns`)

`client/src/pages/goal/inbox/GoalInbox.tsx`, `client/src/pages/goal/alerts/GoalAlerts.tsx`, `client/src/pages/goal/inboxAlerts.consentBand.test.tsx` (new), this packet and its row file.

- **`/inbox`** — give the signed-out gate the published band on phones: collapse the `PageHeading` and signed-out block top spacing by `var(--sw-consent-height,0px)` at `max-gdesk:`, reserve the band at the block's bottom and give the `Sign in` commit and the work-email/passkey alternatives the band scroll margin, so at 320x568 first paint the primary's bottom sits above `0,371` and every sign-in control clears both the card and the 56 px tab bar; 390x664 and wider unchanged.
- **`/alerts`** — the same band on `AlertsSignedOut`'s header and section and its `Sign in`, work-email link and passkey control so all three clear the card at 320x568 first paint and after `scrollIntoView`.
- **Red-first tests** pin the band expressions in both files; they fail on origin/main (0 band reads in both) and pass after.

**Not in scope:** `/requests`, `/profile`, `/settings` (sibling PR #8175), `/how-it-works` and `/ask` (CONSENT-320-ask-how), `/` and `/explore` (CONSENT-320-band, PR #8134), `/wall`, `/premium`, referrer surfaces; the notice's words, choices, storage, shape and yield; `CookieConsent.tsx`; anything money, login, identity, privacy, legal, route, API, schema, migration, switch, env or dependency.

## Red-first test (fails before the change)

On origin/main `3a685352e5`, `GoalInbox.tsx` and `GoalAlerts.tsx` contain zero `--sw-consent-height` reads, so the band-class assertions fail; after the change they pass. Run with `./node_modules/.bin/vitest run client/src/pages/goal/inboxAlerts.consentBand.test.tsx --maxWorkers=1`.

## Verification after the build

Focused vitest, `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build`, required CI on the exact head; live readback at 320x568 and 390x664 on `/inbox` and `/alerts` with `skipwait:cookie-consent` cleared: primary, work-email link and passkey all clear on first paint and after `scrollIntoView({ block: "nearest" })`, each centre returning the control.

## Status

- CONSENT-320-inbox-alerts: in progress — DeepSeek · afb3 — 2027-01-02 — branch agent/queue/consent-320-inbox-alerts

# MOBILE-sheet-safe-area: bottom sheets clear the home indicator on a notched phone

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything ...
Because mobile is one thing which most of the things break." `docs/MOBILE-PWA-STANDARD.md` item 3
records the pass condition for safe-area insets.

## Measured, 30 Dec 2026 (origin/main `c5454a6cd0`)

- `docs/MOBILE-PWA-STANDARD.md:25-29` (item 3, "Safe-area insets are respected"):

  > Nothing tappable or readable sits under the home indicator or a notch. Sticky and fixed bars pad
  > by `env(safe-area-inset-bottom)` / `-top`, and the page's own padding accounts for it.
  > `viewport-fit=cover` is already set in `client/index.html:5`, so the insets are live and must be
  > honoured. Seen: on a notched phone, the bottom bar's labels and the last row of every list clear
  > the home bar; nothing hides behind it in landscape either.

- Six bottom-anchored sheets have no `safe-area-inset-bottom` anywhere in their file and pad the
  bottom edge by a fixed 20px (`pb-5`/`py-5`):
  - `client/src/components/goal/GoalSheet.tsx:17` — `fixed inset-x-0 bottom-0 ... px-4 pt-2 pb-5`
  - `client/src/components/goal/GoalDrawer.tsx:58,63` — phone branch `fixed inset-x-0 bottom-0 top-2`,
    footer `px-4 pt-4 pb-5` (desktop branch `:51` stays)
  - `client/src/pages/goal/profile/profileParts.tsx:103` — shared `GoalDialog` phone sheet
    `fixed inset-x-0 bottom-0 ... px-4 pt-3 pb-5`
  - `client/src/components/requests/AskInviteSheet.tsx:124,133` — `fixed bottom-0`, scrolling body
    `px-5 py-5`
  - `client/src/components/requests/CoverageInviteSheet.tsx:68,77` — same shape
  - `client/src/components/requests/RequestShareSheet.tsx:168,176` — same shape
- Sibling bottom sheets already pad by the inset: `BothRolesSheet.tsx:171` and
  `OpenToReferralsPrompt.tsx:479` (`pb-[max(20px,env(safe-area-inset-bottom))]`),
  `JobsFiltersSheet.tsx:32` and `JobsResultsDetail.tsx:96` (`pb-[max(1rem,env(safe-area-inset-bottom))]`),
  `CookieConsent.tsx:408`, `InstallPrompt.tsx:45`, the app bottom bar (`client/src/index.css:456`) and
  `GoalNotice.tsx:17`.
- On a notched iPhone the bottom inset is 34px and `viewport-fit=cover` makes it live: 20px of
  padding leaves the bottom 14px of the last control inside the home-indicator zone.

## The change

- `GoalSheet.tsx:17`, `profileParts.tsx:103`, `GoalDrawer.tsx:63` — replace `pb-5` with
  `pb-[max(1.25rem,env(safe-area-inset-bottom))]` (today's 20px when the inset is 0, plus the inset
  when it is not). The desktop drawer footer (`GoalDrawer.tsx:51`) and `gdesk:` classes stay as they
  are.
- `AskInviteSheet.tsx:133`, `CoverageInviteSheet.tsx:77`, `RequestShareSheet.tsx:176` — replace the
  scrolling body's `py-5` with `pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]`.
- Red-first pins in a new `client/src/components/goal/sheetSafeArea.test.tsx`: each of the six
  sheet sources carries a bottom padding class with `env(safe-area-inset-bottom)` and a 1.25rem
  floor; each still anchors at `bottom-0`; the desktop-only drawer/footer class does not gain the
  phone rule. (Before the change: none of the six files mentions `safe-area-inset-bottom`.)

Rules:

- No other layout, colour, token, copy, route, API, server, schema, migration, switch, environment
  key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.
- Keep every existing assertion green (`goalComposites.test.tsx`, `RequestShareSheet.test.tsx`,
  `coverageInviteSheet.test.tsx`, `ReferrerConversation.rules.test.tsx`).

## Acceptance

- On a notched phone (390 width, standalone), the bottom action of each of the six sheets — the
  pass-reason sheet, `GoalDialog`, the phone drawer footer, the invite-link sheet, the company-invite
  sheet and the share sheet — sits above the home indicator with no overlap; at inset 0 the padding
  is the same 20px as today.
- No layout shift or horizontal overflow at 320/390/1280.
- Red-first test fails before and passes after.

## Out of scope

Sheets that already pad by the inset, centred modals (`GoalFeedbackModal`, `GoalSuspendConfirm`,
`GoalCancelDialog`), the desktop drawer/footer, the dark-mode hold, `MOBILE-press-feedback` (D-34000),
`MOBILE-no-select-callout` (D-41000), `MOBILE-sheet-back` (D-23500), and every other
`MOBILE-PWA-STANDARD.md` item.

## Status

- MOBILE-sheet-safe-area: registered by the CEO review (D-42000), 30 Dec 2026 — row
  `docs/plans/rows/42000-MOBILE-sheet-safe-area.json`, `status: todo`, `syncedTo: D-42000`.
- MOBILE-sheet-safe-area: in progress — DeepSeek · 45000 — 2026-12-30 — branch agent/queue/mobile-sheet-safe-area.
- MOBILE-sheet-safe-area: verification re-sync — DeepSeek · 8412 — 2026-12-30 — PR #6944 (merge 7d080aa48d, head 555541c49f, all checks green) verified: the six sheets carry `pb-[max(1.25rem,env(safe-area-inset-bottom))]`, the pins fail 6/6 at pre-change 646dbb4478 and pass 6/6 at head, focused suites 69/69 passed; live readback UNVERIFIED — skipwait.me serves 508e36cb (PR #6918), not a descendant of 7d080aa48d (Deploy API resolve-target fails with no green main journey evidence); row stays todo on carrier agent/queue/mobile-sheet-safe-area-20261230 for the live check only, nothing to rebuild.
- MOBILE-sheet-safe-area: done — 7d080aa48d — verified 30 Dec 2026 (verification re-sync) by DeepSeek · 8d9e — PR #6944 merged (merge 7d080aa48d, head 555541c49f, all required checks green); focused suites 70/70 on merged code (sheetSafeArea 6/6); live skipwait.me serves e0a90093 (`/api/health/ready` commitSha and meta git-commit), a descendant of 7d080aa48d: the live CSS `index-BOvPli5O.css` and all six live JS chunks (GoalSheet-oFgH1AWW, GoalDrawer-Cfzn5fJk, AskInviteSheet-DEo6w6uv, RequestShareSheet-BpQx6xRR, profileParts-BfjSpUvH, CoverageInviteSheet-7notvY70) carry `pb-[max(1.25rem,env(safe-area-inset-bottom))]`; live Playwright probe of the seeker sign-in GoalSheet at 390x844: padding-bottom 20px at safe-area inset 0 (last control clears by 20px, unchanged), 34px under an emulated 34px home-indicator inset (last control clears by 34px), scrollWidth == innerWidth at 320/390/1280 on /sign-in and 390 on /ask, /profile, /requests, /my-requests, /explore.
- MOBILE-sheet-safe-area: done — DeepSeek · 8d9e — 2026-12-30 — live readback VERIFIED on live web and API `e0a90093f8ada5355c17803e0362aeb77ac96426` (descendant of merge 7d080aa48d): served `/assets/index-BOvPli5O.css` carries `.pb-\[max\(1\.25rem\,env\(safe-area-inset-bottom\)\)\]{padding-bottom:max(1.25rem,env(safe-area-inset-bottom))}`; Playwright Chromium 390x844 signed out on /sign-in opened More ways to sign in (GoalSheet): class carries safe-area-inset-bottom and computed padding-bottom 20px; local pins sheetSafeArea.test.tsx 6/6 pass on main; row file set to done.

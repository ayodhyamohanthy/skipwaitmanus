# PUBLIC-frame-brand-target: the brand home link on six page frames is 26 px tall on a phone

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-13000.md) · `agent/queue/public-frame-brand-target` · no dependencies. Implementation needs a separate assignment.

**Human:** Someone on a phone opens a SkipWait frame page — `/developer-console`, a shared request (`/request-share/:token`), a referral invite (`/r/:token`), an appeal (`/appeal/:token`), a public profile (`/p/:handle`), or a fast-track / share-card link (`/fast/:linkCode`, `/refer/:companySlug/:vanityAlias`, `/share-card/:token`) — and the way back home is the 26 px-tall SkipWait lockup. The owner's phone rule says every interactive target is at least 44x44 CSS px.

## Evidence (29 Dec 2026; origin/main `0823811349`; live `https://skipwait.me/developer-console`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target is at least 44x44 CSS px, including chips, icon buttons, the currency toggle and anything inside a list row; the check measures each target's box on the route and reports the count. `.g-hit` (`client/src/index.css:493-494`, `--g-touch: 44px` at `:426`) adds a centred 44x44 `::after` box.
- **Live `/developer-console`: the brand home link is 252.6x26.** `client/src/pages/goal/developers/GoalDeveloperConsole.tsx:285`: `<Link href="/developers" className="inline-flex items-center gap-2"><img src={BRAND_LOCKUP_SRC} alt="skipwait.me" className="h-[26px] w-auto" /><span className="font-g-mono text-g-meta text-g-ink-2">developers</span></Link>`; no `min-h-*`, no `g-hit`, no `max-gdesk:`. Measured live `https://skipwait.me/developer-console` (Playwright signed out, live `84190acd9d`): **252.6x26** at 390x844, 320x568 and 1280x900, overflow 0 at all three. It is the only visible sub-44 target on the page at 390x844 and 320x568 (a scan that skips closed-`<details>` menu items and counts `g-hit`; the four header links measuring 24 px wide are inside the closed phone menu).
- **The same 26 px link on five more frames (code read).**
  - `client/src/pages/RequestShare.tsx:37` — `PageFrame` for `/request-share/:token`: `<a href="/" aria-label="skipwait.me home" className="inline-flex items-center"><img src={BRAND_LOCKUP_SRC} alt="skipwait.me" className="h-[26px] w-auto" /></a>` inside an `h-14` row.
  - `client/src/pages/AskInviteLink.tsx:88` — `PageFrame` for `/r/:token`: the identical anchor.
  - `client/src/pages/Appeal.tsx:51` — `PageFrame` for `/appeal/:token`: the identical anchor.
  - `client/src/pages/goal/public-profile/PublicProfileFrame.tsx:13` — `/p/:handle`: `<a href="/" aria-label="skipwait.me home" className="inline-flex shrink-0 items-center"><GoalBrandMark /></a>` (`GoalBrandMark` renders the same `h-[26px]` lockup, `GoalBrandMark.tsx:38`); no `min-h-*`, no `g-hit`.
  - `client/src/pages/goal/links/LinkFrame.tsx:16-17` — the centred card frame for `/fast/:linkCode`, `/refer/:companySlug/:vanityAlias` and `/share-card/:token` (`App.tsx:215-217`): `<Link href="/" aria-label="SkipWait.me home" className="inline-flex"><GoalBrandMark /></Link>`; no `min-h-*`, no `g-hit`.
- **Two more below-44 controls on the same frames (code read, signed-in or state-dependent).** `GoalDeveloperConsole.tsx:286` renders the signed-in account link `<Link href="/settings" className="min-w-0 truncate text-g-meta text-g-ink-2 hover:text-g-ink">` — `text-g-meta` is 13px/20px (`client/src/index.css:378`) with no `min-h-11`; and `/p/:handle`'s owner view `ViewAsToggle` (`client/src/pages/goal/public-profile/publicProfileParts.tsx:37-44`) renders its two tabs with `min-h-9` (36 px) and no `g-hit`.
- **Sibling frames already meet the rule.** `AdminGoalFrame.tsx:23` and `AdminMoneyGoalFrame.tsx:16` carry `g-hit` on the same brand link (D-7000); `EmployerGoalFrame.tsx:26` carries `max-gdesk:min-h-11` (D-9450); the sign-in and landing header links are 44 px tall (live 390x844: 165.3x44 at `/sign-in`, 146x44 at `/`). `GoalEmails.tsx:47` (also 26 px) is already named in the open row `PUBLIC-reading-targets` (D-9996). The six frames here are hand-rolled `header`s outside `PublicNav`/`GoalStaticFrame`, which D-1121 covered.
- **Not covered** (29 Dec 2026, origin/main `0823811349`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): `PUBLIC-chrome-touch-targets` (D-1121) covered `PublicNav`, `GoalStaticFrame`, the landing footer, breadcrumbs, guide related-reading and the cookie bar; `PUBLIC-reading-targets` (D-9996) covers the policy/guide/support/status pages, `GoalEmails` and `GoalAppStates`, not these frames; `ADMIN-header-links-target` (D-7000) and `EMPLOYER-frame-talent-controls-target` (D-9450) are the admin and employer frames only; `DEVELOPERS-inline-links-target` (D-9600) fixed `GoalDevelopers.tsx`'s two inline links, not `GoalDeveloperConsole.tsx`'s header; `REFER-invite-copy-target` (D-1470) is the `/invite` copy button; no row, packet, decision or open PR names these six header links, `GoalDeveloperConsole.tsx:285-286`, `PublicProfileFrame.tsx:13` or `ViewAsToggle`'s `min-h-9`.

## What to build (`owns`)

`client/src/pages/goal/developers/GoalDeveloperConsole.tsx`, `client/src/pages/goal/developers/developersGoal.test.tsx`, `client/src/pages/RequestShare.tsx`, `client/src/pages/requestShare.test.tsx`, `client/src/pages/AskInviteLink.tsx`, `client/src/pages/AskInviteLink.test.tsx`, `client/src/pages/Appeal.tsx`, `client/src/pages/Appeal.test.tsx`, `client/src/pages/goal/public-profile/PublicProfileFrame.tsx`, `client/src/pages/goal/public-profile/publicProfileParts.tsx`, `client/src/pages/goal/public-profile/publicProfile.goal.test.tsx`, `client/src/pages/goal/links/LinkFrame.tsx`, `client/src/pages/goal/links/goalLinks.test.tsx`, `client/src/pages/shareCard.test.tsx`, this packet and its row file.

- Give the brand home link a 44 px phone hit box on all six frames with `g-hit` (the D-7000 admin-frame pattern; no layout change) — `GoalDeveloperConsole.tsx:285`, `RequestShare.tsx:37`, `AskInviteLink.tsx:88`, `Appeal.tsx:51`, `PublicProfileFrame.tsx:13`, `LinkFrame.tsx:16` — keeping each label, `href`, `aria-label`, the lockup image and the desktop box unchanged.
- `GoalDeveloperConsole.tsx:286`: give the signed-in account link a 44 px phone hit box (`g-hit` or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`) so it is at least 44 px tall on a phone; keep its `min-w-0 truncate` behaviour and text.
- `publicProfileParts.tsx:40`: raise the `ViewAsToggle` tabs from `min-h-9` to `max-gdesk:min-h-11` (44 px on phones, 36 px desktop kept).
- Red-first pins: the six rendered frames (existing `developersGoal.test.tsx`, `requestShare.test.tsx`, `AskInviteLink.test.tsx`, `Appeal.test.tsx`, `publicProfile.goal.test.tsx`, `goalLinks.test.tsx`/`shareCard.test.tsx`) assert the brand home link carries `g-hit` (fails before); `developersGoal.test.tsx` asserts the signed-in account link carries the phone hit class; `publicProfile.goal.test.tsx` asserts the `ViewAsToggle` tabs carry `max-gdesk:min-h-11`; each fails before and passes after, and the existing tests in those files stay green.
- **Not in scope:** no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no new interactive wrapper; no desktop layout change (a `g-hit` `::after` box changes no layout).

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy or href changes; only the phone hit boxes grow.
- **Any entry path and device:** `/developer-console`, `/request-share/:token`, `/r/:token`, `/appeal/:token`, `/p/:handle`, `/fast/:linkCode`, `/refer/:companySlug/:vanityAlias`, `/share-card/:token` at 390x844, 320x568 and 1280x900; the links keep their names, hrefs and desktop boxes.
- **Accessibility and phone rules:** names and roles unchanged; `g-hit` only adds a `::after` hit box; no horizontal overflow.
- **Privacy:** no new read, link parameter or personal data.

## Acceptance

- Red-first pins fail before and pass after; the listed suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the named test files, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback at 390x844, 320x568 and 1280x900 on `/developer-console` and the frame routes: the brand home link's effective box is at least 44x44 on phones; overflow 0; desktop boxes unchanged apart from `::after` hit areas.
- No change to copy, routes, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on origin/main `0823811349`: `client/src/pages/goal/developers/GoalDeveloperConsole.tsx:285-286`; `client/src/pages/RequestShare.tsx:32-40`; `client/src/pages/AskInviteLink.tsx:83-91`; `client/src/pages/Appeal.tsx:46-54`; `client/src/pages/goal/public-profile/PublicProfileFrame.tsx:8-18`; `client/src/pages/goal/links/LinkFrame.tsx:12-21`; `client/src/pages/goal/links/GoalPrivateLinkLanding.tsx`, `GoalShareCard.tsx`; `client/src/components/goal/GoalBrandMark.tsx:38`; `client/src/pages/goal/public-profile/publicProfileParts.tsx:37-44`; `client/src/index.css:378,426,493-494`; `client/src/App.tsx:215-217,246,294`.
- Live https://skipwait.me/developer-console at 390x844, 320x568 and 1280x900 (Playwright signed out, live `84190acd9d`, 29 Dec 2026): brand link 252.6x26, overflow 0.
- Related rows and decisions: D-7000, D-9450, D-1121, D-9996, D-9600, D-1470, D-1350, D-1368, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- PUBLIC-frame-brand-target: todo — registered by CEO review (D-085, D-515 stand-in), 29 Dec 2026, main `0823811349`; phone hit boxes of the six frames' brand home link, the `/developer-console` account link and the `/p/:handle` view toggle only.
- PUBLIC-frame-brand-target: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-29 — branch agent/queue/public-frame-brand-target.
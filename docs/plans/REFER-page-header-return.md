# REFER-page-header-return: the header Sign in on the remaining referrer pages loses the page

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1375.md) · `agent/queue/refer-page-header-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens a referrer page from a bookmark, a shared link or an expired session — `/referrer-home`, `/referrer/impact`, `/referrer/find-candidates`, `/verified-history`, `/drives/new`, `/post-opportunity` or `/queue` — and taps the header **Sign in**. After the work-email sign-in they land on `/referrer-setup` instead of the page they opened, while the same page's own "Sign in with work email" button keeps the page.

## Evidence (28 Dec 2026; main `a761ffdd6`; code read; existing pins)

- **AppShell header Sign in.** `AppShell` computes `referrerDoorHref = referDoorHref(referrerDoorReturnTo(`${path}${window.location.search}`))` (`client/src/components/AppShell.tsx:60`) and renders it as the signed-out header Sign in (`:84`) and Give a referral (`:114`). `referrerDoorReturnTo` (`client/src/lib/referrerSignIn.ts:130-141`) keeps a valid `request` on `/referrer` or `/queue` and a coverage `company` + `invite` on `/referrer`; every other path returns `/referrer-setup`, because `referrerPage` (`:58-66`) accepts only `/referrer` and `/queue`. So a signed-out header tap on `/referrer-home`, `/referrer/impact`, `/referrer/find-candidates`, `/verified-history`, `/drives/new` or `/post-opportunity` opens `/refer?returnTo=%2Freferrer-setup`.
- **GoalAppShell header Sign in on `/queue`.** `GoalAppShell` computes its door href with `referrerPageReturnTo` (`client/src/components/goal/GoalAppShell.tsx:34`), which keeps only `/referrer?request=<n>` or `/queue?request=<n>` (`referrerSignIn.ts:113-118`); bare `/queue` returns `/referrer-setup`. `/queue` renders in `GoalAppShell` (`client/src/pages/MyCompanyInbox.tsx:346-356`).
- **Each page's own CTA keeps the page.**

| route | App.tsx | own signed-out CTA |
|---|---|---|
| `/referrer-home` | `client/src/App.tsx:242` | `referDoorHref("/referrer-home")`, passkey `returnTo="/referrer-home"` (`GoalReferrerHome.tsx:276`) |
| `/referrer/impact` | `client/src/App.tsx:350-351` | `referDoorHref("/referrer/impact")`, passkey `returnTo="/referrer/impact"` (`GoalReferrerImpact.tsx:95`) |
| `/referrer/find-candidates` | `client/src/App.tsx:243-244` | `referDoorHref("/referrer/find-candidates")` (`FindCandidates.tsx:315`) |
| `/verified-history` | `client/src/App.tsx:308-309` | `referDoorHref("/verified-history")` (`GoalVerifiedHistory.tsx:125`) |
| `/drives/new` | `client/src/App.tsx:339-340` | `referDoorHref("/drives/new")` (`GoalCreateDrive.tsx:227`) |
| `/post-opportunity` | `client/src/App.tsx:407` | `referDoorHref("/post-opportunity")` (`GoalPostOpportunity.tsx:100,191`) |
| `/queue` | `client/src/App.tsx:343` | `referDoorHref(gateReturnTo)` with `gateReturnTo = "/queue"` / `` `/queue?request=<n>` `` (`MyCompanyInbox.tsx:125,364`), passkey `returnTo={gateReturnTo}` (`:366`) |

- **The tests currently pin the loss.** `client/src/components/appShell.test.tsx:132-141` expects all nine routes' header Sign in to be `/refer?returnTo=%2Freferrer-setup`; `client/src/components/goal/goalAppShell.signOut.test.tsx:85-92` expects the same on `/queue`; `client/src/lib/referrerSignIn.test.ts:135-140,183` pins `/queue` → `/referrer-setup` in both helpers. A fix updates those pins red-first and keeps `/referrer` with no request, `/referrer?view=setup`, `/verify` with no invite, invalid `request` values and off-origin values at `/referrer-setup`.
- **Not covered.** D-1281 (`REFER-request-verify-return`) covers `/referrer?request=<n>`; D-1340 (`REFER-coverage-invite-header-return`) the `/referrer?company=&invite=` link and the Give a referral leg; D-1356 (`REFER-queue-request-return`) `/queue?request=<n>`; D-1362 (`REFER-verify-invite-header-return`, merged `a761ffdd6`) `/verify` with `invite`/`company`/request; D-1322 (`SHELL-appshell-signin-return`) only non-referrer AppShell routes; D-1349 (`SHELL-signin-cta-return`) the page CTAs on `/radar` and `/referral-proof`. Board (`docs/plans/rows/`, 1,629 row files on main `a761ffdd6`) and open pull requests checked 28 Dec 2026 name none of these pages' header return.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`** — extend both `referrerDoorReturnTo` (:130-141, `AppShell` header Sign in and Give a referral) and `referrerPageReturnTo` (:113-118, `GoalAppShell` header Sign in) so a safe same-origin path equal to `/referrer-home`, `/referrer/impact`, `/referrer/find-candidates`, `/verified-history`, `/drives/new`, `/post-opportunity` or bare `/queue` (no `request` parameter) returns that path with query and hash dropped; keep the existing `/referrer?request=<n>`, `/queue?request=<n>`, `/referrer?company=<domain>&invite=<code>` and `/verify` branches (`verifyReturnTo`, :92-101, called at `:131-132`, D-1362 landed `a761ffdd6`) unchanged, and keep `/referrer` with no valid request/invite, `/referrer?view=setup`, `/referrer-setup`, invalid `request` values and off-origin/unsafe values at `/referrer-setup`. D-1362 has landed in the same file (`a761ffdd6`): keep its `/verify` branch unchanged and merge current main if it moves.
- **`client/src/lib/referrerSignIn.test.ts`** — red-first pins: both helpers return each of the seven paths unchanged (query stripped, e.g. `/referrer/impact?tab=1` → `/referrer/impact`), `/queue` never falls back, `/referrer`, `/referrer?view=setup`, `/verify`, `/queue?request=0` and off-origin values still return `/referrer-setup`; update the `/queue` pins at `:135-140,183`.
- **`client/src/components/appShell.test.tsx`** — update the `:132-141` loop: the six AppShell pages expect `/refer?returnTo=%2F<encoded page>`, `/referrer`, `/referrer-setup` and `/verify` keep `/refer?returnTo=%2Freferrer-setup`, and Give a referral on the referrer pages carries the same door target.
- **`client/src/components/goal/goalAppShell.signOut.test.tsx`** — the `/queue` signed-out header Sign in expects `/refer?returnTo=%2Fqueue` (update `:85-92`); keep `goalAppShell.identity.test.tsx`'s `/referrer` and `/referrer?request=<n>` pins green.
- **`client/src/components/goal/goalAppShell.giveReferral.test.tsx`** (added by D-1378 after this row was registered) — update its `/queue` and `/post-opportunity` give-link pins from `/refer?returnTo=%2Freferrer-setup` to `/refer?returnTo=%2Fqueue` and `/refer?returnTo=%2Fpost-opportunity`, matching the kept-page rule; `/conversation/:id` keeps `/refer?returnTo=%2Freferrer-setup` and a non-referrer surface keeps `/refer`.
- **`docs/plans/REFER-page-header-return.md`** and its row file **`docs/plans/rows/1635-REFER-page-header-return.json`** — row state only.

Not in scope: any login rule, API, server, route, copy, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking-order change; the page body CTAs, `GoalVerify.tsx` and the `/verify?invite=` branch of D-1362.

## 10/10 precheck (D-437)

- **Any referrer, any device:** a signed-out visitor on any of the seven pages who taps the header Sign in lands on the page they opened after the work-email sign-in, on phone and desktop; the page's own button already does.
- **Truth (D-153):** no copy change; the sign-in destination matches the page.
- **Privacy and safety:** only safe same-origin paths from a fixed allow-list are kept; query parameters and hashes are dropped; off-origin, `//host`, malformed and invalid-request values stay `/referrer-setup`.
- **Empty, error, offline:** no new state, request or message; an invalid or unknown route behaves as today.

## Acceptance

- Red-first tests in `client/src/lib/referrerSignIn.test.ts`, `client/src/components/appShell.test.tsx` and `client/src/components/goal/goalAppShell.signOut.test.tsx` fail before the change and pass after; `client/src/pages/loginRule.test.tsx` and `goalAppShell.identity.test.tsx` stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build`, the focused `pnpm vitest run` set and required CI on the exact head pass (D-082).
- No login rule, API, server, route, copy, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `a761ffdd6`: `client/src/lib/referrerSignIn.ts:58-66,92-101,113-118,130-141`; `client/src/components/AppShell.tsx:60,84,114`; `client/src/components/goal/GoalAppShell.tsx:34,76`; `client/src/App.tsx:242,243-244,308-309,339-340,343,350-351,407`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:276`; `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:95`; `client/src/pages/goal/referrer/FindCandidates.tsx:315`; `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:125`; `client/src/pages/goal/drives/GoalCreateDrive.tsx:227`; `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:100,191`; `client/src/pages/MyCompanyInbox.tsx:125,346-356,364,366`.
- Tests: `client/src/lib/referrerSignIn.test.ts:135-140,183`; `client/src/components/appShell.test.tsx:132-141`; `client/src/components/goal/goalAppShell.signOut.test.tsx:85-92`; `client/src/components/goal/goalAppShell.identity.test.tsx:116-134`.
- D-1281, D-1340, D-1356, D-1362, D-1322, D-1349, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-page-header-return: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey focus: sign-in, review, accept), 28 Dec 2026, main `a761ffdd6`.
- REFER-page-header-return: in progress — DeepSeek V4.1 Flash 1214 · a20c — 2026-12-28 — branch agent/queue/refer-page-header-return
- REFER-page-header-return: done — 0a760588a — DeepSeek V4.1 Flash 1214 · a20c — 2026-12-28 — `referrerPageReturnTo` and `referrerDoorReturnTo` keep the seven standalone referrer paths (query and hash dropped) behind the existing request, coverage-invite and `/verify` branches; red-first 162/162 across referrerSignIn, appShell, goalAppShell.signOut, goalAppShell.identity and loginRule; `pnpm check`/`build`, token audit, migration lint and deploy triggers pass on the merged head `1b2b6eb0f`; live readback pending release.

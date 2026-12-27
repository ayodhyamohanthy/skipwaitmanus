# REFER-wall-link-header-return: the header Sign in on /referrer/wall-link loses the page to /referrer-setup

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1389.md) · `agent/queue/refer-wall-link-header-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer shares their "public referrals link" page or opens `/referrer/wall-link` on a new device while signed out. The page says "Your public referrals link" and its own **Sign in with your work email** keeps the page (`/refer?returnTo=%2Freferrer%2Fwall-link`). The shell's header **Sign in** also opens the work-email door, but with `returnTo=%2Freferrer-setup`, so after the door and the work-email code the person lands on `/referrer-setup` instead of the page they opened. It is the same miss `REFER-page-header-return` (D-1375) fixes for seven other referrer pages — `/referrer/wall-link` is the one it does not name.

## Evidence (28 Dec 2026; origin/main `6c7e4dba1`; cited client files identical to `1e73d00e5` where the probe ran except `GoalAppShell.tsx`'s D-1378 four-line `giveReferralHref` pass at `:85`; local dev server, no-user fixture, signed out, 390x844 and 1280x900, probe re-run on `6c7e4dba1`)

- **The page is a work-email-only referrer surface in GoalAppShell.** `client/src/pages/goal/wall-link/GoalWallLink.tsx:141` renders `<GoalAppShell active="queue" pageTitle="Public link">`; `client/src/components/goal/GoalAppShell.tsx:30` defaults `referrerSurface = active === "queue"` and `:39` `onReferrerSurface` is true. Its own comment (`GoalWallLink.tsx:1-4`) calls it "Work-email-only surface: signed-out visitors are sent to the work-email sign-in (D-030)". The route is `client/src/App.tsx:252` (`WallLink`, `:72`); `/referrer-home`'s **Public referrals link** link (`GoalReferrerHome.tsx:394`) points here.
- **Measured on `/referrer/wall-link`, signed out (same at 390x844 and 1280x900):**
  - header **Sign in** → `/refer?returnTo=%2Freferrer-setup` (loses `/referrer/wall-link`);
  - desktop rail **Refer** / phone-bar **Give a referral · Work email only** → `/refer?returnTo=%2Freferrer-setup` on `6c7e4dba1` (bare `/refer` before D-1378's build `056329fb2`);
  - the page's own **Sign in with your work email** (`GoalWallLink.tsx:87`, `referDoorHref("/referrer/wall-link")`) → `/refer?returnTo=%2Freferrer%2Fwall-link` (keeps the page).
- **Why.** `GoalAppShell.tsx:34` computes `referrerDoorHref = referDoorHref(referrerPageReturnTo(`${path}${window.location.search}`))` and `:76` renders it as the signed-out header **Sign in**; `client/src/lib/referrerSignIn.ts:58-65` `referrerPage(currentPath)` accepts only paths `/referrer` and `/queue`, so `referrerPageReturnTo` (`:113-118`) returns `/referrer-setup` for `/referrer/wall-link`, and `referrerDoorReturnTo` (`:130-141`, used by AppShell's give link) returns `/referrer-setup` too. `isReferrerSurfacePath("/referrer/wall-link")` is true (`referrer/` prefix at `:149-151`), so the shell opens the door rather than `/sign-in` but drops the page. After D-1378 (merged `6dce03456`) GoalAppShell passes `giveReferralHref={onReferrerSurface ? referrerDoorHref : undefined}`, so the give link becomes `/refer?returnTo=%2Freferrer-setup` — still not `/referrer/wall-link`.
- **What it costs.** A colleague who opens `/referrer/wall-link` signed out and taps the header **Sign in** lands on `/referrer-setup` after the work-email door and sign-in instead of the "Your public referrals link" screen they opened; the page's own body link keeps it, so the two controls on the same board disagree.
- **Not covered (28 Dec 2026, origin/main `6c7e4dba1`).** `REFER-page-header-return` (D-1375, merged `ab414b366`) lists `/referrer-home`, `/referrer/impact`, `/referrer/find-candidates`, `/verified-history`, `/drives/new`, `/post-opportunity` and bare `/queue` by name and does not name `/referrer/wall-link`; `REFER-coverage-invite-header-return` (D-1340), `REFER-queue-request-return` (D-1356), `REFER-verify-invite-header-return` (D-1362, merged `a761ffdd6`) and `REFER-request-verify-return` (D-1281) name other pages; `REFER-goalappshell-give-referral-return` (D-1378, merged `6dce03456`) passes the door target in GoalAppShell but does not extend the helper; `REFER-wall-link-gate` (D-1347) is the page's own access gate, not the shell header. Board (`docs/plans/rows/`, 1,667 row files on `6c7e4dba1`) and open pull requests checked 28 Dec 2026 name none of this.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`** — extend `referrerPageReturnTo` (`:113-118`) and `referrerDoorReturnTo` (`:130-141`) so a safe same-origin `/referrer/wall-link` (query and hash dropped) returns `/referrer/wall-link`, the same way D-1375's seven paths do; keep every existing branch (`/referrer?request=<n>`, `/queue?request=<n>`, coverage `company`+`invite`, `/verify?...`) and every fallback (`/referrer-setup` for unsafe/unknown paths) unchanged.
- **Red-first tests:**
  - `client/src/lib/referrerSignIn.test.ts` — `referrerPageReturnTo("/referrer/wall-link")` and `referrerDoorReturnTo("/referrer/wall-link")` → `/referrer/wall-link` (fail before at `/referrer-setup`); `/referrer/wall-link?x=1#y` → `/referrer/wall-link`; existing pins stay green.
  - `client/src/components/goal/goalAppShell.signOut.test.tsx` — signed out with `state.path = "/referrer/wall-link"` and `window.history.replaceState(null, "", "/referrer/wall-link")`, rendering `<GoalAppShell active="queue" pageTitle="Public link">` (as `GoalWallLink` does): the header **Sign in** link is `/refer?returnTo=%2Freferrer%2Fwall-link` (fails before at `/refer?returnTo=%2Freferrer-setup`); the existing `/queue` and non-referrer pins stay green.
- **`docs/plans/REFER-wall-link-header-return.md`** and **`docs/plans/rows/1637-REFER-wall-link-header-return.json`** — row state only.

**Not in scope:** `GoalWallLink.tsx`, `GoalAppShell.tsx`, `AppShell.tsx`, the door, copy, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. Shared-file note: `client/src/lib/referrerSignIn.ts`, `client/src/lib/referrerSignIn.test.ts` and `client/src/components/goal/goalAppShell.signOut.test.tsx` are also edited by open row `REFER-page-header-return` (D-1375, merged `ab414b366`); whoever lands second merges current main and keeps both.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the header **Sign in** and the page's own link reach the door with the same return target.
- **Any referrer, desktop and phone:** at 1280 and 390 signed out on `/referrer/wall-link`, header **Sign in** (and the give link once D-1378's pass lands) carries `/refer?returnTo=%2Freferrer%2Fwall-link`; `/referrer/wall-link` signed in verified, `/queue` and all non-referrer routes are unchanged.
- **Keyboard and screen reader:** names, roles, order and labels are unchanged; no new focus stop.
- **Failures stay honest:** no new request, route or state; unsafe or unknown paths still fall back to `/referrer-setup`.
- **Privacy:** the return target is the page's own safe same-origin path; query and hash are dropped.

## Acceptance

- Red-first: the new cases in `client/src/lib/referrerSignIn.test.ts` and `client/src/components/goal/goalAppShell.signOut.test.tsx` fail before the change and pass after; existing pins in both files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/lib/referrerSignIn.test.ts client/src/components/goal/goalAppShell.signOut.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured readback after the change on the same signed-out probe at 390x844 and 1280x900: `/referrer/wall-link` header **Sign in** is `/refer?returnTo=%2Freferrer%2Fwall-link`; `/queue`, `/referrer` and `/verify` pins unchanged.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `6c7e4dba1`: `client/src/App.tsx:72,252`; `client/src/pages/goal/wall-link/GoalWallLink.tsx:1-4,87,141`; `client/src/components/goal/GoalAppShell.tsx:30,34,39,76,85`; `client/src/components/AppShell.tsx:60,130`; `client/src/lib/referrerSignIn.ts:58-65,113-118,130-141,144-151`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:394`.
- Local probe: Vite dev server from the fresh clone (cited client files unchanged from `1e73d00e5` except GoalAppShell's D-1378 pass; re-run on `6c7e4dba1`), Playwright at 390x844 and 1280x900, signed out (no-user fixture), `/referrer/wall-link`.
- Tests: `client/src/lib/referrerSignIn.test.ts:9-43,110-145`; `client/src/components/goal/goalAppShell.signOut.test.tsx:75-95`; `client/src/pages/goal/wall-link/GoalWallLink.test.tsx:45-55`.
- D-1281, D-1340, D-1356, D-1362, D-1375, D-1378, D-1347, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-wall-link-header-return: done — f204ee830 — ZCode DeepSeek V4.1 Flash · 40e8 — 2026-12-28 — branch agent/queue/refer-wall-link-header-return: extended `client/src/lib/referrerSignIn.ts` with `wallLinkPage` so `referrerPageReturnTo` and `referrerDoorReturnTo` keep a safe same-origin `/referrer/wall-link` (query and hash dropped) through the header Sign in door, every existing branch and fallback unchanged; red-first tests in `client/src/lib/referrerSignIn.test.ts` (D-1389 block) and `client/src/components/goal/goalAppShell.signOut.test.tsx` (active=queue, history `/referrer/wall-link`) failed at `/referrer-setup` before the fix and pass 86/86 after; local signed-out probe at 390x844 and 1280x900 shows the header Sign in `/refer?returnTo=%2Freferrer%2Fwall-link` (matches its own CTA) while `/queue`, `/referrer`, `/verify` stay `/refer?returnTo=%2Freferrer-setup`; `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0; full `vitest run` 34,165 passed / 11 failed unrelated (8 pass isolated 387/387; 3 macOS script-process tests fail identically on clean `origin/main`); shared files with open REFER-page-header-return (PR #6205) and REFER-invite-mode-shell-entry (merge-tree probes 3 and 1 conflicts, whoever lands second merges main and keeps both); PR opened; landing waits for the live release's open incidents #6195/#6189 (D-212/D-520 (5)).
- REFER-wall-link-header-return: in progress — ZCode DeepSeek V4.1 Flash · 40e8 — 2026-12-28 — branch agent/queue/refer-wall-link-header-return

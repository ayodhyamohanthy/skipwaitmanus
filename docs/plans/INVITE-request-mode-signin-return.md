# INVITE-request-mode-signin-return: on /invite?mode=invite the toggle to "Request a company" is lost at sign-in and leaves a referrer back link

| Field | Value |
|---|---|
| Task / tier | `INVITE-request-mode-signin-return` / Tier 2 |
| Lane / branch | `invite-request-mode-signin-return` / `agent/queue/invite-request-mode-signin-return` |
| Depends on | none |
| Tracked issue | none open (D-1802; read on main `eb96c6f10`, 28 Dec 2026) |
| Checked | main `eb96c6f10`, D-1802, D-180, D-153, D-437 |

**Human:** A signed-out seeker opens a shared invite link (`/invite?mode=invite`) and switches the page toggle to **Request a company** ("Tell us where you want to work."). The top-left back link still says "Back to referrer home" and the URL still says `mode=invite`. They tap **Sign in**; after signing in they land on `/invite?mode=invite` — the referrer "Invite someone inside." panel — instead of the request panel they had chosen.

## Why

- `GoalInvite` reads its mode from the URL once: `fromReferrer = new URLSearchParams(useSearch()).get("mode") === "invite"` (`client/src/pages/goal/invite/GoalInvite.tsx:152`) and `useState<Mode>(fromReferrer ? "invite" : "request")` (`:153`). `choose(next)` only sets local state (`:155`), so the URL keeps `mode=invite` after the toggle.
- The back link follows `fromReferrer` from the URL (`:160`): on `/invite?mode=invite` toggled to "Request a company" it still reads "Back to referrer home" and links `/referrer-home`.
- The signed-out request panel renders `<SignInButton>Sign in</SignInButton>` (`:41`). `SignInButton` calls `openSignIn()` (`client/src/_core/auth.tsx:245-261`) and `openSignIn` with no option sets `window.location.href = signInPagePath(options?.returnTo ?? window.location.href, window.location.origin)` (`:99-104`) — from `/invite?mode=invite` that is `/sign-in?returnTo=%2Finvite%3Fmode%3Dinvite` (`shared/authReturnTo.ts:47-50`). After sign-in the seeker returns to `/invite?mode=invite`, where `fromReferrer` is true and `mode` starts `"invite"`: the request panel they chose is gone.
- Invite mode is already right: from `/invite` toggled to "Invite someone inside", the signed-out **Sign in with work email** is `referDoorHref("/invite?mode=invite")` (`:42`, D-1017). Direct `/invite` stays request mode and direct `/invite?mode=invite` stays invite mode.
- `client/src/pages/goal/invite/goalInvite.test.tsx:17-21` mocks wouter with a fixed `useLocation: () => ["/invite", vi.fn()]` and `useSearch: () => search.value`; no test covers a toggle away from the URL's mode, the back link after a toggle, or the request-mode sign-in return.

**Not covered** (checked 28 Dec 2026, main `eb96c6f10`; `docs/plans/rows/` and every open pull request): no row, packet, decision or open pull request names the stale mode after a toggle or the request-mode sign-in return. `REFER-invite-mode-shell-entry` (D-1391) is the shell around `/invite?mode=invite` and left `GoalInvite.tsx` out of scope; `INVITE-listed-company-send-noop` (D-1506) is the listed-company Send tap; `REFER-door-remaining-entries` (D-1017) moved only the invite-mode body link through the door.

## What to build (`owns`)

`client/src/pages/goal/invite/GoalInvite.tsx`, `client/src/pages/goal/invite/goalInvite.test.tsx`, this packet and its row file.

- **`client/src/pages/goal/invite/GoalInvite.tsx`** — make the chosen mode survive the URL/toggle, picking whichever is cleaner:
  - **(a) URL carries the mode:** on `choose(next)`, navigate to `/invite?mode=invite` for invite mode and `/invite` for request mode (wouter `useLocation`'s setter, or the router's equivalent); `fromReferrer` stays the URL's `mode=invite`. Then the back link (`:160`), a reload and the sign-in return all follow the chosen mode.
  - **(b) mode-aware client state:** keep `mode` in state, make the back link follow `mode` (`mode === "invite"` → `/referrer-home` / "Back to referrer home", else `/explore` / "Back to explore"), and make the request-mode signed-out **Sign in** return to `/invite` rather than the current URL (e.g. `openSignIn({ returnTo: "/invite" })` from `useAuth()` or an equivalent `signInPagePath("/invite", origin)` link/button with an accessible name "Sign in").
  - Whichever route is taken, all four outcomes hold: direct `/invite` → request mode; direct `/invite?mode=invite` → invite mode; `/invite?mode=invite` → toggle "Request a company" → back link "Back to explore" `/explore` and signed-out Sign in returns to the request panel (`/invite`, never `mode=invite`); `/invite` → toggle "Invite someone inside" → back link "Back to referrer home" `/referrer-home` and the work-email door link stays `/refer?returnTo=%2Finvite%3Fmode%3Dinvite` (D-1017). No copy, panel content, question or route is added or removed.
- **Red-first tests in `client/src/pages/goal/invite/goalInvite.test.tsx`** (update the wouter mock if the route needs the navigate setter to update `search.value`):
  - `search.value = "mode=invite"`, toggle "Request a company": the request panel heading renders, the back link reads "Back to explore" with `href="/explore"` (fails before: "Back to referrer home" `/referrer-home`), and the signed-out request panel's Sign in carries the request target (`/invite` / a returnTo of `/invite`, fails before: current `/invite?mode=invite`);
  - `search.value = ""`, toggle "Invite someone inside": back link "Back to referrer home" `/referrer-home` and the "Sign in with work email" door link `/refer?returnTo=%2Finvite%3Fmode%3Dinvite`;
  - direct `/invite` (request) and `/invite?mode=invite` (invite) keep today's panels; existing cases stay green.

**Not in scope:** no change to `_core/auth.tsx`, `shared/authReturnTo.ts`, the door, the shell, `GoalSignInPage`, the invite-mode copy, the request form fields/API, or any server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Truth (D-153):** the back link and sign-in return name the mode the seeker actually chose; no sentence or label promises anything new.
- **Any seeker, desktop and phone:** the toggle, back link and both signed-out panels behave the same at 390, 320 and 1280; layout, labels and order are unchanged.
- **Keyboard and screen reader:** the two toggle buttons keep `aria-pressed`; the back link's text and link role follow the chosen mode; the Sign in control keeps its accessible name.
- **Empty, error, offline:** no new request or state; the directory-error, copy-error, invite-error and signed-in panels are untouched.
- **Privacy:** no data change.

## Acceptance

- Red-first `client/src/pages/goal/invite/goalInvite.test.tsx` fails before (back link and sign-in return still use the URL's mode) and passes after; existing cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/invite/goalInvite.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured readback after the change at 390x844 and 1280x900 signed out on `/invite?mode=invite` toggled to "Request a company": back link "Back to explore" `/explore`, Sign in return target `/invite`, and the invite-mode door link unchanged; or state plainly it is unverified live.
- No server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `eb96c6f10`: `client/src/pages/goal/invite/GoalInvite.tsx:32-47,41,42,152-155,160,177`; `client/src/_core/auth.tsx:99-104,245-261`; `shared/authReturnTo.ts:47-50`; `client/src/pages/goal/invite/goalInvite.test.tsx:17-21,56-66`.
- Decisions and packets: D-1802, D-1391, D-1506, D-1017, D-180, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- INVITE-request-mode-signin-return: done — 4f4836ed10 — ZCode DeepSeek V4.1 Flash · d64d — 2026-12-28 — branch agent/queue/invite-request-mode-signin-return: `GoalInvite` derives the mode from the URL (`fromReferrer`) and `choose(next)` navigates `/invite?mode=invite` (invite) or `/invite` (request) with replace, so the back link, a reload and the request-mode Sign in return follow the chosen mode; red-first `goalInvite.test.tsx` 2 new toggle cases failed before and 17/17 pass after, `appShellOneMain.test.tsx` 23/23; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; live readback after release unverified.
- INVITE-request-mode-signin-return: takeover DeepSeek · 6d84 — 2026-12-28 — merged origin/main `13c4ec8d5` into the branch; focused `vitest run client/src/pages/goal/invite/goalInvite.test.tsx` 17/17, `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass on the merged head; live readback after release unverified.

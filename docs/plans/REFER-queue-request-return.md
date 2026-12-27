# REFER-queue-request-return: a signed-out referrer opening a queue link for one request loses the request

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1356.md) · `agent/queue/refer-queue-request-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer who opens `/queue?request=<id>` while signed out (a link from a referrer-home row opened in a new tab or another device, a resolved share link, a bookmark, or after the session expired) is shown the queue's signed-out gate. Its only controls are **Use company email** (`/refer?returnTo=%2Fqueue`), **Use a passkey** (`returnTo="/queue"`) and the shell header **Sign in** (`/refer?returnTo=%2Freferrer-setup`): all three drop `?request=<id>`, so after sign-in they land on `/queue` with no request selected or on `/referrer-setup`, losing the request the link named. The sibling route `/referrer?request=<id>` keeps the request through the same door and sign-in (D-1281).

## Evidence (27 Dec 2026, main `01fcf152a`; live web/API `d0864f95fe3a79e9b2b1f7f32f2d60e2d9daae24`)

- **Live, 390x844, signed out, `/queue?request=7`:** header **Sign in** renders `/refer?returnTo=%2Freferrer-setup` (twice); **Use company email** renders `/refer?returnTo=%2Fqueue`; **Use a passkey** renders a button (`ReferrerPasskeySignInLink returnTo="/queue"`). On `/referrer?request=7`, header **Sign in** renders `/refer?returnTo=%2Freferrer%3Frequest%3D7` and the page's CTAs keep the request.
- **`/queue?request=<id>` is a real entry URL** (`client/src/pages/MyCompanyInbox.tsx:119` reads `request` and `:221-228` selects that request once verified; `/referrer-home` rows link `/queue?request=${item.id}` at `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:144`; a resolved share link answers `nextHref: /queue?request=${stored.requestId}` at `server/requestShareStore.ts:422`).
- **The gate drops it** (`client/src/pages/MyCompanyInbox.tsx:358-360`: `referDoorHref("/queue")` and `returnTo="/queue"`).
- **The shell header drops it too** because `referrerPageReturnTo` (`client/src/lib/referrerSignIn.ts:59-66`) keeps only `/referrer?request=<n>`; `client/src/components/AppShell.tsx:59`, `client/src/components/goal/GoalAppShell.tsx:34` and `client/src/pages/goal/verify/GoalVerify.tsx:133` all pass their path and query through it.
- **Nothing covers it**: `REFER-request-verify-return` (D-1281) covers `/referrer?request=<id>`; `REFER-coverage-invite-header-return` (D-1340) covers `/referrer?company=&invite=`; `REFER-invite-share-stepup-dead-end` (D-1333) covers the share/invite step-up islands; `REFER-appshell-signin-nesting` changes only the nested anchor/button and keeps hrefs.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`**: extend `referrerPageReturnTo` so a `/queue?request=<n>` with a positive safe-integer `request` (base-10 digits, the `referDoorRequestId` rule; only the request parameter kept) returns `/queue?request=<n>`; `/queue` without a valid request and every other path keep returning `/referrer-setup`.
- **`client/src/pages/MyCompanyInbox.tsx`**: in the signed-out gate, pass `/queue?request=<n>` when the page's own `request` query is a valid positive safe integer, else `/queue`, to both `referDoorHref(...)` and `ReferrerPasskeySignInLink`; keep the passkey/work-email order and the single interactive element per row unchanged.
- **`client/src/lib/referrerSignIn.test.ts`**: red-first pins for `/queue?request=901` → `/queue?request=901`, `/queue?request=00901` → `/queue?request=901`, `/queue?view=x&request=901` → `/queue?request=901`, `/queue` → `/referrer-setup`, and invalid request values (`0`, `-5`, `1.5`, `abc`, `1e3`, `99999999999999999999`) → `/referrer-setup`.
- **`client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx`**: red-first pin that the `/queue?request=7` signed-out gate's **Use company email** href is `/refer?returnTo=%2Fqueue%3Frequest%3D7` and the passkey action carries the same return target; the existing `/queue` (no request) pins keep `/refer?returnTo=%2Fqueue`.
- **`docs/plans/REFER-queue-request-return.md`**, **its row file** — row state only.

**Not in scope:** no change to the login rule, the door, the passkey contract, any server route, API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order; no copy change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the return target says what the link carried.
- **Any entry path and account:** signed out on `/queue?request=<n>` reaches sign-in carrying the request; `/queue` without it is unchanged.
- **Accessibility and phone rules:** no layout change; existing controls keep their 44px boxes.

## Acceptance

- Red-first tests in `client/src/lib/referrerSignIn.test.ts` and `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx` fail before the change and pass after; existing tests in both files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/lib/referrerSignIn.test.ts client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390: signed out, `/queue?request=7` header **Sign in** is `/refer?returnTo=%2Fqueue%3Frequest%3D7` and **Use company email** carries the same return target; `/queue` without a request is unchanged.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `01fcf152a`: `client/src/lib/referrerSignIn.ts:59-66`; `client/src/pages/MyCompanyInbox.tsx:119,221-228,358-360`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:144`; `server/requestShareStore.ts:422`; `client/src/components/AppShell.tsx:59`; `client/src/components/goal/GoalAppShell.tsx:34`; `client/src/pages/goal/verify/GoalVerify.tsx:133`.
- Tests: `client/src/lib/referrerSignIn.test.ts`; `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx:483-512`.
- Packets and rows: `REFER-request-verify-return` (D-1281), `REFER-coverage-invite-header-return` (D-1340), `REFER-invite-share-stepup-dead-end` (D-1333), `REFER-appshell-signin-nesting`; D-085, D-515, D-437, D-153, D-434, D-200.

## Status

- REFER-queue-request-return: done — ZCode · 7474 — 2026-12-27 — `/queue?request=<n>` now survives `referrerPageReturnTo` and the MyCompanyInbox signed-out gate (Use company email and Use a passkey); red-first 96/96 focused + 105/105 related, `pnpm check`, token audit, migration lint, deploy triggers, build pass; PR #6120; live readback pending release.

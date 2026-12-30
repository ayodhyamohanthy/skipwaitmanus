# REFER-colleague-invite-header-return: the colleague invite link loses its company on the header Sign in and Give a referral links

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2201.md) · `agent/queue/refer-colleague-invite-header-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer copies the "Bring a colleague at <company>" link from `/referrer-home` (`/referrer?company=<domain>`, no invite code) and sends it to a colleague. The colleague opens it signed out and taps the header **Sign in** (or the Refer / Give a referral link). The shell sends them to `/refer?returnTo=%2Freferrer-setup` — the company is gone — while the page's own "Set up as a referrer" and "Preview incoming referral requests" keep `/referrer?company=<domain>`. After sign-in they land on `/referrer-setup` with no company context and never see the "A colleague at <company> invited you…" banner.

## Evidence (28 Dec 2026, origin/main `e2f08b198`; local `dist/public` build from `aa86ba09c` with the current `referrerSignIn.ts` and `AppShell.tsx`, mocked API, signed out, 390x844 and 1280x900)

- **The colleague invite link carries only a company.** `shared/colleagueInvite.ts:17-21` `colleagueInviteUrl(companyDomain)` returns `https://skipwait.me/referrer?company=<domain>` (no invite code); `client/src/components/referrer-home/ColleagueInviteCard.tsx:38` builds it and the card on `/referrer-home` offers "Copy colleague invite link" and "Open company sign-in" (`:70-72`).
- **The door helper keeps a `/referrer` link only with company AND invite.** `client/src/lib/referrerSignIn.ts:180-194` `referrerDoorReturnTo` reads `company = normalizeAlertDomain(page.query.get("company"))` and `invite = page.query.get("invite")?.trim() ?? ""`; it returns `/referrer?company=<normalised>&invite=<code>` only when `company && INVITE_CODE.test(invite)`, and `/referrer-setup` otherwise. A company-only link (`/referrer?company=acme.com`) therefore falls back to `/referrer-setup`.
- **The shell header links use that helper.** `client/src/components/AppShell.tsx:60` computes `referrerDoorHref = referDoorHref(referrerDoorReturnTo(path + search))` for the signed-out header Sign in (`:84`) and the Give a referral link (`:114`); `GoalShell` renders the rail Refer and the phone "Give a referral" link from it.
- **Probe (local `dist/public`, mocked `/api`, signed out, `/referrer?company=acme.com`):** at 390x844 and 1280x900 the header "Refer", "Sign in" (both header links) and "Give a referral" links are `/refer?returnTo=%2Freferrer-setup`, while the page's own "Set up as a referrer" and "Preview incoming referral requests" are `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com`.
- **Why it matters.** A colleague who opens the colleague invite link and uses the header Sign in (or Refer / Give a referral) lands on `/referrer-setup` with no company context; after sign-in they do not see the "A colleague at acme.com invited you to verify your work email and choose whether to help." banner (`GoalVerifyGate`, `GoalReferrer.tsx:116-131,530`) and must pick the company manually on `/verify`. The page's own CTA keeps the company, so the loss is on the shell links only.
- **Not covered** (28 Dec 2026, origin/main `e2f08b198`; `docs/plans/rows/` and the files of the open pull requests checked): D-1340 (`REFER-coverage-invite-header-return`) keeps a `/referrer` link only when it has company AND invite; D-1375 (`REFER-page-header-return`) covers the seven standalone referrer pages and bare `/queue`; D-1281 covers `/referrer?request=<n>`; D-1356 covers `/queue?request=<n>`; D-1362 covers `/verify?invite=...`; D-2200 (`REFER-coverage-invite-signed-out`) covers the signed-out banner for a company+invite link and explicitly keeps company-only links on today's generic page; no row, packet, decision or open pull request names the company-only `/referrer?company=<domain>` header return. The existing test `client/src/lib/referrerSignIn.test.ts:205` pins `/referrer?company=acme.com` → `/referrer-setup`.

## What to build (`owns`)

`client/src/lib/referrerSignIn.ts`, `client/src/lib/referrerSignIn.test.ts`, `client/src/components/appShell.test.tsx`, this packet and its row file.

- In `referrerDoorReturnTo`, when the page is `/referrer` and `company` is a valid domain (`normalizeAlertDomain`), keep `/referrer?company=<normalised>` even when no valid invite code is present; when a valid invite code is present keep `/referrer?company=<normalised>&invite=<code>` as today; when the company is invalid or absent keep `/referrer-setup`; keep request precedence and every other branch unchanged.
- Update the pinned cases in `client/src/lib/referrerSignIn.test.ts:205-211`: `/referrer?company=acme.com` → `/referrer?company=acme.com`; `/referrer?company=acme.com&invite=` → `/referrer?company=acme.com`; `/referrer?company=acme.com&invite=has%20space` → `/referrer?company=acme.com`; `/referrer?company=acme.com&invite=<65 chars>` → `/referrer?company=acme.com`; `/referrer?invite=abc_123` (no company), `/referrer?company=not%20a%20domain&invite=abc_123` and `/referrer?company=acme&invite=abc_123` stay `/referrer-setup`.
- Add a red-first `client/src/components/appShell.test.tsx` case that signed out on `/referrer?company=acme.com` the header Sign in and Give a referral carry `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com`.
- **Not in scope:** no change to `referrerPageReturnTo`, the `/refer` door, sign-in, `GoalReferrer.tsx`, `GoalVerify.tsx`, the server, API shape, schema, migration, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the header links keep the company the link names; no new copy.
- **Any entry path and account:** signed-out `/referrer?company=<domain>` at 390, 320 and 1280; the company-only link keeps the company, an invalid or absent company still falls back to `/referrer-setup`.
- **Accessibility and phone rules:** no new control or target; the existing header links keep their labels and boxes.
- **Privacy:** no new link parameter, read or stored field; the company is already in the URL and normalised by `normalizeAlertDomain`.

## Acceptance

- Red-first tests in `client/src/lib/referrerSignIn.test.ts` and `client/src/components/appShell.test.tsx` fail before (the company-only link returns `/referrer-setup`) and pass after; the coverage-invite, request, `/queue?request=<n>` and `/verify?invite=` pins stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the two test files, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 and 1280x900 signed out on `/referrer?company=acme.com` shows the header Sign in and Give a referral links carrying `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com` (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `e2f08b198`: `shared/colleagueInvite.ts:17-21`; `client/src/components/referrer-home/ColleagueInviteCard.tsx:38,70-72`; `client/src/lib/referrerSignIn.ts:180-194`; `client/src/components/AppShell.tsx:60,84,114`; `client/src/lib/referrerSignIn.test.ts:205-211`.
- Local probe 28 Dec 2026 on `dist/public` (build `aa86ba09c`) at 390x844 and 1280x900, signed out, `/referrer?company=acme.com`: header Refer / Sign in / Give a referral → `/refer?returnTo=%2Freferrer-setup`; page CTAs → `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com`.
- D-064, D-538, D-1340, D-1375, D-1281, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-colleague-invite-header-return: in progress — ZCode DeepSeek · d243 — 2026-12-28 — branch agent/queue/refer-colleague-invite-header-return
- REFER-colleague-invite-header-return: done — ffcf93301 — ZCode DeepSeek · d243 — 2026-12-28 — branch agent/queue/refer-colleague-invite-header-return; `referrerSignIn.ts` `referrerDoorReturnTo` now keeps a valid company-only `/referrer?company=<domain>` through the door (`company && INVITE_CODE.test(invite)` still emits company+invite; `if (company) return /referrer?company=…`; invalid or absent company still `/referrer-setup`; request precedence and every other branch unchanged); red-first `referrerSignIn.test.ts` and `appShell.test.tsx` 5 failed / 145 passed before and 150/150 after; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; local Vite dev server probe (mocked API, signed out) at 390x844 and 1280x900 on `/referrer?company=acme.com` shows header Sign in, Refer and Give a referral at `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com`; live readback after deploy unverified.

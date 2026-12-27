# REFER-verify-invite-header-return: a personal invite link (/verify?invite=<code>) loses the verify page on the header Sign in

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1362.md) · `agent/queue/refer-verify-invite-header-return` · no dependencies. Implementation needs a separate assignment.

**Human:** `/invite` gives every signed-in account a personal invite link, `${origin}/verify?invite=<code>` (D-561). A colleague opens it signed out and lands on the verify screen, whose own button says "Sign in with work email". If they tap the site header's **Sign in** instead, the shell opens `/refer?returnTo=%2Freferrer-setup` and after the work-email sign-in they land on `/referrer-setup` instead of the `/verify?invite=<code>` page the link opened. The link's `invite` (and a GoalVerifyGate `/verify?company=<domain>&returnTo=/referrer?request=<n>` URL's company and waiting request) is dropped from the return target.

## Evidence (27 Dec 2026; origin/main `3ac26a5ed`; live `https://skipwait.me` read ~16:40Z)

- **Live readback, signed out, 390×844 and 1280×840,** `https://skipwait.me/verify?invite=r7-abcd1234`:
  - header **Sign in** (desktop sidebar and phone header; two links) → `/refer?returnTo=%2Freferrer-setup`;
  - shell **Give a referral** → `/refer` (bare);
  - body **Sign in with work email** → `/refer?returnTo=%2Fverify%3Finvite%3Dr7-abcd1234` (kept).
- **The link is the personal invite link.** `client/src/pages/goal/invite/GoalInvite.tsx:112` builds `${origin}/verify?invite=${encodeURIComponent(invite.data)}` from `GET /api/personal-invites/me` (`getOrCreatePersonalReferralInvite`, `server/db.ts:6440-6441`, code `r${userId}-<8 hex>`); FIRSTVISIT-invite-links (D-561).
- **What `/verify` reads.** `client/src/pages/goal/verify/GoalVerify.tsx:35,39-46` reads `invite` (`INVITE_CODE = /^[A-Za-z0-9_-]{1,64}$/`); `:49-53` reads `company` through `normalizeAlertDomain`; `:56-59` reads safe `returnTo`; `:290` posts `inviteCode` to `/api/company-referrals/verify-work-email` (`server/privateReferralRoutes.ts:1034-1044`); `GoalReferrer.tsx:103-108` (`GoalVerifyGate`) builds `/verify?company=<domain>&returnTo=<safe /referrer?request=n>`. `/verify` renders in `AppShell` (`client/src/App.tsx:220-222`).
- **Why the header Sign in loses it (current main after D-1340 landed, `2af99eadf`).** `client/src/components/AppShell.tsx:60` computes `referrerDoorHref = referDoorHref(referrerDoorReturnTo(`${path}${window.location.search}`))`; `:84` uses it for the signed-out **Sign in** and `:114` passes it as `giveReferralHref` to `GoalShell` (D-1340). `referrerDoorReturnTo` (`client/src/lib/referrerSignIn.ts:88-96`) keeps a `/referrer` path's valid `request` or valid `company` + `invite` pair and returns `/referrer-setup` otherwise, so a `/verify` path always loses its query (`referrerPageReturnTo` at `:73-78` does the same for `GoalAppShell.tsx:34` and `GoalVerify.tsx:133`).
- **What is lost, stated plainly.** After header Sign in the person lands `/referrer-setup` instead of `/verify?invite=<code>` — not the screen the link promised. `PersonalInviteAttribution` (`client/src/App.tsx:433`) stores `^r\d+-[a-f0-9]{8}$` codes in sessionStorage on the page load and claims them after sign-in, so the personal invite code is still captured on that path; a coverage invite code (`INVITE_CODE`, not the `r<id>-` shape) carried in `/verify?invite=` has no such fallback, and `/verify?company=<domain>&returnTo=<safe>` loses both company and waiting request.
- **The Give a referral leg is already fixed by D-1340 (landed).** `AppShell.tsx:114` passes `giveReferralHref={onReferrerSurface ? referrerDoorHref : undefined}`, and `isReferrerSurfacePath("/verify")` is true, so the shell's Give a referral link on `/verify` now opens the door with the same return target as Sign in; the live readback before the D-1340 merge showed bare `/refer`, which the re-sync readback should confirm fixed.
- **No row or open pull request covers it** (27 Dec 2026, main `3ac26a5ed`; `docs/plans/rows/` and 115 open pull requests checked): `REFER-request-verify-return` (D-1281) keeps only `/referrer?request=<n>`; `REFER-coverage-invite-header-return` (D-1340) covers `/referrer?company=&invite=` and the Give a referral link; `REFER-queue-request-return` (D-1356) covers `/queue?request=<n>`.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`** — extend `referrerDoorReturnTo` (`:88-96`, the helper `AppShell` uses for the header Sign in and Give a referral; `referrerPageReturnTo` stays unchanged for `GoalVerify.tsx:133`'s finish target) with a `/verify` branch: keep the path when its query carries at least one valid part, in fixed order:
  - `invite` when it matches `/^[A-Za-z0-9_-]{1,64}$/` (GoalVerify's `INVITE_CODE`, `:35`);
  - `company` when `normalizeAlertDomain` (`@shared/alerts`) accepts it;
  - `returnTo` only when `safeReturnTo` accepts it and `referrerPageReturnTo(returnTo)` (or the `/queue?request=<n>` branch of D-1356 once it lands) keeps it as a request target (today `/referrer?request=<n>`);
  - return `/verify?<kept parts>`; invalid or missing parts and every other parameter fall back to `/referrer-setup` as today; the existing `/referrer?request=<n>` and coverage-invite branches stay unchanged.
- **`client/src/lib/referrerSignIn.test.ts`** — red-first pins: `/verify?invite=r7-abcd1234` → `/verify?invite=r7-abcd1234`; `/verify?company=Acme.com&returnTo=%2Freferrer%3Frequest%3D901` → `/verify?company=acme.com&returnTo=%2Freferrer%3Frequest%3D901` (normalised company, fixed parameter order); `invite` with spaces or overlong → `/referrer-setup`; an off-origin or non-request `returnTo` is dropped (and `/verify` with only that invalid part falls back); unknown params (`view=x`, `source=coverage`) are dropped; existing `/referrer?request=` and coverage-invite pins stay green.
- **`client/src/components/appShell.test.tsx`** — red-first pins: signed out on `/verify?invite=r7-abcd1234`, the header Sign in href is `/refer?returnTo=%2Fverify%3Finvite%3Dr7-abcd1234` (fails before at `/refer?returnTo=%2Freferrer-setup`); `/verify` with no query keeps `/refer?returnTo=%2Freferrer-setup`; `/verify?company=acme.com&returnTo=%2Freferrer%3Frequest%3D901` keeps both in the return target.
- **`docs/plans/REFER-verify-invite-header-return.md`**, **`docs/plans/rows/1627-REFER-verify-invite-header-return.json`** — row state only.

**Not in scope:** no login rule, API, server route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order change; no copy change; `GoalVerify.tsx`, `GoalInvite.tsx`, `GoalShell.tsx` and the page's own body links are untouched. `client/src/lib/referrerSignIn.ts` is also touched by open row `REFER-queue-request-return` (D-1356): whoever lands second merges current main and keeps both branches; the Give a referral link on `/verify` is already fixed by D-1340's `AppShell` pass, not here.

## 10/10 precheck (D-437)

- **Truth (D-153):** the links keep the invite, company or request they were opened with; no copy or promise changes.
- **Any entry path:** the body's "Sign in with work email" already keeps `/verify?invite=<code>`; the header Sign in now reaches the same door with the same return target; plain `/verify` and `/referrer?request=<n>` behave exactly as today.
- **Phone rules:** no layout or target change (header links already meet the 44px rule).
- **Privacy:** no new data is carried beyond the URL's own validated values; unknown params are dropped.

## Acceptance

- Red-first tests in `client/src/lib/referrerSignIn.test.ts` and `client/src/components/appShell.test.tsx` fail before the change and pass after; existing pins in both files and `client/src/pages/loginRule.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/lib/referrerSignIn.test.ts client/src/components/appShell.test.tsx client/src/pages/loginRule.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390, signed out: `/verify?invite=r7-abcd1234` header Sign in points at `/refer?returnTo=%2Fverify%3Finvite%3Dr7-abcd1234`; `/verify?company=acme.com&returnTo=%2Freferrer%3Frequest%3D901` keeps both parts; `/verify` with no query is unchanged.
- No login, API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## Sources

- Live read 27 Dec 2026 ~16:40Z at 390×844 and 1280×840, signed out, `https://skipwait.me/verify?invite=r7-abcd1234`.
- Code on main `3ac26a5ed` (re-synced to `2af99eadf` after D-1340 landed): `client/src/App.tsx:220-222,433`; `client/src/components/AppShell.tsx:60,84,114`; `client/src/lib/referrerSignIn.ts:73-78,88-96`; `client/src/components/goal/GoalAppShell.tsx:34`; `client/src/pages/goal/verify/GoalVerify.tsx:35,39-59,133,189,290`; `client/src/pages/goal/invite/GoalInvite.tsx:112`; `client/src/pages/goal/referrer/GoalReferrer.tsx:103-108`; `client/src/components/goal/GoalShell.tsx:208`; `server/db.ts:6440-6441`; `server/privateReferralRoutes.ts:1034-1044`.
- Tests: `client/src/lib/referrerSignIn.test.ts`; `client/src/components/appShell.test.tsx`.
- D-561, D-1281, D-1340, D-1356, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-verify-invite-header-return: done — b09af5433 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 63de — 2026-12-27 — branch agent/queue/refer-verify-invite-header-return. Built: `client/src/lib/referrerSignIn.ts` extends `referrerDoorReturnTo` with a `/verify` branch keeping validated `invite` (INVITE_CODE), `company` (normalizeAlertDomain) and request `returnTo` (`/referrer?request=<n>` or `/queue?request=<n>`) in fixed order, dropping invalid/unknown params; `referrerPageReturnTo` stays request-only as the packet asks. Red-first pins in `referrerSignIn.test.ts` and `appShell.test.tsx`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; live readback pending the merged deploy.
- Re-synced to main `2af99eadf` after D-1340 (`REFER-coverage-invite-header-return`) landed: the shell's signed-out Sign in now calls `referrerDoorReturnTo` (`referrerSignIn.ts:88-96`) and Give a referral uses the same door target (`AppShell.tsx:114`), so the `/verify` branch belongs in `referrerDoorReturnTo` while `referrerPageReturnTo` stays unchanged; no other decision after D-1362 changes this packet (`syncedTo: D-1362`).

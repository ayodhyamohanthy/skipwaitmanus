# REFER-drive-verify-return: the drive page's Verify your work email link drops the drive after verification

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1600.md) · `agent/queue/refer-drive-verify-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in colleague without a verified work email opens a shared drive link (`/drive/:driveSlug`) and presses **Verify your work email** in the co-host section. The page sends them to bare `/verify`; after the work-email code, the done panel's only primary button lands on `/referrer-home` or `/referrer-setup` — never the drive they were about to co-host. The same page already keeps its drive path through the door for a signed-out colleague (`referDoorHref`), and `D-1436` gave the six standalone referrer pages `/verify?returnTo=<page>`.

## Evidence (28 Dec 2026, main `2dd31f0b5`; local Vite dev server from main, mocked API, 390x844 and 1280x900)

- **The gate.** `client/src/pages/goal/drives/GoalReferralDrive.tsx:143-148` builds `verifyCard` with `<Link href="/verify" className="inline-flex min-h-11 items-center text-g-label text-g-ink underline underline-offset-[3px]">Verify your work email</Link>` (`:145`) and the line `Verify your {companyName} work email to co-host.`; `CoHostSection` renders it for a signed-in unverified account (`access.status === "unverified"`, `:182-183`) and after a co-host `POST /api/drives/co-host` refusal with `error: "verify_work_email"` (`gate === "verify"`, `:184-185`).
- **Where the done panel lands.** `client/src/pages/goal/verify/GoalVerify.tsx:56-59` reads `returnTo` with `safeReturnTo`; `:137` `finishHref = targetsRequest ? requestReturnTo : returnTo || (hasPreferences ? "/referrer-home" : "/referrer-setup")`; `:138-142` labels a non-request safe page return **Continue** (D-1407). A bare `/verify` link has no `returnTo`, so after the code the primary button goes to `/referrer-home` or `/referrer-setup`.
- **Measured (local Vite dev server from main `928e9aa7f`/`2dd31f0b5`, mocked API, `/drive/drive_slug_0123456789abcdef` with a valid public drive payload):**
  - signed in unverified (`GET /api/company-referrals/access` → `{ verifiedCompanyAccess: false, workEmailDomain: null }`): the co-host section shows "Verify your work email" with `href="/verify"` at 390x844 and 1280x900;
  - signed out: the same section's link is ``referDoorHref(`/drive/${drive.slug}`)`` (`:163`) → `href="/refer?returnTo=%2Fdrive%2Fdrive_slug_0123456789abcdef"` at both widths, so the shared page already preserves its own path through the door.
- **`referrerPageReturnTo` cannot keep this page.** `client/src/lib/referrerSignIn.ts:74-82` `STANDALONE_REFERRER_PAGES` holds `/referrer-home`, `/referrer/impact`, `/referrer/find-candidates`, `/referrer/wall-link`, `/verified-history`, `/drives/new`, `/post-opportunity` and not a dynamic `/drive/:driveSlug` (a public shared page), so the drive gate needs its own encoded `returnTo`, which `GoalVerify`'s safe same-origin `readReturnTo` already accepts.
- **Existing test pins the bare href.** `client/src/pages/goal/drives/referralDrives.test.tsx:133-141`: "an unverified signed-in visitor sees `/verify` in the co-host section, never the standalone sign-in" asserts `expect(verify.getAttribute("href")).toBe("/verify")` at `:138`. The `/drives/new` pins in the same file (`:328,362`) already expect `/verify?returnTo=%2Fdrives%2Fnew`.
- **The sibling fix left it explicit.** `D-1436` (`REFER-verify-gate-return`, `docs/plans/REFER-verify-gate-return.md` Status) records: "`referralDrives.test.tsx:138` pins `/drive/:slug` (not an owned page, not kept by `referrerPageReturnTo`) and stays `/verify`."
- **Not covered** (28 Dec 2026, main `2dd31f0b5`; `docs/plans/rows/` and open pull requests checked): no row, packet, decision or open PR names the drive page's verify return. `REFER-verify-gate-return` (D-1436, landed PR #6275) covers the six standalone referrer pages only and leaves this link; `DRIVE-referrer-gate` (D-936) added the co-host verify gate and the `referralDrives.test.tsx:138` pin, not its return; `REFER-shell-surface-routes` (D-947) is the shell surface/referrer regex; `REFER-door-remaining-entries` (D-1017) is the signed-out `/refer` door entries; `REFER-verify-link-remaining` (D-919) is `/referrer/wall-link` and `/post-opportunity`.

## What to build (`owns`)

`client/src/pages/goal/drives/GoalReferralDrive.tsx`, `client/src/pages/goal/drives/referralDrives.test.tsx`, this packet and its row file.

- In `CoHostSection` build the verify href from the drive's own path — ``const verifyHref = `/verify?returnTo=${encodeURIComponent(`/drive/${drive.slug}`)}` `` (or an equivalent helper) — and use it for `verifyCard`'s `<Link href={verifyHref}>` (`:145`), so both branches that render `verifyCard` (`:182-183` unverified, `:184-185` `verify_work_email` refusal) carry the same return target.
- Keep the **Verify your work email** label, the co-host sentence and `ENDORSEMENT_NOTE`, the `referDoorHref` signed-out link (`:163`), the `code_required` `GoalWorkEmailStepUp` branch, the `Co-host this drive` button and `join()` unchanged.
- Red-first tests in `client/src/pages/goal/drives/referralDrives.test.tsx`: update the `:138` pin to `/verify?returnTo=%2Fdrive%2F${SLUG}` (keep the "never the standalone sign-in" assertions and that the href never carries `intent=referrer`); add a co-host refusal case (`routes[CO_HOST_API_PATH] = json({ error: "verify_work_email" }, 403)`, click `Co-host this drive`, then assert the returned **Verify your work email** link carries `/verify?returnTo=%2Fdrive%2F${SLUG}` and the raw code never reaches the alert); keep the existing `/drives/new` `/verify?returnTo=%2Fdrives%2Fnew` pins and every other case green.
- **Not in scope:** no change to `GoalVerify.tsx`, `client/src/lib/referrerSignIn.ts`, copy (beyond the same label), routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the verify button still says **Verify your work email**; its destination `/verify` now returns the person to the drive page they opened.
- **Any entry path and account:** `/drive/:driveSlug` signed in unverified and a `verify_work_email` co-host refusal both carry the drive returnTo; signed-out (`referDoorHref`), verified (`Co-host this drive`), `code_required` step-up and error states are unchanged.
- **Accessibility and phone rules:** href-only change, the existing link keeps its `min-h-11` 44px phone target and the page layout is untouched.

## Acceptance

- Red-first pins in `client/src/pages/goal/drives/referralDrives.test.tsx` fail before (the verify link expects `/verify?returnTo=%2Fdrive%2F<slug>`, not `/verify`) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/drives/referralDrives.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback after the change at 390x844 and 1280x900 on `/drive/<slug>`: signed-in unverified and `verify_work_email` refusal show `/verify?returnTo=%2Fdrive%2F<slug>`; signed-out link and verified co-host button unchanged; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `2dd31f0b5`: `client/src/pages/goal/drives/GoalReferralDrive.tsx:143-148,163,182-185`; `client/src/pages/goal/verify/GoalVerify.tsx:56-59,135-142`; `client/src/lib/referrerSignIn.ts:74-82`; `client/src/pages/goal/drives/referralDrives.test.tsx:133-141,328,362`.
- Local probe: Vite dev server from main, mocked `/api/drives/<slug>`, `/api/company-referrals/access` unverified, at 390x844 and 1280x900 (signed-in unverified link `/verify`; signed-out `referDoorHref` link keeps the drive).
- Related rows: D-1436 (`REFER-verify-gate-return`), D-1375 (`REFER-page-header-return`), D-1281 (`REFER-request-verify-return`), D-936 (`DRIVE-referrer-gate`), D-1407 (`REFER-conversation-unverified-gate`), D-947, D-1017, D-919, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-drive-verify-return: registered — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7225 — 2026-12-28 — branch docs/ceo-review-refer-drive-verify-return-20261228
- REFER-drive-verify-return: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · cbd4 — 2026-12-28 — branch agent/queue/refer-drive-verify-return
- REFER-drive-verify-return: done — bd46940eb — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · cbd4 — 2026-12-28 — branch agent/queue/refer-drive-verify-return; `verifyHref` in `CoHostSection` is `/verify?returnTo=${encodeURIComponent(`/drive/${drive.slug}`)}` for both branches (unverified and `verify_work_email` refusal), keeping the label, co-host copy, signed-out `referDoorHref` link, `code_required` step-up and `Co-host this drive` button; red-first 2 failed / 20 passed then 22/22 in `referralDrives.test.tsx`; `pnpm check`, token audit, migration lint, deploy triggers, build pass; local Playwright readback at 390x844 and 1280x900: unverified and refusal show `/verify?returnTo=%2Fdrive%2Fdrive_slug_0123456789abcdef` (148x44), signed-out door link unchanged (299x44), verified button present (150x44/150x40), 0 horizontal overflow

# REFER-verify-gate-return: the standalone referrer pages' Verify work email links drop the page after verification

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1436.md) · `agent/queue/refer-verify-gate-return` · depends on `REFER-conversation-unverified-gate` (`D-1407`). Implementation needs a separate assignment.

**Human:** A signed-in person without a verified work email (a personal-email sign-in, a referrer between employers, an account whose work-email verification lapsed) opens `/referrer/impact`, `/referrer/find-candidates`, `/drives/new`, `/post-opportunity`, `/referrer/wall-link` or `/verified-history` and presses **Verify your work email**. The page sends them to bare `/verify`; after the work-email code, the done panel's only primary button lands on `/referrer-home` or `/referrer-setup` — never the page they were on. The sibling `/referrer?request=<n>` gate carries its request through `/verify`, and `referrerPageReturnTo` now keeps these six paths (D-1375).

## Evidence (28 Dec 2026, main `6b64b08f6`; local dev server fixture probe at 390x844, mocked API)

- **Seven bare `/verify` links on six pages.** `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:117` — `<Link href="/verify">Add work email</Link>`; `client/src/pages/goal/referrer/FindCandidates.tsx:347` — `<Link href="/verify">Verify your work email</Link>`; `client/src/pages/goal/drives/GoalCreateDrive.tsx:292` — the unverified gate and `:343` — the publish-refusal message (`<Link href="/verify" …>Verify your work email</Link> before publishing a drive.`); `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:100` — `const verifyHref = access.status === "unverified" ? "/verify" : referDoorHref("/post-opportunity")`; `client/src/pages/goal/wall-link/GoalWallLink.tsx:95` — `<Link href="/verify" …>Verify your work email</Link>`; `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:153` — the empty-history `<Link href="/verify">Verify your work email</Link>`.
- **Where the done panel lands.** `client/src/pages/goal/verify/GoalVerify.tsx:133-136`: `finishHref = targetsRequest ? requestReturnTo : returnTo || (hasPreferences ? "/referrer-home" : "/referrer-setup")`; without a `returnTo`, a bare `/verify` from any of these pages lands on `/referrer-home` or `/referrer-setup`.
- **The return helper already keeps these pages.** `client/src/lib/referrerSignIn.ts:72-84` (`STANDALONE_REFERRER_PAGES`: `/referrer-home`, `/referrer/impact`, `/referrer/find-candidates`, `/verified-history`, `/drives/new`, `/post-opportunity`) and `referrerPageReturnTo` (`:140-148`) keep them; `GoalVerify.tsx:56-59,133-135` reads a safe `returnTo`; the sibling gate (`GoalReferrer.tsx:103-111,333,474`) passes its request through `/verify`.
- **Measured, 28 Dec 2026 (local dev server fixture probe at 390x844; clone main `cabec7c52`, the six page files unchanged on `6b64b08f6`; signed in unverified, `GET /api/company-referrals/access` → `{ verifiedCompanyAccess: false, workEmailDomain: null }`):**
  - `/referrer/impact`: "Verify your work email." with **Add work email** `href="/verify"`.
  - `/referrer/find-candidates`: "Verify your work email to find opted-in candidates at your company." with **Verify your work email** `href="/verify"`.
  - `/drives/new`: "Verify your work email to publish roles for your own company." with **Verify your work email** `href="/verify"`.
  - `/post-opportunity`: heading "Verify your work email first." with **Verify work email** `href="/verify"`.
  - `/referrer/wall-link`: "Verify your work email to manage your public referrals link." with **Verify your work email** `href="/verify"`.
  - `/verified-history` (with `GET /api/verified-history/me` → `{ entries: [], share: { status: "none", url: null, expiresAt: null } }`): "Verify a work email to add your first company…" with **Verify your work email** `href="/verify"` (178x44).
- **Existing tests pin the bare href.** `referrerImpactContinuity.test.tsx:76`, `findCandidates.test.tsx:201`, `referralDrives.test.tsx:138,328,362`, `goalPostOpportunity.test.tsx:70`, `GoalWallLink.test.tsx:43`, `verifiedHistory.test.tsx:60` each expect `href="/verify"`.
- **Not covered** (28 Dec 2026, main `6b64b08f6`; `docs/plans/rows/` and open pull requests checked): `REFER-page-header-return` (D-1375, merged) changed the signed-out header Sign in / Give a referral return only; `REFER-wall-link-header-return` (D-1389) is the signed-out header/Refer link on `/referrer/wall-link`; `REFER-queue-verify-return` (D-1396, PR #6219 open) and `REFER-conversation-unverified-gate` (D-1407, row 1653) cover `/queue?request=<n>` and `/conversation/:id`; `REFER-impact-verify-link` only re-pointed where verify links go; no row, packet, decision or open pull request names these seven links. Open PR #4173 touches `FindCandidates.tsx` and `GoalReferrerImpact.tsx` for other D-973 work (coordinate, D-309/D-314).

## What to build (`owns`)

`client/src/pages/goal/referrer/GoalReferrerImpact.tsx`, `client/src/pages/goal/referrer/referrerImpactContinuity.test.tsx`, `client/src/pages/goal/referrer/FindCandidates.tsx`, `client/src/pages/goal/referrer/findCandidates.test.tsx`, `client/src/pages/goal/drives/GoalCreateDrive.tsx`, `client/src/pages/goal/drives/referralDrives.test.tsx`, `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx`, `client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx`, `client/src/pages/goal/wall-link/GoalWallLink.tsx`, `client/src/pages/goal/wall-link/GoalWallLink.test.tsx`, `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx`, `client/src/pages/goal/verified-history/verifiedHistory.test.tsx`, this packet and its row file.

- Each of the seven links becomes the page's own `/verify?returnTo=<encoded page>` — `/verify?returnTo=%2Freferrer%2Fimpact`, `%2Freferrer%2Ffind-candidates`, `%2Fdrives%2Fnew`, `%2Fpost-opportunity`, `%2Freferrer%2Fwall-link`, `%2Fverified-history`; query strings dropped (safe static paths). In `GoalPostOpportunity.tsx` keep `referDoorHref("/post-opportunity")` for the signed-out branch and only change the unverified `"/verify"`.
- Keep every gate's copy, button label, shell, eligibility and signed-out branch unchanged; do not change `/referrer-home` or `/referrer-setup` links (their default after verify is already the page or its next setup step).
- Red-first tests: update the pins above to the page's encoded `returnTo` (fails before at `"/verify"`), keep the assertions that the link never carries `intent=referrer`, and keep every existing case in the six files green.
- **Dependency:** `dependsOn: ["REFER-conversation-unverified-gate"]` (D-1407): its `GoalVerify.tsx` change counts only a real `request=<n>` target as `targetsRequest` and labels any other page return **Continue**, so `/verify?returnTo=%2Freferrer%2Fimpact` renders "Continue" → `/referrer/impact` instead of today's "Review the request".
- **Coordination:** open PR #4173 touches `FindCandidates.tsx` and `GoalReferrerImpact.tsx` for D-973 work; whoever lands second merges current main and keeps both. Do not edit `client/src/lib/referrerSignIn.ts`, `GoalVerify.tsx`, `GoalReferrer.tsx`, `GoalReferrerHome.tsx` or the server.
- **Not in scope:** no copy change beyond the reused labels; no login rule, API, server, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the verify button still says **Verify your work email** and its destination `/verify` now returns the person to the page they opened.
- **Any entry path and account:** each of the six pages at 390 and 1280, signed in unverified; signed-out branches and verified states unchanged.
- **Accessibility and phone rules:** href-only change, existing `GoalButton`/link targets keep their 44px phone boxes.

## Acceptance

- Red-first pins in the six test files fail before (each expects the page's encoded `returnTo`, not `/verify`) and pass after; the six suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/referrer/referrerImpactContinuity.test.tsx client/src/pages/goal/referrer/findCandidates.test.tsx client/src/pages/goal/drives/referralDrives.test.tsx client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx client/src/pages/goal/wall-link/GoalWallLink.test.tsx client/src/pages/goal/verified-history/verifiedHistory.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390: the signed-out branches of the six pages are unchanged; the signed-in unverified gate hrefs are verified by the component tests where a live unverified session is not available, and that limit is stated.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `6b64b08f6`: `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:109-121`; `client/src/pages/goal/referrer/FindCandidates.tsx:343-347`; `client/src/pages/goal/drives/GoalCreateDrive.tsx:285-295,343`; `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:100-112`; `client/src/pages/goal/wall-link/GoalWallLink.tsx:95`; `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:150-154`; `client/src/lib/referrerSignIn.ts:72-84,140-148`; `client/src/pages/goal/verify/GoalVerify.tsx:56-59,131-136`; `client/src/pages/goal/referrer/GoalReferrer.tsx:103-111,333,474`.
- Tests: `referrerImpactContinuity.test.tsx:76`; `findCandidates.test.tsx:197-201`; `referralDrives.test.tsx:133-138,325-333,358-363`; `goalPostOpportunity.test.tsx:63-70`; `GoalWallLink.test.tsx:39-43`; `verifiedHistory.test.tsx:60`.
- Packets and rows: `REFER-page-header-return` (D-1375); `REFER-wall-link-header-return` (D-1389); `REFER-queue-verify-return` (D-1396); `REFER-conversation-unverified-gate` (D-1407 / row 1653); `REFER-request-verify-return` (D-1281); `REFER-queue-request-return` (D-1356); `REFER-verify-invite-header-return` (D-1362); D-057, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-verify-gate-return: registered by CEO review (D-085, D-515 stand-in, referrer journey focus) on `docs/ceo-review-refer-verify-gate-return-20261228`; `todo`, no implementation yet.

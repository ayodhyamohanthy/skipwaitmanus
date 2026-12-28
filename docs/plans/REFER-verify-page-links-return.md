# REFER-verify-page-links-return: the `/profile`, `/settings`, `/suggest-company` and `/landed` verify links drop the page after the work-email code

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3100.md) · `agent/queue/refer-verify-page-links-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in person without a verified work email opens `/profile`, `/settings` (Account), `/suggest-company` (Working there now) or `/landed` and presses **Verify your work email** / **Add work email**. The link goes to bare `/verify`; after the work-email code the done panel lands on `/referrer-home` or `/referrer-setup`, dropping the page they opened — while the sibling gates already carry `/verify?returnTo=<page>` (D-1436, D-1396, D-1600).

## Evidence (28 Dec 2026, origin/main `2b3da7e21`; code read and pinned tests)

- **Eight bare `/verify` links on four pages.** `client/src/pages/goal/profile/GoalProfile.tsx:42` (referrer row: `Verify your work email`) and `:170` (More for your profile: `Verify work email`); `client/src/pages/goal/settings/AccountSection.tsx:43` (work-email next step `Add work email`) and `:141` (continuity next step `Add work email`); `client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx:74` (`role === "employee"` next step `Verify work email`); `client/src/pages/goal/seeker-small/GoalLanded.tsx:138` (step 3 `Verify work email`).
- **Where the done panel lands.** `client/src/pages/goal/verify/GoalVerify.tsx:141-143`: `const requestReturnTo = returnTo ? referrerPageReturnTo(returnTo) : "/referrer-setup"; const targetsRequest = /^\/(?:referrer|queue)\?request=\d+$/.test(requestReturnTo); const finishHref = targetsRequest ? requestReturnTo : returnTo || (hasPreferences ? "/referrer-home" : "/referrer-setup");`. `readReturnTo()` (`:62`) reads a safe same-origin `returnTo`; `safeReturnTo` (`client/src/lib/referrerSignIn.ts:40`) accepts any same-origin path with its query, so none of these pages needs a helper change.
- **The sibling gates already do this.** `REFER-verify-gate-return` (D-1436) gave the six standalone referrer pages `/verify?returnTo=<encoded page>`; `REFER-queue-verify-return` (D-1396) gave `/queue?request=<n>` its return; `REFER-drive-verify-return` (D-1600) gave `/drive/:slug` its return; `REFER-verify-company-context` (PR #6417, `58b857ab8`) gave the company page's employee link its company.
- **Pinned tests.** `client/src/pages/profileWork.test.tsx:149` expects `/verify`; `client/src/pages/settings.workEmail.test.tsx:42` expects `/verify`; `client/src/pages/goal/seeker-small/landedGoal.test.tsx:58` and `client/src/pages/landed.test.tsx:153` expect `/verify`; `client/src/pages/goal/seeker-small/suggestCompanyGoal.test.tsx` tests only the seeker role's `Invite someone` link.
- **Not covered** (28 Dec 2026, origin/main `2b3da7e21`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): no row, packet, decision or open pull request names these eight links. `REFER-verify-gate-return` (D-1436) covered only the six standalone referrer pages. Open PRs #4852 (`GoalProfile.tsx`, `GoalSuggestCompany.tsx`, mobile cookie buttons) and #4200 (draft, `GoalLanded.tsx`) touch neither verify link.

## What to build (`owns`)

`client/src/pages/goal/profile/GoalProfile.tsx`, `client/src/pages/profileWork.test.tsx`, `client/src/pages/goal/settings/AccountSection.tsx`, `client/src/pages/settings.workEmail.test.tsx`, `client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx`, `client/src/pages/goal/seeker-small/suggestCompanyGoal.test.tsx`, `client/src/pages/goal/seeker-small/GoalLanded.tsx`, `client/src/pages/goal/seeker-small/landedGoal.test.tsx`, `client/src/pages/landed.test.tsx`, this packet and its row file.

- `GoalProfile.tsx:42,170`: change both links to `/verify?returnTo=%2Fprofile`; update `profileWork.test.tsx:149` (and keep `profileGoal.test.tsx` green).
- `AccountSection.tsx:43,141`: change both links to `/verify?returnTo=${encodeURIComponent("/settings?section=account")}`; update `settings.workEmail.test.tsx:42`.
- `GoalSuggestCompany.tsx:74`: change the employee-role link to `/verify?returnTo=%2Fsuggest-company`; keep the seeker branch's `Invite someone` link `/invite?mode=invite`; add an employee-role case in `suggestCompanyGoal.test.tsx` pinning the link.
- `GoalLanded.tsx:138`: change the link to `/verify?returnTo=%2Flanded`; update `landedGoal.test.tsx:58` and `landed.test.tsx:153`.
- Red-first tests: each updated pin fails on the old `"/verify"` href before the change and passes after; every existing case stays green.
- Keep every label, role, signed-in/signed-out branch, the rest of each page, `GoalVerify.tsx`, `referrerSignIn.ts`, `/referrer-home` and `/referrer-setup` links unchanged.

**Not in scope:** no copy change, no change to `GoalVerify.tsx` or `referrerSignIn.ts`, no change to `/referrer-home`/`/referrer-setup` links, no server, API, schema, migration, route, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the verify link still says **Verify your work email** / **Add work email** and its destination returns the person to the page they opened.
- **Any entry path and account:** each of the four pages at 390 and 1280, signed in unverified; signed-out and verified branches unchanged.
- **Accessibility and phone rules:** href-only change; existing link/button targets keep their 44px phone boxes.
- **Failure stays honest:** the verify page's directory, email, code and resend states are unchanged.

## Acceptance

- Red-first `profileWork.test.tsx`, `settings.workEmail.test.tsx`, `suggestCompanyGoal.test.tsx`, `landedGoal.test.tsx` and `landed.test.tsx` fail before the change and pass after; affected suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with main; required CI green on the exact head (D-082).
- After deploy: on `/profile`, `/settings?section=account`, `/suggest-company` (employee) and `/landed` the verify link opens `/verify?returnTo=<page>` and the done panel's **Continue** returns to that page.
- No server, API, schema, migration, route, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code read 28 Dec 2026 (origin/main `2b3da7e21`): `client/src/pages/goal/profile/GoalProfile.tsx:42,170`; `client/src/pages/goal/settings/AccountSection.tsx:43,141`; `client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx:74`; `client/src/pages/goal/seeker-small/GoalLanded.tsx:138`; `client/src/pages/goal/verify/GoalVerify.tsx:62,141-143`; `client/src/lib/referrerSignIn.ts:40`; `client/src/pages/profileWork.test.tsx:149`; `client/src/pages/settings.workEmail.test.tsx:42`; `client/src/pages/goal/seeker-small/landedGoal.test.tsx:58`; `client/src/pages/landed.test.tsx:153`.
- Decisions and packets: D-3100, D-1436, D-1396, D-1600, D-1281, D-1375, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-verify-page-links-return: in progress — DeepSeek V4.1 Flash · d834 — 2026-12-28 — branch agent/queue/refer-verify-page-links-return.
- REFER-verify-page-links-return: verify — DeepSeek V4.1 Flash 1214 · 4cb9 — 2026-12-28 — branch agent/architect/refer-verify-page-links-return: PR #6555 merged as `84202f5fd` (head `654d2bb59`, every check green: typecheck, 3/3 unit shards, 4/4 e2e shards, build, queue checks, CodeQL). Merged-main code verified: `GoalProfile.tsx:42,170` → `/verify?returnTo=%2Fprofile`; `AccountSection.tsx:43,141` → `/verify?returnTo=${encodeURIComponent("/settings?section=account")}`; `GoalSuggestCompany.tsx:74` employee → `/verify?returnTo=%2Fsuggest-company`; `GoalLanded.tsx:138` → `/verify?returnTo=%2Flanded`; the pinned tests were updated and the focused five files pass 50/50 on `84202f5fd` (`profileWork`, `settings.workEmail`, `suggestCompanyGoal`, `landedGoal`, `landed`). Live acceptance UNVERIFIED: live web and API serve `1b0c31f15` (12:11 UTC), which does not include `84202f5fd` yet; waiting for deploy and a signed-in unverified live readback of the four pages (verify link href and the done panel's Continue). Row left open; carrier moved to `agent/queue/refer-verify-page-links-return-20261228`.
- REFER-verify-page-links-return: done — DeepSeek V4.1 Flash 1214 · d37a — 2026-12-28 — D-942 re-sync of the landed report (PR #6555 merged as `84202f5fd`, head `654d2bb59`; PR #6566 merged as `9480648c6`): merged-main code re-verified on `dbd3e70ce` (`GoalProfile.tsx:42,170` → `/verify?returnTo=%2Fprofile`; `AccountSection.tsx:43,141` → `/verify?returnTo=${encodeURIComponent("/settings?section=account")}`; `GoalSuggestCompany.tsx:74` employee → `/verify?returnTo=%2Fsuggest-company`; `GoalLanded.tsx:138` → `/verify?returnTo=%2Flanded`; pinned tests at `profileWork.test.tsx:149-150`, `settings.workEmail.test.tsx:42`, `suggestCompanyGoal.test.tsx:53`, `landedGoal.test.tsx:58`, `landed.test.tsx:153`). Live API `5e9b158b99afab9e45a105fc83659dd7efdb9631` includes `84202f5fd`; live web meta is still `1b0c31f15` (does not include it), so the signed-in unverified live web readback remains unverified and is recorded here for the deploy watch. Row marked done (D-942); carrier `agent/queue/refer-verify-page-links-return-20261228` unchanged.

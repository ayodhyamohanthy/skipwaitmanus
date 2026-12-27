# REFER-coverage-invite-header-return: a coverage invite link loses its company and invite code on the header Sign in and Give a referral links

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1340.md) · `agent/queue/refer-coverage-invite-header-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker with a waiting referral request at a company with no verified referrer sends a colleague their company-coverage invitation link (`/referrer?company=<domain>&source=coverage&invite=<code>`). The colleague opens it signed out and, instead of the body's buttons, taps the site header's **Sign in** or the shell's **Refer / Give a referral** link. Both open the employer-policy door with no company and no invite code: Sign in goes to `/refer?returnTo=%2Freferrer-setup`, and Refer / Give a referral goes to bare `/refer`. After the work-email sign-in the colleague lands on `/referrer-setup`, the invite code never reaches `verify-work-email`, and the seeker's coverage reward (3 extra referral requests) is never fulfilled. The page's own two buttons keep the link.

## Evidence (27 Dec 2026; main `0315fc751`; live web `30d27af75c9e`, API `85b9eb3f7be3`, read ~13:48Z)

- **Live readback, signed out, 390×844 and 1280×840,** `https://skipwait.me/referrer?company=acme.com&source=coverage&invite=TESTCODE123456` (the shape `coverageInviteUrl` builds, `client/src/components/requests/CoverageInviteSheet.tsx:17`):
  - header **Sign in** (desktop sidebar and phone header) → `/refer?returnTo=%2Freferrer-setup`;
  - desktop sidebar **Refer** and phone bar **Give a referral · Work email only** → `/refer`;
  - body **Set up as a referrer** and **Preview incoming referral requests** → `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com%26source%3Dcoverage%26invite%3DTESTCODE123456` (kept).
- **Header Sign in.** `/referrer` renders in `AppShell` (`client/src/App.tsx:347-349`). `AppShell.tsx:59` computes `referrerDoorHref = referDoorHref(referrerPageReturnTo(`${path}${window.location.search}`))`; `:83` uses it for the signed-out Sign in. `referrerPageReturnTo` (`client/src/lib/referrerSignIn.ts:59-67`) keeps a `/referrer` path only when a valid `request` is present (`referDoorRequestId`) and otherwise returns `/referrer-setup`; `company` and `invite` are dropped.
- **Refer / Give a referral.** `client/src/components/goal/GoalShell.tsx:208` defaults `giveReferralHref = REFER_DOOR_ROUTE` (`/refer`) and renders it at `:304` (desktop rail) and `:364` (phone bar). `AppShell`'s `GoalShell` call (`AppShell.tsx:98-116`) passes no `giveReferralHref`, so a signed-out referrer surface's referrer link opens the door with no `returnTo`.
- **What the code costs the supply loop.** `GoalReferrer.tsx:337-341` reads and normalises `company` (`normalizeAlertDomain`) and `invite` (`/^[A-Za-z0-9_-]{1,64}$/`); `:379-381` stores a safe invite code for `/verify`; `:397` posts `/api/company-referrals/verify-work-email` with `inviteCode`; `GoalReferrerCodeForm.tsx:34-45` copies `invite` out of the sign-in `returnTo` into `sessionStorage["skipwait:company-coverage-invite"]` and removes it when `returnTo` has none. `server/privateReferralRoutes.ts:1034-1044` fulfils the coverage invitation (and rewards the inviting seeker) only when `inviteCode` is in that body. `SUPPLY_REWARD_RULES` (`shared/supplyReward.ts:8-10`): 3 extra referral requests per company, up to 3 companies a month, 90-day expiry. A sign-in returning to `/referrer-setup` carries no code, so the D-064 loop (a waiting request at a no-referrer company brings a verified colleague in) never completes on this path.
- **The body buttons already work.** `GoalReferrer.tsx:329-330` builds `doorHref = referDoorHref(currentPath)`, used at `:491` ("Set up as a referrer") and `:471` ("Preview incoming referral requests").
- **No row or open pull request covers it** (27 Dec 2026, main `0315fc751`; `docs/plans/rows/` checked; 100 open pull requests): `REFER-request-verify-return` (D-1281, merged PR #5984) deliberately keeps only `/referrer?request=<n>`; `SHELL-appshell-signin-return` (D-1322) covers non-referrer AppShell routes; `REFER-coverage-invite-goal-otp` (D-990), `-signed-in` (D-1002), `-sender` (D-1004), `-claim` and `-domain-family` are done and cover the page's own sign-in, verify and sender paths; no open PR touches `client/src/lib/referrerSignIn.ts` or `client/src/components/appShell.test.tsx`. Open PR #5315 touches `AppShell.tsx` for offline chunk reload only.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`** — add `referrerDoorReturnTo` beside `referrerPageReturnTo` (which keeps its D-1281 request-only rule so GoalReferrer's own verify link stays `/verify?company=<domain>`): a valid `request` still wins; otherwise, when the path is `/referrer` and `company` passes `normalizeAlertDomain` (`@shared/alerts`) and `invite` matches `/^[A-Za-z0-9_-]{1,64}$/` (the same rules as `GoalReferrer.tsx:340-341`), return `/referrer?company=<normalised domain>&invite=<code>`. Invalid or missing pairs and every unknown param (including `source`) fall back to `/referrer-setup` as today.
- **`client/src/components/AppShell.tsx`** — use `referrerDoorReturnTo` for `referrerDoorHref` and pass `giveReferralHref={onReferrerSurface ? referrerDoorHref : undefined}` to `GoalShell` (`:98-116`), so the desktop **Refer** and phone **Give a referral** control on a referrer surface open the same door with the same safe return target. Seeker surfaces keep today's `/refer`.
- **`client/src/lib/referrerSignIn.test.ts`** — red-first tests: `referrerDoorReturnTo("/referrer?company=acme.com&source=coverage&invite=abc_123")` → `/referrer?company=acme.com&invite=abc_123`; a malformed company or invite (or one without the other) falls back to `/referrer-setup`; `request=901` still beats a coverage invite; `source` and unknown params are dropped; off-origin and `//host` values stay rejected; `referrerPageReturnTo` still returns `/referrer-setup` for a coverage invite path so the page's own verify link is unchanged.
- **`client/src/pages/loginRule.test.tsx`** — update the D-1281 source pin (`AppShell.tsx`) to the new `referrerDoorReturnTo` call; the work-email-only rule is unchanged.
- **`client/src/components/appShell.test.tsx`** — red-first tests: signed out on `/referrer?company=acme.com&source=coverage&invite=abc_123`, the header Sign in and the shell's give-referral link both point at `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com%26invite%3Dabc_123` (fails before: `/refer?returnTo=%2Freferrer-setup` and `/refer`); on `/referrer` with no query, Sign in and give-referral both stay `/refer?returnTo=%2Freferrer-setup`; on a seeker surface (`/requests`) give-referral stays `/refer` (existing pin).
- **`docs/plans/REFER-coverage-invite-header-return.md`**, **`docs/plans/rows/1619-REFER-coverage-invite-header-return.json`** — row state only.

**Not in scope:** no login rule, API, server route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order change; no copy change; `GoalShell.tsx`, `GoalReferrer.tsx` and the page's own body links are untouched. `AppShell.tsx` is also touched by open PR #5315 (offline chunk reload): whoever lands second merges current main and keeps both.

## 10/10 precheck (D-437)

- **Truth (D-153):** the links now keep the invite the colleague was sent; no new copy.
- **Any entry path:** the body buttons, header Sign in, and desktop/phone Refer / Give a referral all reach the same door with the coverage invite; a plain `/referrer` and `/referrer?request=<n>` behave exactly as today.
- **Phone rules:** no layout or target change (the header links already meet the 44px rule).

## Acceptance

- Red-first tests in `client/src/lib/referrerSignIn.test.ts` and `client/src/components/appShell.test.tsx` fail before the change and pass after; existing pins in both files and `client/src/pages/loginRule.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/lib/referrerSignIn.test.ts client/src/components/appShell.test.tsx client/src/pages/loginRule.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390, signed out: `/referrer?company=acme.com&source=coverage&invite=abc_123` header Sign in, Refer and Give a referral all carry `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com%26invite%3Dabc_123`; `/referrer` with no query keeps `/refer?returnTo=%2Freferrer-setup` on both, and a seeker route keeps `/refer`.
- No login, API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## Sources

- Live read 27 Dec 2026 ~13:48Z at 390×844 and 1280×840, signed out, `https://skipwait.me/referrer?company=acme.com&source=coverage&invite=TESTCODE123456` (web `30d27af75c9e`, API `85b9eb3f7be3`).
- Code on main `0315fc751`: `client/src/App.tsx:347-349`; `client/src/components/AppShell.tsx:59,83,98-116`; `client/src/lib/referrerSignIn.ts:59-67`; `client/src/components/goal/GoalShell.tsx:208,304,364`; `client/src/pages/goal/referrer/GoalReferrer.tsx:329-330,337-341,379-381,397,471,491`; `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:34-45`; `client/src/components/requests/CoverageInviteSheet.tsx:17`; `server/privateReferralRoutes.ts:1034-1044`; `shared/supplyReward.ts:8-10`.
- Tests: `client/src/lib/referrerSignIn.test.ts:113-135`; `client/src/components/appShell.test.tsx`.
- D-064, D-429, D-1004, D-990, D-1002, D-1281, D-1322, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-coverage-invite-header-return: registered by CEO review (D-085, D-515 stand-in, D-064 supply focus) on `docs/ceo-review-refer-coverage-invite-header-return-20261227`; `todo`, no implementation yet.
- REFER-coverage-invite-header-return: in progress — DeepSeek V4.1 Flash 1214 · cc48 — 2026-12-27 — branch agent/queue/refer-coverage-invite-header-return
- REFER-coverage-invite-header-return: done — dbd335851 — DeepSeek V4.1 Flash 1214 · cc48 — 2026-12-27 — `referrerPageReturnTo` keeps a normalised coverage invite (`company` + `invite`, behind `request` precedence), `AppShell` passes `giveReferralHref` on referrer surfaces; red-first 107/107 across referrerSignIn, appShell and loginRule; live readback pending release.

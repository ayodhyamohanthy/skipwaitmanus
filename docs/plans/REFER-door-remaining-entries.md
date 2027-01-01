# REFER-door-remaining-entries: put the employer-policy door on the remaining signed-out referrer pages

**Decision:** D-1017 (CEO review, D-515 stand-in, referrer supply; 21 Dec 2026).
**Row:** `REFER-door-remaining-entries` · Tier 2 · `docs/plans/tasks/1346-REFER-door-remaining-entries.json`.
**Depends on:** `REFER-door-referrer-pages` (D-973), whose branch adds `referDoorHref(returnTo)` beside
`referrerSignInHref` in `client/src/lib/referrerSignIn.ts` and lets `/refer`'s `PolicyCheck.tsx` commit
read the page's safe `returnTo` query. This row carries `dependsOn: REFER-door-referrer-pages` and must
not start until that task is done.

## Finding

`/refer` is the employer-policy door D-508 (5) and D-511 (1) put before every work-email field: the
question "Does your company let you refer someone you haven't worked with?", the drawn Accept/Pass
request and the five employer-rules points. `REFER-door` (D-514) built `/refer`; `REFER-door-entries`
(D-948) routed the company-page invitation, the worldwide page, the loading fallback, the demand
line/list and the shell's "Give a referral" link through it; `REFER-door-referrer-pages` (D-973, in
progress) covers `/referrer`, `/referrer/impact`, `/verify`, `/post-opportunity`, the landing footer,
the explore lists, `/how-it-works` and the public snapshots; `REFER-door-invite-links` (D-987, in
progress) covers `/r/:token` and `/request-share/:token`.

The remaining signed-out referrer entries still go straight to `referrerSignInHref` (the work-email
sign-in) and never show the door. Code read 21 Dec 2026 (main `8892c4d56`):

- **`/referrer-home`** — `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:220`: the signed-out
  "Sign in with work email" link is `referrerSignInHref("/referrer-home")`. The passkey link beside it
  (`ReferrerPasskeySignInLink returnTo="/referrer-home"`) stays.
- **`/referrer-setup`** — `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:192`: the
  signed-out "Sign in with work email" link is `referrerSignInHref("/referrer-setup")`.
- **`/queue`** — `client/src/pages/MyCompanyInbox.tsx:307`: the signed-out "Use company email" link is
  `referrerSignInHref("/queue")`.
- **`/inbox`** — `client/src/pages/goal/inbox/GoalInbox.tsx:151`: "Give referrals? You can sign in with
  your work email." links `referrerSignInHref("/inbox")`.
- **`/referrer/find-candidates`** — `client/src/pages/goal/referrer/FindCandidates.tsx:311`: the
  signed-out "Sign in" link is `referrerSignInHref("/referrer/find-candidates")`.
- **`/referrer/wall-link`** — `client/src/pages/goal/wall-link/GoalWallLink.tsx:85`: the signed-out
  "Sign in with your work email" link is `referrerSignInHref("/referrer/wall-link")`.
- **`/verified-history`** — `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:125`: the
  signed-out "Sign in with your work email" link is `referrerSignInHref("/verified-history")`.
- **`/drives/new`** — `client/src/pages/goal/drives/GoalCreateDrive.tsx:224`: the signed-out "Verify
  your work email" link is `referrerSignInHref("/drives/new")`.
- **`/drive/:slug`** — `client/src/pages/goal/drives/GoalReferralDrive.tsx:163`: the signed-out
  "Co-host this drive (colleagues at {companyName})" link is `referrerSignInHref(`/drive/${drive.slug}`)`.
- **`/email-review/:linkToken`** — `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:311`:
  the signed-out "Sign in with work email" link is `referrerSignInHref(returnTo)`.
- **`/invite?mode=invite`** — `client/src/pages/goal/invite/GoalInvite.tsx:42`: the signed-out "Sign in
  with work email" link is `referrerSignInHref("/invite?mode=invite")`.
- **`/premium`** — `client/src/pages/goal/premium/GoalPremium.tsx:71`: the signed-out referrer "Sign in
  to confirm payment" link is `referrerSignInHref(`/premium${search}`)`.
- **`/conversation/:id`** — `client/src/pages/conversation/SeekerConversation.tsx:288`:
  `workEmailHref = referrerSignInHref(conversationPath)` feeds the `from=inbox` gate (`:301`) and the
  shared gate's "Give referrals?" link (`:311`).
- **`/company/claim`** — `client/src/pages/CompanyClaim.tsx:91`: "Want to give referrals instead?
  Verify your work email" links `referrerSignInHref()`.
- **Guide pages** — `client/src/pages/goal/policy/GoalGuidePage.tsx:63`:
  `signInHref={guide.callout ? referrerSignInHref() : undefined}` on the referrer callout guides.
- **Goal shell** — `client/src/components/goal/GoalAppShell.tsx:63`: the signed-out "Sign in" on a
  referrer surface is `referrerSignInHref()`.
- **Seeker sign-in page's "Give referrals?" links** — `client/src/components/seeker-sign-in/CheckEmailStep.tsx:26`,
  `client/src/components/seeker-sign-in/PasswordForm.tsx:100`,
  `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:144` and
  `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:251,328` all link `referrerSignInHref()`.

Live 21 Dec 2026: the live `assets/ReferrerHome-Bqr8DHK3.js` bundle renders the signed-out `/referrer-home`
link as `href: Ze("/referrer-home")` (the work-email sign-in helper) with `returnTo:"/referrer-home"`, and
the live `assets/GoalInbox-7Ia3ezPq.js` bundle renders the `/inbox` line as `href: Q("/inbox")`; neither
names `/refer`.

No open row or pull request covers these entries: `REFER-door-referrer-pages` (D-973) owns neither
`GoalReferrerHome.tsx`, `GoalReferrerSetup.tsx`, `MyCompanyInbox.tsx`, `GoalInbox.tsx`,
`FindCandidates.tsx`, `GoalWallLink.tsx`, `GoalVerifiedHistory.tsx`, `GoalCreateDrive.tsx`,
`GoalReferralDrive.tsx`, `GoalEmailReviewAction.tsx`, `GoalInvite.tsx`, `GoalPremium.tsx`,
`SeekerConversation.tsx`, `CompanyClaim.tsx`, `GoalGuidePage.tsx`, `GoalAppShell.tsx` nor the seeker
sign-in components; `REFER-door-invite-links` (D-987) owns only `AskInviteLink.tsx` and
`RequestShare.tsx`; `REFER-surface-signin-intent` (D-721) owns `AppShell.tsx` and `FindCandidates.tsx`
for the seeker-vs-work-email sign-in choice (not the door); `REFER-inbox-home-stepup` (D-901),
`REFER-queue-email-promise` (D-824), `REFER-queue-routing-unknown` (D-996), `REFER-copy-failure-message`
(D-998), `REFER-review-link-dead-end`, `REFER-email-review-evidence`, `REFER-home-share-profile-link`
(D-992), `ENTRY-wall-link` (D-928), `COMPANY-claim-referrer-path` and `OUTCOME-capture-wire` (D-985)
are different defects on some of the same files. Board and open PR findings checked 21 Dec 2026.

## Owner direction and prior decisions

- **D-508 (5):** the employer-policy choice comes before the work-email field, not after it.
- **D-511 (1):** a "No" answer is not offered sign-in; the door's pass state stands.
- **D-514:** the `/refer` door and its copy; **D-948:** the same door on the other signed-out entries.
- **D-973 (in progress):** adds `referDoorHref(returnTo = "/referrer-setup")` and consumes a safe
  `returnTo` at the `/refer` commit. This row consumes that helper; it does not reimplement the door.
- **D-030:** work-email-only sign-in and its verification gates stay unchanged; passkey links stay.

## What to build (`owns`)

1. **Import `referDoorHref` from `@/lib/referrerSignIn`** once `REFER-door-referrer-pages` lands it, and
   replace each `referrerSignInHref(...)` call above with `referDoorHref(...)` using the same safe
   same-origin `returnTo` path (the current path plus search where the page already preserves it):
   - `GoalReferrerHome.tsx:220` → `referDoorHref("/referrer-home")`.
   - `GoalReferrerSetup.tsx:192` → `referDoorHref("/referrer-setup")`.
   - `MyCompanyInbox.tsx:307` → `referDoorHref("/queue")`.
   - `GoalInbox.tsx:151` → `referDoorHref("/inbox")`.
   - `FindCandidates.tsx:311` → `referDoorHref("/referrer/find-candidates")`.
   - `GoalWallLink.tsx:85` → `referDoorHref("/referrer/wall-link")`.
   - `GoalVerifiedHistory.tsx:125` → `referDoorHref("/verified-history")`.
   - `GoalCreateDrive.tsx:224` → `referDoorHref("/drives/new")`.
   - `GoalReferralDrive.tsx:163` → `referDoorHref(`/drive/${drive.slug}`)`.
   - `GoalEmailReviewAction.tsx:311` → `referDoorHref(returnTo)`.
   - `GoalInvite.tsx:42` → `referDoorHref("/invite?mode=invite")`.
   - `GoalPremium.tsx:71` → `referDoorHref(`/premium${search}`)`.
   - `SeekerConversation.tsx:288` → `referDoorHref(conversationPath)`.
   - `CompanyClaim.tsx:91` → `referDoorHref()`.
   - `GoalGuidePage.tsx:63` → `referDoorHref()`.
   - `GoalAppShell.tsx:63` → `onReferrerSurface ? referDoorHref() : "/sign-in"`.
   - `CheckEmailStep.tsx:26`, `PasswordForm.tsx:100`, `GoalSeekerEmailCode.tsx:144`,
     `GoalSeekerForm.tsx:251,328` → `referDoorHref()`.
2. **Keep every other branch unchanged:** the signed-in referrer gates (`unverified` → `/verify`,
   `code_required` → `GoalWorkEmailStepUp`, `verified` states), the `ReferrerPasskeySignInLink`
   passkey links, the seeker sign-in primary actions, the `/invite?mode=request` seeker branch, the
   `/premium` seeker branch, the `/drive/:slug` public page, the `/company/claim` seeker sign-in, and
   every label, layout and copy line.
3. **Remove the now-unused `referrerSignInHref` import** from each edited file (keep it where another
   call still uses it).
4. **Do not copy the helper.** `referDoorHref`, its tests and its safe `returnTo` handling stay with
   `REFER-door-referrer-pages`. Do not edit `client/src/lib/referrerSignIn.ts`,
   `client/src/components/refer/PolicyCheck.tsx`, `/refer`, or any D-973/D-987 page here.
5. **Shared files:** several of these files are also owned by open rows (`GoalReferrerHome.tsx`,
   `GoalInbox.tsx`, `MyCompanyInbox.tsx`, `FindCandidates.tsx`, `GoalWallLink.tsx`,
   `GoalCreateDrive.tsx`, `GoalEmailReviewAction.tsx`, `SeekerConversation.tsx`, `CompanyClaim.tsx`,
   `GoalAppShell.tsx`). Keep the edit to the one href per file and merge `origin/main` before landing
   (D-309/D-314).

## Red-first tests and proof

- Update the pins to the door URL (`/refer?returnTo=<encoded path>`) and add a signed-in branch check
  where the page has one:
  - `client/src/pages/referrerHomeGoal.test.tsx` (`:259`), `client/src/pages/referrerHome.test.tsx`
    (`:215`), `client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx` (`:126`),
    `client/src/pages/referrerSetup.test.tsx` (`:243`);
  - `client/src/pages/myCompanyInbox.goalReview.test.tsx` (`:354`) and
    `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx` (`:481,492,503`);
  - `client/src/pages/inboxGoal.test.tsx` (`:251`), `client/src/pages/goal/referrer/findCandidates.test.tsx`
    (`:142`), `client/src/pages/goal/wall-link/GoalWallLink.test.tsx` (`:55`),
    `client/src/pages/goal/verified-history/verifiedHistory.test.tsx` (`:51`),
    `client/src/pages/goal/drives/referralDrives.test.tsx` (`:126,244`),
    `client/src/pages/goal/email-review/goalEmailReview.test.tsx` (`:74,96`),
    `client/src/pages/goal/invite/goalInvite.test.tsx` (`:63`), `client/src/pages/premiumGoal.test.tsx`
    (`:199`), `client/src/pages/referralConversation.test.tsx` (`:107,128`),
    `client/src/pages/CompanyClaim.test.tsx` (`:35`), `client/src/pages/goal/policy/guideNextStep.test.tsx`
    (`:84`), `client/src/components/goal/goalAppShell.signOut.test.tsx` (`:73-81`),
    `client/src/components/seekerSignIn.test.tsx` (`:187,220`) and
    `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx` (`:269`).
- Focused proof: the Vitest files above, `pnpm check`, `pnpm build`; the landing PR's required CI
  covers the remaining D-370 checks.
- User-facing evidence: 1280 and 390 signed-out captures of `/referrer-home`, `/queue`, `/inbox` and
  `/referrer-setup` with the door link in place (under
  `design/goal-ui/captures/refer-door-remaining-entries/**`). If a valid token is not available locally,
  use the existing page-test fixtures and record the capture source; do not add a fixture route.
- No live server, API, schema, migration, switch or environment change. No owner approval, spend or
  owner token is needed.

## Never

- Offer personal email, social or password sign-in on `/refer` or any referrer entry (D-030); change
  `referrerSignInHref` or `safeReturnTo` semantics; change the passkey links.
- Change the signed-in referrer gates, the `/verify` flow, the post-opportunity `unverified` path
  (D-919), the `/invite?mode=request` seeker branch, the `/premium` seeker branch or the `/company/claim`
  seeker sign-in.
- Reopen `/refer`'s "No" answer, its copy, its telemetry or its header Sign in.
- Add a route or open redirect: use the existing `/refer` page and its safe `returnTo` query.
  No server, API shape, schema, migration, switch, environment key, dependency, price, money, login
  method, identity, privacy, legal or ranking-order change.

## Status

- `REFER-door-remaining-entries`: done — bd841bbec — DeepSeek V4.1 Flash 1214 · 9291 — 2026-12-22 — branch agent/queue/refer-door-remaining-entries. Landing takeover (D-085): merged origin/main (resolved the MyCompanyInbox.tsx import conflict keeping main's new imports and `referDoorHref`); the 20 signed-out entries route through `referDoorHref`; focused 20 files / 450 tests pass; full local vitest 30,937 passed / 70 skipped with 5 failed files that are the 4 known macOS script flakes (`branchHygiene`, `classifyCiChange`, `syncClone`, `syncTidy`) and 1 load flake that passes alone (`referHandoffRoutes` 27/27); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; captures at 390x844 and 1280x900 in `design/goal-ui/captures/refer-door-remaining-entries/` (door link found, href matches `/refer?returnTo=...`, 0 overflow).
- `REFER-door-remaining-entries`: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 2ec7 — 2026-12-22 — branch agent/queue/refer-door-remaining-entries. Started ahead of its dependency (D-315): `REFER-door-referrer-pages` is still in progress (PR #4198 green, held by the red live release) and `referDoorHref` is not on main yet; red-first test pins are pushed, the page changes wait for the helper to land.
- `REFER-door-remaining-entries`: take over — Kimi k3.1 pro · 2393 — 22 Dec 2026 — branch agent/queue/refer-door-remaining-entries — refreshed the built-ahead draft (D-407 (4)): merged origin/main, carried the D-973 `referDoorHref` helper ahead of its landing, routed the 20 signed-out entries through the door and updated the sign-in rule and signed-out step-up pins; head 8f48310eb (PR #4452), typecheck, build and unit shards green, main's own referral-title e2e red in shard 3/4; unverified live, not landed (depends on REFER-door-referrer-pages).
- `REFER-door-remaining-entries`: take over — DeepSeek V4.1 Flash 1214 · 4348 — 22 Dec 2026 — branch agent/queue/refer-door-remaining-entries — kept the built-ahead draft current (D-407 (4)): merged origin/main (188 commits; resolved the CompanyClaim.tsx import conflict keeping the door link and main's SEO imports), pnpm check, 24 focused Vitest files (491 tests), design-token audit, migration lint, deploy triggers and pnpm build green; head 43c5857b5 (PR #4452); unverified live, not landed (depends on REFER-door-referrer-pages).

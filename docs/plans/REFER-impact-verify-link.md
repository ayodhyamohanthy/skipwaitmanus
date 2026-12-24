# REFER-impact-verify-link: the signed-in unverified referrer impact page sends "Add work email" to the standalone sign-in instead of `/verify`

| Field | Value |
|---|---|
| Task / tier | `REFER-impact-verify-link` / Tier 2 |
| Lane / branch | `refer-impact-verify-link` / `agent/queue/refer-impact-verify-link` |
| Packet | `docs/plans/REFER-impact-verify-link.md` |
| Checked | main `d6cb39af9`, live web `cb156940c`, D-882 |
| Depends on | none |

## Why

`/referrer/impact` is a referrer workspace surface: the `/referrer` desk shows the
`GoalWorkspaceNav` and a "Your private impact" link to it (`client/src/pages/goal/referrer/GoalReferrer.tsx:446-447`),
and the page renders the same workspace nav for every signed-in account
(`client/src/pages/goal/referrer/GoalReferrerImpact.tsx:44-48`). For a signed-in account without a verified work
email (a seeker account, or a referrer between employers), the page shows the "Verify your work email." card whose
only action is "Add work email" — and that action links to the standalone work-email sign-in:

```tsx
// client/src/pages/goal/referrer/GoalReferrerImpact.tsx:106-115
if (!hasVerifiedWorkEmail) {
  ...
  <h2 ...>Verify your work email.</h2>
  <p ...>Confirm a company email with a one-time code to unlock your private referral impact.</p>
  <div className="mt-5"><GoalButton variant="primary" asChild>
    <Link href={referrerSignInHref("/referrer/impact")}>Add work email<ArrowRight ... /></Link>
  </GoalButton></div>
```

`referrerSignInHref("/referrer/impact")` is `/sign-in?intent=referrer&returnTo=%2Freferrer%2Fimpact` — the
standalone work-email code sign-in. Completing that code calls `/api/auth/otp/verify`, which resolves the work
email to its canonical account and mints a session for that account (`server/_core/otpLogin.ts:124-190`); it does
not add the work email to the account the person is already signed in with. That is the "standalone code sign-in
(that would make another account)" path D-057/D-245 warns against (`client/src/components/goal/GoalWorkEmailStepUp.tsx:1-5`).

Every other signed-in unverified referrer surface sends the same action to the in-portal enrollment `/verify`,
which uses `/api/work-email/otp/send|verify` and `/api/company-referrals/verify-work-email` to add the work email
to the current account (`client/src/components/verify/verifyApi.ts`):

| Surface | Signed-in unverified action | Destination |
|---|---|---|
| Referral queue (`client/src/pages/MyCompanyInbox.tsx:317`) | "Add work email" | `/verify` |
| Referrer home (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:256-257`) | "Verify work email" | `/verify` |
| Referrer setup (`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:220`) | "Verify work email" | `/verify` |
| `/referrer` desk (`client/src/pages/goal/referrer/GoalReferrer.tsx:87`) | "Verify your work email" | `/verify` |
| Settings (`client/src/pages/goal/settings/AccountSection.tsx:43`) | "Add work email" | `/verify` |
| **`/referrer/impact`** (`GoalReferrerImpact.tsx:114`) | **"Add work email"** | **`/sign-in?intent=referrer&returnTo=%2Freferrer%2Fimpact`** |

The impact page's own test names the intended destination: "routes signed-in members without a verified work email
to the work-email setup" (`client/src/pages/referrerImpact.test.tsx:43`), but asserts the sign-in href at `:49`.
The continuity test only checks the link exists (`client/src/pages/goal/referrer/referrerImpactContinuity.test.tsx:76`).

### Evidence (main `d6cb39af9`, live web `cb156940c`, 20 Dec 2026)

- Live signed-out `https://skipwait.me/referrer/impact` at 390: "Sign in with your work email to see your referral
  impact." with "Sign in with work email" → `/sign-in?intent=referrer&returnTo=%2Freferrer%2Fimpact` and "Use a
  passkey" (the signed-out gate is correct and stays unchanged).
- Live `assets/ReferrerImpact-Dbbkr3jc.js` loads `assets/GoalReferrerImpact-DEDbW06-.js`; that chunk renders the
  signed-in unverified branch ("Verify your work email." / "Confirm a company email with a one-time code to unlock
  your private referral impact.") with `Add work email` linking to `H("/referrer/impact")`, where `H` is
  `referrerSignInHref` (`function ph(e="/referrer-setup"){return "/sign-in?"+new URLSearchParams({intent:"referrer",returnTo:Kue(e)})}`
  in `assets/index-Dqhz9G6U.js`).
- Live `assets/MyCompanyInbox-DVoui0dz.js` carries "Add work email" and "Verify your work email." — the queue's
  unverified state uses `go("/verify")` on main (`MyCompanyInbox.tsx:317`).
- Live `/sign-in?intent=referrer` at 390 shows the standalone work-email code form ("Sign in with your work email."
  / "We'll send a code to confirm you work there." / "Send my code" / "Sign in with password instead").
- Code on main `d6cb39af9`: `GoalReferrerImpact.tsx:106-115`; `GoalReferrer.tsx:446-447`;
  `MyCompanyInbox.tsx:317`; `GoalReferrerHome.tsx:256-257`; `GoalReferrerSetup.tsx:220`;
  `AccountSection.tsx:43`; `GoalVerify.tsx` + `verifyApi.ts`; `server/_core/otpLogin.ts:124-190`;
  `GoalWorkEmailStepUp.tsx:1-5`; `referrerImpact.test.tsx:43-50`; `referrerImpactContinuity.test.tsx:76`.

### Duplicate check

Board and open pull requests checked 20 Dec 2026: no open row or PR covers the impact page's "Add work email"
destination. `REFER-surface-signin-intent` (D-721) covers the signed-out AppShell and Find candidates sign-in;
`REFER-review-link-dead-end` (open PR #3474) covers `/email-review/:token`; `REFER-home-share-profile-link`
(open PR #3988) and `REFER-home-public-ref` (open PR #3990) cover the referrer home empty state and ref;
`REFER-conversation-back-link` (D-853) covers the conversation return path. None changes the signed-in unverified
impact page's "Add work email" link.

**Related surface, not covered by this row:** `/post-opportunity` merges `signed-out` and `unverified` in one
branch and uses `referrerSignInHref("/post-opportunity")` for both (`client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:96-106`),
so a signed-in unverified user there also reaches the standalone sign-in. That is an employer/opportunity posting
surface, not the referrer journey; it is noted here for a future row and is not part of this row's `owns`.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrerImpact.tsx`**: in the signed-in unverified branch (`:106-115`),
  change the "Add work email" link from `referrerSignInHref("/referrer/impact")` to `/verify`. Keep the signed-out
  gate (`:95`) on `referrerSignInHref("/referrer/impact")` and the passkey link unchanged. Keep the copy
  ("Verify your work email." / "Confirm a company email with a one-time code to unlock your private referral
  impact." / "Add work email") and the one primary action.
- **`client/src/pages/referrerImpact.test.tsx`**: update the signed-in unverified test (`:43-50`) to assert the
  "Add work email" link href is `/verify`; keep the signed-out test (`:37`) asserting
  `referrerSignInHref("/referrer/impact")`. Add a red-first assertion that the signed-in unverified page does not
  link to `/sign-in`.
- **`client/src/pages/goal/referrer/referrerImpactContinuity.test.tsx`**: assert the "Add work email" link href is
  `/verify` in the gap state (`:76`).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No server, schema, migration, API shape, route, switch, environment key, dependency, provider, price, money,
login, identity, privacy, legal-text or ranking-order change. No sign-in rule change: the signed-out gate still
uses `referrerSignInHref`; only the signed-in unverified account's add-work-email destination changes to the
existing in-portal `/verify` enrollment.

## 10/10 precheck (D-437)

- Any signed-in account without a verified work email opening `/referrer/impact` on desktop or phone taps "Add
  work email" and lands on `/verify`, where the one-time code adds the work email to the account they are already
  signed in with; their existing account history is not left behind.
- Truth: the button says "Add work email" and the destination is the add-work-email flow; a signed-out visitor
  still sees the work-email sign-in gate.
- Device: the card, button and copy are unchanged; only the link destination changes. Keyboard and screen-reader
  users reach the same `/verify` link.
- Failure stays honest: `/verify` already handles send/verify/enroll errors, offline and retry; no new state.
- No new cost or risk: one link destination and focused regression tests; no new dependency or API.

## Acceptance

- Red-first tests in `client/src/pages/referrerImpact.test.tsx` and
  `client/src/pages/goal/referrer/referrerImpactContinuity.test.tsx`: a signed-in unverified account on
  `/referrer/impact` sees "Add work email" linking to `/verify` and no `/sign-in` link; the signed-out gate still
  links to `referrerSignInHref("/referrer/impact")`; the verified and `code_required` states are unchanged.
- Affected referrer impact, continuity, queue, home, setup, verify and settings suites pass; `pnpm check`,
  `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `/referrer/impact` signed-out still shows the work-email sign-in gate; the signed-in
  unverified state's "Add work email" link points to `/verify` (code/chunk readback on the live web SHA).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (live web `cb156940c`): signed-out `https://skipwait.me/referrer/impact` at 390;
  `assets/index-Dqhz9G6U.js` → `assets/ReferrerImpact-Dbbkr3jc.js` → `assets/GoalReferrerImpact-DEDbW06-.js`
  ("Add work email" → `H("/referrer/impact")`); `assets/MyCompanyInbox-DVoui0dz.js` ("Add work email" /
  "Verify your work email."); `https://skipwait.me/sign-in?intent=referrer` at 390.
- Code on main `d6cb39af9`: `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:95,106-115`;
  `client/src/pages/goal/referrer/GoalReferrer.tsx:87,446-447`; `client/src/pages/MyCompanyInbox.tsx:317`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:256-257`;
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:220`;
  `client/src/pages/goal/settings/AccountSection.tsx:43`; `client/src/components/verify/verifyApi.ts`;
  `server/_core/otpLogin.ts:124-190`; `client/src/components/goal/GoalWorkEmailStepUp.tsx:1-5`;
  `client/src/pages/referrerImpact.test.tsx:37,43-50`;
  `client/src/pages/goal/referrer/referrerImpactContinuity.test.tsx:76`;
  `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:96-106`.
- D-057, D-245, D-494, D-721, D-853, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-impact-verify-link: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/refer-impact-verify-link. Built: `GoalReferrerImpact.tsx` signed-in unverified "Add work email" link now points at `/verify` (the signed-out gate keeps `referrerSignInHref("/referrer/impact")` and the passkey link; copy and one primary action unchanged). Tests: `referrerImpact.test.tsx` (signed-in unverified asserts `/verify` and not `/sign-in`; signed-out still asserts the sign-in href), `referrerImpactContinuity.test.tsx` (gap state asserts `/verify`), `referrerGoal.test.tsx` (updated the old sign-in-href assertion to `/verify`). Focused `referrerImpact` + `referrerImpactContinuity` + `referrerGoal` 31/31; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` green; full local vitest 27,221 passed / 70 skipped with 13 failures: 4 macOS script tests, 8 parallel-load flakes passing alone, and the pre-existing date-dependent `server/supplyReward.test.ts` "serves the same summary through the database wrapper" (fixture NOW 2026-12-15 vs real clock 2026-12-20; unrelated to this client-only change).

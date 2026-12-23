# REFER-verify-link-remaining: the remaining signed-in unverified referrer surfaces send "Verify your work email" to the standalone sign-in instead of /verify

| Field | Value |
|---|---|
| Task / tier | `REFER-verify-link-remaining` / Tier 2 |
| Lane / branch | `refer-verify-link-remaining` / `agent/queue/refer-verify-link-remaining` |
| Packet | `docs/plans/REFER-verify-link-remaining.md` |
| Checked | main `305270667`, D-919 |
| Depends on | none |

## Why

D-882 (`REFER-impact-verify-link`) fixed the signed-in unverified `/referrer/impact` page: its
"Add work email" action sent a signed-in account without a verified work email to the standalone
work-email sign-in (`referrerSignInHref`, `/sign-in?intent=referrer&returnTo=...`) instead of the
in-portal `/verify` enrollment. Completing the standalone code sign-in resolves the work email to
its canonical account and mints a session for that account (`server/_core/otpLogin.ts`), not the
account the person is already signed in with — the "standalone code sign-in (that would make
another account)" path D-057/D-245 warns against. Every other signed-in unverified referrer surface
sends the same action to `/verify` (queue, referrer home, setup, `/referrer` desk, settings).

Two referrer surfaces still send a signed-in unverified account to the standalone sign-in:

- **`/referrer/wall-link`** (`client/src/pages/goal/wall-link/GoalWallLink.tsx:82-85`): the
  `!isSignedIn` branch (line 83) correctly uses `referrerSignInHref("/referrer/wall-link")`, but the
  `!verified` branch (line 85) — a signed-in account whose work email is not verified — renders
  "Verify your work email" with the same `referrerSignInHref("/referrer/wall-link")` href. The page
  is the referrer's opt-in public referrals link control (D-568 (3)(c), (4)), routed at
  `client/src/App.tsx:239`, and its server routes require a verified work email
  (`server/wallReferrerLinkRoutes.ts:150`).
- **`/post-opportunity`** (`client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:96-106`):
  the access gate merges `access.status === "signed-out" || access.status === "unverified"` into one
  branch and renders "Verify work email" with `referrerSignInHref("/post-opportunity")` for both
  (line 105). A signed-in unverified account therefore goes to the standalone sign-in instead of
  `/verify`. D-882's packet already noted this surface as a related gap for a future row
  (`docs/plans/REFER-impact-verify-link.md`, "Related surface, not covered by this row").

What a referrer hits: a signed-in account without a verified work email (a seeker account, or a
referrer between employers) opens `/referrer/wall-link` or `/post-opportunity`, presses "Verify
your work email" / "Verify work email", and lands on the standalone work-email code sign-in; the
code signs them into the work-email account instead of adding the work email to the account they
are already using, leaving their existing history behind.

No open row or pull request covers it: `REFER-impact-verify-link` (D-882) is the impact page only
and its packet names `/post-opportunity` as out of scope; `REFER-phone-referrer-home-link` (D-894)
is the phone account-menu entry; `REFER-password-signin-landing` (D-913) is the `/referrer` dialog
password landing; `REFER-employee-header-signin` (D-909) is the header Sign in on the referrer door
and employee guides; `ENTRY-live-pages` (D-891) added account-menu entries for other pages; the
remaining open referrer rows cover other surfaces (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/wall-link/GoalWallLink.tsx`**: in the `!verified` branch (line 84-85),
  change the "Verify your work email" link from `referrerSignInHref("/referrer/wall-link")` to
  `/verify`. Keep the signed-out branch (line 83) on `referrerSignInHref("/referrer/wall-link")`,
  and keep the copy, the `GoalAppShell` frame and every other state unchanged.
- **`client/src/pages/goal/wall-link/GoalWallLink.test.tsx`** (new, red first): a signed-in
  unverified account sees "Verify your work email" linking to `/verify` and no `/sign-in` link; a
  signed-out visitor still sees "Sign in with your work email" linking to
  `referrerSignInHref("/referrer/wall-link")`; the verified state is unchanged.
- **`client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx`**: split the merged
  `signed-out || unverified` gate (line 96) so a signed-out visitor keeps
  `referrerSignInHref("/post-opportunity")` and a signed-in unverified account links to `/verify`;
  keep the copy, heading, lock icon and every other state unchanged.
- **`client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx`**: update the unverified
  test (lines 56-64) to assert the "Verify work email" link href is `/verify` and not `/sign-in`;
  keep the signed-out test (lines 66-74) asserting the sign-in href; keep the step-up and wizard
  tests green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1288-REFER-verify-link-remaining.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. No sign-in rule change: the
signed-out gates still use `referrerSignInHref`; only the signed-in unverified accounts' verify
destination changes to the existing in-portal `/verify` enrollment.

## 10/10 precheck (D-437)

- **Any signed-in account without a verified work email** opening `/referrer/wall-link` or
  `/post-opportunity` on desktop or phone taps the verify action and lands on `/verify`, where the
  one-time code adds the work email to the account they are already signed in with.
- **Truth:** the button says "Verify your work email" / "Verify work email" and the destination is
  the add-work-email flow; a signed-out visitor still sees the work-email sign-in gate.
- **Keyboard and screen reader:** the same links and labels; only the destination changes.
- **Failure stays honest:** `/verify` already handles send/verify/enroll errors, offline and retry.
- **No new cost or risk:** two link destinations and focused regression tests.

## Acceptance

- Red-first tests in `client/src/pages/goal/wall-link/GoalWallLink.test.tsx` and
  `client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx`: a signed-in unverified
  account on each page sees the verify link pointing at `/verify` and no `/sign-in` link; the
  signed-out gates still link to `referrerSignInHref(...)`; verified and `code_required` states are
  unchanged.
- Affected wall-link, post-opportunity, referrer impact, queue, home, setup, verify and settings
  suites pass; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build`
  pass; required CI green on the exact head (D-082).
- After deploy, a signed-in unverified account on `/referrer/wall-link` and `/post-opportunity` at
  1280 and 390 sees the verify link pointing at `/verify`; signed-out visitors still see the
  work-email sign-in gate.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 20 Dec 2026 (main `305270667`):
  `client/src/pages/goal/wall-link/GoalWallLink.tsx:79-90`;
  `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:92-108`;
  `client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx:56-74`;
  `client/src/App.tsx:239`;
  `server/wallReferrerLinkRoutes.ts:150`;
  `docs/plans/REFER-impact-verify-link.md` (D-882, including its "Related surface" note).
- D-882, D-057, D-245, D-030, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-verify-link-remaining: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 4caa — 2026-12-20 — branch agent/queue/refer-verify-link-remaining — built: GoalWallLink !verified link and GoalPostOpportunity unverified gate link now point at /verify while signed-out gates keep referrerSignInHref; red-first GoalWallLink.test.tsx and updated goalPostOpportunity.test.tsx fail before then pass; 15 affected suites 207/207, pnpm check, design-token audit, migration lint, deploy triggers and build OK; PR pending

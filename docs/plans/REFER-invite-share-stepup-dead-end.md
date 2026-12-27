# REFER-invite-share-stepup-dead-end: a signed-in account without a verified work email is a dead end on a shared request or a direct invite

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1333.md) · `agent/queue/refer-invite-share-stepup-dead-end` · no dependencies. Implementation needs a separate assignment.

**Human:** A person who already has a SkipWait account (usually a seeker account, signed in with a personal email) opens a friend's shared waiting request (`/request-share/<token>`) or a direct referral invite (`/r/<token>`). The page lets them click "Continue to review" / "Take this referral request"; the server refuses the action with `403 work_email_code_required`, and the page then tells them a verified work email is needed — with nothing to press. On `/r/<token>` the sentence is rendered "This link needs a verified work email at ." because the company comes from fields only a verified account has; and if the work-email access check fails, both pages sit on "Checking your work email…" forever with no retry. The sibling review-link page (`/email-review/<token>`) was given both the retry and a "Verify your work email" link by `D-057-stepup-access-error`; these two islands were left out.

## Evidence (27 Dec 2026, main `e2bc1099774906f16ab97fd2401aeb0e74aaaa3f`)

- **`/request-share/:token`** (`client/src/App.tsx:215`; `client/src/pages/RequestShare.tsx`):
  - Signed in, the page shows "Continue to review" (`:176`). `resolve()` (`:101-116`) posts `/api/request-shares/:token/resolve`; `403 work_email_code_required` sets `codeRequired` (`:110`) and renders `ShareStepUp` (`:46-62`).
  - `ShareStepUp` reads `/api/company-referrals/access` (`:48-54`). `:59` returns "Checking your work email…" whenever `!access || accessQuery.isFetching`; a failed read (`isError` after `retry: 1`, no data, not fetching) therefore renders "Checking your work email…" forever with no retry. `:60` returns `<p role="alert">This share link needs a verified work email at the company that requested it.</p>` with no button, link or other next step (the page is inside `PageFrame`, whose only control is the home logo).
  - `client/src/pages/requestShare.test.tsx` (114 lines) tests the signed-out, review, waiting, held and unavailable outcomes; it has no test of the 403 branch.
- **`/r/:token`** (`client/src/App.tsx:214`; `client/src/pages/AskInviteLink.tsx`):
  - Signed in, the page shows "Take this referral request" (`:248`). `claim()` (`:177-212`) posts `/api/ask-invites/:token/claim`; `403 work_email_code_required` sets `claimError = "code_required"` (`:196-197`) and renders `ClaimStepUp` (`:108-125`).
  - `ClaimStepUp` has the same `:122` "Checking your work email…" forever state on a failed access read. `:123` returns `<p role="alert">This link needs a verified work email at {access.companyName || access.domain}.</p>` with no next step.
  - For a real unverified account the server's `/api/company-referrals/access` returns `workEmailDomain: null, companyName: null` (`server/privateReferralRoutes.ts:1420-1424`, `loadAccess` reads a verified access row; `:1454` sets `codeRequired` only when `verifiedCompanyAccess` is true). `toCompanyAccess` (`client/src/components/referrer-home/referrerApi.ts:78-83`) maps that to `domain: ""`, so the sentence renders "This link needs a verified work email at ." The existing test (`client/src/pages/AskInviteLink.test.tsx:200-210`) mocks `{ verified: false, domain: "acme.com", companyName: "Acme" }` — a shape the endpoint never returns for an unverified account — so it pins the mocked company instead of the real one.
- **Why the 403 is the answer for that account.** `POST /api/ask-invites/:token/claim` (`server/referrerSessionGate.ts:119`) and `POST /api/request-shares/:token/resolve` (`:122`) are referrer action routes. The gate answers `403 work_email_code_required` for every signed-in session that is not a work-email code session, a fresh in-session step-up proof or a fresh referrer passkey (`server/referrerSessionGate.ts:270-296`). The API-level e2e pins the shape for a same-company user without a work-code session (`e2e/request-sharing.e2e.ts:375-385`: resolve answers `403 work_email_code_required`, then `review` with a work code).
- **The sibling already has the fix.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx` (`StepUpPanel`, row `D-057-stepup-access-error`, done; owns only that file and `goalEmailReview.stepUp.test.tsx`): `:114-122` returns an alert with a "Try again" button when `accessQuery.isError && !accessQuery.isFetching`; `:124-133` returns a sentence plus `<a href={referrerSignInHref(returnTo)}>Verify your work email</a>` when `!access.verified`. `ShareStepUp` and `ClaimStepUp` have neither.
- **No row or open pull request covers it** (27 Dec 2026, main `e2bc109977`; `docs/plans/assignments.json` 1,616 rows; 100 open pull requests checked): no row or packet names these two islands and no open pull request touches `client/src/pages/RequestShare.tsx` or `client/src/pages/AskInviteLink.tsx`. `REFER-door-invite-links` (D-973, merged `34e9e5f8b`) changed only the signed-out CTAs and says to keep `ClaimStepUp`, `resolve()`, `ShareStepUp` and every outcome branch unchanged (`docs/plans/REFER-door-invite-links.md:59-66`). `REFER-request-verify-return` (D-1281) covers the `/referrer` verify gate; `SHARE-ui` (done) predates the access-error fix.

## What to build (`owns`)

- **`client/src/pages/RequestShare.tsx`**
  - In `ShareStepUp` (`:46-62`): add the `accessQuery.isError && !accessQuery.isFetching` branch (before the "Checking…" line) — a plain sentence that the work email could not be checked, nothing was changed and the link still works — with a "Try again" button calling `accessQuery.refetch()` (same shape as `GoalEmailReviewAction.tsx:114-122`).
  - In the `!access.verified` branch (`:60`), keep the sentence and add a "Verify your work email" link using `referrerSignInHref(`/request-share/${token}`)` (`@/lib/referrerSignIn`, same helper as `GoalEmailReviewAction.tsx:131`), so signing in with a work email returns to the same link. Pass `token` into `ShareStepUp`. Keep the `verified && codeRequired` (`GoalWorkEmailStepUp`) branch and `onVerified` retry unchanged.
- **`client/src/pages/AskInviteLink.tsx`**
  - In `ClaimStepUp` (`:108-125`): add the same error state with "Try again", and in the `!access.verified` branch keep the sentence, add the "Verify your work email" link with `referrerSignInHref(`/r/${token}`)`, and take the company from the landing (`invite.companyName`, falling back to "this company") instead of the verified-only access fields, so the sentence never reads "at .". Pass `token` and `companyName` into `ClaimStepUp` from the `claimError === "code_required"` call site (`:250`). Keep the step-up and `onVerified` retry unchanged.
- **`client/src/pages/requestShare.test.tsx`** — red-first tests: signed in, resolve answers 403 `work_email_code_required`, access answers `{ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null }` → the sentence and a "Verify your work email" link whose href is `/sign-in?intent=referrer&returnTo=%2Frequest-share%2F<TOKEN>` appear (fails before: no link); access answers 500 → the could-not-check sentence and a "Try again" button appear, not "Checking your work email…", and clicking it calls access again.
- **`client/src/pages/AskInviteLink.test.tsx`** — the same two cases on `/r/<TOKEN>` using the server's real unverified access shape, asserting the invite company name appears and "at ." does not; keep the existing step-up test at `:184-198` green.
- **`docs/plans/REFER-invite-share-stepup-dead-end.md`**, **`docs/plans/tasks/1495-REFER-invite-share-stepup-dead-end.json`**, **`docs/plans/assignments.json`** — row state only.

**Not in scope:** no change to the login rule, the session gate, the `resolve()`/`claim()` API contract, any server route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order; no copy change beyond the one broken sentence and the new labels.

## 10/10 precheck (D-437)

- **Truth (D-153):** both new states say what actually happened ("We couldn't check your work email… Nothing was changed") and the verify link says what it does.
- **Any entry path and account:** a signed-in personal account, a signed-in work-email account and a signed-out visitor each get a real next step from both token pages; a failed access read offers retry instead of a silent endless "Checking…".
- **Accessibility and phone rules:** the new controls are real links/buttons (`GoalButton`), 44px on phones, no layout change at 390 and 1280.

## Acceptance

- Red-first tests in `client/src/pages/requestShare.test.tsx` and `client/src/pages/AskInviteLink.test.tsx` fail before the change and pass after (the new verify link, the retry on a failed access read, the real unverified access shape with no "at ."); existing tests in both files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/requestShare.test.tsx client/src/pages/AskInviteLink.test.tsx client/src/pages/goal/email-review/goalEmailReview.stepUp.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390: `/request-share/<token>` and `/r/<token>` signed out still land on the work-email door and their existing states; signed-in unverified shows the verify link (session evidence only where a signed-in credential exists; otherwise state that it is unverified live and give the component test).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `e2bc109977`: `client/src/pages/RequestShare.tsx:46-62,101-116,176`; `client/src/pages/AskInviteLink.tsx:108-125,177-212,248,250`; `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:114-133`; `client/src/components/referrer-home/referrerApi.ts:78-83`; `client/src/lib/referrerSignIn.ts`; `server/privateReferralRoutes.ts:1420-1424,1447-1454`; `server/referrerSessionGate.ts:119,122,270-296`; `e2e/request-sharing.e2e.ts:375-385`.
- Tests: `client/src/pages/requestShare.test.tsx`; `client/src/pages/AskInviteLink.test.tsx:184-210`.
- Packets and rows: `D-057-stepup-access-error` (done), `REFER-door-invite-links` (D-973), `REFER-request-verify-return` (D-1281), `SHARE-ui` (done); D-057, D-090, D-507, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-invite-share-stepup-dead-end: registered by CEO review (D-085, D-515 stand-in, referrer journey focus) on `docs/ceo-review-refer-invite-share-stepup-20261227`; `todo`, no implementation yet.
- REFER-invite-share-stepup-dead-end: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 5108 — 2026-12-27 — branch agent/queue/refer-invite-share-stepup-dead-end

---
id: D-PENDING
date: 2027-01-03
status: active
affects: EMPLOYER-reviewer-link
---
**Register `EMPLOYER-reviewer-link`: the reviewer employer account cannot post an urgent role and the refusal names an administrator link no route provides — an approved employer whose company is not in the directory can never post, and the account handed out to try the employer flow is seeded exactly that way.**

CEO review under D-085 and D-515 (stand-in) on main `098e766cc1` (3 January 2027), from open issue #8300. Registers [EMPLOYER-reviewer-link](../plans/EMPLOYER-reviewer-link.md) only. Registration is not a release or a change in authority.

## (1) The gap

- **The live report (issue #8300, 2 Jan 2027, production `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`).** Signing in at `/reviewer-sign-in` with the reviewer employer account, opening `/employer/opportunities`, filling Role and Link and pressing "Post urgent role" answers "Your employer account is not linked to a company domain yet, so a post cannot name its company. Add the company domain to your employer application, or ask an administrator to link it." Nothing is created; `GET /api/employer/opportunities` stays empty. `GET /api/employer/account` returns `approvalStatus: "approved"`, `companyName: "Demo Employer (review account)"`, `billingEmail: employer@reviewer.skipwait.me`.
- **The demo account is seeded with an unpostable company.** `server/_core/reviewerLogin.ts:81` inserts `employerAccounts` with `companyName: "Demo Employer (review account)"`, `billingEmail: email`, `approvalStatus: "approved", approvedAt: new Date()`, and `:80` only checks existence, so an existing row is never repaired.
- **It cannot resolve.** `server/db.ts:9104-9113` `publishEmployerOpportunity` calls `employerPostingDomain(identity, await resolveEmployerDirectoryCompany(db, identity))` and throws on `!company.ok`; the route answers 400 with that sentence (`server/employerRoutes.ts:256-268`). `employerPostingDomain` (`server/employerPosting.ts:53-62`) accepts only a directory company matched by the account facts or a `companyName` that is itself domain-shaped; `reviewer.skipwait.me` is not listed and `"Demo Employer (review account)"` is not domain-shaped.
- **The promise is false (D-153).** The refusal says "ask an administrator to link it" (`server/employerPosting.ts:61`), and no route sets an employer account's company: `employerAccounts` writes are the approval decision (`server/db.ts:8644`: `approvalStatus`, `approvedAt`, `approvedByUserId`, `decidedAt`, `decisionNote`), credits updates, and the employer's own `POST /api/employer/account` resubmission (`server/db.ts:8707`, which returns the account to `pending`). The admin approval route is `POST /api/admin/approval-queue/:kind/:id/decision` (`server/privateReferralRoutes.ts:2444`).
- **The real path exists and the sentence does not name it.** The employer application form at `/employer` uses `EmployerCompanyField` (`client/src/pages/goal/employer/GoalEmployer.tsx:152`, `EmployerCompanyField.tsx:48`, EMPLOYER-signup-company, PR #4828), which offers the directory's companies; resubmitting with one returns the account to pending and an administrator then approves it.
- **Not covered** (3 Jan 2027; rows, decisions, packets and open PR files checked): `EMPLOYER-signup-company` (PR #4828) changed the signup picker only; `EMPLOYER-opening-company-page` (D-536) is the demo referrer's unlisted opening page; `AGENT-ACT-employer-post-role` (D-45000, done) added the agent post path; `QA-final-employer` (D-481) is view-only and excludes posting. No row, packet, decision or open PR makes the reviewer employer account postable or makes the refusal true. Issue #8302 (reviewer admin sign-in rejected) is a separate unresolved report, out of scope.
- **Counter-argument (D-023).** Reviewer demo data is not a customer-facing bug, and QA could use another account. **Answer:** the false sentence is shown to every approved employer whose company is missing from the directory, and the employer demo path has no working end (posting fails and admin approval fails from #8302), so a store/QA reviewer cannot complete the flow the account exists for. Rated 7/10: bounded code and tests, no money, login rule, identity, price, legal or switch change.

## (2) What to build (`owns`)

`server/_core/reviewerLogin.ts`, `server/_core/reviewerLogin.test.ts`, `server/employerPosting.ts`, `server/employerPostOpportunity.test.ts`, the packet and its row file.

1. **Make the reviewer employer account able to post.** In `provision("employer", …)` give the demo account a company `employerPostingDomain` accepts: `companyName: "reviewer.skipwait.me"` (domain-shaped, its own billing-email domain), on insert and idempotently on an existing row still carrying `"Demo Employer (review account)"` only. Verify the D-536 opening-only page path resolves and a demo link on that domain passes `validateOpportunityTargetUrl`; pin the exact demo link in the test. Update `server/_core/reviewerLogin.test.ts:54` red-first.
2. **Make the refusal truthful.** Rewrite `server/employerPosting.ts:61` to name the path that works today — update the company to one from the directory on the employer application form (`/employer`), then an administrator approves the resubmission — and never promise an administrator link. Keep the `{ ok: false, error }` shape; pin the sentence in `server/employerPostOpportunity.test.ts:141` red-first. No new admin route.
3. **Tests + validation.** Red-first `server/_core/reviewerLogin.test.ts` (new demo row linkable, existing demo row repaired, a real account untouched) and `server/employerPostOpportunity.test.ts` (demo identity accepted, unlinked company refused with the new sentence); `pnpm check`, the two suites, `pnpm build`, required CI on the exact head.

**Not in scope:** an admin link route, #8302, the employer form UI, the directory picker, the approval action, real employers' company resolution, prices, money, login policy, identity, privacy, legal text, schema, migrations, switches, environment keys or dependencies.

## 10/10 precheck (D-437)

- **The reviewer employer demo posts:** `/reviewer-sign-in` → `/employer/opportunities` → "Post urgent role" with the demo link returns 201 and `GET /api/employer/opportunities` lists it.
- **Any approved employer reads the truth (D-153):** the refusal names only the working path; no invented administrator action.
- **No real account changes:** only the fixed reviewer employer account is touched.
- **Exact-head proof:** red-first tests fail before and pass after; focused suites and required CI on the exact head (D-082).

## Acceptance

- Red-first pins fail on `origin/main` and pass after; `pnpm check`, the two focused suites, `pnpm build` and required CI on the exact head pass.
- The reviewer employer account posts successfully; an existing `"Demo Employer (review account)"` row is repaired on sign-in; another employer's account is not modified.
- An unlinked real employer gets a refusal that names the real self-serve step and promises nothing an administrator cannot do.

## Sources

- Issue #8300 (2 Jan 2027, production `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`), body and reproduction.
- Code on origin/main `098e766cc1`: `server/_core/reviewerLogin.ts:80-81`; `server/_core/reviewerLogin.test.ts:54`; `server/employerPosting.ts:53-62`; `server/db.ts:8639-8648,8707,9104-9113`; `server/employerRoutes.ts:256-268`; `server/privateReferralRoutes.ts:2444`; `client/src/pages/goal/employer/GoalEmployer.tsx:152`; `client/src/pages/goal/employer/EmployerCompanyField.tsx:48`.
- Related: D-536, EMPLOYER-signup-company (PR #4828), AGENT-ACT-employer-post-role (D-45000), QA-final-employer (D-481), issue #8302, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- EMPLOYER-reviewer-link: todo — registered by CEO review (D-085, D-515 stand-in; docs only); no build yet.

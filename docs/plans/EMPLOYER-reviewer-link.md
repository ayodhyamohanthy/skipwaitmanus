# EMPLOYER-reviewer-link: the reviewer employer account cannot post, and the refusal promises an administrator link no route provides

**Registration only · 3 Jan 2027 · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-employer-reviewer-link.md) · `agent/queue/employer-reviewer-link` · no dependencies. Implementation needs a separate assignment.

**Human:** an approved employer whose company is not in the directory opens "Post an urgent role" on `/employer/opportunities`, fills the form and is refused with "…ask an administrator to link it" — and no administrator can: no admin route sets the company. The reviewer employer demo account is seeded exactly that way (`companyName: "Demo Employer (review account)"`, `billingEmail: employer@reviewer.skipwait.me`), so the account handed out to try the employer flow can never post a role (issue #8300).

## Evidence (3 Jan 2027; origin/main `098e766cc1`; issue #8300; code read)

- **Live report on production `5b2cb6eabff9c4207d8f6b41eb8bf94524052576` (2027-01-02T09:13:11Z), issue #8300:** signing in at `/reviewer-sign-in` with the reviewer employer account, opening `/employer/opportunities`, filling Role + Link and pressing "Post urgent role" answers "Your employer account is not linked to a company domain yet, so a post cannot name its company. Add the company domain to your employer application, or ask an administrator to link it." Nothing is created; `GET /api/employer/opportunities` stays empty. `GET /api/employer/account` returns `approvalStatus: "approved"`, `companyName: "Demo Employer (review account)"`, `billingEmail: employer@reviewer.skipwait.me`.
- **The account is seeded with an unpostable company.** `server/_core/reviewerLogin.ts:81` inserts `employerAccounts` with `companyName: "Demo Employer (review account)"`, `billingEmail: email`, `approvalStatus: "approved", approvedAt: new Date()`; `:80` only checks existence, so an existing row is never repaired.
- **That company cannot resolve.** `server/db.ts:9104-9113` `publishEmployerOpportunity` builds `identity = { companyName, billingEmail }`, calls `employerPostingDomain(identity, await resolveEmployerDirectoryCompany(db, identity))` and throws on `!company.ok`; the route answers 400 with `company.error` (`server/employerRoutes.ts:256-268`). `employerPostingDomain` (`server/employerPosting.ts:53-62`) accepts only a directory company matched by the account facts or a `companyName` that is itself domain-shaped; `reviewer.skipwait.me` is not a listed company and `"Demo Employer (review account)"` is not domain-shaped, so every post is refused.
- **The promise is false (D-153).** The refusal says "ask an administrator to link it" (`server/employerPosting.ts:61`), and no route sets an employer account's company: `employerAccounts` writes are the approval decision (`server/db.ts:8644` sets `approvalStatus`, `approvedAt`, `approvedByUserId`, `decidedAt`, `decisionNote`), credits updates, and the employer's own `POST /api/employer/account` resubmission (`server/db.ts:8707`, which returns the account to `pending`). The admin approval route is `POST /api/admin/approval-queue/:kind/:id/decision` (`server/privateReferralRoutes.ts:2444`).
- **The real path exists and the sentence does not name it.** The employer application form at `/employer` uses `EmployerCompanyField` (`client/src/pages/goal/employer/GoalEmployer.tsx:152`, `EmployerCompanyField.tsx:48`, EMPLOYER-signup-company, PR #4828), which offers the directory's companies through `/api/companies/search`; resubmitting with a directory company returns the account to `pending` and an administrator then approves it.
- **Not covered** (3 Jan 2027; rows, decisions, packets and open PR files checked): `EMPLOYER-signup-company` (PR #4828) changed the signup picker only; `EMPLOYER-opening-company-page` (D-536) is the demo referrer's unlisted opening page; `AGENT-ACT-employer-post-role` (D-45000, done) added the agent post path; `QA-final-employer` (D-481) is view-only and explicitly excludes posting. No row, packet, decision or open PR makes the reviewer employer account postable or makes the refusal sentence true. Issue #8302 (reviewer admin demo sign-in rejected) is a separate unresolved report, out of scope.
- **Counter-argument (D-023).** Reviewer demo data is not a customer-facing bug, and QA could use another account. **Answer:** the false sentence is shown to every approved employer whose company is missing from the directory, which is a D-153 untruth and a dead end; and the employer demo path has no working end (posting fails and admin approval fails from #8302), so a reviewer following the demo cannot complete the flow the account exists for. Rated 7/10: bounded code and tests, no money, login rule, identity, price, legal or switch change.

## What to build (`owns`)

`server/_core/reviewerLogin.ts`, `server/_core/reviewerLogin.test.ts`, `server/employerPosting.ts`, `server/employerPostOpportunity.test.ts`, this packet and its row file.

1. **Make the reviewer employer account able to post.** In `server/_core/reviewerLogin.ts`'s `provision("employer", …)`, give the demo employer a company `employerPostingDomain` accepts: set the demo account's `companyName` to `reviewer.skipwait.me` (domain-shaped, its own billing-email domain) on insert and update an existing reviewer-employer account still carrying `"Demo Employer (review account)"` idempotently (never touch a real employer account). Check with the D-536 pattern (`EMPLOYER-opening-company-page`) that a post under `reviewer.skipwait.me` resolves to the factual opening-only company page and that a link on that domain passes `validateOpportunityTargetUrl`; pin the demo post with a `https://reviewer.skipwait.me/...` link in the test. Update `server/_core/reviewerLogin.test.ts:54` to pin the linked name and the existing-row update; red-first.
2. **Make the refusal truthful.** Change the `employerPostingDomain` refusal sentence (`server/employerPosting.ts:61`) to name the path that works today — the employer updates the company to one from the directory on the employer application form (`/employer`, the directory picker) and an administrator approves the resubmission — and never promises an administrator link that no route performs. Keep the refusal a refusal (`{ ok: false, error }` shape unchanged) and pin the exact sentence in `server/employerPostOpportunity.test.ts:141` (red-first). Do not add an admin route in this row.
3. **Tests.** Red-first `server/_core/reviewerLogin.test.ts` (provisioning creates the demo account with a linkable company; an existing "Demo Employer (review account)" row is updated; a different existing company is left alone) and `server/employerPostOpportunity.test.ts` (`employerPostingDomain` accepts the reviewer demo identity and refuses an unlinked company with the new truthful sentence, pinned line-for-line). Existing suites stay green.
4. **Validate.** `pnpm check`, the two suites, `pnpm build`, and required CI on the exact head (D-082).

**Not in scope:** an admin link route, `#8302` admin demo sign-in, the employer application form UI, the directory picker, the approval action, real employers' company resolution, prices, money, login policy, identity, privacy, legal text, schema, migrations, switches, environment keys, dependencies.

## 10/10 precheck (D-437)

- **The reviewer employer demo can post:** sign in at `/reviewer-sign-in`, open `/employer/opportunities`, post an urgent role with a link on the demo company's domain and see it created (`201`, listed by `GET /api/employer/opportunities`).
- **Any approved employer reads the truth (D-153):** the refusal names only the path that works today; no invented administrator action.
- **No real account changes:** only the fixed reviewer employer account is seeded; other employer accounts are untouched.
- **Exact-head proof:** red-first tests fail before and pass after; focused suites and required CI on the exact head (D-082).

## Acceptance

- Red-first pins fail on `origin/main` and pass after; `pnpm check`, the two focused suites, `pnpm build` and required CI on the exact head pass.
- The reviewer employer account posts an urgent role successfully with its demo link; an existing `Demo Employer (review account)` row is repaired on sign-in; another employer's account is not modified.
- A real employer without a directory company is refused with a sentence that names the real self-serve step and promises nothing an administrator cannot do.
- No change to the approval action, admin routes, real-account company resolution, login rule, money, privacy, legal text, schema, migrations or switches.

## Sources

- Issue #8300 (2 Jan 2027, production `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`), body and reproduction.
- Code on origin/main `098e766cc1`: `server/_core/reviewerLogin.ts:80-81`; `server/_core/reviewerLogin.test.ts:54`; `server/employerPosting.ts:53-62`; `server/db.ts:8639-8648,8707,9104-9113`; `server/employerRoutes.ts:256-268`; `server/privateReferralRoutes.ts:2444`; `client/src/pages/goal/employer/GoalEmployer.tsx:152`; `client/src/pages/goal/employer/EmployerCompanyField.tsx:48`.
- Related: D-536, EMPLOYER-signup-company (PR #4828), AGENT-ACT-employer-post-role (D-45000), QA-final-employer (D-481), issue #8302, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- EMPLOYER-reviewer-link: todo — registered by CEO review (D-085, D-515 stand-in; docs only); no build yet.

# JOBS-page-referrer-invite: job pages show no employee invitation or share prompt for companies with no referrer

| Field | Value |
|---|---|
| Task / tier | `JOBS-page-referrer-invite` / Tier 2 |
| Lane / branch | `jobs-page-referrer-invite` / `agent/queue/jobs-page-referrer-invite` |
| Packet | `docs/plans/JOBS-page-referrer-invite.md` |
| Checked | main `e1d3724ae`, D-997 |
| Depends on | none |

## Why

A job page is the page a seeker lands on from search and the page they share with someone at the
company. For a company with no verified referrer it shows the honest presence line
(`Request now · goes to <Company> employees as they join`) and **Request a referral**, but it
offers no way for the employee who opens that shared link to verify their work email, and no share
prompt for the seeker — while the company page has both.

Live 21 Dec 2026 (API `2f9c8e223`, web `1bec87b3a`):

- `GET https://skipwait.me/api/jobs/results?q=stripe` → first job `553721`
  (`Account Executive, Strategic Accounts, Platforms`, `companySlug: "stripe"`,
  `referrerPresence: "none"`).
- `GET https://skipwait.me/jobs/553721-account-executive-strategic-accounts-platforms` → 200; the
  markup has `Request a referral` and the company link `/explore/stripe`, and **no**
  `Work at Stripe? Verify your work email` link and **no** `Know someone at Stripe` share prompt.
- `GET https://skipwait.me/jobs/536383-finance-systems-integration-engineer` (Anthropic, with
  referrers) → 200; also no employee invitation.
- `GET https://skipwait.me/explore/stripe` → 200; `referrerPresence: "none"`; it has
  `Work at Stripe? Verify your work email to help.` → `/refer` (and the share prompt through
  `CompanyPresence`, merged `4426bf0e8`, pending deploy).
- `GET https://skipwait.me/sitemap-jobs.xml` → 38,468 job pages (`live: jobs=38468 (ok)`).
- Top companies seekers ask for most have no referrer on live: Google, Microsoft, Stripe and
  Amazon all answer `referrerPresence: "none"` (21 Dec 2026).

Code read 21 Dec 2026 (main `bb24b16bd`):

- `functions/jobs/[id].ts:75-99` `jobPageMarkup`: breadcrumb, title, company link, facts,
  `Request a referral`, careers link, description, privacy line and
  `More about <Company> on skipwait.me · Browse more jobs` — no employee invitation and no share
  prompt.
- `client/src/pages/jobs/JobsResultsDetail.tsx:13-35` `Detail`: company link, facts,
  `JobsResultsPresence`, summary and `JobDescription` — no employee invitation and no share prompt.
- `client/src/pages/explore/CompanyPresence.tsx:21-33`: the shared presence line, no-referrer
  explainer and share prompt (`Know someone at {name}? Share this page so your request reaches them
  sooner.` + `GoalShareButton`), goal-styled and already used by the company page
  (`client/src/pages/explore/CompanyJobs.tsx:174,199`).
- `client/src/components/refer/ReferrerVerifyLink.tsx:25-44`: the referrer-aware
  `Work at <Company>? Verify your work email` link (signed-out → `/refer`, unverified → `/verify`,
  `code_required` → `GoalWorkEmailStepUp`, verified → `/queue` or `/post-opportunity`).
- `shared/jobsResults.ts:702`: `jobsResultsJobSchema` already carries `referrerPresence`;
  `shared/jobPath.ts` `jobPath(job)` gives the canonical `/jobs/<id>-<slug>` share URL.
- `client/src/test/goalPagesBoundary.test.ts:114`: `pages/jobs/JobsResultsDetail.tsx` is on the
  audited list; `pages/explore/CompanyPresence.tsx` and `components/refer/ReferrerVerifyLink.tsx`
  are not yet on the AUDITED list because no goal page reaches them today.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026):
`COMPANY-presence-empty-source` (merged `4426bf0e8`) is the company page's presence line and share
prompt; `REFER-door-entries` (merged `904c32179`) routes the existing company-page and demand-line
links through `/refer`; `REFER-company-verify-link` (D-940) is the referrer-aware link component;
`SEO-job-posting-required-fields` (merged `20a5fa16d`) is the JobPosting structured data;
`SEARCH-job-pages-pages` (D-545) built the job page.

## What to build (`owns`)

- **`functions/jobs/[id].ts`**: in `jobPageMarkup`, add the employee invitation beside the company
  link / footer, with the same copy and destination as the company page's `employeeInvitation`
  (`shared/companySeoHtml.ts:44-48`):
  `<aside aria-label="For employees"><a data-job-page-invitation href="/refer">Work at ${company}? Verify your work email to help.</a><p>Referrers are never paid and never ask you for money. You decide whether to refer, following your employer’s process.</p></aside>`.
  Keep the existing markup, JSON-LD, canonical, 301/404, fallback and no-store behaviour unchanged.
- **`client/src/pages/jobs/JobsResultsDetail.tsx`**: in `Detail`, add the employee invitation using
  `ReferrerVerifyLink` (`Work at ${job.companyName}? Verify your work email to help.`) and, when
  `job.referrerPresence === "none"`, the share prompt using
  `<CompanyPresence part="share" presence={job.referrerPresence} name={job.companyName} path={jobPath(job)} />`
  (goal tokens only; no new fetch, no new bundle beyond the already-shipped components).
- **`client/src/test/goalPagesBoundary.test.ts`**: add AUDITED entries for
  `pages/explore/CompanyPresence.tsx` (goal-styled: goal tokens and `GoalShareButton` only, no
  kit/ui imports; mounted by the moved `/jobs` detail panel) and
  `components/refer/ReferrerVerifyLink.tsx` (goal-styled: `GoalWorkEmailStepUp` and goal tokens
  only, no kit/ui imports; mounted by the moved `/jobs` detail panel), each with its reason
  (D-241 (5)).
- **Red-first tests**: `scripts/jobPageFunction.test.ts` (the SSR job page carries the
  `data-job-page-invitation` link to `/refer` with the company name and the employee copy, and the
  existing facts, JSON-LD, canonical, 301/404 and fallback tests stay green);
  `client/src/pages/jobs/JobsResultsPage.test.tsx` (the hydrated detail shows the employee
  invitation for a job with `referrerPresence: "none"` and for `"present"`, and shows the
  `Know someone at <Company>? Share this page` prompt only when `referrerPresence === "none"`).
- **Captures**: `design/goal-ui/captures/jobs-page-referrer-invite/` — 1280 and 390 captures of a
  job page for a company with no referrer showing the invitation and the share prompt.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1335-JOBS-page-referrer-invite.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## Never

- Change the job page's facts, JobPosting data, canonical, 301/404, fallback, no-store or the
  `Request a referral` action.
- Add a share prompt when `referrerPresence` is `"present"` or `"unknown"`, or claim a referrer
  exists, has seen the request or will answer (D-153, D-439).
- Offer personal email, social or password sign-in on the job page; the employee link follows the
  referrer door `/refer` and `ReferrerVerifyLink` (D-030, D-508, D-511).

## 10/10 precheck (D-437)

- **Any seeker or employee on desktop or phone:** a job page for a company with no referrer shows
  the employee invitation and the share prompt; a job page for a company with referrers shows the
  employee invitation and no share prompt; the job facts and **Request a referral** stay first.
- **Truth:** the invitation says only that the employee can verify their work email to help; the
  share prompt says the request reaches them sooner, never that a referral is guaranteed.
- **Keyboard and screen reader:** the invitation is a real link with an accessible name; the share
  prompt uses the existing `GoalShareButton` with its accessible labels; the job page's existing
  heading order and focus flow are unchanged.
- **Failure stays honest:** the SSR fallback, 404, API failure and offline states are unchanged.
- **No new cost or risk:** one static link in the SSR markup and the existing goal components in
  the hydrated detail; no new fetch, route, switch or dependency.

## Acceptance

- Red-first `scripts/jobPageFunction.test.ts` and `client/src/pages/jobs/JobsResultsPage.test.tsx`;
  affected job-page, goal-boundary and company-presence suites pass; `pnpm check`, design-token
  audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact
  head (D-082).
- After deploy, `/jobs/<id>-<slug>` for a company with no referrer shows the employee invitation
  linking to `/refer` and the share prompt; `/jobs/<id>-<slug>` for a company with referrers shows
  the invitation and no share prompt; 1280/390 captures in
  `design/goal-ui/captures/jobs-page-referrer-invite/`.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 21 Dec 2026 (API `2f9c8e223`, web `1bec87b3a`):
  `GET /api/jobs/results?q=stripe` (job `553721`, `referrerPresence: "none"`);
  `GET /jobs/553721-account-executive-strategic-accounts-platforms`;
  `GET /jobs/536383-finance-systems-integration-engineer`;
  `GET /explore/stripe`; `GET /sitemap-jobs.xml` (`live: jobs=38468 (ok)`).
- Code read 21 Dec 2026 (main `bb24b16bd`): `functions/jobs/[id].ts:75-99`;
  `client/src/pages/jobs/JobsResultsDetail.tsx:13-35`;
  `client/src/pages/explore/CompanyPresence.tsx:21-33`;
  `client/src/components/refer/ReferrerVerifyLink.tsx:25-44`;
  `client/src/pages/explore/CompanyJobs.tsx:174,199`;
  `shared/jobsResults.ts:702`; `shared/jobPath.ts`; `shared/companySeoHtml.ts:44-48`;
  `client/src/test/goalPagesBoundary.test.ts:114`.
- D-064, D-439, D-153, D-430, D-437, D-434, D-200, D-085.

## Status

- JOBS-page-referrer-invite: done — DeepSeek V4.1 Flash · b94b — 2026-12-21 — branch agent/queue/jobs-page-referrer-invite. Evidence — red-first: the new SSR invitation assertion failed before the aside was added, and the hydrated invitation/share assertions failed before the detail change; after merging main (including the canonical job path): 9 job-page, goal-boundary and company-presence suites 248/248 pass (scripts/jobPageFunction.test.ts, client/src/pages/jobs/JobsResultsPage.test.tsx, client/src/pages/jobs/useJobsResultsNavigation.test.ts, client/src/test/goalPagesBoundary.test.ts, client/src/components/refer/referrerVerifyLink.test.tsx and four company/goal suites); pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build pass; 4 captures at 1280/390: signed-out views show the invitation linking /refer and the share prompt for a no-referrer job at the canonical /jobs/9001-senior-product-designer URL, signed-in unverified-work-email views show the same invitation linking /verify with the same note and share prompt, and both with-referrer probes at /jobs/9002-staff-product-designer render the invitation with no share prompt; the share control uses job labels (Copy job link / Share job page / Job link copied.) while company pages keep their defaults, and Playwright resolves the invitation link and share button by role and name; manifest and PROOF.md in design/goal-ui/captures/jobs-page-referrer-invite/. Required CI on the exact head is the landing gate. No server, API shape, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

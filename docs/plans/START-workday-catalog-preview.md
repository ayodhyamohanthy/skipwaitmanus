# START-workday-catalog-preview: a Workday-hosted catalog job blocks the ask composer as an unreadable link

| Field | Value |
|---|---|
| Task / tier | `START-workday-catalog-preview` / Tier 2 |
| Lane / branch | `start-workday-catalog-preview` / `agent/queue/start-workday-catalog-preview` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `74b1f225b`, D-1303, D-1296, D-754, D-763, D-866, D-781, D-469, D-1099 |

## Why

A seeker who opens a Workday-hosted catalog job on SkipWait and clicks **Request a referral** lands on
`/ask?jobUrl=<Workday link>` with no company selected and Send blocked as if the link were a stranger's
board link, even though SkipWait's own catalog holds that job, its company and its role title. Live 27 Dec
2026 (main `a404b9353`, API/web `b05c337c0d8c39d2d1516da14f3f086185b02011`):

- `GET /api/jobs/747442` answers 200: `title: "Software Engineer"`, `companySlug: "cisco"`,
  `companyName: "Cisco"`, `applyUrl:
  "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply"`.
  The live page `/jobs/747442-software-engineer` (200) renders "Request a referral" with that exact
  `/ask?jobUrl=…` href.
- On `/ask?jobUrl=<that Workday link>` (Playwright, signed out, 1280×900 and 390×844): the job-link field error
  and the send guidance both read
  `We don’t read links from this job board, so we can’t match it to a company. Paste the company’s own
  careers-page link, or search the company’s name on Find and pick it there.` The page heading reads
  `Get referred.` (no company), there is no `From the posting` line, and the only way forward is
  `Choose a company and role`.
- `POST /api/job-link/preview` with `{"url":"https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply"}`
  answers `{"status":"unreachable","employerConfidence":"unreachable","fetched":false,
  "companySuggestion":{"name":"Cisco","domain":"cisco.com"},"reason":"We couldn't read this link",
  "recoveryAction":"Choose the company that posted it."}` — no `companyDomain`, `companyName`, `roleTitle`
  or `catalogListed`.
- Yet `GET /api/search?q=<same link>` answers `kind: "job-link"`, `companies: [{"slug":"cisco",
  "name":"Cisco","domains":["cisco.com"]}]` and `jobs: [{"id":747442,"companySlug":"cisco",
  "companyName":"Cisco","title":"Software Engineer","applyUrl":<same link>}]`: the exact link resolves to
  the job and company from the catalog already.
- **Contrast, same flow.** `/start?jobUrl=<that Workday link>` shows the BUG-3329 one-tap confirmation
  `We couldn't read this link. Is this Cisco?` with the domain prefilled `cisco.com` (`GoalStart.tsx`), and
  a Greenhouse catalog link shows `From the posting: … at …` on `/ask`. The job page's "Request a referral"
  goes to `/ask`, not `/start` (START-jobs-request-handoff), where no such confirmation exists.
- **Scale.** Across `/api/jobs/results?q=<term>` for 20 common title words, 29 of 956 jobs have a Workday
  apply URL (3.0%: Cisco 15, Mastercard 10, Adobe 4). Across `/api/search?q=<term>` for 15 title queries, 18
  of 300 jobs are Workday-hosted (6.0%: Cisco 6, Mastercard 5, Adobe 3, Genpact 2, Expedia 1, Salesforce 1).
  The catalog holds thousands of Workday-hosted jobs at those employers (D-1279: Cisco 1,221, Adobe 288,
  Mastercard 472; D-1283: Genpact 2,001; Salesforce 1,158 published).

Why: `client/src/pages/jobs/jobsResultsClient.ts:45-47` builds the job CTA as `/ask?jobUrl=…` only and
`prepareJobsResultsReferral` saves `companySlug: null`; `readAskPrefill` turns the `?jobUrl=` query into the
same `{ companySlug: null, targetRoleUrl }`. `client/src/pages/Ask.tsx:89-107` sets `urlCompany` only from a
directory domain match on the link host or from a safe preview's `companyDomain`; for this link both are
missing. `client/src/pages/explore/useAskComposer.tsx:642-646` then computes
`unreadableLink = isUnreadableJobLink(url, linkCompany)` — true for a forbidden host with no company
(`client/src/pages/explore/findModel.ts:54,68-73`, `shared/jobLinkHosts.ts:48-53`, `myworkdayjobs.com` is in
`HOSTED_JOB_PLATFORMS`) — and blocks Send with `UNREADABLE_JOB_LINK_HINT`. On the server,
`server/jobLinkPreviewRoutes.ts:150-168` gates the D-754 catalog lookup behind `!forbidden &&
permittedJobBoardFromUrl(...)`, and `previewForbiddenHost` (`:87-112`) returns only the `companySuggestion`
for a Workday host because `resolveEmployerDomainFromTargetUrl` does not resolve it. `server/search.ts:763-770`
calls `findCatalogJobByApplyUrl(canonicalUrl)` for every job link before its `forbidden` branch (`:810`); that
is why `/api/search` answers the same Workday link from the catalog today.

What this row does not contradict: D-469/D-1099 forbid **reading Workday boards** (endpoint, crawler or
proxy); the fix reads only the open catalog row SkipWait already holds, exactly as `SEARCH-own-job-page-link`
(D-866) and `SEARCH-board-job-link` (D-763) do, and adds no request to any Workday host. D-781's refusal stays
for every Workday link **not** in the catalog (the seeking path then still says what to do). D-1296's sentence
"Workday … keep today's answer" recorded the SmartRecruiters row's scope; this row amends it only for a
Workday link that matches an open catalog row, and the SmartRecruiters row (todo) stays SmartRecruiters-only.

No row or open pull request covers it: `START-catalog-preview` (todo) and `START-smartrecruiters-preview`
(todo, D-1296) cover permitted boards and SmartRecruiters only; `SEARCH-board-job-link`, `SEARCH-own-job-page-link`
and `START-jobs-request-handoff` are done and cover other links; the board (main `a404b9353`) and open
pull requests show no Workday catalog-preview row; #3329 is closed (the `/start` suggestion).

## What to build (`owns`)

- **`server/jobLinkCatalogLookup.ts`** (+ `server/jobLinkCatalogLookup.test.ts`): add a bounded read-only
  preview lookup by URL, `createJobLinkCatalogPreviewByUrlLookup()`, using the same predicates as
  `findCatalogJobByApplyUrl` (`server/search.ts:2193-2224`: open `catalogJobs.closedAt IS NULL`, verified
  `companyJobSources`, listed `companies`, primary domain, canonical `applyUrl` spellings plus the posting /
  form counterpart) and returning `JobLinkCatalogMatch` (`companyDomain`, `companyName`, `roleTitle`,
  `closed`). Share the existing apply-URL spelling helpers (export them from `server/search.ts` or move the
  pure helper into the lookup module) rather than duplicating the URL rules. No migration, index or fetch.
- **`server/jobLinkPreviewRoutes.ts`**: add an optional dep
  `lookupCatalogJobByUrl?: (canonicalUrl: string) => Promise<JobLinkCatalogMatch | null>`. In the route, when
  `forbidden` is true and, after the own-job-page check, before `previewForbiddenHost`, call it through
  `withJobLinkCatalogLookupTimeout`; on a match answer with the existing `catalogPreview(canonicalUrl, match)`
  (`status: "fresh"`, `employerConfidence: "verified"`, `companyDomain`, `companyName`, `roleTitle`,
  `catalogListed: true`, `fetched: false`; the closed-job answer for a closed match); on no match, timeout or
  error fall through to `previewForbiddenHost` unchanged. Never call the page fetch for a forbidden host.
  Permitted boards keep today's D-754 `permittedJobBoardFromUrl` lookup order.
- **`server/_core/index.ts`**: pass `lookupCatalogJobByUrl: createJobLinkCatalogPreviewByUrlLookup()` in the
  `registerJobLinkPreviewRoutes` call beside `lookupCatalogJob`.
- **Every other forbidden host stays refused**: LinkedIn, Indeed, Glassdoor, Rippling, SmartRecruiters (its
  own row) and every Workday link not matching an open catalog row keep today's answer; no outbound request
  is added anywhere.
- **Client:** no source change is expected — the D-754 catalog payload makes `isUsablePreview` true
  (`client/src/pages/explore/jobLinkPrefill.ts:46`), `jobLinkLine` say `From the posting: Software Engineer at
  Cisco`, `Ask.tsx` resolve `urlCompany` from `preview.companyDomain`, and `GoalStart.tsx` say
  `Company identified: Cisco · Software Engineer`. Pin both with tests.
- **Tests (red first):**
  - `server/jobLinkPreview.test.ts` / `server/jobLinkUrlAny.test.ts` (route): a Workday catalog link with a
    match answers `roleTitle`, `companyName`, `companyDomain`, `catalogListed: true`, `fetched: false`,
    `status: "fresh"` and calls `lookupCatalogJobByUrl(canonicalUrl)`; a closed row answers the closed
    message; no match, timeout or lookup error falls back to today's forbidden-host answer; the page
    `preview`/fetch is never called for the Workday host; LinkedIn, Indeed and a Workday link with no catalog
    match never call the lookup.
  - `server/jobLinkCatalogLookup.test.ts`: the by-URL lookup matches the canonical apply URL spellings and
    the posting/form counterpart, requires an open row, a verified source and a listed company, and returns
    `null` otherwise.
  - `client/src/pages/explore/jobLinkPrefill.test.tsx`, `client/src/pages/goal/start/goalStart.prefill.test.tsx`
    and an ask-level test (`client/src/pages/ask.test.tsx` or the composer test): the Workday catalog
    preview payload shows the posting line and the company, does not show `UNREADABLE_JOB_LINK_HINT`, and
    keeps Send enabled for the chosen company; a Workday link with no catalog match still blocks Send.
- **`docs/SYSTEM_MAP.md`**: add to the job-link preview line that a forbidden-host link matching an open
  catalog row by canonical apply URL answers from the verified catalog row (read-only, no host fetch;
  Workday and other forbidden hosts outside the catalog unchanged).
- **Captures**: record 1280/390 `/ask` and `/start` captures for the Cisco job link in
  `design/goal-ui/captures/start-catalog-preview-workday/`.

Shares `server/jobLinkPreviewRoutes.ts`, `server/jobLinkCatalogLookup.ts`, `server/_core/index.ts` and the
preview/client test files with `START-smartrecruiters-preview` (todo) and `START-catalog-preview` (todo;
built on main in PR #3652). Whoever lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** clicking "Request a referral" on a Workday-hosted catalog job (Cisco,
  Adobe, Mastercard, Salesforce, Genpact, Expedia) opens `/ask` with the company, the role title and the
  posting line confirmed and Send available; loading, error and unknown-link states keep today's honest copy.
- **Truth:** the answer comes only from a verified source row and a listed company; it says the role is listed
  in our job catalog (`catalogListed: true`, `fetched: false`), never that the Workday page was fetched; a
  closed job says it is no longer listed; a Workday link not in the catalog keeps the unreadable-link refusal.
- **Legal boundary:** no request to `myworkdayjobs.com` or any forbidden host is added; D-452 (4), D-469 and
  D-1099 stand; D-781 stays for non-catalog links.
- **Privacy:** public catalog rows only (title, company, domain); no seeker data, no new field, no log of
  personal data.
- **Reversible / no cost:** one bounded catalog lookup and one route branch reusing `catalogPreview`; no
  schema, migration, switch, environment key, dependency, provider call, price, money rule, login, identity,
  privacy, legal text or ranking change.

## Acceptance

- Live signed-out `/ask?jobUrl=https%3A%2F%2Fcisco.wd5.myworkdayjobs.com%2FCisco_Careers%2Fjob%2FArmenia%2FSoftware-Engineer_2034829%2Fapply`
  shows `Get referred at Cisco.`, `From the posting: Software Engineer at Cisco`, and Send available after a
  company is picked; the preview answers `catalogListed: true`, `fetched: false`, `companyDomain: "cisco.com"`,
  `roleTitle: "Software Engineer"`.
- A Workday link that matches no open catalog row keeps today's unreadable-link answer and never calls the
  lookup; the page fetch is never called for a forbidden host.
- Focused route/lookup/host/client tests pass; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass;
  1280/390 captures are recorded in `design/goal-ui/captures/start-catalog-preview-workday/`.
- No schema, migration, switch, environment key, dependency, provider call, price, money, login-rule,
  identity, privacy, legal-text or ranking change.

## Status

- START-workday-catalog-preview: in progress — DeepSeek V4.1 Flash · 9c76 — 2026-12-27 — branch agent/queue/start-workday-catalog-preview; takeover — DeepSeek V4.1 Flash 1214 · 3301 — 2026-12-27: build, tests, captures and SYSTEM_MAP are committed on the branch; 7 focused test files / 182 tests pass; PR opening; live `/ask?jobUrl=` acceptance pending the post-deploy check.

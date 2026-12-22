# ASK-role-title-slogan: a direct-domain job posting's slogan or generic page title becomes the role title on /ask and in the request

| Field | Value |
|---|---|
| Task / tier | `ASK-role-title-slogan` / Tier 2 |
| Lane / branch | `ask-role-title-slogan` / `agent/queue/ask-role-title-slogan` |
| Packet | `docs/plans/ASK-role-title-slogan.md` |
| Checked | main `6e7f42dbe`, D-1104 |
| Depends on | none |

## Why

`ASK-careers-page-role-title` (D-1005) stopped a careers page or a dead job link from showing its
slogan as the role title. It still accepts a page's `og:title` / `<title>` from a URL that names one
job posting (`isJobPostingUrl`: a job id path segment or a `gh_jid` / `jobId` / `job_id` / `jid`
query parameter), and its rejection list is a fixed set of careers-page phrases. A real job posting
on a company's own careers site whose page title is a slogan or a generic word therefore still
becomes the role title:

- Live 22 Dec 2026 (web `index-CDmWC_M0.js`, API `f5e096b73`), `POST https://skipwait.me/api/job-link/preview`:
  - `{"url":"https://www.harness.io/company/jobs/apply?gh_jid=5324184007&gh_jid=5324184007"}` answers
    `{"canonicalUrl":"https://harness.io/company/jobs/apply?gh_jid=5324184007&gh_jid=5324184007","status":"fresh","employerConfidence":"direct-domain","companyDomain":"harness.io","roleTitle":"We're hiring | Harness","fetched":true,"reason":"Company identified from the job link.","recoveryAction":"Continue to your resume."}`.
  - `{"url":"https://join.jfrog.com/job/?job=8506015&gh_jid=8506015"}` answers
    `roleTitle: "Positions"`, `companyDomain: "jfrog.com"`, `fetched: true`.
  - `{"url":"https://flix.careers/job/8970602002?gh_jid=8970602002"}` answers
    `roleTitle: "Junior Manager Operational Planning (m/f/d) | Lead Your Journey - with Flix."`,
    `companyDomain: "flix.careers"`, `fetched: true`.
- Live `/ask?jobUrl=...` at 390 shows:
  - Harness: "From the posting: We're hiring | Harness at Harness Inc."
  - JFrog: "From the posting: Positions at JFrog"
  - Flix: "From the posting: Junior Manager Operational Planning (m/f/d) | Lead Your Journey - with Flix. at flix.careers"
- The catalog knows the real titles: `/api/jobs/567784` answers
  `title: "Staff Product Manager – Runtime Protection"` and
  `applyUrl: "https://www.harness.io/company/jobs/apply?gh_jid=5324184007&gh_jid=5324184007"`;
  the `/jobs` dialog shows "Staff Product Manager – Runtime Protection" and its "Request a referral"
  opens `/ask?jobUrl=...` (no `catalogJobId`), so the composer has no catalog title to fall back on.
- The request carries the slogan: `server/db.ts:3084` calls `resolveReferralRoleTitle`, and
  `server/referralTitle.ts:26-44` `titleFromPreview` accepts `preview.roleTitle` when
  `status === "fresh"`, `fetched === true` and the company matches, so the request stores
  "We're hiring | Harness" as `referralRoleTitle` and the referrer sees it as the request title.

Why it happens:

- `server/jobLinkPreview.ts:210-224` `isJobPostingUrl` returns true for a direct-domain URL with
  `gh_jid`, so `extractRoleTitle` (`:227-251`) accepts the page's `og:title` / `<title>` fallback.
- `CAREERS_PAGE_TITLE` (`:225`) rejects a fixed list (`careers`, `open roles`, `open positions`,
  `job openings`, `all jobs`, `browse jobs`, `find jobs`, `search jobs`, `current openings`,
  `join our team`, `join us`, `work with us`, `life at`, `is hiring`, `talent community`, `home`,
  `stage`, `hiring!`) but not `we're hiring`, `positions`, or a slogan suffix such as
  `Lead Your Journey - with Flix.`; `:248` applies it only when `postingTitle === undefined`.
- `client/src/pages/explore/jobLinkPrefill.ts:88` prints
  `From the posting: ${preview.roleTitle} at ${name}` whenever `roleTitle` is present.

`ASK-careers-page-role-title` (D-1005) fixed careers/board pages and dead links; its test "still
takes a job title from a JSON-LD posting, a /jobs/2 URL and a gh_jid URL" explicitly keeps accepting
page titles from job-posting URLs, so these slogans were not covered. No open row or pull request
covers it (board and open PRs checked 22 Dec 2026): `START-catalog-preview` (D-754) is Ashby/Lever
catalog links; `ASK-role-title-uuid` (D-600) is UUID titles; `XP-request-role-title` (D-430) is the
stored display title; `FIRSTVISIT-job-link-company` is company resolution;
`SEARCH-own-job-page-link` (D-866) is SkipWait job page URLs.

## What to build (`owns`)

- **`server/jobLinkPreview.ts`**:
  - Extend the page-title rejection so a generic or slogan title is never a role title, even on a
    job-posting URL:
    - add the slogan phrases `we're hiring`, `we’re hiring`, `we are hiring`, `now hiring`,
      `hiring now`, `lead your journey`, `start your career`, `find your next role`,
      `job opportunities`, `apply now`, `openings`, `vacancies` (word-boundary), and an exact-match
      generic set (`positions`, `openings`, `vacancies`, `jobs`, `careers`, `home`, `stage`,
      `search`, `results`, `job search`, `job board`, `apply`, `application`);
    - when a page title contains `|`, split it into segments: if the first segment is a real role
      title (not generic/slogan) and the remaining segments are a site name or slogan (match the
      slogan pattern or equal the company name), return the first segment (for example
      "Junior Manager Operational Planning (m/f/d) | Lead Your Journey - with Flix." →
      "Junior Manager Operational Planning (m/f/d)"); if the first segment is generic/slogan (for
      example "We're hiring | Harness"), return undefined;
    - keep a JSON-LD `JobPosting` title always accepted; keep the existing accepted cases
      ("Analyst", "People Support Associate", "Staff Engineer at Acme", "Product Manager - Acme",
      "Senior Designer").
  - Do not change `isJobPostingUrl`, the preview route, the catalog lookup, the client line or the
    send path.
- **`server/jobLinkPreview.roleTitle.test.ts`**: red-first tests for the three live titles and the
  existing controls.
- **This packet**, **`docs/decisions/D-1104.md`**, **`docs/plans/tasks/1379-ASK-role-title-slogan.json`**,
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server route, API shape, schema, migration, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker pasting a job link:** the `/ask` line never presents a slogan or a generic page word
  as the role title; it shows the real role title when the page title carries one (Flix) or the
  honest "From the posting: a role at <company>" when it does not (Harness, JFrog).
- **Truth (D-153):** the request no longer carries "We're hiring | Harness" or "Positions" as its
  role title; the referrer sees the honest fallback instead of a slogan.
- **Failure stays honest:** a page title that is not a role title yields no `roleTitle`; the
  company, status, `fetched` and recovery action are unchanged.
- **No new cost or risk:** one pure function and its tests; no new dependency, provider, table,
  key, query or paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first tests in `server/jobLinkPreview.roleTitle.test.ts` fail before the change and pass
  after: `extractRoleTitle(page(title("We're hiring | Harness")), "Harness", { jobPostingUrl: true })`
  and `extractRoleTitle(page(og("We're hiring | Harness")), "Harness", { jobPostingUrl: true })` are
  undefined; `extractRoleTitle(page(title("Positions")), "JFrog", { jobPostingUrl: true })` is
  undefined; `extractRoleTitle(page(title("Junior Manager Operational Planning (m/f/d) | Lead Your
  Journey - with Flix.")), undefined, { jobPostingUrl: true })` is
  "Junior Manager Operational Planning (m/f/d)"; `previewJobLink` for the three live URLs with fake
  fetchers returning the real titles returns no slogan roleTitle (Harness, JFrog) and the trimmed
  role title (Flix); the existing controls stay green.
- `pnpm check`, the focused Vitest files, design-token audit, migration lint, deploy-trigger check
  and `pnpm build` pass; required CI green on the exact head (D-082).
- Live check after release: `POST /api/job-link/preview` for the three URLs returns no slogan
  `roleTitle` (Harness, JFrog) and the trimmed role title (Flix); `/ask?jobUrl=...` at 390 and 1280
  shows "From the posting: a role at Harness Inc.", "From the posting: a role at JFrog" and
  "From the posting: Junior Manager Operational Planning (m/f/d) at flix.careers".
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 22 Dec 2026 (web `index-CDmWC_M0.js`, API `f5e096b73`): `POST /api/job-link/preview` for the
  Harness, JFrog and Flix links; `/ask?jobUrl=...` at 390; `/api/jobs/567784`; `/jobs` dialog and
  "Request a referral" handoff.
- Code read 22 Dec 2026 (main `6e7f42dbe`): `server/jobLinkPreview.ts:210-224,225,227-251,276`;
  `server/referralTitle.ts:26-44`; `server/db.ts:3084`; `client/src/pages/explore/jobLinkPrefill.ts:88`;
  `server/jobLinkPreview.roleTitle.test.ts`.
- D-1005, D-153, D-437, D-434, D-200, D-085.

## Status

- ASK-role-title-slogan: done — ae34c0b58 — new-provider-18/deepseekv4.1-flash-1214 · 92cb — 2026-12-22 — branch agent/queue/ask-role-title-slogan. `server/jobLinkPreview.ts` rejects slogan and exact-generic page titles (`SLOGAN_PAGE_TITLE`, `GENERIC_PAGE_TITLE`) and trims a `|` site-name/slogan suffix after a real role title (`pageTitleRole`), keeping JSON-LD JobPosting titles and the existing accepted cases; red-first `server/jobLinkPreview.roleTitle.test.ts` failed 4/45 before the change and passes 45/45 after (Harness and JFrog undefined, Flix trimmed to "Junior Manager Operational Planning (m/f/d)"); related jobLinkPreview/search/askFromJob/referralTitle suites 868/868 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 30,985 passed / 70 skipped with 5 failed files that are the known load flakes (jobAsk, referralBonusRoutes, seekerAgentAccountSessions, seekerAgentCompanyAlerts, seekerAgentInterests) and pass together 91/91 alone. Live check after release pending.

# ASK-careers-page-role-title: a pasted careers or board page shows its slogan as the role title on /start and /ask, and the request carries it

| Field | Value |
|---|---|
| Task / tier | `ASK-careers-page-role-title` / Tier 2 |
| Lane / branch | `ask-careers-page-role-title` / `agent/queue/ask-careers-page-role-title` |
| Packet | `docs/plans/ASK-careers-page-role-title.md` |
| Checked | main `cb046f186`, D-1005 |
| Depends on | none |

## Why

`/start` and `/ask` accept any public job link and preview it (`POST /api/job-link/preview`). When
the link is a company's careers page or a job-board page — not a specific job posting — the preview
still takes the page's `<title>`/`og:title` as `roleTitle`, and the composer presents it as the
posting's role title:

- Live 21 Dec 2026 (web `528555206`, API `379cf475d`), `POST https://skipwait.me/api/job-link/preview`
  with `{"url":"https://stripe.com/careers"}` answers
  `{"status":"fresh","employerConfidence":"direct-domain","companyDomain":"stripe.com","roleTitle":"Stripe Careers | Shape the Future of the Global Economy","fetched":true,...}`.
- `{"url":"https://boards.greenhouse.io/robinhood"}` answers
  `roleTitle: "Robinhood is hiring! Join our team and help us democratize finance for all."`;
  `{"url":"https://boards.greenhouse.io/robinhood/jobs/999999999"}` (a job id that does not exist;
  the board redirects to `https://careers.robinhood.com/`) answers the same slogan;
  `{"url":"https://careers.microsoft.com/v2/global/en/home.html"}` answers
  `roleTitle: "Microsoft Careers Stage"`.
- Live `/ask?jobUrl=https://stripe.com/careers` at 1280 and 390 shows
  "01 · OFFICIAL JOB POSTING ... Matches Stripe's careers site ... From the posting: Stripe Careers | Shape the Future of the Global Economy at Stripe";
  `/ask?jobUrl=https://boards.greenhouse.io/robinhood/jobs/999999999` shows
  "We'll check whether this job link belongs to a Robinhood role before creating your request.
  From the posting: Robinhood is hiring! Join our team and help us democratize finance for all. at Robinhood".
- Live `/start` with `https://stripe.com/careers` shows
  "Company identified: stripe.com · Stripe Careers | Shape the Future of the Global Economy"; with
  the dead Robinhood job link it shows
  "Company identified: Robinhood · Robinhood is hiring! Join our team and help us democratize finance for all."

Why it happens:

- `server/jobLinkPreview.ts:202-219` `extractRoleTitle` falls back from a JSON-LD `JobPosting` title
  to `og:title` and `<title>` for any fetched page; `:239` fetches the link (following redirects, but
  keeps only `.body`) and `:241` sets `roleTitle = extractRoleTitle(body, companyName)`.
- `server/referralTitle.ts:26-44` `titleFromPreview` accepts that `roleTitle` when
  `status === "fresh"`, `fetched === true` and the company matches; `server/db.ts:3065` stores it as
  `referralRoleTitle` on the private job row for a link-only request, and `referralDisplayTitle`
  (`server/referralTitle.ts:10`) shows it to referrers and the seeker as the request title. So a
  request sent with a careers-page link is titled with the careers page's slogan.
- `client/src/pages/explore/jobLinkPrefill.ts:88` prints `From the posting: ${preview.roleTitle} at ${name}`
  whenever `roleTitle` is present; `client/src/pages/goal/start/GoalStart.tsx:180` prints
  `Company identified: ... · ${preview.roleTitle}`.

A seeker who wants a referral at a company often pastes the company's careers page (or a stale or
dead job link). The page then calls it an "OFFICIAL JOB POSTING", shows a marketing slogan as the
role, and the referrer receives a request titled with that slogan (D-153: names and wording state
the actual action and promise only what works today; D-437).

No open row or pull request covers it (board, open PRs and register checked 21 Dec 2026):
`ASK-role-title-uuid` (D-600) fixed UUID role titles from Ashby/Lever URLs; `START-catalog-preview`
(D-754) is the catalog-listed Ashby/Lever preview; `XP-request-role-title` (D-430) added the stored
display title; `SEARCH-own-job-page-link` (D-866) is a SkipWait job page URL;
`START-jobs-request-handoff` (D-954) is the `/jobs` → `/start` handoff.

## What to build (`owns`)

- **`server/jobLinkPreview.ts`**:
  - Keep the final URL returned by the fetcher:
    `const fetched = await fetcher(canonicalUrl); body = fetched.body; finalUrl = fetched.canonicalUrl`.
  - Accept a role title from the page only when the page is a job posting:
    - a JSON-LD `JobPosting` title (`jobPostingTitle(body)`) is always a role title;
    - the `og:title` / `<title>` fallback (`extractRoleTitle`) is used only when the final URL is a
      job-posting URL: `permittedJobBoardFromUrl(finalUrl)?.isJobUrl === true` (import from
      `../shared/jobLinkHosts`), or the final URL's path/query carries a job id — a numeric or UUID
      segment after a job path word (`jobs`, `job`, `careers`, `positions`, `openings`, `roles`,
      `vacancies`, `apply`), or a `gh_jid` / `jobId` / `job_id` / `jid` query parameter with a numeric
      or UUID value;
    - and the title is not a careers/board page title: reject a title that contains a careers-page
      phrase (for example `careers`, `open roles`, `open positions`, `job openings`, `all jobs`,
      `browse jobs`, `find jobs`, `search jobs`, `current openings`, `join our team`, `join us`,
      `work with us`, `life at`, `is hiring`, `hiring!`, `talent community`, `home`, `stage`).
  - When the page is not a job posting, leave `roleTitle` undefined; keep `status`, `companyDomain`,
    `companyName`, `fetched`, `reason` and `recoveryAction` as today (the company is still
    identified).
  - Keep the existing cache keys and response fields unchanged.
- **`server/jobLinkPreview.roleTitle.test.ts`** (red first): add cases for a careers page title
  rejected (`https://stripe.com/careers` with title "Stripe Careers | Shape the Future of the Global
  Economy" → no `roleTitle`), a board page title rejected (`https://boards.greenhouse.io/robinhood`
  with the hiring slogan → no `roleTitle`), a dead job URL whose fetch redirects to the board page
  (`canonicalUrl` of the fetched body is `https://careers.robinhood.com/` → no `roleTitle`), a
  JSON-LD `JobPosting` title still accepted on a careers URL, a direct-domain job URL `/jobs/2` with
  title "Analyst" still accepted, and a `gh_jid` query job URL accepted; keep every existing test
  passing.
- **`server/referralTitle.test.ts`** (red first): a preview with no `roleTitle` returns
  `title_missing` (null), so the request falls back to "Role from shared job link" instead of a
  slogan.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1342-ASK-careers-page-role-title.json`** and
  **`docs/plans/assignments.json`**: row state only.

No client copy change is required: `/start` already omits the role when `roleTitle` is absent, and
`/ask` already falls back to "From the posting: a role at <Company>". No schema, migration, route,
API shape, switch, environment key, dependency, price, money, login method, identity, privacy,
legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone:** pasting a company careers page or a dead job link still
  identifies the company and lets them send; the page no longer calls the careers page an official
  job posting with a slogan as the role.
- **Truth:** the role title shown on `/start` and `/ask` and stored on the request is a real role
  title from a job posting (JSON-LD `JobPosting` or a job-posting URL), never a careers/board page
  title.
- **Known states unchanged:** a real job link (catalog-listed or fetched) keeps its role title; a
  link with no role title keeps today's "Company identified" and "From the posting: a role at
  <Company>" lines.
- **Failure stays honest:** a fetch failure, redirect block and unreachable page keep today's
  answers.
- **No new cost or risk:** one title-acceptance rule and its tests.

## Acceptance

- Red-first `server/jobLinkPreview.roleTitle.test.ts` and `server/referralTitle.test.ts`; affected
  preview/referral-title suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, `POST /api/job-link/preview` for `https://stripe.com/careers`,
  `https://boards.greenhouse.io/robinhood` and `https://boards.greenhouse.io/robinhood/jobs/999999999`
  answers without `roleTitle`; `/start` and `/ask` show "Company identified: <company>" /
  "From the posting: a role at <Company>" and no slogan; a real job link still shows its role title.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 21 Dec 2026 (web `528555206`, API `379cf475d`): `POST /api/job-link/preview` for
  `https://stripe.com/careers`, `https://boards.greenhouse.io/robinhood`,
  `https://boards.greenhouse.io/robinhood/jobs/999999999`,
  `https://careers.microsoft.com/v2/global/en/home.html`; `/ask?jobUrl=...` and `/start` at 1280 and
  390.
- Code read 21 Dec 2026 (main `cb046f186`): `server/jobLinkPreview.ts:202-219,220-241`;
  `server/referralTitle.ts:10,26-44,46`; `server/db.ts:3065`;
  `client/src/pages/explore/jobLinkPrefill.ts:88`;
  `client/src/pages/goal/start/GoalStart.tsx:180`; `shared/jobLinkHosts.ts:63-100`.
- D-153, D-437, D-434, D-200, D-085.

## Status

- ASK-careers-page-role-title: todo — registered by CEO review (D-1005) — 2026-12-21.
- ASK-careers-page-role-title: in progress — Claude Code · 8972 — 2026-12-21 — branch agent/queue/ask-careers-page-role-title — jobLinkPreview.ts keeps the final URL the fetcher returns and accepts a page og:title/<title> only from a job posting (isJobPostingUrl: permitted board job page, numeric/UUID after a job path word, or gh_jid/jobId/job_id/jid), rejecting careers/board page phrases; a JSON-LD JobPosting title is always accepted. Red-first: 5 new roleTitle cases failed before, then 59 tests in jobLinkPreview.roleTitle.test.ts + referralTitle.test.ts pass and 90 in the four affected preview suites; pnpm check clean.

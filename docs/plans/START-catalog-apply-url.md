# START-catalog-apply-url: the /start job-link preview skips the catalog for an employer careers-site link (`?gh_jid=`) that is a catalog job's exact apply URL

| Field | Value |
|---|---|
| Task / tier | `START-catalog-apply-url` / Tier 2 |
| Lane / branch | `start-catalog-apply-url` / `agent/queue/start-catalog-apply-url` |
| Packet | `docs/plans/START-catalog-apply-url.md` |
| Depends on | none (shares `server/jobLinkPreviewRoutes.ts`, `server/jobLinkCatalogLookup.ts`, `shared/jobLinkHosts.ts`, `server/search.ts` with D-754, D-866 and the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-754, D-763, D-866, D-508, D-617, D-153, D-437). |
| Checked | main `a4f1465b9` (live API `47fb0d200`, web `cb156940c`, 20 Dec 2026), D-884 |

## Why

`/start` ("Paste the job link.") and the `/ask` composer ask `POST /api/job-link/preview` what company
and role a pasted job link is. Since `START-catalog-preview` (D-754) a permitted board job URL answers
from SkipWait's own job catalog (provider + board token + external id: Greenhouse, Ashby, Lever,
Workable, Personio, Teamtailor, Recruitee). Since `SEARCH-own-job-page-link` (D-866) a SkipWait job
page URL `/jobs/<id>-<slug>` answers from the catalog by job id.

Many catalog jobs are applied to on the **employer's own careers site** through an embedded Greenhouse
form (`?gh_jid=`). On 20 Dec 2026, 44 of the 150 newest catalog jobs (`GET /api/jobs/results` at
`offset=0`, `50`, `100`) carry such an apply URL on the employer's own domain (hellofresh, jfrog,
roblox, brex, lucidmotors, toasttab, asm, d2l and others). Their `catalogJobs.applyUrl` is exactly
that careers-site URL. `permittedJobBoardFromUrl` (`shared/jobLinkHosts.ts:63-137`) recognizes only
board hosts, so `server/jobLinkPreviewRoutes.ts:131-139` never asks the catalog for these URLs and the
route falls back to `previewJobLink`, which fetches the page and reports `direct-domain` (or
`unreachable` when the page cannot be read). The one search box resolves the same URLs correctly
because `server/search.ts` matches the catalog on the exact canonical `applyUrl`.

| Read (live 20 Dec 2026, API `47fb0d200`) | Answer |
|---|---|
| `GET /api/jobs/524712` | job 524712 "Health & Safety Manager (all genders)", `companySlug: "hellofresh"`, `companyName: "HelloFresh"`, `applyUrl: "https://careers.hellofresh.com/global/en/job/8487163?gh_jid=8487163"` |
| `POST /api/job-link/preview` `{"url":"https://careers.hellofresh.com/global/en/job/8487163?gh_jid=8487163"}` | `status: "fresh"`, `employerConfidence: "direct-domain"`, `companyDomain: "hellofresh.com"`, `fetched: true`, **no `companyName`, no `roleTitle`, no `catalogListed`**, `reason: "Company identified from the job link."` |
| `POST /api/job-link/preview` `{"url":"https://join.jfrog.com/job/?job=8497707&gh_jid=8497707"}` (catalog job 544473 "Full-Stack Engineer - JFrog Security", JFrog) | `companyDomain: "jfrog.com"`, **`roleTitle: "Positions"`**, no `companyName`, no `catalogListed` |
| `POST /api/job-link/preview` `{"url":"https://careers.roblox.com/jobs/8473879?gh_jid=8473879"}` (catalog job 538373 "General Manager, India", Roblox) | **`status: "unreachable"`, `employerConfidence: "unreachable"`**, `fetched: true`, `reason: "We could not reach this job link."`, no `companyDomain`, no `companyName` |
| `POST /api/job-link/preview` `{"url":"https://www.d2l.com/careers/jobs/?job_id=8502595&gh_jid=8502595"}` (catalog job 513046 "Localization Specialist", D2L) | **`roleTitle: "Localization Specialist Job in \| Careers at D2L"`**, no `companyName`, no `catalogListed` |
| `POST /api/job-link/preview` `{"url":"https://www.brex.com/careers/8994202002?gh_jid=8994202002"}` (catalog job 511709 "Director, Partnership Revenue Operations", Brex) | `roleTitle` matches, `employerConfidence: "direct-domain"`, no `companyName`, no `catalogListed` |
| `POST /api/job-link/preview` `{"url":"https://careers.toasttab.com/jobs?gh_jid=8502622"}` (catalog job 512875, Toast) | `companyDomain: "toasttab.com"`, `roleTitle` matches, no `companyName`, no `catalogListed` |
| `POST /api/job-link/preview` `{"url":"https://lucidmotors.com/careers/search/5142041007?gh_jid=5142041007"}` (catalog job 544475 "Part Advisor", Lucid Motors) | `companyDomain: "lucidmotors.com"`, `roleTitle: "Part Advisor"`, no `companyName`, no `catalogListed` |
| `GET /api/search?q=https%3A%2F%2Fcareers.hellofresh.com%2Fglobal%2Fen%2Fjob%2F8487163%3Fgh_jid%3D8487163&offset=0&locationDetails=1` | `kind: "job-link"`, `total: 1`, `companies: [{slug:"hellofresh", name:"HelloFresh"}]`, `jobs: [524712]` |
| `GET /api/search?q=<jfrog url>&offset=0&locationDetails=1` | `kind: "job-link"`, `total: 1`, `companies: [jfrog]`, `jobs: [544473]` |
| `GET /api/search?q=<roblox url>&offset=0&locationDetails=1` | `kind: "job-link"`, `total: 1`, `companies: [roblox/Roblox]`, `jobs: [538373]` |
| `GET /api/search?q=<toast url>&offset=0&locationDetails=1` | `kind: "job-link"`, `total: 1`, `companies: [toast]`, `jobs: [512875]` |
| `POST /api/job-link/preview` `{"url":"https://job-boards.greenhouse.io/anthropic/jobs/5515771008"}` (control, D-754) | `status: "fresh"`, `employerConfidence: "verified"`, `companyDomain: "anthropic.com"`, `companyName: "Anthropic"`, `roleTitle: "Finance Systems Integration Engineer"`, `fetched: false`, `catalogListed: true`, `reason: "This role is listed in our job catalog."` |

Source on main `a4f1465b9`:

- `server/jobLinkPreviewRoutes.ts:115-146` — before `previewJobLink` the route runs the D-866 own-job-page
  lookup (`:116-128`) and the D-754 board lookup (`:131-139`). `:133` requires
  `permittedJobBoardFromUrl(canonicalUrl)` to answer `isJobUrl` and `externalId`; a company-hosted
  embedded Greenhouse link returns `null` there, so `lookupCatalogJob` is never called and the route
  falls through to `(deps.preview ?? previewJobLink)` at `:143-146`.
- `shared/jobLinkHosts.ts:34-44,63-137` — board-host sets and `permittedJobBoardFromUrl`: only
  `greenhouse.io` hosts, `jobs.ashbyhq.com`, `jobs.lever.co`, `apply.workable.com`,
  `*.workable.com`, `*.jobs.personio.de|com`, `*.teamtailor.com` and `*.recruitee.com`.
- `server/jobLinkPreview.ts:202-219` `extractRoleTitle` (JSON-LD `JobPosting`, `og:title`, `<title>`),
  `:220-262` `previewJobLink`: `:231` `directEmployerDomainFromTargetUrl`, `:235-240` fetches the
  direct-domain page, `:241` scrapes the title, `:244-256` answers `direct-domain` when reachable and
  `unreachable` with no trusted domain when the fetch fails (the Roblox case).
- `server/search.ts:1821-1863` `findCatalogJobByApplyUrl` (forms from `applyUrlSpellings` `:1783`,
  `applyUrlQueryForms` `:1815` and `jobApplyUrlCounterpart` in `shared/jobLinkHosts.ts:210`;
  `inArray(catalogJobs.applyUrl, forms)` with open + `verified` source + `listed` company predicates;
  exact canonical match wins over counterpart), wired at `:1915`.
- `client/src/pages/goal/start/GoalStart.tsx:96,107,174-182` — `/start` renders
  "Company identified: {companyName || companyDomain}{ · roleTitle}" and a `warn` status line when the
  preview has no `companyDomain`; `:107` requires a company domain when `status === "unreachable"` with
  no safe employer. So the JFrog link shows "Company identified: jfrog.com · Positions", the D2L link
  shows "Company identified: d2l.com · Localization Specialist Job in | Careers at D2L", the
  HelloFresh link drops the role and company name, and the Roblox link shows "We could not reach this
  job link" with a company-domain field for a job the catalog lists as open.
- `client/src/pages/explore/jobLinkPrefill.ts:72-92` — the `/ask` line prints
  "From the posting: {roleTitle} at {name}" (or "a role at {name}"), so the junk titles reach `/ask`
  too.

## Steps

1. **Share the canonical apply-URL forms.** Move `applyUrlSpellings` and `applyUrlQueryForms` out of
   `server/search.ts:1783-1819` into `shared/jobLinkHosts.ts` (or export them beside
   `jobApplyUrlCounterpart`) and import them in `server/search.ts`, so search and the preview lookup
   read one form list (trailing slash, `www.`, hash, Ashby/Lever posting/application counterpart).
   Search behaviour is unchanged and `server/search.test.ts` and `shared/jobLinkHosts.test.ts` stay
   green.
2. **Add a catalog lookup by canonical apply URL** in `server/jobLinkCatalogLookup.ts`, beside
   `createJobLinkCatalogPreviewByIdLookup` (`:182`):
   `export type JobLinkCatalogUrlLookup = (canonicalUrl: string) => Promise<JobLinkCatalogMatch | null>`
   and `export function createJobLinkCatalogPreviewByUrlLookup(): JobLinkCatalogUrlLookup`. Read
   `catalogJobs` joined to `companies` and `companyJobSources` with the same predicates as
   `findCatalogJobByApplyUrl` (at least one `applyUrl` form; `companyJobSources.status = "verified"`;
   `companies.status = "listed"`), return `{ companyDomain, companyName, roleTitle, closed: closedAt !== null }`
   from the row whose `canonicalJobApplyUrl(applyUrl)` equals the canonical pasted URL first and its
   counterpart second (`jobApplyUrlCounterpart`), `null` when none. No migration, no new index: it is
   the same `inArray(catalogJobs.applyUrl, forms)` query `findCatalogJobByApplyUrl` already runs on
   every pasted job link in search.
3. **Ask the catalog in the preview route.** In `server/jobLinkPreviewRoutes.ts`, after the own-job-page
   branch and the permitted-board branch and only when `!forbidden`, call the URL lookup on
   `canonicalUrl` bounded by `withJobLinkCatalogLookupTimeout` (1500 ms) and, on a match, answer
   `catalogPreview(canonicalUrl, match)` — the same shape as D-754/D-866: `status: "fresh"` or
   `"unreachable"` when closed, `employerConfidence: "verified"`, the catalog company domain, name and
   role title, `fetched: false`, `catalogListed: true`, reason "This role is listed in our job catalog."
   (or "This role is no longer listed." with recovery "Check that the job is still open, then continue.").
   A `null` answer, a timeout or an error falls through unchanged to today's `previewJobLink`; a
   forbidden host is never looked up or fetched; a company careers-site URL that is not a catalog
   apply URL keeps today's answer. Wire the lookup through a `lookupCatalogJobByUrl` dep on
   `registerJobLinkPreviewRoutes` with the same default dynamic-import fallback the by-id lookup uses
   (`:121`), or at `server/_core/index.ts:261`.
4. **Red-first tests.**
   - `server/jobLinkCatalogLookup.test.ts`: the URL lookup matches every spelled form (`www.`, trailing
     slash, hash) and the posting/application counterpart; a closed catalog job returns `closed: true`;
     an unlisted company, an unverified source or a non-catalog URL returns `null`; a forbidden host is
     never queried.
   - `server/jobLinkPreview.test.ts` (injected `lookupCatalogJobByUrl`, like the D-754/D-866 tests):
     the HelloFresh `?gh_jid=` URL answers `catalogListed: true`, `employerConfidence: "verified"`,
     `companyDomain: "hellofresh.com"`, `companyName: "HelloFresh"`, `roleTitle` the catalog title,
     `status: "fresh"`, `fetched: false`, `reason: "This role is listed in our job catalog."`, and the
     preview function is not called; the JFrog URL answers the catalog title ("Full-Stack Engineer -
     JFrog Security") and never "Positions"; the Roblox URL answers `status: "fresh"`,
     `employerConfidence: "verified"`, `companyName: "Roblox"`, `roleTitle: "General Manager, India"`,
     not `unreachable`; a closed match answers `status: "unreachable"`, `catalogListed: true`,
     `reason: "This role is no longer listed."`; a non-catalog URL and a forbidden host fall back to
     today's answer unchanged; the D-754 board tests and D-866 own-job-page tests stay green.
   - `client/src/pages/explore/jobLinkPrefill.test.tsx` and
     `client/src/pages/goal/start/goalStart.prefill.test.tsx`: a catalog-listed preview of the
     HelloFresh URL renders "From the posting: Health & Safety Manager (all genders) at HelloFresh" and
     `/start` shows "Company identified: HelloFresh · Health & Safety Manager (all genders)"; the
     Roblox preview enables Continue with no company-domain field.
5. **Live readback before the row is done** (after deploy):
   - `POST /api/job-link/preview` with the HelloFresh, JFrog, Roblox, D2L and Brex URLs above answers
     `catalogListed: true`, `employerConfidence: "verified"`, the catalog `companyName` and `roleTitle`,
     `fetched: false` (and the D-754 Anthropic control is unchanged).
   - `/start` pasted with the HelloFresh URL shows "Company identified: HelloFresh · Health & Safety
     Manager (all genders)"; the Roblox URL shows "Company identified: Roblox · General Manager,
     India" with Continue enabled and no company-domain field; `/ask?jobUrl=<HelloFresh url>` shows
     "From the posting: Health & Safety Manager (all genders) at HelloFresh". Capture 1280 and 390.
   - Update `docs/SYSTEM_MAP.md:28` (the job-link preview row) in the same change.

## Acceptance

- `pnpm check` and the focused Vitest files pass; the live readback and 1280/390 captures are
  recorded in the row report.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal-text or ranking-order change.

## Status

- START-catalog-apply-url: todo (CEO review D-884, 20 Dec 2026). Registered from live reads, not yet
  built.

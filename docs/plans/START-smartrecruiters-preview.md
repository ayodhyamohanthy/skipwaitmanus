# START-smartrecruiters-preview: `/start` and `/ask` cannot confirm a SmartRecruiters job the catalog already lists

| Field | Value |
|---|---|
| Task / tier | `START-smartrecruiters-preview` / Tier 2 |
| Lane / branch | `start-smartrecruiters-preview` / `agent/queue/start-smartrecruiters-preview` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `a40070b1b`, D-1296, D-754, D-763, D-866, D-1095, D-469, D-1099 |

## Why

A seeker who opens a SmartRecruiters catalog job on SkipWait and clicks **Request a referral** arrives on `/ask` with the posting link, but no role confirmation. Live 27 Dec 2026 (main `6667aec93`, API/web `b05c337c0d8c39d2d1516da14f3f086185b02011`):

- `/api/jobs/779916` is `仓库主管（济南）_VM` at Bosch, `applyUrl`
  `https://jobs.smartrecruiters.com/BoschGroup/744000169037209`; its live page `/jobs/779916-vm` links its
  "Request a referral" CTA to `/ask?jobUrl=https%3A%2F%2Fjobs.smartrecruiters.com%2FBoschGroup%2F744000169037209`.
- On that `/start?jobUrl=…` page (Playwright 390×844, signed out) the only line is
  `Company identified: bosch.com` — no company name, no role title.
- On `/ask?jobUrl=…` the page says "We'll check whether this job link belongs to a Bosch role before creating
  your request." and shows **no** "From the posting" line.
- `POST /api/job-link/preview` for the link answers `status: "fresh"`, `employerConfidence: "verified"`,
  `companyDomain: "bosch.com"`, `fetched: false`, no `companyName`, no `roleTitle`, no `catalogListed`.
- Yet `GET /api/search?q=<same link>` answers `kind: "job-link"` with job `779916`
  (`仓库主管（济南）_VM`, Bosch, same apply URL), and `/api/jobs/779916` answers 200. The catalog already
  holds the answer.
- A Greenhouse catalog link (`https://job-boards.greenhouse.io/ramp/jobs/8042562003`) previews with
  `roleTitle: "Copy of Chief Legal Officer"` and `catalogListed: true`; `/start` shows
  `Company identified: Ramp · Copy of Chief Legal Officer` and `/ask` shows
  `From the posting: Copy of Chief Legal Officer at Ramp`.
- A Workday link keeps the deliberate refusal (`unreachable`, `/ask`: "We don't read links from this job
  board…", D-469/D-1099) and must stay unchanged.

Why: `server/jobLinkPreviewRoutes.ts:155-162` gates the D-754 catalog lookup behind `!forbidden` and
`permittedJobBoardFromUrl`; `shared/jobLinkHosts.ts:48-52` makes `jobs.smartrecruiters.com` forbidden via
`HOSTED_JOB_PLATFORMS`. `previewForbiddenHost` (`server/jobLinkPreviewRoutes.ts:87-112`) resolves only
`companyDomain`, so there is no `companyName`, `roleTitle` or `catalogListed`. On the client,
`isUsablePreview` (`client/src/pages/explore/jobLinkPrefill.ts`) is false for `fetched: false` without
`catalogListed`, so `jobLinkLine` returns null; `GoalStart.tsx:238` falls back to
`preview.companyName || preview.companyDomain`, printing `bosch.com`.

`START-catalog-preview` (D-754) answered permitted Ashby/Lever/Greenhouse links from the catalog and left
forbidden hosts out so they are never fetched or read. D-1095 already admits SmartRecruiters as a catalog
provider through its public keyless postings API and names `https://jobs.smartrecruiters.com/{company}/{id}` as
the posting page a person opens (`server/jobSources/smartRecruiters.ts:51-53`,
`server/jobSources/sourceAdmission.ts:309-311`). In the latest 200 `/api/jobs/results` jobs (offsets 0, 50, 100,
150), 36 are on `jobs.smartrecruiters.com` (13 of the first 50).

## What to build (`owns`)

- **`shared/jobLinkHosts.ts`**: add a read-only parser for a SmartRecruiters job page —
  `https://jobs.smartrecruiters.com/<company>/<numeric posting id>` and the `careers.smartrecruiters.com`
  spelling of the same two-segment path, ignoring an optional trailing slug after the numeric id — returning
  `{ provider: "smartrecruiters", boardToken, externalId }` or null. Do **not** change
  `isForbiddenJobLinkHost` or `permittedJobBoardFromUrl`: the host stays un-fetchable.
- **`server/jobLinkPreviewRoutes.ts`**: in the route, when `forbidden` is true, `deps.lookupCatalogJob` exists
  and the new parser returns a job identity, read the catalog with the existing bounded
  `withJobLinkCatalogLookupTimeout(deps.lookupCatalogJob(...))` before `previewForbiddenHost`. On a match,
  return the existing `catalogPreview(canonicalUrl, match)` answer (`status: "fresh"` or the closed-job
  answer, `catalogListed: true`, `fetched: false`, `companyName`, `companyDomain`, `roleTitle`). On no match,
  timeout or error, fall through to today's `previewForbiddenHost` answer unchanged. Never call the page
  fetch for a forbidden host.
- **Only SmartRecruiters.** Workday (D-469/D-1099), LinkedIn, Indeed, Rippling and every other forbidden host
  never call the catalog lookup and keep today's answer. No outbound request is added to the preview route;
  the only read is the existing indexed lookup (`companyJobSources` verified + listed company + `catalogJobs`
  by `(sourceId, externalId)`; `server/jobLinkCatalogLookup.ts`, unchanged unless a test proves a small
  adjustment is needed).
- **Client:** no source change is expected — the D-754 catalog preview payload already makes `isUsablePreview`
  true and `jobLinkLine` say `From the posting: <roleTitle> at <Company>`, and `GoalStart` say
  `Company identified: <Company> · <roleTitle>`. Pin both with tests.
- **Tests (red first):**
  - `server/jobLinkPreviewSuggestion.test.ts` / `server/jobLinkUrlAny.test.ts` (route tests): a SmartRecruiters
    catalog link with a match answers `roleTitle`, `companyName`, `catalogListed: true`, `fetched: false` and
    calls `lookupCatalogJob` with `{ provider: "smartrecruiters", boardToken: "BoschGroup", externalId:
    "744000169037209" }`; a closed catalog row answers the closed message; no match or lookup error falls back
    to today's forbidden-host answer (companyDomain only) and never calls the page fetch; Workday, LinkedIn,
    Indeed and malformed SmartRecruiters paths never call the catalog lookup.
  - `shared/jobLinkHosts.test.ts`: jobs host and careers host two-segment shapes, trailing slug ignored,
    missing id / extra path / query-only / other hosts return null, `isForbiddenJobLinkHost` stays true.
  - `client/src/pages/explore/jobLinkPrefill.test.tsx` and
    `client/src/pages/goal/start/goalStart.prefill.test.tsx`: pin `isUsablePreview`/`jobLinkLine` and the
    `/start` status line for the SmartRecruiters catalog payload.
- **`docs/SYSTEM_MAP.md`**: update the job-link preview line to note that a catalog-held SmartRecruiters link
  also answers from the verified catalog row (read-only, no board fetch; Workday and other forbidden hosts
  unchanged).
- **Captures**: record 1280/390 `/start` and `/ask` captures for the SmartRecruiters link in
  `design/goal-ui/captures/start-catalog-preview-smartrecruiters/`.

Shares `shared/jobLinkHosts.ts`, `server/jobLinkPreviewRoutes.ts` and the test files with
`START-catalog-preview` (todo row whose build already landed in PR #3652) and `SEARCH-board-job-link` /
`SEARCH-own-job-page-link` (done). Whoever lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** arriving on `/ask` or `/start` from a SmartRecruiters catalog job sees the
  role title and Bosch (or their company) confirmed, with no "we'll check" uncertainty; loading, empty, closed
  and error states stay as D-754 renders them.
- **Truth:** the answer comes only from a verified source row and a listed company; it says the role is listed
  in our job catalog (`catalogListed: true`, `fetched: false`), never that the page was fetched; a closed job
  says it is no longer listed; an unknown link keeps today's honest answer.
- **Legal boundary:** no request to `jobs.smartrecruiters.com` or any forbidden host is added; Workday and all
  other forbidden hosts keep today's refusal; D-452 (4), D-469 and D-1099 stand.
- **Privacy:** public catalog rows only (title, company, domain); no seeker data, no new field, no log of
  personal data.
- **Reversible / no cost:** one parser plus one route branch reusing the existing catalog lookup and
  `catalogPreview` answer; no schema, migration, switch, environment key, dependency, provider call, price,
  money rule, login, identity, privacy, legal text or ranking change.

## Acceptance

- Live signed-out `/start?jobUrl=https%3A%2F%2Fjobs.smartrecruiters.com%2FBoschGroup%2F744000169037209` shows
  `Company identified: Bosch · 仓库主管（济南）_VM`; `/ask?jobUrl=…` shows
  `From the posting: 仓库主管（济南）_VM at Bosch`; the preview answers `catalogListed: true`, `fetched: false`.
- A closed catalog row answers the closed message; an unknown SmartRecruiters link keeps today's answer; a
  Workday link keeps the refusal and neither calls the catalog lookup; no fetch to a forbidden host.
- Focused route/preview/host/client tests pass; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass;
  1280/390 captures are recorded in `design/goal-ui/captures/start-catalog-preview-smartrecruiters/`.
- No schema, migration, switch, environment key, dependency, provider call, price, money, login-rule, identity,
  privacy, legal-text or ranking change.

## Sources

- Live 27 Dec 2026 on main `6667aec93`, API/web `b05c337c0d8c39d2d1516da14f3f086185b02011`:
  `/api/jobs/779916` (title `仓库主管（济南）_VM`, company Bosch, apply URL
  `https://jobs.smartrecruiters.com/BoschGroup/744000169037209`); `/jobs/779916-vm` CTA
  `/ask?jobUrl=https%3A%2F%2Fjobs.smartrecruiters.com%2FBoschGroup%2F744000169037209`;
  `/start?jobUrl=…` text `Company identified: bosch.com`; `/ask?jobUrl=…` text "We'll check whether this job
  link belongs to a Bosch role before creating your request." with no "From the posting" line;
  `POST /api/job-link/preview` response `{"status":"fresh","employerConfidence":"verified","companyDomain":"bosch.com","fetched":false,"reason":"Company identified from the job link.","recoveryAction":"Continue to your resume."}`;
  `GET /api/search?q=<link>` response `{"kind":"job-link","jobs":[{"id":779916,"title":"仓库主管（济南）_VM","company":"Bosch","applyUrl":"https://jobs.smartrecruiters.com/BoschGroup/744000169037209"}]}`;
  Greenhouse Ramp contrast `/start` `Company identified: Ramp · Copy of Chief Legal Officer`, `/ask`
  `From the posting: Copy of Chief Legal Officer at Ramp`; Workday contrast `unreachable` + "We don't read
  links from this job board…". Host sample from `/api/jobs/results?offset=0,50,100,150`: 36
  `jobs.smartrecruiters.com` of 200 (13 of first 50).
- Code on main `6667aec93`: `server/jobLinkPreviewRoutes.ts:48-61,87-112,155-162`;
  `shared/jobLinkHosts.ts:48-52,63-142,144-160`; `server/jobLinkCatalogLookup.ts:84-112`;
  `client/src/pages/explore/jobLinkPrefill.ts` (`isUsablePreview`, `jobLinkLine`);
  `client/src/pages/goal/start/GoalStart.tsx:238`; `server/jobSources/smartRecruiters.ts:51-53`;
  `server/jobSources/sourceAdmission.ts:309-311`; `server/search.ts:742-780`.
- Decisions: D-754 (`START-catalog-preview`), D-763 (`SEARCH-board-job-link`), D-866
  (`SEARCH-own-job-page-link`), D-1095 (SmartRecruiters catalog provider), D-469 and D-1099 (Workday not
  read), D-452 (4), D-153, D-437, D-434, D-200, D-085.
- No row or open PR covers it: `docs/plans/assignments.json` on `6667aec93` and open PRs #5849–#5889.

## Status

- START-smartrecruiters-preview: registered by CEO review (D-515 stand-in, seeker journey: search, request, pay; D-085, D-153, D-437, D-434, D-200) on 2026-12-27 from main `6667aec93`; `todo`.
- START-smartrecruiters-preview: re-synced to D-1296 (D-202) — DeepSeek V4.1 Flash 1214 · 56ba — 2026-12-27 — read D-1296 in full: it is this row's own registration and matches the packet's scope, owns and acceptance (Tier 2, `agent/queue/start-smartrecruiters-preview`, task row 1490, syncedTo D-1295); no newer decision changes the packet; no code change. `syncedTo: D-1296`.
- START-smartrecruiters-preview: in progress — DeepSeek V4.1 Flash 1214 · 9295 — 2026-12-27 — branch agent/queue/start-smartrecruiters-preview.

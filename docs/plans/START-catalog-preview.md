# START-catalog-preview: the `/start` job-link preview doubts Ashby and Lever jobs the catalog lists as open (D-754)

| Field | Value |
|---|---|
| Task / tier | `START-catalog-preview` / Tier 2 |
| Lane / branch | `start-catalog-preview` / `agent/queue/start-catalog-preview` |
| Checked | main `2fe073f9d`, D-754 |

## Why

A seeker who finds a role on `/jobs` or `/explore/:slug` and clicks **Request a referral** lands on
`/start` with the job link prefilled. For an Ashby or Lever job the page then says:

> Company identified as zapier.com; we couldn't verify this page is still open. Check the link before sending.

and `/ask` shows no "From the posting" line. Yet SkipWait's own catalog lists that exact job as
open (live 19 Dec 2026, web `1fe9f1173`, API `8e6aab03b`):

- `/api/jobs/results?offset=0` returns job `413749` "Sr. Backend Engineer" at Zapier with
  `applyUrl` `https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8`; `/api/jobs/413749`
  answers 200 with the same `applyUrl` and title.
- `POST /api/job-link/preview` for that URL answers `status: "unreachable"`,
  `employerConfidence: "verified"`, `companyDomain: "zapier.com"`, `companyName: "Zapier"`,
  `fetched: false`, `reason: "Company identified from its verified job board. We have not checked
  this posting."`, `recoveryAction: "Check that the job is still open, then continue."`
- The same for a Palantir Lever link from the catalog
  (`https://jobs.lever.co/palantir/f10a06c2-0589-4b4b-8a4d-04deac23c82d`): `status: "unreachable"`,
  `companyName: "Palantir"`, `fetched: false`.
- A Greenhouse catalog link (`https://job-boards.greenhouse.io/anthropic/jobs/5514560008`) answers
  `status: "fresh"`, `roleTitle: "Research Operations, Security Labs"`, `fetched: true`, and `/ask`
  shows "From the posting: Research Operations, Security Labs at Anthropic".
- In the first 100 catalog jobs (`/api/jobs/results?offset=0` and `offset=50`), 35 are Ashby and 1
  is Lever; 38 are Greenhouse and 26 are direct company pages.

Why: `previewJobLink` (`server/jobLinkPreview.ts:235-240`) only requests the page body for direct
domains and Greenhouse boards (`requestedBody`), so Ashby and Lever links are never checked and
the UI renders the "couldn't verify this page is still open" warning (`GoalStart.tsx:176-177`).
The catalog already knows the job is open, its title and its company.

## What to build (`owns`)

Make `POST /api/job-link/preview` answer from the open catalog job when the canonical link matches
one, before falling back to today's hosted-board answer:

- Parse the link with the existing `permittedJobBoardFromUrl` (`shared/jobLinkHosts.ts`) to get
  provider + board token + external id (Ashby `/<token>/<id>`, Lever `/<token>/<id>`, Greenhouse
  `/jobs/<id>` or `/embed/job_app?token=<id>`). Look up the verified `companyJobSources` row by
  provider + board token and the `catalogJobs` row by `(sourceId, externalId)` through the existing
  unique index `catalog_jobs_source_external_unique` — no migration, no new index, no full scan.
  Keep the lookup read-only, bounded and injectable through the route deps so tests use a fake.
- When an open (`closedAt === null`) catalog job matches: answer `status: "fresh"`,
  `employerConfidence: "verified"`, the catalog company's primary domain and name, the catalog
  `roleTitle`, `fetched: false`, and a truthful reason such as "This role is listed in our job
  catalog." with recoveryAction "Continue to your resume." Do not claim the page was fetched.
- When the matching catalog job is closed: say so plainly ("This role is no longer listed.") and
  keep the seeker able to continue only as today's rules allow; never invent a fresh status.
- When no catalog job matches: keep today's answer unchanged (including forbidden hosts, which are
  never fetched and never looked up in the catalog).
- Client: `jobLinkPrefill.ts` (`isUsablePreview`, `jobLinkLine`) and `GoalStart.tsx` must treat a
  catalog-listed preview as usable (it is verified from the catalog, not a failed fetch) and show
  the role title, so `/ask` shows "From the posting: <roleTitle> at <Company>" and `/start` shows
  "Company identified: <Company> · <roleTitle>" instead of the warning. Keep the existing
  `fetched: false` rule for links that were truly never checked.
- Tests (red first): Ashby and Lever catalog links answer fresh with the role title and no
  warning; a closed catalog job is reported closed; an unknown board link keeps today's answer; a
  forbidden host is never looked up; the route stays rate-limited and cached; the client line and
  `/start` status render the catalog role title.
- Update `docs/SYSTEM_MAP.md` line 28 for the preview's catalog lookup. No schema, migration,
  switch, env key, dependency, price, money, login, identity, privacy or legal-text change.

Owns: `server/jobLinkPreview.ts`, `server/jobLinkPreview.test.ts`,
`server/jobLinkPreview.roleTitle.test.ts`, `server/jobLinkPreviewRoutes.ts`,
`server/jobLinkPreviewSuggestion.test.ts`, `server/jobLinkUrlAny.test.ts`,
`server/jobLinkCatalogLookup.ts`, `server/jobLinkCatalogLookup.test.ts`,
`server/_core/index.ts`, `shared/jobLinkHosts.ts`, `shared/jobLinkHosts.test.ts`,
`client/src/pages/explore/jobLinkPrefill.ts`, `client/src/pages/explore/jobLinkPrefill.test.tsx`,
`client/src/pages/goal/start/GoalStart.tsx`, `client/src/pages/goal/start/goalStart.prefill.test.tsx`,
`docs/SYSTEM_MAP.md`, `docs/plans/START-catalog-preview.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person arriving from `/jobs` or a company page** sees the role they just chose confirmed by
  name and title, with no doubt cast on a job SkipWait itself lists as open.
- **Truth:** the answer says the role is listed in the catalog, never that the page was fetched;
  a closed catalog job is reported closed; unknown links keep today's honest answer.
- **Money and privacy:** no price, credit, plan, consent, login or identity change; the lookup
  reads public catalog rows only and never fetches a forbidden host.
- **Reversible:** one server lookup and one client condition; no schema or switch.

## Acceptance

- Live signed-out `/start` with a catalog Ashby link and a catalog Lever link shows the company
  and role title with no "couldn't verify this page is still open" warning; `/ask?jobUrl=…` shows
  "From the posting: <roleTitle> at <Company>"; a Greenhouse link is unchanged.
- A closed catalog job and an unknown board link answer truthfully; forbidden hosts are never
  fetched or looked up.
- Focused route, preview, lookup and client tests pass; `pnpm check`, token audit, migration lint,
  deploy triggers and `pnpm build` pass; 1280/390 captures of `/start` and `/ask` for the Ashby
  link are recorded in `design/goal-ui/captures/start-catalog-preview/`.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy
  or legal-text change.

## Status

- START-catalog-preview: owns widened — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — added `design/goal-ui/captures/start-catalog-preview/**` to owns: the packet's acceptance requires 1280/390 captures of `/start` and `/ask` for the Ashby link in that folder; no runtime change.
- START-catalog-preview: in progress — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — branch agent/queue/start-catalog-preview. Built the catalog lookup: `permittedJobBoardFromUrl` now carries the Ashby/Lever/Greenhouse job id; `server/jobLinkCatalogLookup.ts` reads the verified `companyJobSources` row by provider + board token and the `catalogJobs` row by `(sourceId, externalId)` through the existing unique indexes (read-only, bounded, injectable); `POST /api/job-link/preview` answers an open catalog job fresh (`catalogListed: true`, `fetched: false`, `roleTitle`, company) and a closed one plainly, never looking up forbidden hosts and falling back to today's answer on no match or lookup failure; `jobLinkPrefill.ts` and `GoalStart.tsx` treat a catalog-listed preview as usable and show the role title, with the closed line. Tests: `server/jobLinkCatalogLookup.test.ts` (5), `shared/jobLinkHosts.test.ts`, `server/jobLinkPreviewSuggestion.test.ts` (catalog route cases), client `jobLinkPrefill.test.tsx` and `goalStart.prefill.test.tsx`; 8 focused files / 151 tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; 1280/390 captures in `design/goal-ui/captures/start-catalog-preview/` (manifest.json). PR pending; exact-head CI, landing and live readback remain unverified.
- START-catalog-preview: done — a71922396 — verified 2026-12-28 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · 6c70 — [PR #3652](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3652) (head `663e8dad7b83bcecf4234ea84fb52549692eb499`, merged 2026-12-19T14:49:49Z) merged as `a71922396e579a0c83a0d84d545c2b83eb6ed37a`, an ancestor of `origin/main` `2dd31f0b52569e22f886038aa4dafef8a2fa42a0` and of live web and API `ec9e09781acb4f5981090faf7d53c9fff3fce324`; it changed only its owns paths plus `design/goal-ui/captures/start-catalog-preview/` (12 passed scenario captures, manifest.json), no schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change. On `main` `2dd31f0b5`: focused tests `server/jobLinkCatalogLookup.test.ts`, `server/jobLinkPreviewSuggestion.test.ts`, `server/jobLinkPreview.test.ts`, `server/jobLinkPreview.roleTitle.test.ts`, `server/jobLinkUrlAny.test.ts`, `shared/jobLinkHosts.test.ts`, `client/src/pages/explore/jobLinkPrefill.test.tsx` and `client/src/pages/goal/start/goalStart.prefill.test.tsx` pass 8 files / 281 tests; closed-catalog answers are pinned by `server/jobLinkCatalogLookup.test.ts` (`closed: true`), `server/jobLinkPreviewSuggestion.test.ts` and the client prefill tests (the public catalog lists open jobs only, so no closed id was available live). Live 2026-12-28 at 1280x900 and 390x844 signed-out (headless Chromium, `https://skipwait.me`, web/API `ec9e09781`): the catalog Ashby link `https://jobs.ashbyhq.com/trm-labs/d90d2ac3-d58d-4b63-b229-d2b09a4d8385` answers `status: fresh`, `employerConfidence: verified`, `companyName: TRM Labs`, `roleTitle: Technical Recruiter - Engineering`, `fetched: false`, `catalogListed: true`, reason "This role is listed in our job catalog."; `/start?jobUrl=…` shows "Company identified: TRM Labs · Technical Recruiter - Engineering" with no "couldn't verify this page is still open" warning, and `/ask?jobUrl=…` shows "From the posting: Technical Recruiter - Engineering at TRM Labs". The catalog Lever link `https://jobs.lever.co/nium/8add67c4-fa1f-4987-acf0-b424bebb6a05` answers fresh, Nium, "Director – Country Compliance Officer & MLRO UK" and shows the same company · role line on `/start` and "From the posting: … at Nium" on `/ask`. A Greenhouse catalog link (`https://job-boards.greenhouse.io/celonis/jobs/8243589003?gh_jid=8243589003`) still answers fresh with "Senior Value Engineer - Public Sector" and shows the role title with no warning. An unknown Ashby board link answers `unreachable` / "We could not reach this job link."; a Workday link outside the catalog and a LinkedIn job link answer the forbidden-host `unreachable` "We couldn't read this link" without a fetch or catalog lookup. Every remaining live acceptance leg verified; row set to `done` and no other field changed.

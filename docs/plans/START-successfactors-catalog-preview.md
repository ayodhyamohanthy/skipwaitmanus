# START-successfactors-catalog-preview: a SuccessFactors catalog job link is not answered from the catalog

| Field | Value |
|---|---|
| Task / tier | `START-successfactors-catalog-preview` / Tier 2 |
| Lane / branch | `start-successfactors-catalog-preview` / `agent/queue/start-successfactors-catalog-preview` |
| Packet | `docs/plans/START-successfactors-catalog-preview.md` |
| Tracked issue | none open |
| Checked | main `49e55677b`, D-1328, D-1325, D-1317, D-1296, D-754, D-763, D-866 |
| Depends on | none |

## Why

A seeker who pastes a SuccessFactors-hosted job link that SkipWait's own catalog holds — Deloitte's
`https://southasiacareers.deloitte.com/job/…/62681344/` — gets a preview that fetches the careers
page and answers only `Company identified: deloitte.com`, with no company name, no role title and no
`catalogListed`, although the catalog holds the job, its company and its title and Greenhouse, Ashby,
SmartRecruiters and Workday catalog links already answer from the catalog.

Live 27 Dec 2026 (main `49e55677b`, API/web `66149d85ee92491869ff838ce6e13372b771d5ce`):

- `GET https://skipwait.me/api/companies/deloitte/jobs?cursor=0` answers 200: `total: 2276`,
  `completeness: "complete"`, `source: {"provider":"successfactors","boardToken":"southasiacareers.deloitte.com","status":"verified"}`;
  job id `784195`, `externalId: "62681344"`, `title: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial"`,
  `applyUrl: "https://southasiacareers.deloitte.com/job/Kolkata-Manager-SAP-VC-Kolkata-SAP-DSA-Metals%2C-Mining-and-Industrial/62681344/"`.
- `POST https://skipwait.me/api/job-link/preview` with that applyUrl answers
  `{"canonicalUrl":"https://southasiacareers.deloitte.com/job/…/62681344/","status":"fresh","employerConfidence":"direct-domain","companyDomain":"deloitte.com","fetched":true,"reason":"Company identified from the job link.","recoveryAction":"Continue to your resume."}`
  — no `companyName`, no `roleTitle`, no `catalogListed`.
- Contrast, same API and same day: a Greenhouse catalog link (`https://job-boards.greenhouse.io/stripe/jobs/8509491`,
  catalog job 694967) answers `employerConfidence: "verified"`, `companyName: "Stripe"`,
  `roleTitle: "Legal AI & Technology Partner"`, `fetched: false`, `catalogListed: true`,
  `reason: "This role is listed in our job catalog."`; an Ashby catalog link
  (`https://jobs.ashbyhq.com/openai/3b20d48a-a3a9-47cd-8f59-7a87d00e7e23`) answers `companyName: "OpenAI"`,
  `roleTitle: "Head of Strategic Buying Programs"`, `catalogListed: true`, `fetched: false`.
- What the seeker reads: `jobLinkLine` (`client/src/pages/explore/jobLinkPrefill.ts:74-90`) has no
  `roleTitle`, so `/ask` says `From the posting: a role at Deloitte` instead of the catalog title; `/start`
  (`client/src/pages/goal/start/GoalStart.tsx:239`) says `Company identified: deloitte.com` instead of
  `Company identified: Deloitte · Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial`.

## Why this happens, in code

- `shared/jobLinkHosts.ts:39-46` (`isPermittedJobBoardHost`) and `:63-132` (`permittedJobBoardFromUrl`) name
  only Greenhouse, Ashby, Lever, Workable, Personio, Teamtailor and Recruitee. Deloitte's SuccessFactors
  career site is a custom host (`southasiacareers.deloitte.com`), so `classifyJobLinkHost` (`:55-58`) returns
  `"company"`: it is neither a permitted board nor forbidden (`HOSTED_JOB_PLATFORMS` lists the vendor suffixes
  `successfactors.com` / `successfactors.eu` / `sapsf.com` / `sapsf.eu` at `shared/referralUrl.ts:116`, not
  custom career sites).
- `server/jobLinkPreviewRoutes.ts:162-172` gates the D-754 catalog branch behind
  `!forbidden && permittedJobBoardFromUrl(...)`, so it never runs for this link; the link falls to
  `previewJobLink` (`:194-199`, page fetch).
- The by-URL catalog lookup that already exists — `createJobLinkCatalogPreviewByUrlLookup`
  (`server/jobLinkCatalogLookup.ts:249`), wired at `server/_core/index.ts:285` — is consulted only for a
  forbidden Workday host (`server/jobLinkPreviewRoutes.ts:85-89,175-180`), so it never runs for the Deloitte
  link, and a vendor-hosted SuccessFactors link (`*.successfactors.com`, `*.sapsf.com`) is forbidden but does
  not match `isWorkdayCatalogHost`, so it gets no catalog lookup either.
- Scale: `shared/jobSourceSeed.ts:33-41` seeds one SuccessFactors source (Deloitte,
  `southasiacareers.deloitte.com`, verified); the live catalog holds **2,276** Deloitte postings, the only
  SuccessFactors board admitted today.

## What to build (`owns`)

- **`server/jobLinkPreviewRoutes.ts`** (+ `server/jobLinkPreviewSuggestion.test.ts`): consult the existing
  `deps.lookupCatalogJobByUrl` for a SuccessFactors-hosted link before the page fetch — a non-forbidden custom
  SuccessFactors career-site host (for example `southasiacareers.deloitte.com`) and a forbidden
  `*.successfactors.com` / `*.successfactors.eu` / `*.sapsf.com` / `*.sapsf.eu` host — through
  `withJobLinkCatalogLookupTimeout`; on a match answer with the existing `catalogPreview(canonicalUrl, match)`
  (`catalogListed: true`, `fetched: false`, `status: "fresh"`, `companyDomain`, `companyName`, `roleTitle`; the
  closed-job answer for a closed match); on no match, timeout or error fall through to today's answer unchanged
  (`previewJobLink` fetch for the company host, `previewForbiddenHost` refusal for a vendor host) and never add
  a request to a forbidden host. Identify a SuccessFactors host without guessing: a host whose verified
  `companyJobSources` row has `provider: "successfactors"` (the by-URL lookup already requires an open row, a
  verified source and a listed company), or a forbidden host under the SuccessFactors vendor suffixes. Keep
  `permittedJobBoardFromUrl`, the D-754 branch, the Workday branch (`isWorkdayCatalogHost`) and the
  SmartRecruiters branch (D-1296) unchanged.
- **`shared/jobLinkHosts.ts`** (+ `shared/jobLinkHosts.test.ts`): only if a shared host predicate
  (`isSuccessFactorsCatalogHost`) is needed; do not change `permittedJobBoardFromUrl` or the forbidden list.
- **Client:** no source change expected — the D-754 catalog payload makes `jobLinkLine`
  (`client/src/pages/explore/jobLinkPrefill.ts`) say `From the posting: <roleTitle> at Deloitte` and
  `GoalStart.tsx:239` say `Company identified: Deloitte · <roleTitle>`; pin both with tests
  (`client/src/pages/explore/jobLinkPrefill.test.tsx`, `client/src/pages/goal/start/goalStart.prefill.test.tsx`,
  `client/src/pages/ask.test.tsx`).
- **Red-first tests** (`server/jobLinkPreviewSuggestion.test.ts` beside the existing Workday catalog-listed
  cases): the Deloitte catalog applyUrl answers `catalogListed: true`, `fetched: false`,
  `companyDomain: "deloitte.com"`, `companyName: "Deloitte"`,
  `roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial"` and the page fetch is not
  called; a Deloitte link not in the catalog falls through to today's fetched answer; a
  `*.successfactors.com` vendor link not in the catalog keeps the forbidden-host refusal and is never fetched;
  a Greenhouse or Ashby catalog link keeps its D-754 answer; a Workday catalog link keeps its D-1308 answer.
- **`docs/SYSTEM_MAP.md`**: add to the job-link preview line that a SuccessFactors-hosted catalog link answers
  from its open catalog row by canonical apply URL before the page fetch (read-only; links outside the catalog
  keep today's answer).
- **Captures**: record 1280/390 `/ask` and `/start` captures for the Deloitte catalog link in
  `design/goal-ui/captures/start-catalog-preview-successfactors/`.
- Shares `server/jobLinkPreviewRoutes.ts` with the Workday and SmartRecruiters preview rows; whoever lands
  second merges current main and keeps both changes.

## Acceptance

- Live `POST https://skipwait.me/api/job-link/preview` for
  `https://southasiacareers.deloitte.com/job/Kolkata-Manager-SAP-VC-Kolkata-SAP-DSA-Metals%2C-Mining-and-Industrial/62681344/`
  answers `catalogListed: true`, `fetched: false`, `status: "fresh"`, `companyDomain: "deloitte.com"`,
  `companyName: "Deloitte"`, `roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial"`.
- Live signed-out `/ask` with that link shows `From the posting: Manager | SAP VC | Kolkata | SAP | DSA Metals,
  Mining and Industrial at Deloitte`; `/start` shows `Company identified: Deloitte · Manager | SAP VC | Kolkata |
  SAP | DSA Metals, Mining and Industrial`; Send is available as for a catalog-listed link.
- A Deloitte link not in the catalog keeps today's fetched answer; a `*.successfactors.com` vendor link not in
  the catalog keeps today's forbidden-host refusal and is never fetched; no new outbound request.
- Focused route/host/client tests pass; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass;
  1280/390 captures are recorded in `design/goal-ui/captures/start-catalog-preview-successfactors/`.

## Out of scope

The Workday (D-1317) and SmartRecruiters (D-1296) preview rows, raising or changing the catalog or its
SuccessFactors reader, any new outbound request, and any claim about jobs outside the catalog.

## Status

- START-successfactors-catalog-preview: todo — CEO review (D-1328), new row on `agent/queue/start-successfactors-catalog-preview`.
- START-successfactors-catalog-preview: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f7a8 — 2026-12-27 — branch agent/queue/start-successfactors-catalog-preview
- START-successfactors-catalog-preview: done — verification re-sync (D-942) by `new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f7a8`, 27 Dec 2026: latest landed report names PR #6044 merged as `1717c92d0` (on `origin/main`; focused 177/177, `pnpm check`/token audit/migration lint/deploy triggers/build pass, 4/4 captures passed); row `status` set to `done` in `docs/plans/rows/1617-START-successfactors-catalog-preview.json` with `syncedTo`, `owns` and `note` preserved. Live catalog preview readback pending deploy (`1717c92d0` is on main; main CI was red/queued and live API was still `d0864f95f`).

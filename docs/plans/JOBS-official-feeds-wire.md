# JOBS-official-feeds-wire: the built Sweden JobTech official feed never runs

| Field | Value |
|---|---|
| Task / tier | `JOBS-official-feeds-wire` / Tier 2 |
| Lane / branch | `jobs-official-feeds-wire` / `agent/queue/jobs-official-feeds-wire` |
| Packet | `docs/plans/JOBS-official-feeds-wire.md` |
| Checked | main `fad652fec`, D-999 |
| Depends on | none (`JOBS-sources-official-feeds` is done) |

## Why

`JOBS-sources-official-feeds` (D-609, PR #3421 merged 2026-12-19) built the Sweden JobTech
JobSearch reader — the only official public-sector feed the D-452 (4) review cleared (CC0,
documented public API, no robots.txt) — and its row is `done`. The wiring that makes the feed run
was left outside that row's `owns`, and no row or pull request has picked it up:

- **Nothing calls the reader.** `server/jobSources/officialFeeds.ts:13` exports
  `OFFICIAL_FEED_PROVIDERS = ["jobtech"]`, `:66` `jobTechCatalogJob` and `:103` `fetchJobTechJobs`,
  but `grep -rn "fetchJobTechJobs|jobTechCatalogJob"` matches only the module and its test. The
  catalog sync's provider dispatch `fetchJobBoard` (`server/jobSources/greenhouse.ts:159-181`)
  handles only greenhouse, ashby, lever, workable, personio, teamtailor and recruitee.
- **The provider is not in the catalog contract.** `shared/jobCatalog.ts:27-35`
  `jobCatalogProviderSchema` lists only those seven providers; `jobtech` is not a catalog provider.
- **The admission registry still refuses it.** `server/jobSources/sourceAdmission.ts:54` keeps
  `public_sector_feeds` as `not_cleared` ("per-feed proof missing: UK catalogue discontinued, France
  route disallowed, NYC terms keyless/agency proof missing, USAJOBS refusals stand; no worldwide ban
  inferred"), although the D-452 (4) review of 19 Dec 2026 recorded in `docs/plans/JOBS-engine.md`
  §3.17 cleared Sweden's JobTech JobSearch API and only USAJOBS, India's NCS and EU EURES stay
  uncleared. `isSourceAdmitted` therefore denies `jobtech` before any provider I/O.
- **The company door is not wired.** The packet §3.17 requires "no referral request is offered where
  no referrer can exist" for a public-sector employer; the feed never creates the company or its
  jobs, so that door is not reached.

The row's own status line says so: `docs/plans/JOBS-engine.md:302` — "(3) wiring the feed to
`shared/jobCatalog.ts`, the source admission registry (`public_sector_feeds`) and the company
door's 'no referral request where no referrer can exist' are outside this row's owns". No open row
or pull request covers it: `JOBS-sources-official-feeds` is done, `JOBS-sources-new-providers`
(PR #3408) is the separate Breezy/Pinpoint row, and open PRs checked 21 Dec 2026 have no JobTech
wiring.

## What to build (`owns`)

- **`shared/jobCatalog.ts`**: add `"jobtech"` to `jobCatalogProviderSchema` (and any provider
  label/display map it feeds).
- **`server/jobSources/sourceAdmission.ts`**: admit `jobtech` (the D-452 (4) cleared Sweden
  JobTech interface) — add it to `EXISTING_SUPPORTED_SOURCES` or an admitted entry with the
  D-452 (4) decision, and update the `public_sector_feeds` disposition so it names JobTech as
  cleared while USAJOBS/NCS/EURES stay not cleared. Keep every other disposition unchanged.
- **`server/jobSources/greenhouse.ts`**: dispatch `jobtech` in `fetchJobBoard` to
  `fetchJobTechJobs` (the reader takes an employer name; the sync's source row carries the
  employer as its board token/evidence — map it without inventing a board token).
- **`server/jobSources/sync.ts`** (and its test): read a `jobtech` source through the existing
  lane/gap/back-off path, writing the normalized jobs under the employing agency's company.
- **The company door**: a public-sector employer's company page offers no referral request where
  no referrer can exist (the packet §3.17 rule); reuse the existing no-referrer company state.
- **Red-first tests**: `shared/jobCatalog.test.ts` (jobtech is a provider),
  `server/jobSources/sourceAdmission.test.ts` (jobtech admitted; USAJOBS/NCS/EURES still denied),
  `server/jobSources/officialFeeds.test.ts` / `sync.test.ts` (a jobtech source syncs through
  `fetchJobBoard` and the catalog row is written), and the company-door test.
- **Docs**: update `docs/plans/JOBS-engine.md` §3.17 Status (wiring done) and this packet's Status.
- **Proof**: focused Vitest files, `pnpm check`, design-token audit, migration lint, deploy-trigger
  check, `pnpm build`, and a live readback after deploy (a JobTech employer's jobs in
  `/api/jobs/results` and the company page with no referral request).

## Never

- Read USAJOBS, India's NCS or EU EURES (not cleared; USAJOBS robots.txt refuses every crawler).
- Change the D-452 (4) review, the JobTech pacing/guard, the catalog schema, or any other
  provider's admission.
- Add a schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

Shares `shared/jobCatalog.ts`, `server/jobSources/sourceAdmission.ts`,
`server/jobSources/greenhouse.ts` and `server/jobSources/sync.ts` with the open
`JOBS-sources-new-providers` and `JOBS-sync-busy-first` rows; whoever lands second merges current
main and keeps both changes.

## Status

- JOBS-official-feeds-wire: owner — CEO review (D-1240) — DeepSeek V4.1 Flash 1214 · 78fc — 2026-12-24 — parked at the owner with needsAccess admin-session: the live readback needs an operator to create a Swedish public-agency company and a verified jobtech source on live, and the owner's ruling on §3.17's no-referral door (D-439, D-501 (1), D-363 require the request door for every company with no verified employee). Release condition: the owner creates the company and verified jobtech source on live and rules on §3.17; then the live readback runs and the row closes. The wiring is merged and live (PR #4323, 5cc37260a). No runtime change.
- `JOBS-official-feeds-wire`: **re-sync — D-1240 → D-1263** — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 57f5 — 2026-12-25 (D-202 CEO review, board's red/blocked/re-sync focus). Read every entry after D-1221: only D-1240 names this row, and its ruling (park at `owner` with `needsAccess: admin-session`, release condition above) is already recorded; every other newer entry (D-1222–D-1263) does not change this packet. Row stays `owner`, no build; `syncedTo` set to D-1263 in `docs/plans/assignments.json`.
- `JOBS-official-feeds-wire`: registered by CEO review on 21 Dec 2026 (main `fad652fec`), without a new
  decision row because the register is at D-999 and the picker parser rejects D-1000 until
  `PROCESS-decision-id-4digit` lands; `syncedTo: D-999`.
- `JOBS-official-feeds-wire`: **in progress** by DeepSeek V4.1 Flash · a41f (claim `81c826198`,
  21 Dec 2026; auto-land held because main CI was running and the live release was red). Build started.
- `JOBS-official-feeds-wire`: **build complete** — `jobtech` is the eighth catalog provider and
  `fetchJobBoard` dispatches it to `fetchJobTechJobs` with the source row's `boardToken` as the
  employer; `sourceAdmission` admits only JobTech via a separate D-452 (4) entry (the 17 D-524
  groups unchanged; `public_sector_feeds` names JobTech cleared and USAJOBS/NCS/EURES not cleared);
  company SEO checks the public `arbetsformedlingen.se/platsbanken/annonser` path. The JobTech
  reader now keeps only hits naming the requested employer (case/space-insensitive) because the
  API's `employer=` filter is a text search that also matched `Arbetsförmedlingen Södra Skåne`,
  `Hänvisning till Arbetsförmedlingen` and, for `Region Stockholm`, `Kriminalvården`. **Company door
  conflict:** no public-sector no-referral state was added; D-439, D-501 (1) and D-363 require the
  request door for every company with no verified employee, so the existing no-referrer waiting
  request and CTA remain and §3.17's "no referral request" line needs the owner's ruling. Proof:
  focused Vitest 8 files / 245 tests and `server/jobSources` + `shared` 172 files / 4,781 tests (the
  employer filter was red first); `pnpm check`, design-token audit, migration lint, deploy-trigger
  check and `pnpm build` pass. Live JobTech readback remains unverified: no Swedish-agency company
  or `jobtech` source is seeded, the admin create route writes `unverified`, and `loadSources` reads
  only `verified`/`failing`, so an operator must create a company and a verified source (or add a
  seed row) after deploy; the company-page-with-no-request proof does not exist because of the
  conflict.
- `JOBS-official-feeds-wire`: **todo — verification re-sync (D-986)** — DeepSeek V4.1 · f544 — 2026-12-24 —
  against main `8ca5678f5` and live web/API `21c4f7e71`, both containing PR #4323 (merge `5cc37260a`).
  **Passed:** PR #4323's wiring is on main and live — `jobtech` is in `jobCatalogProviderSchema`
  (`shared/jobCatalog.ts:39`), `sourceAdmission` admits only JobTech through `D452_CLEARED_SOURCES`
  (`server/jobSources/sourceAdmission.ts:189-196`), `fetchJobBoard` dispatches `jobtech` to
  `fetchJobTechJobs` (`server/jobSources/greenhouse.ts:241`), `boardUrlsFor` uses the public
  `arbetsformedlingen.se/platsbanken/annonser` path (`server/companySeoSources.ts:87`), and the reader
  keeps only hits naming the requested employer (`server/jobSources/officialFeeds.ts:112-131`).
  **Not passed:** the live JobTech readback — no Swedish-agency company or `jobtech` source is live:
  `GET https://skipwait.me/api/companies/search?q=arbetsformedlingen` (and `q=skatteverket`) returns no
  companies, the 875-company `/api/companies` list has no Swedish public agency,
  `/api/companies/arbetsformedlingen/jobs` answers 404 `Unknown company`, and
  `/api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 0` (the 269 live `location=Sweden` jobs all
  belong to 32 hosted-board companies, none from JobTech). Per the build status above, an operator must
  create a company and a verified `jobtech` source (or seed a row) after deploy. The
  company-page-with-no-referral-request leg also remains unproved: PR #4323 kept the existing request door
  because D-439, D-501 (1) and D-363 require it for a company with no verified employee (live
  `/explore/legora` shows "Request now · goes to Legora employees as they join"), so §3.17's "no referral
  request where no referrer can exist" still needs the owner's ruling. Row stays `todo`;
  `docs/plans/assignments.json` unchanged.
- `JOBS-official-feeds-wire`: **todo — verification re-sync (D-986, D-1209)** — DeepSeek V4.1 Flash 1214 · 966f — 2026-12-24 —
  against main `997235691` and live API `4e6217ac6` / web `435bda8ee`, all containing PR #4323 (merge `5cc37260a`).
  **Passed:** the wiring is on main and live — `jobtech` is in `jobCatalogProviderSchema`
  (`shared/jobCatalog.ts:39`), `sourceAdmission` admits only JobTech through `D452_CLEARED_SOURCES`
  (`server/jobSources/sourceAdmission.ts:191`), `fetchJobBoard` dispatches `jobtech` to `fetchJobTechJobs`
  (`server/jobSources/greenhouse.ts:241`), `boardUrlsFor` uses `https://arbetsformedlingen.se/platsbanken/annonser`
  (`server/companySeoSources.ts:87`), and the reader keeps only hits naming the requested employer
  (`server/jobSources/officialFeeds.ts:112-131`).
  **Not passed, live readback:** no Swedish public-agency company or `jobtech` source is live —
  `GET /api/companies/search?q=arbetsformedlingen` and `q=skatteverket` return no companies, the 875-company
  `/api/companies` list has none, `GET /api/companies/arbetsformedlingen/jobs` answers 404 `Unknown company`,
  `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 0`, and the 269 live `location=Sweden` jobs
  belong to 32 hosted-board companies (legora through salesforce), none from JobTech. An operator must create a
  Swedish public-agency company and a verified `jobtech` source after deploy (the admin create route requires an
  existing company and a board proof read with at least one posting).
  **Not passed, company door:** §3.17's "no referral request where no referrer can exist" conflicts with D-439,
  D-501 (1) and D-363 (live `/explore/legora` still shows "Request now · goes to Legora employees as they join");
  this leg waits on the owner's ruling.
  Row stays `todo`; per D-1209 its branch moves to `agent/queue/jobs-official-feeds-wire-20261224` in the same
  commit (no row owns the remaining legs, `dependsOn` unchanged). Next session should report blocked rather than rebuild.
- `JOBS-official-feeds-wire`: **unblock — D-1221** — new-provider-19/deepseekv4.1-flash-1214 · 4313 — 2026-12-24 — branch `agent/architect/jobs-official-feeds-wire-20261224` (D-200, D-1028). The block is answered: the wiring is merged and live (PR #4323, `5cc37260a`); the company door keeps the D-439 request door (D-439, D-501 (1), D-363 win over §3.17's "no referral request" line; the company-door acceptance is the existing D-439 door); the only remaining leg is the live readback, which needs an administrator session on production to create a Swedish public-agency company and a verified `jobtech` source and read back `/api/jobs/results` and the company page. Row stays `todo` with `needsAccess: "admin-session"` and `syncedTo: D-1221`.
- `JOBS-official-feeds-wire`: **owner — D-1200000000** (CEO review, D-085, D-515 stand-in — board's red, blocked and re-sync rows) — 2026-12-31 — the admin-session block is stale: the fixed QA admin demo (`admin@reviewer.skipwait.me`, D-542, `REVIEWER_ALLOW_ADMIN=true`) signs in with the admin role in the manual-dispatch Live QA modes `admin-ops` and `admin-flow-health` (done 25 Dec 2026; live dispatch `51752213113` passed), and `POST /api/admin/companies` (`server/companyDirectoryRoutes.ts:155`) and `POST /api/admin/job-sources` (`server/jobCatalogRoutes.ts:471`) gate on `role === "admin"`. The live JobTech readback leg moves to `QA-admin-jobs-readback` (`dependsOn` added); `needsAccess: "admin-session"` and its reason are removed; the row stays `owner` for the owner's §3.17 ruling alone (D-1240 (b)). No runtime change.
- `JOBS-official-feeds-wire`: **takeover re-check** — DeepSeek V4.1 Flash 1214 · 18f3 — 2026-12-31 — preflight on origin/main `c6b2915223` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-609, D-452 (4)); merged origin/main cleanly (`b6da941a18`); wiring verified on main: `jobtech` is in `shared/jobCatalog.ts:39`, admitted in `server/jobSources/sourceAdmission.ts:433`, and dispatched in `server/jobSources/greenhouse.ts:257`; live API `699d81f35d9bcb4a9292d6e1fabb18a065ca42d4`: `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 0`, `GET /api/companies/search?q=arbetsformedlingen` returns `{"companies":[],"discovered":[]}`. Nothing buildable without the owner/operator legs (D-399 build-ahead): the live JobTech readback needs an operator to create a Swedish public-agency company and a verified `jobtech` source (dependsOn `QA-admin-jobs-readback`), and the §3.17 "no referral request where no referrer can exist" door conflicts with D-439, D-501 (1) and D-363 and waits on the owner's ruling. Row stays `owner` with branch `agent/queue/jobs-official-feeds-wire-20261224`; no code, seed, source or owner call changed.
- `JOBS-official-feeds-wire`: **takeover re-check** — DeepSeek · e2d7 — 2026-12-31 — preflight on origin/main `e5429dc465` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-1200000000, D-1240, D-1221, D-609, D-452 (4)); merged origin/main cleanly (`8ddeeeb7a2`); wiring still on main: `jobtech` in `shared/jobCatalog.ts:39`, admitted in `server/jobSources/sourceAdmission.ts:433`, dispatched in `server/jobSources/greenhouse.ts:257`; live API `7c8c20ba712ba66af7777da77d7de7955f1f545c`: `GET /api/companies/arbetsformedlingen` returns the company (`domains: ["arbetsformedlingen.se"]`, `referrerPresence: "none"`), `GET /api/companies/arbetsformedlingen/jobs` returns 35 jobs (companyId 891, sourceId 795), `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 35` — the live JobTech readback leg now has live evidence (row `QA-admin-jobs-readback`, still `todo` on main, owns that leg); nothing buildable without the owner: the §3.17 "no referral request where no referrer can exist" door conflicts with D-439, D-501 (1) and D-363 and waits on the owner's ruling (D-1240 (b), D-1200000000). Row stays `owner` with branch `agent/queue/jobs-official-feeds-wire-20261224`; no code, seed, source or owner call changed.
- `JOBS-official-feeds-wire`: **takeover re-check** — DeepSeek V4.1 Flash 1214 · 1158 — 2026-12-31 — preflight on origin/main `331dd07427` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-1200000000, D-1240, D-1221, D-609, D-452 (4)); merged origin/main cleanly (`f785cb1d75`); wiring on main: `jobtech` in `shared/jobCatalog.ts:39`, admitted in `server/jobSources/sourceAdmission.ts:433`, dispatched in `server/jobSources/greenhouse.ts:257`; live API `a44293fc13f0782c5011d675902028e377e1277a`: `GET /api/companies/arbetsformedlingen` returns the company (`referrerPresence: "none"`), `GET /api/companies/arbetsformedlingen/jobs` returns 35 jobs, `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 35`; the live readback leg is closed — `QA-admin-jobs-readback` is `done` on main (live dispatch 52916190180: companyId 891, sourceId 795, 35 jobs). Nothing left to build without the owner (D-399 build-ahead): the §3.17 "no referral request where no referrer can exist" door conflicts with D-439, D-501 (1) and D-363 and waits on the owner's ruling (D-1240 (b), D-1200000000). Row stays `owner` with branch `agent/queue/jobs-official-feeds-wire-20261224`; no code, seed, source or owner call changed.
- `JOBS-official-feeds-wire`: **takeover re-check** — DeepSeek · f442 — 2026-12-31 — preflight on origin/main `99a93f3e2a` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-120000000000, D-1240, D-1221, D-609, D-452 (4)); the packet, row and `JOBS-engine.md` are unchanged on main since the branch last merged main (`06a60042e2`, main `331dd07427`), so the branch carries the latest text; wiring on main: `jobtech` in `shared/jobCatalog.ts:39`, admitted in `server/jobSources/sourceAdmission.ts:433`, dispatched in `server/jobSources/greenhouse.ts:257`; live API `74fda109b5babf9d49d8ed85dacee7bc170975a7`: `GET /api/companies/arbetsformedlingen` returns the company (`referrerPresence: "none"`), `GET /api/companies/arbetsformedlingen/jobs` returns 35 jobs, `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 35`; the live readback leg is closed — `QA-admin-jobs-readback` is `done` on main (run 52941737332 passed on `0f0ff991d5`). Nothing left to build without the owner (D-399 build-ahead): the §3.17 "no referral request where no referrer can exist" door conflicts with D-439, D-501 (1) and D-363 and waits on the owner's ruling (D-1240 (b), D-120000000000). Row stays `owner` with branch `agent/queue/jobs-official-feeds-wire-20261224`; no code, seed, source or owner call changed.
- `JOBS-official-feeds-wire`: **takeover re-check** — DeepSeek · fbc5 — 2026-12-31 — preflight on origin/main `6e5ad604c3` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-1200000000, D-1240, D-1221, D-609, D-452 (4)); the branch, packet and row are unchanged on main, merge-tree conflict count 0; wiring on main: `jobtech` in `shared/jobCatalog.ts:39`, admitted in `server/jobSources/sourceAdmission.ts:433`, dispatched in `server/jobSources/greenhouse.ts:257`; live API `83bbdcda99` at 15:02Z: `GET /api/companies/arbetsformedlingen` returns the company (`referrerPresence: "none"`), `GET /api/companies/arbetsformedlingen/jobs` returns 35 jobs (`provider: "jobtech"`), `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 35` — the live readback leg is closed (`QA-admin-jobs-readback` done on main). Nothing left to build without the owner (D-399 build-ahead): the §3.17 "no referral request where no referrer can exist" door waits on the owner's ruling (D-1240 (b), D-1200000000). Row stays `owner` with branch `agent/queue/jobs-official-feeds-wire-20261224`; no code, seed, source or owner call changed.
- `JOBS-official-feeds-wire`: **takeover re-check** — DeepSeek · a25e — 2026-12-31 — preflight on origin/main `52c94faec5` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-1200000000, D-1240, D-1221, D-609, D-452 (4)); merged origin/main cleanly (`64adf23cd8`), merge-tree conflict count 0; the 59 decisions newer than the row's syncedTo D-1200000000 checked, none names this row or changes the §3.17 ruling; wiring on main: `jobtech` in `shared/jobCatalog.ts:39`, admitted in `server/jobSources/sourceAdmission.ts:433`, dispatched in `server/jobSources/greenhouse.ts:257`; live API `29ee2ecd04` at 17:36Z: `GET /api/companies/arbetsformedlingen` returns the company (`domains: ["arbetsformedlingen.se"]`, `referrerPresence: "none"`), `GET /api/companies/arbetsformedlingen/jobs` returns 35 jobs, `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 35`; the live readback leg stays closed (`QA-admin-jobs-readback` `done` on main). Nothing left to build without the owner (D-399 build-ahead): the §3.17 "no referral request where no referrer can exist" door waits on the owner's ruling (D-1240 (b), D-1200000000). Row stays `owner` with branch `agent/queue/jobs-official-feeds-wire-20261224`; no code, seed, source or owner call changed.
- `JOBS-official-feeds-wire`: **takeover re-check** — DeepSeek V4.1 Flash 1214 · d3ec — 2026-12-31/2027-01-01 — preflight on origin/main `311be90065` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-1200000000, D-1240, D-1221, D-609, D-452 (4)); merged origin/main cleanly (`ac1915e922`); the decisions naming this row are still only D-2000000, D-1221, D-1240 and D-1200000000, none newer changes the §3.17 ruling; wiring on main: `jobtech` in `shared/jobCatalog.ts:39`, admitted in `server/jobSources/sourceAdmission.ts:433`, dispatched in `server/jobSources/greenhouse.ts:257`; live API `a730ba9788ca344c9a95330d68fb1d262a2d94cc`: `GET /api/companies/arbetsformedlingen/jobs` returns 35 jobs, `GET /api/jobs/results?q=Arbetsf%C3%B6rmedlingen` returns `total: 35`; the live readback leg stays closed (`QA-admin-jobs-readback` `done` on main). Nothing left to build without the owner (D-399 build-ahead): the §3.17 "no referral request where no referrer can exist" door conflicts with D-439, D-501 (1) and D-363 and waits on the owner's ruling (D-1240 (b), D-1200000000). Row stays `owner` with branch `agent/queue/jobs-official-feeds-wire-20261224`; no code, seed, source or owner call changed; draft PR from the branch only.

# AGENT-READ-discovered-company-jobs: the live public worldwide-company jobs read is undocumented and disallowed by robots.txt

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000000000000000000000000000000000000000000000000000000000000000000001.md) · row `docs/plans/rows/100000000000000000000000000000000000000000000000000000000000000000000000000000001-AGENT-READ-discovered-company-jobs.json` · branch `agent/queue/agent-read-discovered-company-jobs`.

## Why

`GET /api/discovered-companies/jobs?name=<company>&domain=<domain>` is a live, public, signed-out read of a worldwide (not-in-directory) company's open jobs from its own public careers board, with the same filters as job search (D-423, D-501). Live 1 Jan 2027 21:40 UTC on API/web `9683ebdb8a`: `GET https://skipwait.me/api/discovered-companies/jobs?name=Figma&domain=figma.com` answers 200 `{"state":"listed","company":{"name":"Figma","domain":"figma.com"},"source":{"provider":"greenhouse",...},"jobs":[...]}` with `cache-control: public, max-age=300`. The route is enabled (`DISCOVERED_JOBS_ENABLED = true`, `shared/discoveredJobs.ts:17`) and rate-limited 30 calls a client a minute (`:24`), but `client/public/robots.txt` has `Disallow: /api/` with no exact allow for it, and `client/public/llms.txt` / `client/public/llms-full.txt` do not mention it (0 occurrences live and in the repo). An assistant asked for jobs at a company outside the directory cannot discover or politely call the public endpoint that already serves them (D-443).

## Evidence (1 Jan 2027; origin/main `76d631d7cd`; live API and web `9683ebdb8a2249b41038e9b2af068dfae974668c`)

- Live read: `GET https://skipwait.me/api/discovered-companies/jobs?name=Figma&domain=figma.com` → 200, `content-type: application/json; charset=utf-8`, `cache-control: public, max-age=300`, `state: listed`, source provider `greenhouse`, board `https://job-boards.greenhouse.io/figma`, jobs with id/title/locations/workMode/department/level/jobFunction/applyUrl/publishedAt.
- Live `GET https://skipwait.me/robots.txt` → `Disallow: /api/` and the explicit allows (search, companies, jobs, company-bonuses, company-demand, opportunities$, drives$, public-proof$, landing/wordmarks$, safety-report-reasons$, locations/default$, locations/near$, mcp/public$, locations$ and locations?) with no `/api/discovered-companies/jobs`. Live `llms.txt` and `llms-full.txt` → 0 occurrences of `discovered-companies`.
- Code: `server/discoveredJobsRoutes.ts:39-84` (`GET /api/discovered-companies/jobs`, strict query `discoveredJobsQuerySchema`, 30/min per-client limiter, `public, max-age=300` for settled answers and `private, no-store` for degraded, 400 invalid company, 404 when the switch is off, 503/500 failures), `shared/discoveredJobs.ts` (response/filters/facets, `DISCOVERED_JOBS_PAGE_SIZE = 50`, `DISCOVERED_JOBS_MAX = 2_000`, `DISCOVERED_JOBS_RATE_LIMIT = 30`), `server/discoveredCompanyJobs.ts` (reads the company's own public careers board with evidence/robots rules), `client/public/robots.txt:27-48`, `scripts/llmsTxt.test.ts`.
- Not covered (origin/main `76d631d7cd`; rows, decisions, issues and open PR files checked): `AGENT-READ-robots-public-reads` (1630, done) fixed robots only for reads already named in llms.txt; `SEARCH-worldwide-jobs-release` (0007, done) released the route; open PR #7725 touches `llms.txt`, `llms-full.txt` and `scripts/llmsTxt.test.ts` for agent card validation, not robots.txt or this route; no row, packet, decision, issue, test or open PR names `/api/discovered-companies/jobs` in llms/robots.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`client/public/robots.txt`** — add the exact allow `Allow: /api/discovered-companies/jobs$` beside the other exact public reads (nested `/api/discovered-companies/...` paths stay under `Disallow: /api/`); keep every existing line unchanged.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — document the route: `GET /api/discovered-companies/jobs?name=<company>&domain=<domain>`, public/read-only/signed-out, 30 calls per client per minute (429 with `Retry-After` past it), `public, max-age=300` for settled answers and `private, no-store` for degraded, strict query filters (`q`, `location`, `workMode`, `level`, `function`, `posted`, `offset`), answer shape `{ state: "listed" | "none" | "degraded", company, source, jobs, total, offset, nextOffset, matched, facets, checkedAt }`, and that `/api/companies/<slug>/jobs` remains the directory-company read. State only what the route answers; no promise of employer endorsement or referral.
- **Red-first pins in `scripts/llmsTxt.test.ts`** — the robots exact allow exists and nested paths remain disallowed; both llms files name the route, its limits and its state values; D-9995 parity and every existing public-read/robots pin stay green.

## 10/10 precheck (D-437)

- **Any agent, any company:** an assistant can find and call the public worldwide-company jobs read for a company outside the directory, with honest limits and state values.
- **Truth (D-153):** documents only the live route's real filters, rate limit, cache and states; no invented jobs, no employer endorsement.
- **Privacy and fairness:** unchanged; public read already returns no person or private data.
- **No new cost or risk:** no new route, provider, dependency, switch, schema, migration or spend; robots allow is exact-path.

## Acceptance

- Red-first pins fail before the change and pass after; `scripts/llmsTxt.test.ts` green; `pnpm check` and required CI on the exact head pass (D-082); live readback `https://skipwait.me/robots.txt` shows `Allow: /api/discovered-companies/jobs$` and `https://skipwait.me/llms.txt` / `llms-full.txt` name the route and limits; no change to the route, schema, providers, caching, rate limit, other public reads, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code: `server/discoveredJobsRoutes.ts:39-84`; `shared/discoveredJobs.ts:17,24,49-57`; `server/discoveredCompanyJobs.ts`; `client/public/robots.txt:27-48`; `client/public/llms.txt`, `client/public/llms-full.txt`; `scripts/llmsTxt.test.ts`.
- Decisions: D-100000000000000000000000000000000000000000000000000000000000000000000000000000001, D-443, D-423, D-501, D-452 (4), D-153, D-437, D-434, D-200, D-085, D-515.
- Rows: `0007-SEARCH-worldwide-jobs-release.json`, `1630-AGENT-READ-robots-public-reads.json`.
- Live reads at 21:40 UTC, 1 Jan 2027: `/api/discovered-companies/jobs?name=Figma&domain=figma.com`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`, `/api/health/ready`.

## Status

- AGENT-READ-discovered-company-jobs: todo — registered by CEO review D-100000000000000000000000000000000000000000000000000000000000000000000000000000001 (D-085, D-515 stand-in) on origin/main `76d631d7cd`, 1 Jan 2027; packet and row only, no runtime change.
- AGENT-READ-discovered-company-jobs: in progress — DeepSeek V4.1 Flash 1214 · d3ec — 2027-01-01 — branch agent/queue/agent-read-discovered-company-jobs
- AGENT-READ-discovered-company-jobs: done — 56a86203e — DeepSeek V4.1 Flash 1214 · d3ec — 2027-01-01 — `client/public/robots.txt` adds the exact `Allow: /api/discovered-companies/jobs$` (nested paths stay under `Disallow: /api/`); `client/public/llms.txt` and `client/public/llms-full.txt` document the route, its strict filters, 30/min limit (429 + `Retry-After`), cache headers, the three states and the directory read `/api/companies/<slug>/jobs`; red-first pins in `scripts/llmsTxt.test.ts` (robots exact allow, crawler readability, both briefs) failed before and pass after — 148/148; no route, schema, provider, limit or switch change.

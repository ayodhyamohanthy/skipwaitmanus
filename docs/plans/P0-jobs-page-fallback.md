# P0-jobs-page-fallback: /jobs stops serving the home shell when the jobs API is slow

| Field | Value |
|---|---|
| Task / tier | `P0-jobs-page-fallback` / Tier 1 |
| Lane / branch | `jobs-page-fallback` / `agent/queue/jobs-page-fallback` |
| Depends on | none |
| Tracked issue | none yet (register one when the fix lands, D-591) |
| Checked | main `ad00f0649`, D-645 |

## Why

`/jobs` is server-rendered by a Pages Function so crawlers and agents without JavaScript read the same 50
roles, total count and numbered page links a person sees (D-612, D-443). The function reads
`GET /api/jobs/results` with a **2.5 s** abort timeout and, on any failure, calls `context.next()`, which
serves today's SPA response: the app shell with **no job links, no count and no page links**.

Measured 2026-12-19 against live `https://skipwait.me`:

- The API's own time-to-first-byte is **p50 1.02 s, max 1.09 s** over 30 sequential reads, but under only
  **three concurrent** requests 10 of 18 reads exceeded 2.5 s and the slowest took 12.8 s. A trivial
  control endpoint (`/api/health/ready`) answered 12 concurrent reads in 0.75-0.83 s, so the delay is the
  jobs query queuing, not the network.
- `/jobs?page=2` fell back to the shell in **3 of 3** single requests, **9 of 9** at concurrency 3,
  **15 of 15** at 5, **24 of 24** at 8 and **36 of 36** at 12 while the API was saturated, and in
  **60 of 60** requests across three bursts of 20. When the API was quiet the same requests returned the
  full page (20 of 20, then 60 of 60), so the fallback tracks API load, not the URL.
- A fallback response is HTTP 200, `cache-control: public, max-age=0, must-revalidate`, **no**
  `x-skipwait-snapshot` header, and the shell's `<title>Browse roles worth a referral</title>` with
  canonical `https://skipwait.me/jobs`.
- The same 2.5 s timeout and the same `context.next()` fallback exist in `functions/jobs/[id].ts` and
  `functions/explore/[slug].ts`. The job page fell back **1 of 16** sequential reads during an API
  saturation window, answering the home page's title, canonical `https://skipwait.me/` and no
  `JobPosting`, on a URL listed in `/sitemap-jobs.xml` (36,761 job URLs).

Every one of those URLs is in a published sitemap (`/sitemap-jobs.xml` 36,761 URLs; `/sitemap-pages.xml`
lists `/jobs`). A crawler or an agent that asks twice, or asks while anyone else is searching, can be told
the page is the home page with no roles. That hides the whole catalog from the readers D-443 exists for,
and it is the exact failure `QUALITY-public-agent-read` records for other routes (Agent read 0/2).

## What to build (`owns`)

- **`shared/publicPageRead.ts`** (new): one bounded read used by every server-rendered public page. It
  takes the request URL, a first timeout and a second (retry) timeout, and returns the parsed JSON or
  `null`. It must:
  - retry **once** on a timeout, `5xx` or network error with a **longer** bound (start 2.5 s, retry 6 s),
    so one slow answer is not the whole answer;
  - never retry a `4xx` other than `408`/`429`, and never retry a `2xx` that fails its schema;
  - total bounded time under the Pages Function's own limit (well under 30 s);
  - be the only place the two timeouts and the retry rule live, so `/jobs`, `/jobs/<id>` and
    `/explore/<slug>` cannot drift apart.
- **`functions/jobs/index.ts`**, **`functions/jobs/[id].ts`**, **`functions/explore/[slug].ts`**: read
  through `shared/publicPageRead.ts` instead of the local `API_TIMEOUT_MS` + single fetch. Keep every
  current fallback-to-`context.next()` path for a real `404`/malformed answer/unreadable shell.
- **`functions/jobs/index.ts` and `functions/jobs/[id].ts`**: when a server-rendered read does fail, do
  not answer a 200 that claims to be the home page at a job URL. Serve the shell (today's behaviour, so
  the app still works) but add `x-skipwait-snapshot-fallback: 1` and `cache-control: no-store`, so a
  crawler and the release smoke can tell a rendered page from a fallback, and a hiccup is never cached
  for 30 s. `/jobs` keeps its canonical `/jobs`; the job page must not answer the home canonical (see
  acceptance).
- **`scripts/jobsListPageFunction.test.ts`**, **`scripts/jobPageFunction.test.ts`**,
  **`scripts/companyPageFunction.test.ts`** (whichever exist): red-first cases for a first-read timeout
  that succeeds on the retry, a first read that is `503` then `200`, a real `404` that is not retried, a
  schema-invalid `200` that is not retried, the retry bound being longer than the first, and the fallback
  headers above.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal,
matching, ranking, filter or API-shape change. `shared/jobsResults.ts` and the API itself are untouched:
this is the read the page functions make, not the query.

## 10/10 precheck (D-437)

- **Any reader** (a crawler, an agent without JavaScript, a person on a slow link) gets the 50 roles, the
  total and the page links from `/jobs` even when the API is busy, and gets the role's own title,
  canonical and `JobPosting` from `/jobs/<id>`, or an honest failure header — never the home page
  pretending to be a job.
- **Truth:** a fallback says it is a fallback (`x-skipwait-snapshot-fallback`) instead of claiming a
  rendered page; a job URL never claims the home page as its canonical.
- **Failure stays honest:** a real `404`, an unreadable shell or an invalid payload still falls back to
  today's page, exactly as now.
- **No new cost or risk:** at most one extra read per page render, only after a failure; no new provider,
  dependency, key or data collection. The retry is bounded, so a slow API cannot hold a request open.

## Acceptance

- Red-first tests: the retry cases and the fallback headers fail on main `ad00f0649` and pass after.
- `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy, live readback with the API under the same load that reproduced it: `/jobs?page=2` answers
  `x-skipwait-snapshot: jobs` with 50 job links and the page links in **20 of 20** concurrent requests;
  any fallback answers `x-skipwait-snapshot-fallback: 1` with `cache-control: no-store`; `/jobs/<id>`
  never answers canonical `https://skipwait.me/`.
- The release smoke (D-240/D-545) reads a rendered `/jobs` and one job page, not the shell.

## Sources

- Live reads 2026-12-19 (main `ad00f0649`, live web/API `a9fe35884`): `/jobs?page=2` shell in 60/60 across
  three 20-way bursts and 0/20 when the API was quiet; `/api/jobs/results?offset=50` ttfb p50 1.02 s
  sequential and 10/18 over 2.5 s at three-way concurrency (max 12.8 s); `/api/health/ready` 0.75-0.83 s
  at 12-way concurrency; `/jobs/516643-product-marketing-manager` home-page fallback (canonical
  `https://skipwait.me/`, no `JobPosting`) 1 of 16; `/sitemap-jobs.xml` 36,761 URLs.
- `functions/jobs/index.ts:9,15`, `functions/jobs/[id].ts:12,157`, `functions/explore/[slug].ts:19,36`;
  `scripts/jobsListPageFunction.test.ts`; `scripts/jobPageFunction.test.ts`; `shared/jobsListPageHtml.ts`.
- D-612, D-443, D-545, D-591, D-240, D-547, D-528, D-437.

## Status

- P0-jobs-page-fallback: done — a8e93a997 — Claude Code · ec9f — 2026-12-19 — branch agent/queue/jobs-page-fallback. Added `shared/publicPageRead.ts` (first bound 2.5 s, one retry at 6 s on a timeout, 5xx, 408/429 or network error, never a real 4xx or a schema-invalid 200) and read all three page functions through it; a real fallback on `/jobs` or `/jobs/<id>` answers `x-skipwait-snapshot-fallback: 1` with `cache-control: no-store`, and a job-page fallback never leaves the home canonical. Red-first: 10 new cases failed before the fix; the four suites pass 50/50, seven related suites 123/123; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full vitest and live readback follow on the exact head.
  Takeover: Claude Code · 7b00 — 2026-12-19 — branch `agent/b607/jobs-page-fallback`, [PR #3571](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3571) (`a8e93a997`, merged 08:39Z) already landed the fix on main, so the branch's parallel read and tests were resolved to main's merged implementation (the `/jobs-shell` read and the four suites pass 50/50); the row is set to done.

# BUG #3528: `/jobs` slow-4G LCP and commit usable (Refs #3528)

## Reported

Signed-in Live QA `network-public` measured `/jobs` at 390px with **LCP 4232 ms** (budget 4000 ms)
and **commit usable 6480 ms** (budget 5000 ms) on release API/web `cf8a4695`
([run 50448562678](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50448562678)).

## Reproduction (live, before fix)

Two fresh 390 × 844 contexts on live `https://skipwait.me/jobs` with the live-QA slow-4G throttle
(`scripts/liveQaNetwork.mjs`: 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache off,
service workers blocked) and the live-QA selector
`form[role="search"] button[type="submit"], [data-g-primary="true"]`:

| Run | LCP (ms) | Commit usable (ms) |
| --- | --- | --- |
| 1 | 3128 | 5808 |
| 2 | 4008 | 6974 |

The LCP element was the page paragraph ("Search published roles, save the ones you like, and
request …") in run 1 and a job list row in run 2. The search submit button (the commit) became
usable at 5.8–7.0 s.

## Cause

`/jobs` is served by the Cloudflare Pages Function `functions/jobs/index.ts` (JOBS-numbered-pages,
D-612). It fetched `/app-shell` — the company-page shell with the company static graph preloaded
(`ExploreCompany`, `WarmFirstSection`, `referralBonus`, `referralOutcomes`, `outcomesApi`, …) — and
injected the server-rendered job list into it. The `/jobs` lazy page graph (`JobExplorer` →
`JobsResultsPage`, `jobsResults`, `search`, `jobLocation`, …) was not preloaded at all, so the
search form waited for the entry script, then `JobExplorer`, then `JobsResultsPage` one slow-4G
round trip after another. The `jobs.html` snapshot already carried the `/jobs` preloads (Refs
#2880), but the Function never served that shell.

Live evidence: `GET https://skipwait.me/jobs` returned 29 `modulepreload` links, all company-graph
chunks (`ExploreCompany`, `WarmFirstSection`, `referralBonus`, `referralOutcomes`, `outcomesApi`,
…), and no `JobExplorer` or `JobsResultsPage` link.

## Fix

- `scripts/prerender-public-pages.tsx`: write `jobs-shell.html` from the `/jobs` route template
  (`routeTemplates.get("/jobs")`), the pristine template with the `/jobs` lazy page graph preloaded
  and no landing headline fonts.
- `functions/jobs/index.ts`: fetch `/jobs-shell` (`JOBS_SHELL_PATH`) instead of `/app-shell`.
  The fallback behavior, status, headers, caching and server-rendered markup are unchanged.
- Tests: `scripts/jobsListPageFunction.test.ts` pins the `/jobs-shell` fetch;
  `scripts/prerenderOutput.test.ts` pins `jobs-shell.html`'s `/jobs` graph (and no company graph or
  landing font).

## Local paired A/B (production build, 390 × 844)

One production build served with Brotli-5 assets, the live API results for `location=India`, two
alternating fresh-browser pairs; only the shell differs (`app-shell.html` baseline vs
`jobs-shell.html` candidate). Throttle as above.

| Sample | baseline LCP (ms) | candidate LCP (ms) | baseline commit (ms) | candidate commit (ms) |
| --- | --- | --- | --- | --- |
| 1 | 2524 | 1604 | 6564 | 3189 |
| 2 | 1660 | 1608 | 3679 | 3177 |

The commit usable time drops by 500–3,375 ms and both candidate samples are GREEN on both budgets.

## Tests

- Focused: `scripts/jobsListPageFunction.test.ts`, `scripts/prerenderOutput.test.ts`,
  `shared/jobsListPageHtml.test.ts`, `scripts/routePreload.test.ts` — 4 files, 106 tests passed.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass.

## Unverified

This is a local synthetic measurement. Live acceptance is a signed-in Live QA `network-public`
run at 390 on a web release containing this change showing `/jobs` LCP at or below 4000 ms and
commit usable at or below 5000 ms; the QA filer closes #3528 on that passing run (D-409).

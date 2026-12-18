# PERF-jobs-results-latency: the live `/jobs` search and job detail APIs take 4-7 seconds

Registered by the CEO review of 18 Dec 2026 (D-589, D-200, D-010, D-026, D-503). Tier 2, lane
`perf-jobs-results-latency`, branch `agent/queue/perf-jobs-results-latency`.

## Evidence (live, 18 Dec 2026, API `443e9dbf5`)

The `/jobs` results page is the top of the seeker funnel (D-503: "a job-search engine, not a
company directory"). Its two read endpoints are slow on the live catalog:

| Request | Observed time |
| --- | --- |
| `GET /api/jobs/results?q=engineer&offset=0` | 18.9 s first, then 3.8-5.0 s repeated |
| `GET /api/jobs/results?q=designer&location=Remote&offset=0` | 3.8-7.9 s |
| `GET /api/jobs/results?q=frontend%20developer&location=Bengaluru&offset=0` | 2.8-4.8 s |
| `GET /api/jobs/404175` | 2.7-9.5 s (5.5-7.6 s repeated) |
| Job detail panel description visible (Playwright, `/jobs?job=404175`) | 6.2 s at 1280, 6.9 s at 390 |

`JOBS-search-scale` (done) set the target `/api/jobs/results` facets p95 <= 400 ms on a synthetic
1M-row local catalog; the live catalog is roughly 10x slower. The results query computes ten facet
aggregates plus total and page in one read snapshot (`server/jobExplorerStore.ts` `results`), and
the job endpoint runs the full `predicates(q="")` query plus `presentCompanyIds` for one row
(`job`). No open row or PR covers `/jobs` API latency: `PERF-explore-lcp` is `/explore`,
`GROWTH-perf-budget` covers six routes that do not include `/jobs`, and `JOBS-search-scale` is
done.

## What to do

1. Measure the live query plans and timings on the real catalog (EXPLAIN and timing per facet
   aggregate, `presentCompanyIds`, the page query and the job endpoint) and record the slowest
   statements in the packet Status.
2. Fix the slow paths without changing results, filters, counts, sort, copy, routes or the
   response schema: e.g. combine or index the facet aggregates, avoid repeated scans of the same
   predicate set, make the job endpoint read one row without the full search predicate, and keep
   the facet cache semantics.
3. Target: `/api/jobs/results` p95 <= 1 s and `/api/jobs/:id` p95 <= 500 ms on the live catalog;
   the `/jobs` detail panel shows the description within 2 s at 1280 and 390 on the local
   slow-4G check. No new dependency, paid service, price, money, login, identity, privacy or
   legal change.

## Owns

`server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.ts`,
`server/jobExplorerRoutes.test.ts`, `docs/plans/PERF-jobs-results-latency.md`,
`docs/plans/assignments.json`.

## Acceptance

Red-first timing/query-shape tests, the existing job explorer suites green, a local slow-4G
390/1280 check of the `/jobs` detail panel, exact-head required CI, and a live readback of the
two endpoints' timings after the merge.

## Status

- PERF-jobs-results-latency: in progress — DeepSeek V4.1 Flash · 40cc — 2026-12-18 — branch agent/queue/perf-jobs-results-latency

# JOBS-single-job-outage-triage: a failed role read is an outage, not a missing job

Status: done — 1633fe8a3 — verification re-sync (D-986) by DeepSeek V4.1 Flash · e99b — 2026-12-24 — branch
`agent/architect/jobs-single-job-outage-triage`. Registered 2026-12-15 by the SkipWait build session under D-200 (2).

## The alert

An authenticated-domain alert at 15:31 IST on 15 Dec 2026 reported `503` on `GET /api/jobs/:id` in 50 ms. It named no
job, no cause and no scope. The route is the single-job read added with SEARCH-sitemap-catalog-jobs, so it was new
ground and worth checking properly rather than assuming either a blip or a regression.

## What was checked

- Not currently occurring: 120 requests to `/api/jobs/458235`, 100 of them for 100 distinct ids taken from the first
  two pages of `/api/jobs/results`, all `200`, 0.2 to 0.3 s each.
- The route itself is healthy: a real id returns the role, a made-up id (`999999999`) returns `404`, and
  `/api/jobs/results` and `/api/jobs/sitemap` both answer `200` beside it.
- A real job link renders: `https://skipwait.me/jobs?job=458235` shows "Senior Account Executive - Figma Weave
  (Tokyo, Japan)", Figma, Tokyo, on-site, and the page reports 24,370 roles matching.
- Sentry could not be reached from the cloud browser at all (two navigations, `ERR_TUNNEL_CONNECTION_FAILED`, while
  `example.com` loaded on the same lease), so the captured error and its release are not read here. That is a gap in
  this triage, not evidence of anything.

So: a transient failure, most likely a database read that did not complete, not a broken route. The alert cannot be
reproduced and its cause is not established.

## What is a real defect, and what this row fixes

Following a job link during such a blip showed the wrong thing. `JobsResultsPage` asked the API for the role, and on a
`5xx` it fell through to the same message it uses for a role that is genuinely gone: "This job is not in these
results." It also showed "not in the loaded results yet" for the moment before the answer arrived. So a temporary
outage told a visitor the role did not exist.

1. A failed read now says "We could not load this role. It may still be open." with a **Try again** button that
   refetches, and a loading state shows while the read is in flight. `404` keeps the existing not-in-these-results
   message, because that is the one case where it is true.
2. The captured failure context now carries the job id, so the next alert of this kind names the role instead of only
   the route.

## Acceptance

- A `503` from `/api/jobs/<id>` shows the retry, not the not-found message, and the retry renders the role when the
  read succeeds.
- A `404` still shows the not-in-these-results message.
- The server reports `{ route, failure, jobId }` on a failed single-job read.

## Explicitly not goals

- No change to the eligibility rules or to what the route returns on success.
- No claim about the 15:31 event beyond what is listed above; if it recurs the job id will now be in the report.

## Status

- JOBS-single-job-outage-triage: done — 1633fe8a3 — verification re-sync (D-986) by DeepSeek V4.1 Flash · e99b — 2026-12-24 — [PR #2573](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2573) (head `577ad9144`, merged as `1633fe8a3` on 15 Dec 2026) is an ancestor of main `7dfa568c4` and is deployed in the live web bundle (`/assets/JobsResultsPage-DHEl9N9f.js` carries "We could not load this role. It may still be open." and `job-by-id`). Every acceptance leg passes:
  - 503 shows the retry: live Playwright against `https://skipwait.me/jobs?job=99` with `/api/jobs/99` answered `503` first shows "We could not load this role. It may still be open." and no "not in these results" text; clicking **Try again** refetches and renders "Senior Account Executive - Figma Weave (Tokyo, Japan)". `client/src/pages/jobs/JobsResultsPage.test.tsx` 83/83.
  - 404 keeps the not-in-these-results message: live Playwright against `https://skipwait.me/jobs?job=999999999` shows "This job is not in these results. Choose another role or reset your search." with no retry copy; live `GET /api/jobs/999999999` answers `404 {"error":"Unknown job"}`, live `GET /api/jobs/458235` answers `200` with the role, and `https://skipwait.me/jobs?job=458235` renders it at `/jobs/458235-senior-account-executive-figma-weave-tokyo-japan`. `JobsResultsPage.test.tsx` 404 case passes.
  - Server reports `{ route, failure, jobId }`: `server/jobExplorerRoutes.test.ts` 157/157, including `{ route: "/api/jobs/:id", failure: "unavailable", jobId: 458235 }` on a failed read; `server/jobExplorerRoutes.ts:106` carries `{ route, failure, jobId }`.
  - Nothing remains unverified on this row. No runtime change.

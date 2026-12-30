# Job page: a role we could not read is not a role that is gone

Measured 28-29 Dec 2026. Row: the sitemap job pages that answered a generic app shell.

## What was wrong

A job URL whose data could not be read answered **HTTP 200 with the generic app shell**: the landing title,
no Description heading, no `JobPosting` block, no explanation. Two sitemap URLs did it on 28 Dec
(`/jobs/445341-inhouse-consulting-internship-w-m-d` and a Bosch role) and rendered their roles minutes later.
A wider sample of 300 sitemap URLs at stride found **zero** shells, so this is not a class of dead URLs: it is
what every failed read produces, during a deploy, a cutover or any transient.

A crawler is told the URL exists and handed nothing; a person following a shared link gets a blank page.

The failure was the fallback in `functions/jobs/[id].ts`: a non-404 failure, a wrong job id, an unreadable shell
or an unparseable payload all called `context.next()`, which serves the SPA shell with the status the shell
answers - 200.

## What it does now

| What happened | Status | What is served |
| --- | --- | --- |
| The API answered 404 for the id | **404** | The product's own not-found page (`Job not found`), `noindex`, no canonical |
| The read timed out, answered 5xx/4xx, or answered a payload this build cannot parse | **503** | `We could not load this role` page, `Retry-After: 60`, `no-store`, a retry link to this exact URL |
| The API answered a different job than the id asked for | **503** | same page, `x-skipwait-job-page-failure: wrong-job` |
| The shell could not be read or was not the expected template | **503** | same page, shell-less when there is no shell to build on |
| The job rendered | **200** | the role, unchanged |

The 503 page is the shell with the error body when the shell is readable (so the app still mounts and its own
`Try again` works), and the snapshot's own critical CSS when it is not. Neither carries a canonical, so a job URL
never claims the home page. The 503 carries no `x-robots-tag: noindex`: the status already tells a crawler this is
temporary, and `noindex` is a permanent-removal signal. `x-skipwait-snapshot-fallback: 1` stays on the response so
every existing check of "this was not the job page" still reads it.

The read itself already retries once (`shared/publicPageRead.ts`: 2.5 s, then 6 s on a timeout, 5xx, 408/429 or a
network error) before this branch is reached; a real 404 and a schema-invalid 200 are not retried.

## Proof

- Red first: the four new or changed cases in `scripts/jobPageFunction.test.ts` fail against the previous
  `functions/jobs/[id].ts` (4 failed | 21 passed) and pass after it.
- Green: `pnpm vitest run scripts/jobPageFunction.test.ts` - 25/25.
- Neighbours: `scripts/jobsListPageFunction.test.ts`, `shared/publicPageRead.test.ts`,
  `scripts/companyPageFunction.test.ts` - 76/76.

## What could not be forced

The production read could not be made to fail safely, so no unforced live observation is presented as proof of the
503. The tests above are the proof for each branch. After deploy the branch is checkable from outside by its
headers: a failing job URL answers `503`, `retry-after: 60`, `x-skipwait-job-page-failure: read`, and a healthy one
answers `200` with `x-skipwait-snapshot: job`.

## Rollback

Revert this commit. The previous behaviour (200 shell on a failed read) returns with it.

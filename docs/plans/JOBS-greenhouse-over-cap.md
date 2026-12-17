# JOBS-greenhouse-over-cap: a board too large for the reader keeps its job list

Status: todo. Registered 2026-12-14 by the SkipWait build session under D-200 (2).

## What is wrong

One of the 128 registered Greenhouse sources is permanently failing: SpaceX. Its board is 40.0 MB with job
descriptions, against the 25 MB read cap in `server/jobSources/fetch.ts` (`JOB_SOURCE_MAX_BYTES`). The cap
refuses the read on purpose so a truncated list never closes real openings, so the source is marked `failing`
on every run and SpaceX contributes no jobs.

Evidence, 2026-12-14:

- `GET /api/companies/spacex/jobs` -> `{"jobs":[],"source":{"provider":"greenhouse","boardToken":"spacex","status":"failing"},"syncedAt":null}`.
- `GET https://boards-api.greenhouse.io/v1/boards/spacex/jobs?content=true` -> 200, 39,997,131 bytes, 3,483 jobs.
- `GET https://boards-api.greenhouse.io/v1/boards/spacex/jobs?content=false` -> 200, 3,274,656 bytes, the same 3,483 jobs.
- A sample of 40 directory companies: 35 verified, 4 with no board, 1 failing (this one).

## Fix

In `fetchGreenhouseJobBoard`, when the full read is refused with `over_cap`, re-read the same board with
`content=false` and take that complete list, without descriptions. The fallback is a different
representation, so it carries no stored validator, and it only ever replaces a refusal with a complete list.
A board over the cap in both forms still fails as `over_cap`.

## Acceptance

- The over-cap path re-reads with `content=false` and returns every job (test: URL sequence, titles, empty snippet).
- A board over the cap in both forms is still `over_cap`, never a truncated list.
- After deploy: `/api/companies/spacex/jobs` reports `status: "verified"` and SpaceX's roles appear in the catalog.

## Explicitly not goals

- No change to the 25 MB cap or to the other providers.
- No change to snippet or description rendering for boards read normally.

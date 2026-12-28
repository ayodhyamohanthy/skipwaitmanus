# PERF-snapshot-warm-first-request: store the page the first visitor got, so the second reads bytes

## Problem, measured 20 Dec 2026

The country snapshot was deployed and wired and never served. `GET /api/jobs/results?offset=0&location=India`
answered 200 in 3.27 s with `x-edge-cache: miss` and no `x-snapshot-stored-at` or `x-snapshot-age-seconds`;
the same request again answered in 1.30 s with 50 real jobs. So the page came from the container both times.

Cause, from the code: the copy is keyed by build (`snapshotKey(API_RELEASE, country)`), and every deploy
changes `API_RELEASE`. Only the hourly cron writes copies, so after every deploy there is no copy for the
current build until the next tick, up to an hour later. On a chain that deploys every few minutes, the
snapshot is essentially never warm.

## What this does

- `storePageSnapshot(request, response, context)` in `src/pageSnapshots.ts`: when a visitor's request is the
  default first page for a country and the container's own answer is a 200 with no `set-cookie`, the bytes are
  stored under the same build key the read path uses. The first visitor still pays the render; the second
  reads bytes.
- `src/worker.ts`: after the response is produced for a snapshot miss, `ctx.waitUntil` stores it in the
  background. A cache write never delays or fails a visitor's page.

## What deliberately does not change

- The build stays in the key. A copy rendered by a previous build is never served, because a page whose
  markup does not match the running code is the kind of wrong that is invisible until it matters.
- The freshness window, the headers, the refusal rules for signed-in, filtered and cookie-setting responses,
  and the hourly cron all stay. This adds a warm path; it does not replace one.

## Proof

`shared/pageSnapshots.test.ts`: a 200 for the default India page stores under `snapshotKey(build, "India")`;
a cookie-setting response, a non-200, a filtered view (`offset=50`) and a signed-in request all store nothing;
the feature-off path and a throwing store both resolve false rather than failing the visitor's request.

After deploy the check is the same one that found the problem: the same request must carry
`x-snapshot-stored-at` and `x-snapshot-age-seconds`, and the second request in that country must be the one
that gets faster.

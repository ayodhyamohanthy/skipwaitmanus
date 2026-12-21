# WARM-jobs-page

**Row:** WARM-jobs-page · **Branch:** `agent/queue/warm-jobs-page` · opened 19 Dec 2026.

## The gap it closes

The edge cache (`PERF-jobs-cold`, #3668) makes the jobs first page cheap for everyone after the first
visitor in a region. It cannot help the first one: measured on the deployed commit `b4454422`, signed out,

| request | TTFB | cache |
| --- | --- | --- |
| `location=India&offset=0`, first | 3.02 s | `x-edge-cache: miss` |
| second and third | 0.085 s / 0.073 s | `cf-cache-status: HIT` |

From an Indian vantage the first visitor's composed first row was 5 to 7 s (Cloudflare Mumbai and
Bengaluru probes, 19 Dec). The investor line is honest either way - under two seconds after the first
visitor in a region, the first visitor pays the container start - but the number an investor in
Bengaluru feels is the first one.

## What this adds

A scheduled GitHub Actions workflow, free on this public repository, every 12 minutes:

1. opens `https://skipwait.me/jobs`, the URL a visitor opens, and records the HTML timing;
2. requests the API leg the page itself asks for - `/api/jobs/results?location=<country>&offset=0` - for
   India, the United States, the United Kingdom, Germany and Canada, and records each TTFB and cache
   status;
3. writes all of it to the run summary, so a run that warms nothing is visible as a run that warms
   nothing.

It keeps the container warm and keeps the runner's colo entry fresh. It cannot warm another region's
colo, and the workflow says so rather than implying otherwise.

## Kill condition

If a day of runs shows no measurable effect on first-visitor timings, delete the workflow rather than
leave a job that only looks like a fix. The run summary is the evidence either way.

## Not in scope

No paid service, no third-party uptime vendor, no change to the app, the cache, or any endpoint.

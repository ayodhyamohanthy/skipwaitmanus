# DEPLOY-durable-object-scheduling

Status: `todo` — registered 22 Dec 2026 from the deploy-timing measurement, deliberately not attempted tonight.

## What

Judge whether to migrate the API container from Cloudflare's deprecated legacy container scheduling to Durable Object
scheduling, on the question of what the rollout time costs us. If the answer is "latency only", it stays unbuilt.

## The measurement behind it

Run 50901398839, deploy job 10m52s, step "Deploy container image + worker" 8m14s:

| phase | time |
| --- | --- |
| docker build (base image pull ~3s, pnpm install + build 9s, layer export/unpack 33s) | 1m53s |
| push to registry.cloudflare.com (five layers already present) | ~20s |
| worker deploy | 22s |
| readiness polling until the served sha flipped (`attempt=1..12`) | 5m58s |

`wrangler deploy` prints `DEPRECATED: Legacy container scheduling` for class `SkipwaitApi` and links to the migration
guide. The guide's own words: existing applications need code changes and a replacement application; changing the
setting alone does not migrate them.

## Why it is not urgent

Every deploy picks the newest green commit and every verification is content-based (does production contain this
commit), so the six minutes cost latency, not correctness. The pipeline's own share of the deploy is about a minute.

## Acceptance

A written answer to whether the rollout time costs anything beyond latency, with the numbers that answer it. A
migration, if it happens, is its own packet with its own red-first proof.

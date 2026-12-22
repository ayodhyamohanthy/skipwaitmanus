# DEPLOY-durable-object-scheduling

Status: `done` — 3062a82a3 — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/deploy-do-scheduling. Answer: the rollout time costs latency, not correctness (5m15s–6m15s per deploy, old release serving 200 ready for 275–295s, new release 503 validating ~20s, brief 503 window already mitigated by the one-time safe-request retry); the Durable Object migration stays unbuilt.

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

## Answer (22 Dec 2026)

**Verdict: the rollout time costs latency, not correctness; the migration stays unbuilt.** The one cost beyond latency is a
brief 503 window when the new container starts, already mitigated by the one-time safe-request retry
(`DEPLOY-restart-503`), plus an unmeasured billing overlap. Neither is evidence that a replacement application would pay
for itself.

### The numbers

Three recent production deploys (`Deploy API (Cloudflare Containers)` runs, read 22 Dec 2026):

| run | deployed | deploy step | readiness flip | old release served 200 ready | new release 503 validating |
| --- | --- | --- | --- | --- | --- |
| 50952121600 | `94b6cc689` | 7m12s | 323s (5m23s) | 275s | ~20s (303s → 323s) |
| 50949587773 | `fff1d7122` | 8m14s | 375s (6m15s) | 293s | ~20s (355s → 375s) |
| 50947222324 | `3a1df019a` | 7m53s | 315s (5m15s) | 295s | 0s (flipped ready at 315s) |

- **The pipeline's own share is ~1m50s–2m35s.** Run 50952121600: step start 02:20:35, docker build + export/unpack
  1m33s (02:20:35 → 02:22:08), worker upload 1.54s, image push ~10s, application update + trigger deploy ~11s
  (02:22:08 → 02:22:23), readiness attempt 1 at 02:22:24. Run 50901398839 (the packet's measurement): build 1m53s,
  push ~20s, worker deploy 22s.
- **The remaining 5m15s–6m15s is Cloudflare's application-wide container rollout.** The old release answers HTTP 200
  `state=ready` with the old sha for 275–295s; then the new release answers 503 `state=validating` for ~20s; then 200
  `state=ready` with the new sha. Users are served by the old release for the first ~5 minutes of every deploy.
- **No correctness cost.** Every deploy targets the newest green commit (`resolve-target`), every verification is
  content-based (exact baked SHA, active release, served commit), and a stale run exits in `resolve-target`. Migrations
  apply before the deploy job (`migrate-db`) and must be additive/backward-compatible, so the old container works
  against the migrated schema during the ~5-minute window. That is a constraint on migrations, not a cost of the
  rollout.
- **The one user-visible cost beyond latency:** requests that reach the new container while it starts can get 503
  (`DEPLOY-restart-503`; measured 19 Dec 2026: two 503s on `GET /api/jobs/results` at 1,785 ms and 1,926 ms, each
  inside or beside a deploy run). Safe methods are retried once after 400ms; mutations get 503 with `retry-after: 1`.
  The `containerStartingRetries` counter on `/api/health` exposes whether the retry fired.
- **Deploy queue:** the `deploy-api` concurrency group with `cancel-in-progress: false` runs one rollout at a time, so a
  newer commit waits for the in-flight rollout (~6–8 min) before its own. That is latency to production for the next
  commit (a P0 fix included), not correctness.
- **Billing: I don't know.** Whether the overlapping old/new container instances during the rollout cost money is not
  measured. Resolving it needs Cloudflare Containers usage/billing for a deploy window (dashboard or GraphQL
  analytics), which this session does not have.

### Why the migration stays unbuilt

- The Cloudflare migration guide
  (`https://developers.cloudflare.com/containers/guides/migrate-to-durable-object-scheduling-policy/`) says the
  scheduling policy is immutable: the migration needs a **replacement** Container application, a new Durable Object
  class and namespace, rebuilding the Container helpers (readiness checks, proxying), digest-pinned images in the
  managed registry, and replacing application-wide image rollouts with application code that stops and starts each
  Container. The guide does not claim the migration makes rollouts faster.
- The measured cost is latency (5–6 min per deploy, old release serving 200 ready throughout) plus a ~20s validating
  window and a brief, already-mitigated 503 window. That is "latency only" under the packet's test, so it stays
  unbuilt.
- If the latency or the 503 window becomes a priority, the cheaper levers are in our pipeline (the readiness poll
  already cut up to 30s, D-1071) and in the container start path, not a beta replacement application. A migration, if
  it happens, is its own packet with its own red-first proof.

## Acceptance

A written answer to whether the rollout time costs anything beyond latency, with the numbers that answer it. A
migration, if it happens, is its own packet with its own red-first proof.

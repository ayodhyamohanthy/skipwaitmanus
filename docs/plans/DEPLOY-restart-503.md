# DEPLOY-restart-503

**Row:** DEPLOY-restart-503 · **Branch:** `agent/queue/deploy-restart-503` · opened 19 Dec 2026.

## What was measured

Two production 503s on `GET /api/jobs/results` tonight, 1,785 ms and 1,926 ms, at 22:16:19 and 22:45:28
IST, and two more at 05:49 and 05:54. Each falls inside or within a minute of a deploy:

| 503 (IST) | deploy activity |
| --- | --- |
| 22:45:28 | `Deploy API (Cloudflare Containers)` for `7a3c6408` ran 22:37:09 → 22:51:15 |
| 05:49 | catch-up `8c5f2caf` 05:49:25 → 05:50:08, which dispatches a full deploy |
| 05:54 | catch-up `eeef2b3f` 05:54:53 → 05:55:30, same |
| 22:16:19 | catch-up decisions at 22:12:04 and 22:13:27, each dispatching a deploy |

`Deploy API catch-up` never deploys itself; it dispatches `deploy-api.yml`, which restarts the container.
So the cause is the container being replaced, not a defect in the route. The visitor still sees an error,
because a restart is invisible to whoever is asking and nothing retries it.

## What this changes

`src/containerRecovery.ts` gains one retry for that case: a **safe** request (GET, HEAD, OPTIONS) that
gets a 503 is sent once more after 400 ms. A mutation is never retried, on the same reasoning as the
existing stopped-container path: the origin may already have applied it.

Every retry logs `[container] 503 answered while the container was starting; retried once` with the path
and the retry's status, so the restart stays visible in the log and alert stream. The visitor gets a 200
and we still see that it happened.

It does not distinguish "starting" from "genuinely broken" beyond the status code: a 503 that persists
returns the original 503 after exactly one retry, so a broken dependency is never retried in a loop and
load is never doubled.

## Proof

`server/cloudflareStoppedContainerRecovery.test.ts` gains three cases: a 503 then 200 on a GET returns the
200 and logs once; a 503 twice returns the 503 and logs once; each of POST/PATCH/PUT/DELETE on a 503 is
sent once and never retried.

## Not in scope

The deploy throttle (fewer restarts) and the intermittently red `e2e journeys` are separate rows.

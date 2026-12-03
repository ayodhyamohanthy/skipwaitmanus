# SENTRY-dec3: fix the recurring production errors from the Dec 3 Sentry list

> Owner, Dec 3 2026: a screenshot of production Sentry Issues (unresolved, all projects, 14-day view), shared privately and not committed.

## What the list shows

| Issue | Events | Cause | Fix here |
|---|---|---|---|
| `TypeError: Failed to fetch dynamically imported module …/ReferrerHome-….js` on `/referrer-home`, ongoing for 6 months | 88 | A tab opened before a deploy asks for a page file that the new deploy replaced. The page fails to open. | Yes (1) |
| N+1 `mysql2.pool.connect` on `GET /api/health/latency` | 729 | The latency probe pings the database three times on purpose; sampled probe traces are reported as a performance issue and use up Sentry quota. | Yes (2) |
| N+1 `select … from jobRuns` on `GET /api/health/jobs` | 601 | The job health read sends one query per scheduled job. | Yes (2), (3) |
| `Scheduled job health read timed out` on `GET /api/health/jobs` | 15 in a week | Those parallel queries sometimes exceed the 3-second deadline. | Yes (3) |
| "Your personal invite link is temporarily unavailable" | 2 | Fixed by #2006 (merged 05:18 UTC, Pages live 05:20); the last event was about 04:10 UTC, before the fix. | No; check it doesn't recur |
| "Administrator access is required." | 1 | The admin access gate for a session without administrator rights. | No |
| `Failed to fetch`, `TRPCClientError: Failed to fetch`, `api_html_response` | 1 to 4 each | The person's network or a page served in place of an API answer; too few to act on. | No; watch |

## The fixes

1. **A page that fails to load after a deploy reloads once.** `client/src/lib/lazyWithReload.ts` wraps `React.lazy`: when the import fails with a chunk-load error, it reloads the page once. A `sessionStorage` key holding the failed path and the time stops a reload loop: a second failure within 60 seconds is thrown to the error boundary as today. `client/src/main.tsx` handles Vite's `vite:preloadError` event the same way. `client/src/App.tsx` swaps its `lazy` import for this wrapper and changes nothing else. Tests: a failed import reloads once; a second failure within the window throws; a successful import never reloads; storage that throws (private mode) falls back to throwing, never to looping.
2. **Health probes stop producing traces.** `server/sentry.ts` uses a `tracesSampler` that returns 0 for `/api/health` and every path under it, and 0.1 for everything else as today. Errors from those routes are still reported. Test: the sampler's answer for each health path and for an ordinary route.
3. **The job health read uses one query.** `server/jobRunStore.ts` gains `latestSucceededByName(names)`: one statement, a flat `UNION ALL` of the same index-ordered `LIMIT 1` read per job (drizzle's own `unionAll` nests parentheses, which older MySQL 8.0 builds may refuse), so the probe holds one pool connection instead of one per job (the pool has 10). `server/healthRoutes.ts` uses it. The overdue rule, the 3-second deadline, the 60-second cache and the response shape stay the same. Tests: the same overdue answers as the per-job read on a fixture, including a job that never ran; one store call for all jobs; a real-MySQL 8.0 journey (`e2e/job-health-read.e2e.ts`) proves the statement returns exactly what the per-job read returns.

Behaviour-preserving; no switch, migration, dependency or setting. **Human (D-454):** a referrer who opens SkipWait from an old tab should see their page, not an error. **Gauge:** trust 2 (no broken page after a deploy).

**Acceptance:** required CI. After deploy, in Sentry over the next 7 days: no new events of the dynamic-import error from the new release, and no new N+1 or timeout issues from the health routes.

## Status

- SENTRY-dec3: done — 9a5b33bcc — Claude Code · a746 — 2026-12-03 — PR #2027. Live: skipwait.me web `git-commit` and API `/api/health` both `9a5b33bcc`; `/api/health/jobs` answers `ok: true` for every job through the one-statement read on production MySQL; the live bundle carries the one-time reload (`vite:preloadError` handler and its session key). Main CI, API and Pages deploys green. Remaining acceptance: 7 days of Sentry with no new dynamic-import or health-route issues from this release.
- Dec 3 2026: registered by Claude Code · a746 from the owner's Sentry screenshot.

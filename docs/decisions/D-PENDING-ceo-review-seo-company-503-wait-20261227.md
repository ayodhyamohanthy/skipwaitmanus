---
id: D-PENDING
date: 2026-12-27
status: active
affects: SEO-company-503-wait
---
**Register `SEO-company-503-wait`: when a company directory answers a bare 503, the seeker gets generic copy and an immediately enabled `Try again` because `fetchCompanySeo` catches and replaces the server's own sentence with `PUBLIC_ERROR` and never reads `Retry-After` — the 60 s wait the server asks for is discarded and the door ignores the query error (issue #5729; D-153, D-437, D-434, D-200, D-085; changeable; rated 6/10).**

CEO review under D-085, D-515, D-200, D-434, D-437 and D-153 · **6/10**. Register [SEO-company-503-wait](../plans/SEO-company-503-wait.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `4a73be617`, code read and tests)

- `server/companySeoRoutes.ts:33,143-144` answers an unreadable directory as HTTP 503 with `Retry-After: 60` and `{ error: "Company pages are unavailable right now. Try again in a minute." }`; `:132` sets the same header on a 503 document and `:243-244` on a failing publications read.
- `client/src/lib/companySeo.ts:122-151`: line 138 throws `new Error(serverFailureMessage(parseJsonObject(text), PUBLIC_ERROR))` for a bare 503 **inside** the `try`, and the `catch` at `:147-151` catches it and throws `new Error(PUBLIC_ERROR)` ("Company information could not be refreshed. Please try again.") unconditionally. The sentence the server wrote for a person never reaches the caller, so `1ea0cb20e` ("Surface the server's sentence on a company directory 503") has no effect on the bare-503 path, and `retryAfterSeconds` (`client/src/lib/apiResponse.ts:58`) is never read for this route.
- `client/src/pages/explore/CompanySeoDirectory.tsx:56-69` ignores `query.error` and renders fixed copy "We couldn't confirm this company's current jobs." / "Try again or search for another company." with `Try again` always enabled while online; `client/src/pages/ExploreDiscoveredCompany.tsx:55-57` does the same for `/companies/:domain`. Nothing disables the retry for the server's 60 s wait.
- A 503 carrying a valid `unavailable` document is a different path and stays as it is: `fetchCompanySeo` returns the document (`client/src/lib/companySeo.test.ts:139-143`) and the door renders `CompanySeoSourceState` with the owner's retry rule (COMPANY-seo-retry-rule).
- Issue #5729 (open, 26 Dec 2026) records two production events the same morning (WEBAPP-6V `/api/company-seo/directory/adobe` 06:23:36Z and WEBAPP-6W `/api/company-seo/directory/cisco` 06:29:21Z) that surfaced as "We could not load the job results. Please try again.", and names the pending product decision for the wait. Other 429 flows already honour `Retry-After` (`client/src/components/outcomes/outcomesApi.ts:47`, `client/src/lib/referrerStepUpApi.ts:43`, `client/src/lib/referrerContinuityApi.ts:76`, `client/src/components/verify/verifyApi.ts:27`); this route does not.
- No row or open PR covers it: board (`1,600` rows) and open PRs checked 27 Dec 2026. `SEO-door-degraded-copy` (done) changed the server-rendered copy; `DOOR-company-seo-unavailable` / `SEO-company-backend` own the server and edge; `EXPLORE-snapshot-copy` owns the static `/explore` snapshot only.

## (2) Ruling

Register Tier 2 row `SEO-company-503-wait` (lane `seo-company-503-wait`, branch `agent/queue/seo-company-503-wait`, packet `docs/plans/SEO-company-503-wait.md`, `syncedTo: D-1295`, dependsOn none, owns `client/src/lib/companySeo.ts`, `client/src/lib/companySeo.test.ts`, `client/src/pages/explore/CompanySeoDirectory.tsx`, `client/src/pages/companySeo.test.tsx`, `client/src/pages/ExploreDiscoveredCompany.tsx`, `client/src/pages/companySeoWorld.test.tsx`, the packet, its task row file `docs/plans/tasks/1487-SEO-company-503-wait.json` and `docs/plans/assignments.json`):

- `fetchCompanySeo` lets the server's own 503 sentence reach the caller and carries `retryAfterSeconds: retryAfterSeconds(response)` on the thrown error (a typed error with `retryAfterSeconds: number | null`), so the `catch` keeps the safe sentence (≤200 chars, no markup/newlines, through `serverFailureMessage`) instead of replacing it with `PUBLIC_ERROR`. An unsafe or unreadable body still refuses with `PUBLIC_ERROR`, and Sentry continues to receive the generic `PUBLIC_ERROR` only (never the server copy or the header).
- On a bare 503 with a positive `Retry-After`, both doors show the server's sentence and disable `Try again` until the wait ends, saying how long is left (seconds, rounded up); the control re-enables when it elapses. No automatic refetch: the 503 is cached for exactly that window (`RETRYABLE`), so an immediate or silent retry only repeats the same cached answer. Offline copy and `Go online` behaviour are unchanged.
- Unchanged: a 503 carrying a valid `unavailable` document and the retry rule; 404/not-found; the edge worker; server responses, `Retry-After`, caching, routes and schemas; switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text and ranking order.
- Red-first tests: `client/src/lib/companySeo.test.ts` (a bare 503 `{ error }` with `Retry-After: 60` rejects with the server's sentence and exposes `retryAfterSeconds: 60`; an unsafe body still rejects with `PUBLIC_ERROR`; Sentry still records `PUBLIC_ERROR` only), `client/src/pages/companySeo.test.tsx` and `client/src/pages/companySeoWorld.test.tsx` (each door renders the server's sentence, disables `Try again` with the remaining wait, re-enables it when the wait ends, and does not refetch while disabled).

## (3) Why 6/10, and the case against

A seeker opening a company page during a temporary directory outage sees generic copy and a retry that can only hit the same cached 503 for a minute. The code's own comment claims the server's sentence is surfaced, and the `catch` silently defeats it, so the 26 Dec message-fidelity change had no effect on this path; issue #5729 already recorded two production events in one morning, and two surfaces carry the same gap. **Strongest counterargument:** the outage is rare and brief, the seeker can still search another company, and the body already says "Try again in a minute"; a countdown adds client state for a window that is only 60 s and could be solved by showing the sentence alone. Rated 6 rather than higher because it is outage-only clarity and trust, with no blocked flow, no money loss and no data change.

Affects tasks: SEO-company-503-wait

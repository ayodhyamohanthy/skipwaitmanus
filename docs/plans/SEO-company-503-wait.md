# SEO-company-503-wait: a company directory 503 discards the server's sentence and its wait

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · P2 (other base and v1 work).** [D-PENDING](../decisions/D-PENDING-ceo-review-seo-company-503-wait-20261227.md) · `agent/queue/seo-company-503-wait` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens a company page while the directory is temporarily unavailable. The server answers 503 with "Company pages are unavailable right now. Try again in a minute." and `Retry-After: 60`. The page shows "We couldn't confirm this company's current jobs. Try again or search for another company." and a `Try again` button that is enabled straight away — pressing it only hits the same cached 503 for that minute. The server's own sentence never renders.

## Evidence (27 Dec 2026, main `4a73be617`, code and tests read)

- `server/companySeoRoutes.ts:33,143-144`: an unreadable directory answers 503 with `Retry-After: 60` (`setRetryAfter`) and `{ error: "Company pages are unavailable right now. Try again in a minute." }`; `:132` sets the header on a 503 document and `:243-244` on a failing publications read.
- `client/src/lib/companySeo.ts:122-151`: line 138 throws `new Error(serverFailureMessage(parseJsonObject(text), PUBLIC_ERROR))` for a bare 503 **inside** the `try`; the `catch` at `:147-151` catches it and throws `new Error(PUBLIC_ERROR)` unconditionally, so the safe server sentence is replaced by "Company information could not be refreshed. Please try again." `retryAfterSeconds` (`client/src/lib/apiResponse.ts:58`) is never read for this route. The comment at `:135-137` and commit `1ea0cb20e` ("Surface the server's sentence on a company directory 503") say the sentence is surfaced; the catch defeats it.
- `client/src/pages/explore/CompanySeoDirectory.tsx:56-69` (`DirectoryProblem`) ignores `query.error` and renders fixed copy plus `Try again` always enabled while online; `client/src/pages/ExploreDiscoveredCompany.tsx:55-57` does the same on `/companies/:domain`.
- A 503 carrying a valid `unavailable` document is the different, healthy path: `fetchCompanySeo` returns it (`client/src/lib/companySeo.test.ts:139-143`), and `CompanySeoSourceState` shows the retry rule (COMPANY-seo-retry-rule). Do not change it.
- Issue #5729 (open, 26 Dec 2026): two production events the same morning (WEBAPP-6V `/api/company-seo/directory/adobe` 06:23:36Z and WEBAPP-6W `/api/company-seo/directory/cisco` 06:29:21Z) surfaced as "We could not load the job results. Please try again."; the issue names the pending product decision for the wait. Existing 429 surfaces already read `Retry-After` (`client/src/components/outcomes/outcomesApi.ts:47`, `client/src/lib/referrerStepUpApi.ts:43`, `client/src/lib/referrerContinuityApi.ts:76`, `client/src/components/verify/verifyApi.ts:27`).

No row or open PR covers it (board and open PRs checked 27 Dec 2026): `SEO-door-degraded-copy` (done) changed the server-rendered copy; `EXPLORE-snapshot-copy` owns the static `/explore` snapshot only; `COMPANY-workday-seo-source` owns the Workday adapter.

## What to build (`owns`)

- **`client/src/lib/companySeo.ts`**: surface the server's bare-503 sentence and its wait. Throw an error that carries both the safe server sentence (through `serverFailureMessage`) and `retryAfterSeconds: retryAfterSeconds(response)` (a typed error, e.g. `CompanySeoError extends Error { retryAfterSeconds: number | null }`), and make sure `catch` does not replace it with `PUBLIC_ERROR`. Unsafe or unreadable bodies still reject with `PUBLIC_ERROR`; the `captureClientError` call keeps the generic `PUBLIC_ERROR` only. `useCompanySeo` exposes the typed error unchanged.
- **`client/src/pages/explore/CompanySeoDirectory.tsx`** and **`client/src/pages/ExploreDiscoveredCompany.tsx`**: when the query error carries a safe server sentence, show it instead of the generic line; when it carries a positive `retryAfterSeconds`, disable `Try again` until the wait ends and say how long is left (seconds, rounded up); re-enable the button when the wait passes. No automatic refetch while waiting or after the wait ends; offline copy/`Go online` unchanged; a not-found state and the 503-with-document path unchanged.
- **`client/src/lib/companySeo.test.ts`** (red first): a bare 503 `{ error: "Company pages are unavailable right now. Try again in a minute." }` with `Retry-After: 60` rejects with that sentence and `retryAfterSeconds: 60`; a 503 with a non-JSON/unsafe body still rejects with `PUBLIC_ERROR`; Sentry is called with `PUBLIC_ERROR`, never the server copy.
- **`client/src/pages/companySeo.test.tsx`** and **`client/src/pages/companySeoWorld.test.tsx`** (red first): each door shows the server's sentence on a bare 503, disables `Try again` with the remaining wait, enables it after the wait, and issues no refetch while disabled; the existing 503-with-document, 404 and retry-rule tests keep passing.
- **This packet**, **`docs/plans/tasks/1487-SEO-company-503-wait.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: server responses, the 60 s `Retry-After`, `RETRYABLE` caching, routes, the edge worker, response schemas, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** the door shows the server's own sentence, not a generic failure; the wait is visible and honest; the retry is usable only when it can work.
- **Slow or offline:** offline copy stays as it is; a failed retry while the wait is running does not multiply requests.
- **Trust (D-153):** copy says what is true; no retry that cannot succeed and no silent loop.
- **No regression:** the 503-with-document source state, the retry rule and the 404 door behave exactly as before.

## Acceptance

- Red-first tests in `client/src/lib/companySeo.test.ts`, `client/src/pages/companySeo.test.tsx` and `client/src/pages/companySeoWorld.test.tsx` fail before the change and pass after.
- `pnpm check`, focused Vitest files and the required CI on the exact head pass (D-082); the design-token and deploy/migration checks stay green.
- Live readback after release (when a company directory answers a bare 503): the page shows the server's sentence, `Try again` is disabled for the `Retry-After` wait, and it is enabled afterwards.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Code on main `4a73be617`: `server/companySeoRoutes.ts:33,132,143-144,243-244`; `client/src/lib/companySeo.ts:122-151`; `client/src/lib/apiResponse.ts:43,58`; `client/src/pages/explore/CompanySeoDirectory.tsx:56-69`; `client/src/pages/ExploreDiscoveredCompany.tsx:55-57`; `client/src/lib/companySeo.test.ts:139-143`; `client/src/pages/companySeo.test.tsx`, `client/src/pages/companySeoWorld.test.tsx`.
- Issue #5729 (26 Dec 2026) and its two production events; commit `1ea0cb20e` ("Surface the server's sentence on a company directory 503").
- D-1275, D-1295, D-1288, D-1291, D-153, D-437, D-434, D-200, D-085.

## Status

- SEO-company-503-wait: todo — registered by the CEO review (docs only); no build yet.

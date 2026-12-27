---
id: D-PENDING
date: 2026-12-27
status: active
affects: COMPANY-seo-503-sentence
---
**CEO review (seeker journey, search and company pages; D-085, D-515 stand-in): a company-page 503 shows `Company information could not be refreshed. Please try again.` and never reads `Retry-After`, because the client's bare-503 throw of the server's own sentence sits inside the same `try` whose `catch` replaces it with `PUBLIC_ERROR` — register Tier 2 row `COMPANY-seo-503-sentence` to let the server's sentence survive the catch and to read the wait header (issue #5729; D-153, D-437, D-434, D-200, D-085; changeable; rated 6/10).**

CEO review under D-085 and D-515 (stand-in, seeker journey: search, request, pay), with D-153, D-437, D-434 and D-200. Register only; registration is not a release or a change in authority.

No row or open pull request covers it: the board (`docs/plans/assignments.json`, main `1244eb5c8`) has `COMPANY-workday-seo-source` (todo; Workday board tokens), `COMPANY-phenom-jobs-empty` (todo; phenom jobs), `P0-api-slowdown-no-deploy` (todo; API latency) and `JOBS-description-no-reader` (done; job description), none about the company-page 503 client copy or `Retry-After`. Issue #5729 is open (filed 26 Dec 2026).

## (1) Evidence, 27 Dec 2026 (main `1244eb5c8`)

- **The server sends both halves.** `server/companySeoRoutes.ts:131-144`: a 503 sets `Retry-After: 60` (`setRetryAfter(res, RETRY_SECONDS)`) and answers `{"error":"Company pages are unavailable right now. Try again in a minute."}` with a 60-second cache; the file records `2,118 503s in a week for one slug, about 300 a day`.
- **The client already tries to surface the sentence, and immediately loses it.** `client/src/lib/companySeo.ts:135-138` on a bare 503 throws `new Error(serverFailureMessage(parseJsonObject(text), PUBLIC_ERROR))` with the comment that `PUBLIC_ERROR` "discards the only copy written for this case". That throw is inside the `try` at `:122`, whose `catch` at `:147-151` replaces every non-aborted error with `new Error(PUBLIC_ERROR)` (`"Company information could not be refreshed. Please try again."`). The intended message is dead code.
- **`Retry-After` is never read on this route.** `client/src/lib/companySeo.ts` contains no `retry-after` header read; the wait the server asked for is invisible to the seeker. The pattern exists elsewhere in the client (429 handling in `client/src/components/outcomes/outcomesApi.ts:47`, `client/src/lib/referrerStepUpApi.ts:43`, `client/src/lib/referrerContinuityApi.ts:76`).
- **Why it matters.** Issue #5729 records two production events (WEBAPP-6V at 06:23:36Z on `/api/company-seo/directory/adobe`, WEBAPP-6W at 06:29:21Z on `/api/company-seo/directory/cisco`) where a 503 reached the seeker as a generic, wrong-surface string. Company pages are the main search door for a seeker (`/explore/:slug`), and the server comment shows 503s are frequent enough to matter.
- **No row or PR covers it**: the board and open pull requests checked 27 Dec 2026 show no row for issue #5729; the packet `docs/plans/COMPANY-seo-503-sentence.md` is the carrier.

## (2) Ruling

Register Tier 2 row `COMPANY-seo-503-sentence` (lane `company-seo-503-sentence`, branch `agent/queue/company-seo-503-sentence`, packet `docs/plans/COMPANY-seo-503-sentence.md`, `syncedTo: D-1329`, `dependsOn: []`, owns `client/src/lib/companySeo.ts`, `client/src/lib/companySeo.test.ts`, `client/src/pages/companySeo.test.tsx`, the packet, `docs/plans/tasks/1496-COMPANY-seo-503-sentence.json` and `docs/plans/assignments.json`):

- in `client/src/lib/companySeo.ts`, let the bare-503 `serverFailureMessage(...)` sentence survive the `catch` (keep `PUBLIC_ERROR` for every other failure, keep `captureClientError` and the aborted-signal rethrow), and read the 503's `Retry-After` (seconds or HTTP date, bounded) and expose the wait honestly in the error state;
- red-first tests in `client/src/lib/companySeo.test.ts`: bare 503 with `Retry-After: 60` surfaces the server sentence and the 60 s wait; unreadable/empty 503 body falls back to `PUBLIC_ERROR`; non-503 and transport errors keep `PUBLIC_ERROR`; aborted signal still rethrows; pin the user-visible 503 message in `client/src/pages/companySeo.test.tsx` if needed;
- never invent a wait the header does not state, never auto-retry against the server's wait, never change another surface's copy;
- no server copy change, schema, migration, switch, environment key, dependency, provider call, price, money, login-rule, identity, privacy, legal-text or ranking-order change.

## (3) Why 6/10, and the case against

The fix is two lines of root cause plus a header read, on the main company-page door, and the server already writes the honest sentence and wait for exactly this state; the catch silently throws both away — the comment above the throw says so. Rated 6 not higher because it is a transient-error message (no data or money is wrong), the fallback sentence is safe, and it only shows during 503 episodes; but those episodes are measured in the hundreds per day for one slug, and the seeker gets no idea when trying again makes sense.

**Strongest counterargument:** a generic "try again" sentence is harmless and the 503 is rare per visitor, so this is polish rather than a priority. Answer: the server already computed the honest message and the wait, and another surface's copy has already leaked through this exact collapse twice in production (#5729); surfacing the server's own sentence and wait is cheaper than keeping dead code that pretends to do it.

Affects tasks: COMPANY-seo-503-sentence

## Unchanged

No product behaviour, scope, owner, runtime, price, money, login, identity, privacy or legal text.

# COMPANY-seo-503-sentence: a company-page 503 shows the generic refresh error and never reads Retry-After

| Field | Value |
|---|---|
| Task / tier | `COMPANY-seo-503-sentence` / Tier 2 |
| Lane / branch | `company-seo-503-sentence` / `agent/queue/company-seo-503-sentence` |
| Depends on | none |
| Tracked issue | #5729 (open) |
| Checked | main `1244eb5c8`, D-1329 |

## Why

When `/api/company-seo/...` answers 503, the client throws away both halves of the server's answer: its own sentence for
the person and its `Retry-After` wait. Live 27 Dec 2026, main `1244eb5c8`:

- `server/companySeoRoutes.ts:131-144`: a company-page 503 sets `Retry-After: 60` (`setRetryAfter(res, RETRY_SECONDS)`) and
  answers `{"error":"Company pages are unavailable right now. Try again in a minute."}` with
  `Cache-Control: public, max-age=60`; the server comment records `2,118 503s in a week for one slug, about 300 a day`.
- `client/src/lib/companySeo.ts:135-138` already tries to surface that sentence: on a bare 503 it throws
  `new Error(serverFailureMessage(parseJsonObject(text), PUBLIC_ERROR))`. But the throw sits inside the same `try` whose
  `catch` (`:147-151`) replaces every non-aborted error with `new Error(PUBLIC_ERROR)` -
  `"Company information could not be refreshed. Please try again."` - before the caller ever sees it. The sentence the
  code comment says is "the only copy written for this case" is dead: the catch discards it.
- The client never reads `Retry-After` on this route: `client/src/lib/companySeo.ts` has no header read for it, so the
  wait the server asked for is invisible to the seeker (issue #5729; `Retry-After` is already read on 429s elsewhere, e.g.
  `client/src/components/outcomes/outcomesApi.ts`, `client/src/lib/referrerStepUpApi.ts`).
- In production the same collapse also reached the wrong surface's copy (issue #5729 records WEBAPP-6V / WEBAPP-6W:
  `/api/company-seo/directory/adobe` and `/api/company-seo/directory/cisco` 503s surfaced a different page's generic
  message).

No row or open pull request covers it: `docs/plans/assignments.json` (main `1244eb5c8`) has `COMPANY-workday-seo-source`
(todo; Workday board tokens and apply URLs), `COMPANY-phenom-jobs-empty` (todo; phenom page jobs), `JOBS-description-no-reader`
(done; job description reader) and `P0-api-slowdown-no-deploy` (todo; API latency), none about the company-page 503 client
message or `Retry-After`. Issue #5729 is open.

## What to build (`owns`)

- **`client/src/lib/companySeo.ts`**: make the bare-503 server sentence survive the catch. Keep every other failure on
  `PUBLIC_ERROR` (and keep the existing `captureClientError` report and the aborted-signal rethrow). For example, hold the
  server's bare-503 sentence in a local thrown after the catch, or rethrow only a dedicated user-facing error carrying it.
  Read `Retry-After` on the 503 (delay-seconds or HTTP date, bounded) and expose the wait honestly to the caller's error
  state instead of discarding it.
- **`client/src/lib/companySeo.test.ts`**: red-first tests - a bare 503 JSON body with `Retry-After: 60` surfaces the
  server's sentence (not `PUBLIC_ERROR`) and carries the 60 s wait; a 503 with an unreadable or empty body falls back to
  `PUBLIC_ERROR`; a non-503 failure or transport error still throws `PUBLIC_ERROR`; an aborted signal still rethrows.
- **`client/src/pages/companySeo.test.tsx`** (only if needed): pin the user-visible message for the 503 path; the page must
  not claim a retry can succeed sooner than the server's wait.
- **`docs/plans/COMPANY-seo-503-sentence.md`**, **`docs/plans/tasks/1496-COMPANY-seo-503-sentence.json`**,
  **`docs/plans/assignments.json`** - row state only.

No server copy change is required (the server's sentence and `Retry-After` are already sent). Do not invent a countdown
the header does not state, do not retry automatically against the server's wait, do not weaken the Sentry capture, and do
not change any other error message or surface.

Not in scope: API latency, the company-seo directory read path, any schema, migration, switch, environment key,
dependency, provider call, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** a company page that answers 503 shows the server's own honest sentence and the wait,
  not a generic error that says nothing about when to try again; a malformed 503 still shows the safe generic sentence.
- **Truth (D-153):** the shown message is the server's own; the wait shown is the server's `Retry-After`, never a guessed
  number, and no retry is offered before it.
- **Error states:** aborted requests still abort silently, unknown/network errors keep `PUBLIC_ERROR`, Sentry capture
  stays as today.
- **Reversible / no cost:** one client module plus tests; no schema, migration, switch, environment key, dependency,
  provider call, price, money, login, identity, privacy, legal-text or ranking change.

## Acceptance

- `client/src/lib/companySeo.test.ts` fails before the change (the 503 sentence is replaced by `PUBLIC_ERROR` and the
  header is unread) and passes after; focused company-seo suites pass; `pnpm check`, `pnpm build`, token audit, migration
  lint and deploy triggers pass.
- Live after deploy: a company-page 503 shows `Company pages are unavailable right now. Try again in a minute.` (not
  `Company information could not be refreshed. Please try again.`) and the 60 s wait is honoured.
- No schema, migration, switch, environment key, dependency, provider call, price, money, login-rule, identity, privacy,
  legal-text or ranking change.

## Sources

- Issue [#5729](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5729) (filed 26 Dec 2026; WEBAPP-6V / WEBAPP-6W).
- `client/src/lib/companySeo.ts:115-152`; `server/companySeoRoutes.ts:35-38,117-144`; `client/src/lib/apiResponse.ts`
  (`serverFailureMessage`); `client/src/components/outcomes/outcomesApi.ts` (Retry-After read pattern).
- D-153, D-437, D-434, D-200, D-085.

## Status

- COMPANY-seo-503-sentence: in progress — DeepSeek 4.1 Flash · a8f1 — 2026-12-27 — branch agent/queue/company-seo-503-sentence
- COMPANY-seo-503-sentence: built, gate green — DeepSeek 4.1 Flash · a8f1 — 2026-12-27 — branch agent/queue/company-seo-503-sentence @ `10b3b45b8` plus the page wiring (merged origin/main `0315fc751`). Bare 503 now rejects with `CompanySeoRequestError` carrying the server's own sentence and its bounded `Retry-After` wait (seconds or HTTP date, capped at 24 h); unreadable/empty 503 body falls back to `PUBLIC_ERROR` while still exposing the wait; non-503 and transport errors keep `PUBLIC_ERROR`; `captureClientError` and the aborted rethrow are unchanged. The directory pages (`CompanySeoDirectory.tsx` and `ExploreDiscoveredCompany.tsx`, outside the packet's listed `owns` but required for the live acceptance) show `error.message` for this error and hold Try again while its wait runs (the `companySeoWorld` test mock now spreads the real module). Red first: 4 new lib tests failed on main (sentence replaced and wait absent). Focused suites 92/92 pass; `pnpm check` 0; token audit OK; migration lint 0; deploy triggers OK; `pnpm build` 0. Left: required CI on the PR, landing once main CI is green, live check.

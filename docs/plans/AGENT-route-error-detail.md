# AGENT-route-error-detail: the agent entrance reports its unexpected failures only as a status line

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000.md) · `agent/queue/agent-route-error-detail` · no dependencies.

**Human:** an operator reading Sentry after an agent call fails sees `skipwait.me POST /api/agent/v1/resume-autofill 503` and nothing else — no cause, no stack, no error name. Every 5xx from `server/seekerAgentRoutes.ts` is answered directly by the route (`noStore(res).status(503).json(...)`) and none of the file's 345 5xx sites calls `captureServerError`, so a caught dependency error is invisible beyond its status line (issue #7608). The person's own route for the same flow reports the exception (`server/resumeAutofillRoutes.ts:227,235`). Make the unexpected failures report their cause through the existing `captureServerError`, without changing what the agent receives.

## Evidence (31 Dec 2026; origin/main `02df50f558`; code, tests, rows and open pull requests read)

- **Counts in the agent entrance.** `server/seekerAgentRoutes.ts` (12,425 lines): 345 `.status(5xx)` responses, 0 `captureServerError` calls, 277 `catch` blocks — 121 of them answer a 5xx within the next 500 characters. The agent resume-autofill handler at `:7364` (`POST /api/agent/v1/resume-autofill`) answers 503 at `:7381` (dependency missing), `:7409` and `:7413` (inside `catch` at `:7411`), none reporting the error.
- **The person's route reports the same flow.** `server/resumeAutofillRoutes.ts:14` imports `captureServerError`; `:227` reports a 503 result and `:235` reports the catch-all with `captureServerError(new Error("Resume autofill failed"), { route: ROUTE })`, keeping the client body closed (`{ code: "unavailable", error }`). Each event carries a closed phrase, never document text or storage keys.
- **What the global finish hook records.** `server/httpErrorCapture.ts:29-46` (`httpErrorCaptureMiddleware`, D-212 REL-5xx-capture, landed `b36064f7b0`) attaches a `finish` hook that sends `Sentry.captureMessage("skipwait.me <METHOD> <route> <status>", { level: "error", fingerprint: [method, route, status], tags: { method, route, status_code } })` (`:41`) for any API 5xx whose `res.locals.errorReported` is not true (`:36`) — method, route template and status only; no exception, cause, stack or error name. `server/sentry.ts:243` `captureServerError` sends the exception with its extra and tags; `server/sentry.ts:249` `sentryErrorMiddleware` is a four-argument Express error handler and only sees errors passed to `next(error)`.
- **The canonical report pattern.** `server/impactCardRoutes.ts:48-54`: `captureServerError(new Error("Impact card unavailable"), { area: "impact_card", reason: "load_failed" })`, `res.locals.errorReported = true`, and the answer is unchanged even if reporting throws. 164 server files call `captureServerError`; none is `seekerAgentRoutes.ts`.
- **Issue #7608** (open, unlabelled, 31 Dec 2026 14:08 UTC): 341 5xx sites, zero `captureServerError` in `server/seekerAgentRoutes.ts`; the reported example is a 19:24 IST agent-route 503 at 6.849 s present in Cloudflare logs. Its two candidates: a response-level hook excluding designed codes, or explicit reports at the dependency-failure sites "as the person's route already does". The finish hook already exists and records only the status line; the explicit report is the open half.
- **Tests today.** `server/seekerAgentRoutes` suites test route behaviour with injected deps; none pins a `captureServerError` call from this file.
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and open pull request files checked): issue #7608 has no row, packet or decision; no row or decision names `captureServerError` for the agent routes; open PR #7609 touches only `server/resumeAutofillRoutes.ts` and `server/resumeAutofill.test.ts`; open PRs #7611 and #7627 append other routes to `server/seekerAgentRoutes.ts` (shared-file overlap declared, D-314).

## What to do (`owns`)

`server/seekerAgentRoutes.ts`, `server/seekerAgentRoutes.errorDetail.test.ts`, this packet and its row file.

1. **Report unexpected failures.** In `server/seekerAgentRoutes.ts`, import `captureServerError` from `./sentry` and report the failures that answer 5xx from a thrown dependency error or a missing dependency: a closed phrase (e.g. `new Error("Agent resume autofill failed")`), the route template and a closed `reason`/`area` code — never ids, tokens, request text, file names or storage keys; set `res.locals.errorReported = true` so the finish hook does not report the same 5xx twice; reporting must never change the response. Cover every `catch` block that answers 5xx (121 sites; a small local helper is fine) and the dependency-missing 503s; at minimum the resume-autofill handler at `:7364` named in issue #7608. Do not report designed refusals (401/403/404/409/413/415/422/429) or 4xx answers.
2. **Red-first test.** New `server/seekerAgentRoutes.errorDetail.test.ts` mocking `./sentry`'s `captureServerError`: a dependency that throws → 503 with the unchanged client body and one `captureServerError` call carrying the closed message, route template and reason; a designed 403 refusal → no call; `res.locals.errorReported` true on a reported 5xx. Fails before the change, passes after; every existing seekerAgent suite stays green.
3. **Validate.** `pnpm check`, `server/seekerAgentRoutes.errorDetail.test.ts` plus the existing `server/seekerAgent*` focused tests green on the branch merged with `origin/main`; exact-head required CI green (D-082).

## Acceptance

- Red-first pin fails before and passes after; focused seekerAgent suites, `pnpm check` and required CI on the exact head pass (D-082).
- An unexpected dependency failure in `server/seekerAgentRoutes.ts` answers the same status and body as today and puts one `captureServerError` in Sentry with the closed message, route template and reason; `res.locals.errorReported` is true so the finish hook adds no duplicate status line; a designed refusal reports nothing.
- No change to response shapes or status codes, `server/httpErrorCapture.ts`, `server/sentry.ts`, other route files (including `server/resumeAutofillRoutes.ts`), schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `02df50f558`: `server/seekerAgentRoutes.ts:7364-7413`; `server/resumeAutofillRoutes.ts:14,227,235`; `server/httpErrorCapture.ts:29-46`; `server/sentry.ts:243-252`; `server/impactCardRoutes.ts:48-54`.
- Issue: #7608 (open, 31 Dec 2026 14:08 UTC).
- Decisions: D-1000000000000000000000, D-212 (REL-5xx-capture), D-443, D-153, D-437, D-434, D-200, D-019(e).

## Status

- AGENT-route-error-detail: registered by CEO review (D-085, D-515 stand-in, the board's red, blocked and re-sync rows focus) on `docs/ceo-review-agent-route-error-detail-20261231`. `todo`, no claim or build yet.
- AGENT-route-error-detail: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f280 — 2026-12-31 — branch agent/queue/agent-route-error-detail
- AGENT-route-error-detail: built, PR open — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f280 — 2026-12-31 — helper `reportAgentFailure(res, reason)` (`captureServerError(new Error("Agent route failed"), { area: "agent_route", route: routeTemplateOf(res.req), reason })` + `res.locals.errorReported = true`) before every 5xx answer in `server/seekerAgentRoutes.ts` (348 answer lines: catch blocks, dependency-missing 503s, 19 expression-bodied `unavailable` helpers now block bodies, saved-roles ternary now if/else, two single-line if-return 5xx); red-first `server/seekerAgentRoutes.errorDetail.test.ts` 2/4 fail without the change and 4/4 pass after; 17 affected seekerAgent suites 313/313; scoped tsc clean; whole-directory seekerAgent runs flake on baseline too (limiter timing)

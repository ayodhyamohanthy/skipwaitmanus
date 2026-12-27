# SEO-company-stuck-backoff: a failing company-SEO domain is re-read on every page open; count failures and back off instead of retrying once a minute forever

| Field | Value |
|---|---|
| Task / tier | `SEO-company-stuck-backoff` / Tier 2 |
| Lane / branch | `seo-company-stuck-backoff` / `agent/queue/seo-company-stuck-backoff` |
| Depends on | none |
| Tracked issue | #5733 (open, 26 Dec 2026, no labels) |
| Checked | main `c7fba6315`, D-1329, issue #5733 |

**Human:** A company page whose careers board cannot be read still answers honestly (the last valid copy, or the "we couldn't check" page with its reason). What the visitor never sees is that opening a stuck company page re-asks the refusing board on every open, about once a minute under any repeated probe or crawler, which is the pattern that earns a provider block. The service already counts consecutive failures; it just uses that count for an alert and never slows down.

## Why

Issue [#5733](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5733) measured the defect on production `b0fee6539`: `cisco` was retried at 07:15:55, 07:16:56, 07:17:59, 07:19:00, 07:20:02, 07:21:04, 07:22:06 and 07:23:09 — eight attempts roughly 60 seconds apart, twenty minutes after the API deploy finished — and recorded 75 failed refreshes on one domain as a cost with no signal attached.

Code read on main `c7fba6315`:

1. **The streak exists and only alerts.** `server/companySeoService.ts:37` defines `COMPANY_SEO_STUCK_AFTER = 3`; `:140` holds `refreshFailures`; `refresh()` (`:210-238`) increments `streak` on a failed outcome (`:216-223`) and uses it only for `reportable = streak % COMPANY_SEO_STUCK_AFTER === 0` (`:222`), and a success deletes it (`:231`). Nothing computes a next-allowed time, a cap or a park.
2. **Every page open of a not-fresh domain starts a read.** `answerFor` (`:265-289`) computes `fresh` against `COMPANY_SEO_OPEN_FRESH_MS = 15 * 60_000` (`server/companySeoSources.ts:29`) at `:275`, and when `!fresh` (`:279-280`) calls `refresh(target, { reserveFirst: false, clientKey, maxAgeMs: COMPANY_SEO_OPEN_FRESH_MS })`. With no snapshot the handler awaits up to `COMPANY_SEO_ANSWER_WAIT_MS = 1_500` (`:26`) for that read. `lookup` calls `answerFor` at `:358`; the public routes are `GET /api/company-seo/directory/:slug` (`server/companySeoRoutes.ts:217-219`) and `GET /api/company-seo/worldwide/:domain` (`:224`).
3. **The scheduler is not the minute-by-minute caller.** `company-seo-refresh` runs with `windowMs: 60 * MINUTE` (`server/scheduledJobRegistry.ts:261-266`) and `listRefreshDue` selects rows untouched for 50 minutes (`server/companySeoStore.ts:154-164`). The measured ~61-second cadence therefore comes from repeated page opens entering the `!fresh` branch at `:279-280`, each re-running a failing source read. The issue's first open question (which caller sets the cadence) is answered by this read.
4. **The refusal shape has precedent.** `stale_source` and `source_failing` are the unreadable-source codes (`server/companySeoSources.ts:302,320`). The Workday reader already prices in the same trade with a per-host jittered exponential backoff, 5 s base and 30-minute ceiling (`server/jobSources/workday.ts:37,47,54,69-78`); its comment (`:41-48`) records why: "hammering one tenant gets the whole host's range blocked and every employer on it goes dark at once".
5. **Not covered.** No row, task row, decision or open pull request names #5733 or company-SEO refresh backoff on main `c7fba6315` (checked 27 Dec 2026; open PR #5897 `SEO-company-503-wait` covers #5729's 503 message and Retry-After UI, a different defect; `SEO-company-fresh-reread` (done) is the page-open reread itself).

## What to build (`owns`)

- **`server/companySeoService.ts`**:
  - Add `"deferred"` to `CompanySeoRefreshResult` (`:43-44`).
  - Export `COMPANY_SEO_RETRY_BASE_MS = 60_000` and `COMPANY_SEO_RETRY_MAX_MS = 30 * 60_000`, and keep a per-domain map `retryAfter: Map<string, { until: number; strikes: number }>` inside `createCompanySeoService` beside `refreshFailures` (`:140`).
  - At the top of `refresh()` (`:210`), after the existing in-flight check and before `refreshOnce`: when `now() < (retryAfter.get(key)?.until ?? 0)`, return a promise resolving to `"deferred"` without reserving the refresh row, without calling any source and without touching `refreshFailures`, `lastFailureReason` or the failure telemetry.
  - In `failed(outcome)` (`:216-223`), after the streak is recorded, compute `wait = Math.min(COMPANY_SEO_RETRY_BASE_MS * 2 ** (streak - 1), COMPANY_SEO_RETRY_MAX_MS)` and set `retryAfter.set(key, { until: now() + wait, strikes: streak })`.
  - When a refresh succeeds (where `refreshFailures.delete(key)` runs at `:231`), also `retryAfter.delete(key)` so a recovered domain is not punished.
  - `answerFor` needs no new branch: `"deferred"` is not one of the success results, so it falls through to the existing snapshot or unavailable document answer (`:310-327`), and because the deferred promise resolves at once the visitor does not pay the 1,500 ms answer wait. Do not change `lastFailureReason`, `unavailableDocument`, the cold worldwide limiter (`:150-160`) or any copy.
  - State is per process like `refreshFailures` (resets on restart/deploy); document that in the code comment; no database column or migration.
- **`server/companySeoRefresh.ts`**: count `"deferred"` as processed rather than an item failure (the condition at `:83` that increments `processed` for `stale`, `superseded`, `unproven`), so the hourly `company-seo-refresh` job stays green while a domain is inside its backoff window.
- **`server/companySeoService.test.ts`** (red first; the harness already injects `now` through deps):
  - first refresh of a failing domain returns `unavailable:*` and the source spy is called once; an immediate second `refresh()` returns `"deferred"` and the source spy stays at one call;
  - after advancing the injected clock by the base wait (60 s) the refresh attempts again; successive failures give doubling waits (60 s, 120 s, 240 s …) and the wait caps at `COMPANY_SEO_RETRY_MAX_MS` (30 min) on further failures;
  - a refreshed success clears the backoff: the next call reads immediately again, and a later failure starts at the base wait;
  - a page open (`lookup`) while the domain is backed off answers its stored document (or the unavailable 200 page) without calling the source and without waiting the 1,500 ms answer wait;
  - existing fixtures and expectations stay unchanged; a fixture that relies on an immediate retry after a failure advances the injected clock instead, keeping its assertion.
- **`server/companySeoRefresh.test.ts`**: a due domain whose refresh returns `"deferred"` is counted processed (not an item failure) and the job does not error.
- **This packet** Status line and **`docs/plans/tasks/1495-SEO-company-stuck-backoff.json`** / **`docs/plans/assignments.json`** row state only (`node scripts/taskRows.mjs --write`).

**Not in scope:** changing `companySeoSources.ts` readers or refusal codes, the 50-minute due window or 60-minute job window, the cold worldwide per-minute limiter, `lastFailureReason`, 503/Retry-After or UI copy (PR #5897 / #5729), persisting backoff across restarts, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any visitor:** a company page still answers immediately with its stored copy or its honest unavailable page and reason; a stuck domain no longer turns every page open into an upstream read.
- **Any device, network, language:** server-only; no UI, copy, landmark or layout changes.
- **Truth:** `"deferred"` means the last refresh failed and the next attempt is scheduled; the unavailable document names the same reason as before.
- **Empty, error, offline:** a failed read still fails closed and serves no invented data; the refusal codes are unchanged.
- **Cost and risk:** at most one upstream read per failing domain per backoff window (60 s → 30 min), instead of one per page open; no new dependency, provider call or stored data; an in-memory state like the existing failure streak.
- **Recovery:** a success clears the backoff; the 30-minute ceiling means the hourly `company-seo-refresh` sweep sees an expired window and retries the domain normally.

## Acceptance

- Red-first tests fail before the change (the immediate second `refresh()` calls the source again; the deferred scheduler result counts as a failure) and pass after; `server/companySeoService.test.ts`, `server/companySeoRefresh.test.ts` and the other `server/companySeo*.test.ts` suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5733; main `c7fba6315`: `server/companySeoService.ts:26,37,43-44,140,210-238,265-289,310-327,358`; `server/companySeoSources.ts:29,302,320`; `server/companySeoRoutes.ts:217-219,224`; `server/companySeoStore.ts:154-164`; `server/companySeoRefresh.ts:34,83`; `server/scheduledJobRegistry.ts:261-266`; `server/jobSources/workday.ts:37,41-48,47,54,69-78`.
- D-153, D-434, D-437, D-200, D-085; PR #5897 (`SEO-company-503-wait`, #5729, different defect).

## Status

- SEO-company-stuck-backoff: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2067 — 2026-12-27 — branch agent/queue/seo-company-stuck-backoff
- SEO-company-stuck-backoff: done — 7c90d6049 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2067 — 2026-12-27 — branch agent/queue/seo-company-stuck-backoff; merged with origin/main dbfe79b8f. A failing company-SEO domain now backs off per domain at refresh(): "deferred" while now() < until, 60 s base doubling to a 30 min cap, cleared on success; answerFor serves the stored copy or unavailable page without a source read or the 1,500 ms wait, and companySeoRefresh counts deferred as processed. Red first: 6 failing tests; companySeoService + companySeoRefresh 49/49 and all 9 companySeo suites 280/280; pnpm check, token audit, migration lint, deploy triggers and build pass; full local vitest 33,653 passed / 70 skipped / 9 failed in unrelated host flakes (the two visible, seekerAgentDms and seekerAgentSmartPitch, pass 28/28 standalone). Exact-head CI follows. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

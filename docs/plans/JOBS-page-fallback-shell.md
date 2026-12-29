# JOBS-page-fallback-shell: the /jobs page≥2 results-unreadable fallback drops the shell and serves a static dead-end page

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-47000.md) · `agent/queue/jobs-page-fallback-shell` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/jobs` clicks Page 2 (or 3, or any page past the first). The page request reaches the `/jobs` page function, whose read of the jobs API fails for a moment — a cold start, a 5xx, a timeout. Instead of the catalogue page over the app shell (which boots and loads page 2 from the browser), the worker answers a 1,083-byte static document: a heading, a paragraph, four links, no jobs, no search box, no app script, no retry. The visitor is stranded until they reload or follow "Open the role search". Page 1 in the same failure serves the app shell and recovers on its own.

## Evidence (30 Dec 2026; origin/main `dbd893b0e6`; live read and code read)

- **Observed live (`x-skipwait-snapshot-fallback: results-unreadable`).** `GET https://skipwait.me/jobs?page=2` (browser User-Agent) at 2026-12-29T19:40:10Z answered HTTP 200 with `x-skipwait-snapshot: jobs`, `x-skipwait-snapshot-fallback: results-unreadable`, `cache-control: no-store`, and a 1,083-byte body with **0** `<script>` tags and **0** `/jobs/<id>-<slug>` links: it is `standaloneJobsPage()` — `<link rel="canonical" href="https://skipwait.me/jobs">`, one inline `<style>`, and `JOBS_LIST_STATIC_SNAPSHOT` inside `#root` (`Browse roles worth a referral.` and the four links `/jobs`, `/start`, `/wall`, `/explore`). Two immediate re-requests at 19:41Z returned the normal 235,256-byte page with 50 job links; `/jobs?page=3`, `?page=5` and `?page=10` also returned their 50-link pages.
- **The page-1 branch passes the shell; the page≥2 branch does not.** `functions/jobs/index.ts:141` starts `const shellPromise = context.env.ASSETS.fetch(new URL(JOBS_SHELL_PATH, context.request.url)).catch(() => null)` before the branch. On page 1 (`:146-182`) it awaits the shell (`:158`), builds `pageShell = withDeferredEntryScript(withJobsFirstScreen(shell))` (`:164`) and passes it into the `results-unreadable` fallback (`:166`). In the page≥2 branch (`:183-208`) the results read runs first and both failure branches call `fallback(...)` with the default `shell: null`: `:191` when `results === null`, `:197` when the clamped last page is unreadable. The shell is only awaited at `:200` and `:203`, after those returns.
- **What `fallbackPage` does with `null`.** `fallbackPage(shell, trigger, headOnly)` (`:78-90`) injects `JOBS_LIST_STATIC_SNAPSHOT` into the shell only when `shell` is non-null (`:79-80`); with `null` it returns `standaloneJobsPage()` (`:65-68`) — a self-contained document with an inline `<style>`, no stylesheet link, no module entry script, no search field, no retry. With the shell (page 1, and the `template-mismatch` fallbacks at `:168,176,205`), the shell's entry script boots the app, which then fetches the list from `/api/jobs/results` in the browser — the recovery the standalone page cannot make.
- **The tests pin only the snapshot string.** `scripts/jobsListPageFunction.test.ts:573-580` drives `?page=2` through a 404, 400, schema-invalid 200, 503 and a timeout and asserts `expect(await response.text()).toContain(JOBS_LIST_STATIC_SNAPSHOT)` (`:579`) — which both the shell+snapshot page and `standaloneJobsPage()` contain — so the missing entry script, job list and retry are not pinned. `JOBS-fallback-stays-on-route` (`f3c52222e2`, 29 Dec 2026) added the `pageShell` argument on page 1 only.
- **Why it is reachable.** The `/jobs` server-rendered list renders its page links as plain anchors (`/jobs?page=2`, `jobsResultsPageHref`), so a Page 2, 3… click is a document request to the page function (not the streamed page-1 branch). `GET /api/jobs/results?offset=0` answered `total: 51,779` at 19:42Z 29 Dec 2026 — 1,036 pages at 50 roles a page — and the public read allows 2.5 s then one 6 s retry before treating the read as unreadable (`shared/publicPageRead.ts:3-4`), which a cold API or a 5xx/timeout hits. The `/jobs?page=2` response above is one such real occurrence.
- **Not covered:** `P0-jobs-page-fallback` (D-645, done) fixed the read retry and staying on route; `JOBS-fallback-stays-on-route` (`f3c52222e2`) added the fallback page with the snapshot and passed `pageShell` on page 1 only; no row, packet, decision or open PR names the page≥2 `results-unreadable` fallback dropping the shell.

## What to build (`owns`)

- **`functions/jobs/index.ts`**
  - In the page≥2 branch, await `shellPromise` on the failure path only (so the success path keeps its read order), read `shellText`, and build `pageShell = withDeferredEntryScript(withJobsFirstScreen(shellText))` exactly as `:158-164` does; pass it to `fallback(...)` on `results === null` (`:191`) and on the clamped-last-page `clamped === null` (`:197`). When the shell itself is unreadable keep `standaloneJobsPage()` (the existing `shell-unreadable` fallback at `:202`).
  - Keep the response headers, status, trigger names (`results-unreadable`), `no-store` and `x-skipwait-snapshot: jobs` unchanged; keep the page-1 branch and the `template-mismatch` / `shell-unreadable` branches unchanged; do not change any read, cache, stream, render, markup, canonical or filter behaviour.
- **Red-first tests (`scripts/jobsListPageFunction.test.ts`):** the `?page=2` results-unreadable cases assert the response carries the shell's module entry script (`<script ... src="/assets/...js"`) with the snapshot inside `#root`, and fail before the fix where the response has no script; a case with an unreadable shell still asserts the standalone snapshot; a page-1 results-unreadable case keeps its `pageShell` assertion.
- **This packet and its row file.**
- **Not in scope:** no API shape, route path, edge cache, stream timeout, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change; the fallback markup, the static snapshot, the `/jobs` canonical and the page links stay as they are.

## 10/10 precheck (D-437)

- **Truth (D-153):** the fallback answers the catalogue page (`x-skipwait-snapshot: jobs`, `x-skipwait-snapshot-fallback: results-unreadable`) with the app shell and the static snapshot, so the visitor can search and the app loads their page; no new count, promise or availability wording.
- **Any entry path and device:** every `/jobs?page=N` link, HEAD, and every filtered/paged URL that reaches the page≥2 branch gets the same shell-backed fallback; page 1 keeps its existing behaviour; no route or method changes.
- **Data edges:** page within range, clamped past the end, unreadable shell, template mismatch, API 4xx/5xx/schema-invalid/timeout; the trigger marker still names the condition.
- **Empty, error, offline:** the fallback is the existing error branch; the standalone page remains for an unreadable shell; no loading state changes.

## Acceptance

- Red-first tests fail on the current code (the page≥2 results-unreadable response has no entry script) and pass after; the existing `scripts/jobsListPageFunction.test.ts` suite stays green.
- `pnpm check`, focused vitest `scripts/jobsListPageFunction.test.ts` (Node 22), `pnpm build` and required CI on the exact head pass (D-082).
- Readback once released: a `/jobs?page=2` request whose `/api/jobs/results?offset=50` read fails answers the shell document containing `JOBS_LIST_STATIC_SNAPSHOT` and the shell's module entry script (not the 1,083-byte standalone page); the app then loads page 2's list from the browser; an unreadable shell still answers the standalone snapshot page.
- No API shape, route path, edge cache, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `dbd893b0e6`: `functions/jobs/index.ts:65-68,78-90,141,146-182,158-166,183-208,191,197,200-203,205`; `shared/publicPageRead.ts:3-4`; `shared/jobsResults.ts:19` (`JOBS_RESULTS_PAGE_SIZE`), `:896` (`jobsResultsPageCount`); `shared/jobsListPageHtml.ts:54` (`JOBS_LIST_STATIC_SNAPSHOT`), `:121,198`.
- Tests: `scripts/jobsListPageFunction.test.ts:109-125,573-580`; `scripts/jobsListPageFunction.test.ts:543,555`.
- Live reads, 29-30 Dec 2026: `GET https://skipwait.me/jobs?page=2` at 2026-12-29T19:40:10Z → 200, `x-skipwait-snapshot-fallback: results-unreadable`, `cache-control: no-store`, 1,083-byte standalone body, 0 `<script>`; same URL at 19:41Z → 235,256 bytes, 50 `/jobs/<id>-<slug>` links; `/jobs?page=3,5,10` → 50 links each; `GET https://skipwait.me/api/jobs/results?offset=0` at 19:42Z → `total: 51779`.
- Related: D-47000, D-645, D-612, D-443, D-153, D-437, D-434, D-200, D-085, D-515; `P0-jobs-page-fallback` (row 1122); commit `f3c52222e2` (`JOBS-fallback-stays-on-route`).

## Status

- JOBS-page-fallback-shell: in progress — GPT-6 Astra · 90c2 — 2026-12-30 — branch agent/queue/jobs-page-fallback-shell

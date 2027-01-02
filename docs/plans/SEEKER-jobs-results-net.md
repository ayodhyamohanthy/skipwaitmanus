# SEEKER-jobs-results-net: the seeker's /jobs results load says plain words, not the browser's raw network error, when the results fetch loses the connection

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zzzjr8isvokjq7yc3m6wdeul58o8q4hd6d2adec9oc1roqexh3v3sboywpjaeoem1tj1vm4v7q8azrvhkjoq09il4d3qflaxd8i5woy827h4ihxwb788m39139j3x2xem1356yr1saslsdx8jo3fowr3trrayx2t96p1ru3db04cabb6diirrs4vr0wojlksablquit5yoqj0vdl21rfqbunq3knb1gp2b07nxs9mjabixft0y5jzldybl.md) · `agent/queue/seeker-jobs-results-net`

**Human:** a seeker searches `/jobs?q=…` on a phone and the results request drops before an answer — a lift, a train, a network hand-off, an unreachable origin. The browser still reports online, so the page shows its error state whose title is the browser's own string, "Failed to fetch" on Chrome or "Load failed" on Safari, instead of plain words saying what happened and that nothing was lost.

## Evidence

The full evidence is in the decision, recorded on origin/main `b7abb83a20ac494123e3d008247a8d3d1aa2545f` (2 Jan 2027):

- `client/src/pages/jobs/jobsResultsClient.ts:25-40` — `fetchJobsResultsPage` awaits `fetch("/api/jobs/results?…")` at `:34` with no `try`/`catch`; `readApiJson` at `:35` guards only a response. A dropped request rejects with the browser's own `TypeError` ("Failed to fetch" / "Load failed" / "NetworkError when attempting to fetch resource.").
- `client/src/pages/jobs/JobsResultsPage.tsx:261-275` — the results query calls `fetchJobsResultsPage(...)` at `:272` (`retry: false`), enabled while `online` (`:274`).
- `client/src/pages/jobs/JobsResultsPage.tsx:480` — `const resultsErrorMessage = results.error instanceof Error && results.error.message.trim() ? results.error.message : JOBS_RESULTS_LOAD_ERROR;` — so a rejected fetch's `TypeError` message becomes the error title.
- `client/src/pages/jobs/JobsResultsPage.tsx:520` — the online error branch renders `<GoalErrorState className="mt-4" title={resultsErrorMessage} body={first ? "Your loaded results are still here." : "Your search and filters are kept. This is not a zero-match result."} retry={{ label: "Try again", onClick: retry }} />` (the `paused` branch at the same line reuses `resultsErrorMessage`).
- `client/src/components/goal/useOnlineStatus.ts:5-19` — follows only the window `online`/`offline` events, which the browser does not fire for a dropped request, so `online` stays true and `paused` (`JobsResultsPage.tsx:454`) is false.
- **Reproduced:** a detached-worktree probe at that main rendered `<JobsResultsPage />` with `fetch` rejecting `TypeError("Failed to fetch")` for `/api/jobs/results?` while `navigator.onLine` is true; the alert read `"Failed to fetchYour search and filters are kept. This is not a zero-match result.Try again"`. The probe file was removed after the run.
- **Tests today:** `client/src/pages/jobs/JobsResultsStates.test.tsx:75-110` covers the 503 HTML fallback and the server-sentence path; `:125` covers the browser-offline state. No test throws a network `TypeError` from the results fetch while `navigator.onLine` is true.
- **The plain-words translation already exists:** `client/src/components/referrer-review/reviewReadFailure.ts:4-20` (`reviewReadFailureMessage`, offline "You are currently offline. Check your connection and try again." / dropped connection "Unable to reach the server. Please check your connection and try again."), and the sibling seeker APIs `client/src/components/requests/requestsApi.ts:41,98-103` and `client/src/components/alerts/savedJobAlertsApi.ts:18,25-36` already catch a rejected fetch on the same pages.

## What to do (`owns`)

`client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/jobsResultsClient.ts`, `client/src/pages/jobs/JobsResultsStates.test.tsx`, this packet and its row file `docs/plans/rows/202701020430-SEEKER-jobs-results-net.json`.

1. **Translate a rejected fetch at the boundary.** In `fetchJobsResultsPage` (`jobsResultsClient.ts:34`), wrap the `fetch` call in `try`/`catch` and on a rejection throw the plain sentence from `reviewReadFailureMessage(reason, JOBS_RESULTS_LOAD_ERROR)` (import the helper, or reuse its exact two sentences: offline → "You are currently offline. Check your connection and try again."; otherwise → "Unable to reach the server. Please check your connection and try again."). Keep the server-sentence path (`jobsResultsClient.ts:35-36` `readApiJson` + `serverFailureMessage`) byte-for-byte and keep `JOBS_RESULTS_LOAD_ERROR` as the fallback for a malformed or empty error.
2. **Red-first tests** in `client/src/pages/jobs/JobsResultsStates.test.tsx`:
   - `fetch` rejecting `TypeError("Failed to fetch")` on `/api/jobs/results?` while `navigator.onLine` is true → the `role="alert"` / error-state title reads "Unable to reach the server. Please check your connection and try again." and does not contain "Failed to fetch";
   - the same rejection with `navigator.onLine === false` → "You are currently offline. Check your connection and try again.";
   - the existing 503 HTML fallback, server-sentence and offline-state tests stay green; `fetchJobById`/`JobDescription` keep their honest static copy.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:** `client/src/pages/jobs/JobDescription.tsx`/`fetchJobById` (their static copy is already honest), the page's offline state, copy, layout, skeletons or contracts, `client/src/pages/goal/radar/GoalRadar.tsx` (the same unguarded pattern on `/radar`, a separate surface for its own row), the server or API.

Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order is out of scope.

## Status

SEEKER-jobs-results-net: in progress — DeepSeek · 850c — 2027-01-02 — branch agent/queue/seeker-jobs-results-net
- SEEKER-jobs-results-net: built — DeepSeek · 850c — 2027-01-02 — branch agent/queue/seeker-jobs-results-net. `fetchJobsResultsPage` (`jobsResultsClient.ts:34`) now catches a rejected fetch and throws `reviewReadFailureMessage(reason, JOBS_RESULTS_LOAD_ERROR)` (offline → "You are currently offline. Check your connection and try again."; dropped connection → "Unable to reach the server. Please check your connection and try again."); an `AbortError` is rethrown unchanged and the `readApiJson`/`serverFailureMessage` 503 path is untouched. Red-first: the two new `JobsResultsStates.test.tsx` tests failed on unmodified main with the raw "Failed to fetch" title and pass (15/15); `jobsResultsClient.test.ts` 36/36, all 19 `client/src/pages/jobs` suites 318/318; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass on branch merged with origin/main `e986d2cd9a`. Unverified: PR CI, merge and live readback after deploy.

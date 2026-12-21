# START-jobs-request-handoff: a `Request a referral` on `/jobs` opens the paste screen with the link already filled and leaks the search query into `/ask` (D-954)

| Field | Value |
|---|---|
| Task / tier | `START-jobs-request-handoff` / Tier 2 |
| Lane / branch | `start-jobs-request-handoff` / `agent/queue/start-jobs-request-handoff` |
| Checked | main `3c6b54392`, D-954 |

## Why

Live 20 Dec 2026 (web `efbf0817f`, API `922309ef6`), signed out at 390 and 1280:

- On `/jobs?q=engineer`, opening the first result's Details panel and pressing **Request a referral** navigates to `https://skipwait.me/start`; the heading reads **"Paste the job link."** while the input already holds `https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8`, the draft is saved and the company is identified (`Company identified: Zapier · Sr. Backend Engineer`). The seeker must press **Continue** a second time.
- Pressing Continue lands on **`https://skipwait.me/ask?q=engineer`** — the `/jobs` search query leaked into the ask composer. A plain `/start` visit lands on `/ask` with no query. Instrumented `history.pushState` shows the sequence `/jobs?q=engineer&location=India&job=413749` → `/start` → `/request` → `/ask?q=engineer`, while `location.search` on `/start` is empty.
- `/explore` result rows open the ask drawer in place with the job already selected, and a pasted job link from the landing box goes straight to `/ask?jobUrl=…`; the `/jobs` primary search-to-request path is the outlier that adds a redundant paste screen and leaks its query.

Cause:

- `request()` in `client/src/pages/jobs/JobsResultsPage.tsx:139-142` saves the draft with `prepareJobsResultsReferral(job.applyUrl)` and then calls `go("/start")`; `GoalStart` then sends Continue to `/request` (`client/src/pages/goal/start/GoalStart.tsx:113`).
- `/request` renders `<Redirect to={askRedirectTarget(window.location.search)} />` (`client/src/App.tsx:201-203`). The `to` value is evaluated when `App` renders, not when the redirect runs, so after a `/jobs?q=engineer` render the stale `?q=engineer` is carried into `/ask`; `askRedirectTarget` forwards every query key (`client/src/lib/fastTrackHandoff.ts:27-29`).

## What to build (`owns`)

1. **Go straight to the ask composer from a `/jobs` result.** In `JobsResultsPage.tsx`, `request(job)` opens the composer for that job directly — either the same in-place ask drawer `/explore` rows use with the job preselected, or a direct `/ask` navigation carrying the job (as the landing job-link search already does) with the handoff prepared so the link, company and role show; the live-wall post path (`wallJobAskHref`) stays unchanged, and the separate **Paste a job link** button keeps its `/start` flow. No redundant "Paste the job link." screen when the link is already known.
2. **Stop the stale query leak at `/request`.** Make the `/request` redirect read the search at navigation time (a small route component in `client/src/lib/requestRedirect.tsx` using the current location/search, used by `client/src/App.tsx`) and forward only the allowed fast-track keys (`fast`, `referCompany`, `referAlias`, `post`); never forward a `/jobs` search query (`q`, `location`, `job`, filters) into `/ask`. `askRedirectTarget` keeps its pure contract and tests.
3. **Red-first tests.** `client/src/pages/jobs/JobsResultsPage.test.tsx`: pressing Request a referral opens the composer/`/ask` for that job without `go("/start")` (and without changing the live-post path); the Paste a job link button still goes to `/start`. `client/src/lib/fastTrackHandoff.test.ts` and a route test: `/request?fast=…` keeps the fast-handoff fields, `/request` after a `/jobs?q=engineer` render carries no `q`, and a plain `/start` Continue reaches plain `/ask`.
4. **Live readback.** After deploy, `/jobs?q=engineer` → Details → Request a referral at 390 and 1280 opens the ask composer for the Zapier role directly (no "Paste the job link." screen, no `?q=engineer` in the address); the Paste a job link button still opens `/start`; `/request?fast=…` still hands off as today.

No schema, migration, switch, env key, dependency, price, money rule, login rule, identity, privacy or legal-text change.

Owns: `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/jobs/JobsResultsLayout.test.tsx`, `client/src/pages/jobs/jobsResultsClient.ts`, `client/src/pages/jobs/jobsResultsClient.test.ts`, `client/src/pages/jobs/JobsResultsReach.test.tsx`, `client/src/pages/jobs/startJobsRequestHandoff.test.tsx`, `client/src/pages/goal/start/GoalStart.tsx`, `client/src/App.tsx`, `client/src/lib/requestRedirect.tsx`, `client/src/lib/fastTrackHandoff.ts`, `client/src/lib/fastTrackHandoff.test.ts`, `design/goal-ui/captures/start-jobs-request-handoff/`, `docs/plans/START-jobs-request-handoff.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A seeker who finds a role on `/jobs`, desktop or phone:** one tap on Request a referral opens the request composer for that role, with no second "Paste the job link." screen and no stale query in the address.
- **Truth:** the heading states the real action; the job link and company shown are the selected result; a paste-link entry still says "Paste the job link." because nothing is filled there.
- **Failure and empty states:** an invalid or unsaved draft still shows the existing notice; offline and live-post paths unchanged.
- **Privacy and identity:** same sign-in gate and same composer; only the already supported fast-handoff query keys reach `/ask`.
- **Reversible:** client routing and copy only.

## Acceptance

- `/jobs` Details → Request a referral opens the composer for that job directly; `/jobs?q=engineer` leaves no `q` in `/ask`; the Paste a job link button still opens `/start`; `/request?fast=…` handoff unchanged.
- Focused Vitest files, `pnpm check`, `node scripts/design-token-audit.mjs`, deploy-trigger check and `pnpm build` pass; 1280/390 captures and the live readback are recorded on the row.
- No schema, migration, switch, env key, dependency, price, money rule, login rule, identity, privacy or legal-text change.

## Sources

- Live reads 20 Dec 2026 on web `efbf0817f`, API `922309ef6`; `client/src/pages/jobs/JobsResultsPage.tsx:135,139-142`; `client/src/pages/jobs/JobsResultsDetail.tsx:40`; `client/src/pages/goal/start/GoalStart.tsx:113`; `client/src/App.tsx:201-203`; `client/src/lib/fastTrackHandoff.ts:27-29`; `client/src/pages/explore/useAskComposer.tsx` (drawer path); D-010, D-153, D-437, D-434, D-200, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-954 under D-200; docs-only carrier.
- START-jobs-request-handoff: done — 778bbf948 — DeepSeek V4.1 Flash · 8dd2 — 2026-12-21 — branch agent/queue/start-jobs-request-handoff.
- Evidence — START-jobs-request-handoff — DeepSeek V4.1 Flash · 8dd2 — 2026-12-21. Branch `agent/queue/start-jobs-request-handoff` @ `778bbf948`, merged with `origin/main` `0f6e841ac`. Red first: 3 failing + missing `requestRedirect` module in `fastTrackHandoff.test.ts`, `JobsResultsPage.test.tsx`, `jobsResultsClient.test.ts`, `startJobsRequestHandoff.test.tsx`. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused 123 + neighboring 48 passed · build 0; full-suite run surfaced only macOS-environment baseline failures (`branchHygiene`, `syncClone`, `syncTidy`) after `JobsResultsReach.test.tsx` 10/10. Captures: `design/goal-ui/captures/start-jobs-request-handoff/` (4 scenarios, 1280/390, manifest passed). Live readback: pending deploy.
- Takeover — DeepSeek V4.1 Flash · a9d5 — 2026-12-21: continued the branch at `3bf37a95e`, merged current `origin/main` (`501255de4`) and the salvaged worktree change (`d3ee28e48`); `capture.mjs` now mocks `GET /api/search` (the 21 Dec SCORECARD-ask-unlisted link lookup calls it from `/ask?jobUrl=`) and the 1280/390 capture re-run passed 4 scenarios / 4 screenshots; focused suites (`JobsResultsPage`, `fastTrackHandoff`, `startJobsRequestHandoff`, `JobsResultsReach`, `jobsResultsClient`, `JobsResultsLayout`) 137 passed; assignments row marked `done`; PR opened; live readback pending the release recovery (incident #4262, D-212).

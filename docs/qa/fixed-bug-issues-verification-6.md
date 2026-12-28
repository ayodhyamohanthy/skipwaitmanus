# Fixed bug issues: live verification 6 (QA-verify-open-bug-issues, D-1484)

Eighteen open `bug` issues from 22–26 Dec 2026 were checked against the live canonical release
(skipwait.me and its live API) and the shipped tests on the live release tree. Seventeen are fixed live
and are closed with their evidence; #5774 still reproduces on the live release and is left open with the
failing check and a reported block so a fix row can be registered. No issue is closed on code reading
alone. #2935, #2914 (owner device check, row 1113 / PR #4083) and #2239 (open perf rows 1354, 864) are
out of scope and untouched.

| Field | Value |
|---|---|
| Checked | 2026-12-28 00:05–00:31 UTC |
| Live API | `ec9e09781acb4f5981090faf7d53c9fff3fce324` (`GET https://skipwait.me/api/health`: `ok: true`, `schemaReconciled: true`, `schemaReconcileState: "ready"`, `containerStartingRetries: 0`) |
| Live web | `ec9e09781acb4f5981090faf7d53c9fff3fce324` (`<meta name="git-commit">` on `https://skipwait.me/`) |
| Method | `curl` for API and HTML; Playwright headless Chromium (repo `playwright` 1.62.1, chromium-1234) at 1280×900 and 390×844; detached worktree at the live release `ec9e09781a` for the shipped Vitest files (Node 22.21.1, `--maxWorkers=1`); GitHub API and `gh` |
| Release contents | Every fixing commit is an ancestor of live `ec9e09781a` (`git merge-base --is-ancestor`): `274e0b0b6`, `ce5e1e170`, `f90adff7c`, `36ac4be86`, `38eea935c`, `421c01628`, `5dd0c49bb`, `5652a0cbb`, `06afa1f4c`, `e515fd830`, `04413c099`, `d63af8140`, `743c37c9e`, `551573ace`, `637dcfbda`, `095c52cf1`, `cc5aa0d16`, `fe2db19a9`; `e8a15de41` is docs-only and in live. `aa24fbd37` (#6274) merged after live and is not an ancestor; its row records no code change and PR #6240 is in live. |
| CI on live | Main CI run on `ec9e09781a` concluded **success** |
| Shipped tests on the live tree | 38 files, **1980 passed / 1 skipped / 0 failed** at `ec9e09781a` (`--maxWorkers=1`) |

## One row per issue

| Issue | Live check | Result | Live release SHA | Date | Fixing PR | Outcome |
|---|---|---|---|---|---|---|
| #5814 | Shipped `client/src/pages/conversation/ReferrerConversation.rules.test.tsx` on the live tree; live tree `ReferrerConversation.tsx:136` STEP_CLASS and `:289` accepted-action row carry `scroll-mb/pb-[var(--sw-consent-height)]` | pass; consent band reserved on every decision step and the accepted-action row | `ec9e09781a` | 2026-12-28 | #5939 `274e0b0b6` | verified fixed, closed |
| #5774 | `node scripts/rollbackTarget.mjs web-target` on the live tree; `curl` live `/api/health`, home `git-commit`, `/sw.js` and `/sw-prefetch.js` headers; ancestry of client-only #6260 `c75d14f4f` | **Still reproduces**: resolver prints `web deploy target: ec9e09781a (the commit the live API runs)`, so the web target is the API's release sha again (PR #6240 `68ebe73467` in live reversed #6002's own-target); live web and API are both `ec9e09781a` while origin/main `3deef91557` is 244 commits ahead and client-only `#6260` `c75d14f4f` is not in live; `/sw.js` and `/sw-prefetch.js` still answer `cache-control: public, max-age=14400, must-revalidate` (the packet's readback expected `max-age=0, must-revalidate`) | `ec9e09781a` | 2026-12-28 | #6002 `ce5e1e170`; #6011 `f90adff7c`; #6274 `aa24fbd37` (not in live) | **left open — blocked; needs a fix row** |
| #5769 | Live `GET /api/company-seo/directory/salesforce`; live `/explore/salesforce` at 1280 and 390; shipped `server/companySeoSources.test.ts`, `shared/companySeo.test.ts` | API `state: "ready"` with jobs (was `unavailable`); page shows “Jobs at Salesforce” with a job list (390: 9 jobs loaded) and no “couldn’t check the careers sources” text; shipped tests pass | `ec9e09781a` | 2026-12-28 | #5852 `36ac4be86` | verified fixed, closed |
| #5730 | Live `GET /api/companies/salesforce/jobs` and `/api/companies/genpact/jobs`; live `/jobs/751651-associate-trust-safety-5a`, `/jobs/662754-business-development-associate`, `/jobs/748707-manager-tableau`; shipped `server/jobPageJsonLd.test.ts`, `server/jobSources/workday.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/jobSources/catalogSyncStore.test.ts`, `scripts/jobPageFunction.test.ts` | `Taiwan - Remote` reads `workMode: "remote"`; unlabelled Workday rows read `unknown` (never `onsite`); 751651 has no JobPosting block and says “Work mode not stated”; 662754 has JobPosting with `jobLocationType: "TELECOMMUTE"`; 748707 has no block (country unresolved, unchanged); shipped tests pass | `ec9e09781a` | 2026-12-28 | #5980 `38eea935c` | verified fixed, closed |
| #5476 | Live `/ask` at 1280 and 390: typed a job link and reasons, waited 3.2 s for the session/setup settle and read both fields; shipped `installSupport.pageRefresh.test.tsx`; live tree `e2e/personal-link.e2e.ts:29` guard | both fields kept their typed values at both widths; no composer path clears the link; shipped tests pass (the earlier probe/fix `421c01628` is in live; row 1630 records the duplicate/no-runtime finding) | `ec9e09781a` | 2026-12-28 | #6187 `e8a15de41` (fix #5472 `421c01628`, probe #5477 `d507d0ca4`) | verified fixed, closed |
| #5463 | Shipped `server/companyReferralSelectedCompany.test.ts`, `server/db.blockDelivery.test.ts`; live tree `server/db.ts:3271` `withCreateLockRetry` | shipped tests pass (deadlock 1213 and lock-wait 1205 retried once; other errors propagate); live tree retries the create transaction and the route maps remaining driver errors to 503, never 400 | `ec9e09781a` | 2026-12-28 | #5676 `5dd0c49bb` | verified fixed, closed |
| #5461 | Shipped `server/jobSources/careerRead.test.ts`, `server/jobSources/officialCareers.test.ts`, `server/search.test.ts`; live tree `server/jobSources/careerRead.ts:36` `refusedCareerHost` | shipped tests pass (zero `io` calls for `wipro.com`, `hcltech.com`, `careers.wipro.com`, `jobs.sap.com` in the official-careers probe and pasted-link read) | `ec9e09781a` | 2026-12-28 | #5640 `5652a0cbb` | verified fixed, closed |
| #5368 | Shipped `scripts/nextTaskRelease.test.ts`, `scripts/nextTaskReleaseRead.test.ts`; live tree `scripts/nextTaskReleaseCore.mjs:25–36` | shipped tests pass; a descendant of api-runtime inside a running Deploy API run gets bounded rollout grace as unknown, unrelated commits stay red; no landing hold at the check | `ec9e09781a` | 2026-12-28 | #5373 `06afa1f4c` | verified fixed, closed |
| #5358 | Live tree `e2e/personal-link.e2e.ts:29` has the `toHaveValue(jobLink)` guard; live `/ask` typed-link retention at 1280 and 390 (above); shipped `installSupport.pageRefresh.test.tsx` | logger link stays in the field before Send; guard present; shipped test passes (no live e2e run claimed) | `ec9e09781a` | 2026-12-28 | #5464 `e515fd830` | verified fixed, closed |
| #5357 | Shipped `scripts/nextTask.test.ts`; live tree `scripts/nextTaskText.mjs:295–303` | shipped test passes; the verification instruction moves an open row to a fresh carrier and records remaining legs/dependsOn so the same re-sync is not re-issued | `ec9e09781a` | 2026-12-28 | #5362 `04413c099` | verified fixed, closed |
| #5355 | Shipped `client/src/pages/myCompanyInbox.stepUp.test.tsx` isolated on the live tree | test passes (1 file) on the live tree | `ec9e09781a` | 2026-12-28 | #5466 `d63af8140` | verified fixed, closed |
| #5219 | Shipped `client/src/components/goal/goalShell.focusClearance.test.tsx`, `client/src/pages/GoalSignIn.test.tsx`, `client/src/pages/ask.test.tsx`; live tree `GoalShell.tsx:239–265` hides the phone bottom bar while the keyboard is open | shipped tests pass; live-tree shell hides the bottom bar on `usePhoneKeyboardOpen` and sets `data-goal-keyboard-open`; no new real-device pass claimed | `ec9e09781a` | 2026-12-28 | #5529 `d1409aa4a` (build #5337) | verified fixed, closed |
| #5214 | Shipped `client/src/components/requests/requestModel.test.ts`, `client/src/pages/myRequests.goal.test.tsx`, `server/db.openAskSlots.test.ts` | shipped tests pass (meter counts only slot-holding asks; waiting asks excluded; sandbox open 0); signed-in /requests not available in this session | `ec9e09781a` | 2026-12-28 | #5347 `743c37c9e` | verified fixed, closed |
| #5212 | Live Playwright `/reviewer-sign-in` at 1280 and 390; shipped `client/src/pages/ReviewerSignIn.test.tsx` | **1** button named “Sign in to review” at both widths (1 text match); shipped regression test passes | `ec9e09781a` | 2026-12-28 | #5314 `551573ace` | verified fixed, closed |
| #5169 | Shipped `client/src/pages/goal/home/landingBar.test.tsx` on the live tree | shipped hand-over cases (search and job link) pass | `ec9e09781a` | 2026-12-28 | #5472 `421c01628`, #5318 `637dcfbda` | verified fixed, closed |
| #5167 | Shipped `client/src/components/install/installPrompt.test.tsx`, `installCapture.test.ts`, `client/src/lib/appBadge.test.ts`; live tree `installSupport.ts`/`InstallPrompt.tsx` | shipped tests pass (success before mount is held and offered once; offer guards unchanged) | `ec9e09781a` | 2026-12-28 | #5240 `095c52cf1` | verified fixed, closed |
| #4974 | Live `/jobs` HTML (5/5 curl fetches) and live Playwright fresh contexts at 390 and 1280; shipped `client/src/pages/jobs/jobsPageSeed.test.tsx`, `scripts/jobsListPageFunction.test.ts` | document carries both seed keys (`api/jobs/results?offset=0` and `api/jobs/results?loc=India&locDefault=1&offset=0`); 6/7 fresh contexts made **0** `/api/jobs/results` requests and painted the first job row at 1.78–2.93 s from the seed (50 Details rows); one first 1280 context made one defaulted fetch at 13.66 s; shipped tests pass | `ec9e09781a` | 2026-12-28 | #5071 `cc5aa0d16` | verified fixed, closed |
| #4818 | Same live `/jobs` seed measurement; shipped `scripts/jobsListPageFunction.test.ts`, `scripts/criticalCss.test.ts`, `scripts/prerenderOutput.test.ts`, `shared/jobsListPageHtml.test.ts` | page-1 rows carried in the document and painted from the seed with 0 results fetches in 6/7 fresh runs; first row 1.78–2.93 s (was 2.4–10 s); shipped tests pass | `ec9e09781a` | 2026-12-28 | #5537 `fe2db19a9` | verified fixed, closed |

## Detail

### #5774 — a client-only fix does not go live until the API deploys (left open)

- **Live check (28 Dec 2026 00:28 UTC):** on the live release tree `ec9e09781a`,
  `GITHUB_TOKEN=… node scripts/rollbackTarget.mjs web-target` printed
  `web deploy target: ec9e09781acb4f5981090faf7d53c9fff3fce324 (the commit the live API runs)` and read
  `/api/health/ready`. `GET https://skipwait.me/api/health` and the home page's
  `<meta name="git-commit">` both read `ec9e09781acb4f5981090faf7d53c9fff3fce324`, while
  `origin/main` was `3deef91557` — 244 commits ahead — and client-only `#6260` (`c75d14f4f`), which is
  in main, is not an ancestor of the live commit. `curl -sI https://skipwait.me/sw.js` and
  `/sw-prefetch.js` answer `cache-control: public, max-age=14400, must-revalidate` (the packet's expected
  readback is `max-age=0, must-revalidate`); `/assets/*` is `max-age=31536000, immutable`.
- **Why it still reproduces:** PR #6002 (`ce5e1e170`) made the web target its own newest green main
  merge, but PR #6240 (`68ebe73467`, in live) changed `web-target` back to targeting the commit the live
  API runs; its own description says “a web deploy now ships exactly what the API already runs, so it
  cannot advance the page past the API by itself.” The live measurement is the original symptom: a
  client-only merge sits in main and is not served. `#6274` (`aa24fbd37`) is also not in live.
- **Outcome:** left open, blocked — needs a fix row for the web-follows-API target and the service-worker
  cache headers. Not closed.

### #5769 — /explore/salesforce said the careers sources could not be checked

- Live `GET https://skipwait.me/api/company-seo/directory/salesforce` returns `state: "ready"` with jobs
  (previously `unavailable`, regenerated, no jobs). Live `/explore/salesforce` at 1280×900 and 390×844
  renders “Jobs at Salesforce” with the job list (390: 9 jobs loaded) and no “couldn’t check the careers
  sources” copy. Shipped `server/companySeoSources.test.ts` and `shared/companySeo.test.ts` pass on the
  live tree. **Fix:** #5852 (`36ac4be86`).

### #5730 — Workday published remote roles as located

- Live `GET /api/companies/salesforce/jobs` now returns `workMode: "remote"` for `Taiwan - Remote`;
  unlabelled Genpact rows return `workMode: "unknown"` (never `onsite`). Live
  `/jobs/751651-associate-trust-safety-5a` (“Work mode not stated”) emits no JobPosting block;
  `/jobs/662754-business-development-associate` emits a JobPosting with `jobLocationType: "TELECOMMUTE"`;
  `/jobs/748707-manager-tableau` has no block (country does not resolve, unchanged). Shipped
  `jobPageJsonLd`, `workday`, `jobExplorerRoutes`, `catalogSyncStore` and `jobPageFunction` tests pass on
  the live tree. **Fix:** #5980 (`38eea935c`).

### #5476 / #5358 — ASK typed link loss and the personal-link flake

- Live `/ask` at 1280×900 and 390×844: filled the job link and reasons, waited 3.2 s (session/setup
  settle) and read both fields — values unchanged at both widths. Shipped
  `installSupport.pageRefresh.test.tsx` passes on the live tree; `e2e/personal-link.e2e.ts:29` carries
  the `toHaveValue(jobLink)` guard. **Fixes:** #5472 (`421c01628`), #5477 (`d507d0ca4`), #6187
  (`e8a15de41`), #5464 (`e515fd830`).

### Remaining verified issues

- **#5814** — shipped `ReferrerConversation.rules.test.tsx` passes; live tree `ReferrerConversation.tsx:136`
  carries the consent-band `STEP_CLASS` and `:289` the accepted-action scroll/padding classes. Fix #5939
  (`274e0b0b6`).
- **#5463** — shipped `companyReferralSelectedCompany.test.ts` and `db.blockDelivery.test.ts` pass; live tree
  `server/db.ts:3271` `withCreateLockRetry` retries 1213/1205 once and remaining driver errors are 503.
  Fix #5676 (`5dd0c49bb`).
- **#5461** — shipped `careerRead.test.ts`, `officialCareers.test.ts` and `search.test.ts` pass; live tree
  `careerRead.ts:36` consults `refusedCareerHost` before any `io` call. Fix #5640 (`5652a0cbb`).
- **#5368** — shipped `nextTaskRelease.test.ts` + `nextTaskReleaseRead.test.ts` pass; live tree
  `nextTaskReleaseCore.mjs:25–36` grants descendant-in-running-Deploy-API grace only. Fix #5373
  (`06afa1f4c`).
- **#5357** — shipped `nextTask.test.ts` passes; live tree `nextTaskText.mjs:295–303` emits the fresh-carrier
  verification instruction. Fix #5362 (`04413c099`).
- **#5355** — shipped `myCompanyInbox.stepUp.test.tsx` passes isolated on the live tree. Fix #5466
  (`d63af8140`).
- **#5219** — shipped `goalShell.focusClearance.test.tsx`, `GoalSignIn.test.tsx` and `ask.test.tsx` pass;
  live tree `GoalShell.tsx:239–265` hides the phone bottom bar while the keyboard is open. Fix #5529
  (`d1409aa4a`, build #5337).
- **#5214** — shipped `requestModel.test.ts`, `myRequests.goal.test.tsx` and `db.openAskSlots.test.ts` pass
  (meter counts slot-holding asks only). Fix #5347 (`743c37c9e`).
- **#5212** — live `/reviewer-sign-in` at 1280 and 390 shows one “Sign in to review” button; shipped
  `ReviewerSignIn.test.tsx` passes. Fix #5314 (`551573ace`).
- **#5169** — shipped `landingBar.test.tsx` passes on the live tree. Fixes #5472 (`421c01628`) and #5318
  (`637dcfbda`).
- **#5167** — shipped `installPrompt.test.tsx`, `installCapture.test.ts` and `appBadge.test.ts` pass on the
  live tree. Fix #5240 (`095c52cf1`).
- **#4974 / #4818** — live `/jobs` document carries both seed keys (5/5 fetches); fresh Playwright contexts
  made 0 `/api/jobs/results` requests and painted the first job row at 1.78–2.93 s from the seed in 6/7
  runs (one first 1280 run made one defaulted fetch at 13.66 s); shipped seed/page-function/critical-css/
  prerender tests pass. Fixes #5071 (`cc5aa0d16`) and #5537 (`fe2db19a9`).

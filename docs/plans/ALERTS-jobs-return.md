# ALERTS-jobs-return: save the chosen search once when results arrive

**Registration only · 23 Dec 2026 · `todo` · Tier 2 · L6.** [D-1164](../decisions/D-1164.md) · `agent/queue/alerts-jobs-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker who chose an alert expects sign-in to finish saving that search. They may miss openings if nothing saves, or get unwanted mail if a later search is saved. [Autonomy (Ryan & Deci, 2000)](../PSYCHOLOGY.md) means honoring the original choice once and confirming only a real save.

## Reproduce the finding

23 Dec 2026, Vitest 4.1.12 / jsdom, `31d4d7fd8` (same relevant code at `c81901947`). Mount the full `JobsResultsPage` online with fresh query state, signed-in auth fixture and `/jobs?q=engineer&location=India&saveAlert=1`. Delay the results GET until the loading state appears, then supply one matching job. Resolve the saved-alert GET successfully with `alerts: []` after the button mounts. Count fixture POSTs and check the confirmation. Repeat with the same results in a matching page seed and with an unmarked URL.

| Three trials per case | Observed saves | Target |
| --- | --- | --- |
| Marked, delayed, no seed | 0/3 | 3/3 exactly once |
| Marked, matching seed | 3/3 exactly once | 3/3 exactly once |
| Unmarked, delayed | 0/3 | 0/3 |

On web `21e3717c3`, signed-out Playwright Chromium 151 clicks at 1280×900 and 390×844 both gave the correct marked sign-in return link. Opening that link directly three times per width found a seed 6/6 times and early marker removal 0/6 times. The live authenticated outcome is unverified.

Under `client/src/pages/`, `jobs/useJobsResultsNavigation.ts:65` rewrites the URL without `saveAlert` while results load. `jobs/JobsResultsPage.tsx:309–322` waits for `first` before mounting `SaveSearchAlertButton`. `explore/SaveSearchAlertButton.tsx:128` reads the marker at mount. D-922's button work is done (#4092, `980df56a9`). D-1150 concerns seed matching; #4909 concerns loading signed-in panels. Neither is a prerequisite.

## Future acceptance and rollback

1. First reproduce the table in `jobs/jobsAlertReturn.test.tsx`. Keep `explore/saveSearchAlertButton.test.tsx` passing. Record the address at the first button render and at POST. Assert the original query and location, a single idempotency key, marker removed before POST and “Alert saved.” only after success.
2. Capture `saveAlert=1` in page memory before URL cleanup, scoped to the initial valid search. Wait for signed-in, online, eligible results and the saved-list check. Consume once. Cancel on changed search or account. Test late results, remount, Back/Forward, reload, failed save and retry: no duplicate or automatic retry, no save for a different search. Keep manual retry with the existing key.
3. Pin zero automatic writes for missing or invalid intent, signed-out, disabled, offline and already-saved states. Preserve manual saving, omitted-filter disclosure, alert limits and Explore. No API, seed, URL schema, persistent storage, login, identity, privacy, pricing or delivery change.
4. **10/10 (D-437):** verify loading, zero matches, list or save errors, retry, offline and saved states with clear screen-reader feedback, keyboard focus, long translations and phone-sized controls. Run both suites, `jobs/JobsResultsPage.test.tsx`, `pnpm check`, `pnpm build` and exact-head CI.

BrowserStack `skipwait-devices-51365692959` failed at the iOS step and supplies no proof here. On the exact release repeat the real sign-in return on desktop and BrowserStack iOS/Android with a controlled account. Verify one saved alert, clean it up and record session IDs, counts and any untested load path. Keep fictional 1280/390 captures only in `design/goal-ui/captures/alerts-jobs-return/`; exclude account screenshots and personal data. **Rollback:** revert the page handoff, retaining D-922 and existing saved alerts.



## Status

- ALERTS-jobs-return: done — 5241f3d7f — Kimi k3.1 pro · 6381 — 2026-12-24 — branch agent/queue/alerts-jobs-return. Built: `JobsResultsPage` captures `saveAlert=1` in state before the `/jobs` URL rewrite, scoped to the initial valid search and account, and `SaveSearchAlertButton` resumes once after signed-in, online, results and the saved-list check, strips the marker before POST, cancels on search/account change, never auto-retries and keeps the manual retry idempotency key; red-first `jobsAlertReturn.test.tsx` 10 failed then 18/18, `saveSearchAlertButton.test.tsx` 18/18 and `JobsResultsPage.test.tsx` 83/83 (3 files / 119 tests); check, token audit, migration lint, deploy triggers and build green; full local vitest 32,055 passed / 70 skipped with 5 parallel-load failures passing alone and 3 known macOS script path flakes (`branchHygiene`, `syncClone`, `syncTidy`); fictional 1280/390 captures with 0 overflow and 0 serious axe in `design/goal-ui/captures/alerts-jobs-return/`; exact-release live and BrowserStack verification recorded in the PR report.

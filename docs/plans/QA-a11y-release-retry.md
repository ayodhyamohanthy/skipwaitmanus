# QA-a11y-release-retry: retry the accessibility scan on one stable release

Read `docs/BRIEF.md`, `AGENTS.md` and current decisions first.

## Why

Every Live QA accessibility run that overlaps a deploy fails only on the synthetic `/release`
entry ("exact web/API releases were not ready and unchanged throughout the run"), and
`scripts/qa-file-bugs.mjs` files a per-run bug issue that later closes itself when a run happens
to land on a stable release. Recurring examples: #2152, #3028, #3139. Run
[50186969514](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50186969514) started at
23:51:25Z on API `2820a20b` / web `89b988a4`; the catch-up deploys for `b938ec94c` landed at
23:54:26Z and 23:55:51Z while the scan was still running, and the end-of-run identity differed.
The scan found no page failure; only `/release` failed.

The same mid-run release drift was already fixed for network QA (BUG-2882, `3b69fcc9b`) and the
seeker journey (BUG-2888, `2fb12fe99`) with a bounded retry on one stable release. The original
BUG-3139 pull request #3156 carried the same fix but was closed because issue #3139 auto-closed
before it could land; this static row carries it under the normal gates (D-200/D-324).

## Change (`scripts/live-qa-a11y.mjs`)

- Extract the measurement into `measureA11y({ ..., release })`; `runA11y` loops up to
  `A11Y_RELEASE_ATTEMPTS = 3` attempts. Each attempt starts from a fresh `releaseOf(fetchText)`
  read and is retried only when the release changed mid-attempt (web or API SHA) and the
  previous attempt's demo-request cleanup was proved (`a11yCleanupProved`: no `/demo-request`
  failure).
- `releaseStable(start, after)` and `shouldRetryA11y({ start, after, cleanup, attempt })` mirror
  the network and seeker-journey retry helpers. An unknown/unready release on the first read
  records the same `/release` failure immediately and does not retry; a release still moving on
  the last attempt records the same `/release` failure.
- Output writing, redaction, exit code, bug filing, the read-only guard and the workflow are
  unchanged. No client, server, schema, env, price, login or legal change.

## Tests (`scripts/liveQaA11y.test.ts`)

Red first: 3 new cases failed on unchanged source (web drift retried, API drift retried, bounded
attempts), 50 passed. With the fix all 53 pass:

1. Web release drifts on attempt 1 then stays stable: 4 release reads, 4 sign-ins, summary
   release is attempt 2's web SHA, no `/release` failure, no pending demo request.
2. API release drifts the same way: 4 reads, 4 sign-ins, summary release is attempt 2's API SHA.
3. Release keeps moving every attempt: stops at 3 attempts (6 reads, 6 sign-ins) and records the
   `/release` failure.
4. Failed demo-request cleanup blocks a retry (2 reads, 2 sign-ins, `/demo-request` and
   `/release` failures) — passes before and after as the guard.

## Status

- done — c705c8c89 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · cef1 — 2026-12-18 — branch
  agent/queue/qa-a11y-release-retry, merged with origin/main dcf229808; synced to D-569. Red first: 3
  failing before the fix in scripts/liveQaA11y.test.ts (web drift retried, API drift retried, bounded
  attempts), 50 passed; fixed file 53 pass; a11y + qaFileBugs + liveQaSignedIn 106 pass. Gate: check 0 ·
  token audit OK · migration lint OK · deploy triggers OK · build 0 · required CI green on 506dc4452
  (typecheck, unit shards 1-3, e2e journeys, production build, queue gate, evidence gate); local full
  vitest on the same code 22979 passed / 59 skipped / 4 failed (3 macOS script-harness failures reproduce
  on clean main; reachRoutes rate-limit test passes in isolation). Live: none (QA runner script only, no
  deployed surface). Left out / follow-ups: issue-branch PR #3156 closed after #3139 auto-closed; this row
  carries the same fix. Reverting the commit is the rollback.

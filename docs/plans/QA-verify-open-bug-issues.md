# QA-verify-open-bug-issues: live-verify and close the 18 open bug issues already fixed on main

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1484.md) · `agent/queue/qa-verify-open-bug-issues` · no dependencies. Implementation needs a separate assignment.

| Field | Value |
|---|---|
| Task / tier | `QA-verify-open-bug-issues` / Tier 2 |
| Lane / branch | `qa-verify-open-bug-issues` / `agent/queue/qa-verify-open-bug-issues` |
| Depends on | none |
| Tracked issues | #5814, #5774, #5769, #5730, #5476, #5463, #5461, #5368, #5358, #5357, #5355, #5219, #5214, #5212, #5169, #5167, #4974, #4818 |
| Out of scope | #2935, #2914 (owner device check, row 1113 / PR #4083); #2239 (open perf rows 1354, 864) |
| Checked | main `0e3a39628`, D-1484 |

## Why

`gh issue list --label bug --state open` returns 21 open issues. For 18 of them the covering row is `done`,
its fixing pull request is merged into `main`, and every merge commit is an ancestor of `origin/main`
`0e3a39628` (checked 28 Dec 2026) — yet each issue stays open with no live verification or closure comment.
`QA-verify-recent-fixed-bug-issues` (D-1373, row 1630, `done`) verified and closed nine of its ten issues in
`docs/qa/fixed-bug-issues-verification-5.md` and left #5476 open; this batch is the other 18. The bug list is
what the picker and the audits read: a fixed-but-unclosed issue reads the same as a live regression.

Evidence checked on main `0e3a39628`, 28 Dec 2026 (all 18 issues are OPEN; no `docs/qa/*.md` records them
except #5476, recorded as left open in `fixed-bug-issues-verification-5.md`):

| Issue | Open bug | Covering done row | Merged fix on main |
|---|---|---|---|
| #5814 | On a phone the consent card covers the accept panel's checkbox | `REFER-accepted-actions-consent-band` | PR #5939, `274e0b0b6` |
| #5774 | A client-only fix does not go live until the API deploys: the web target is the API's release sha | `DEPLOY-web-own-target`, `DEPLOY-web-cache-headers`, `DEPLOY-web-api-target-chase` | PR #6002 `ce5e1e170`; PR #6011 `f90adff7c`; PR #6274 `aa24fbd37` |
| #5769 | /explore/salesforce says careers sources could not be checked while the catalogue has 1,160 jobs | `COMPANY-workday-seo-source` | PR #5852, `36ac4be86` |
| #5730 | Workday: workMode is unknown, so the page publishes remote roles as located | `JOBS-workday-work-mode` | PR #5980, `38eea935c` |
| #5476 | ASK: a typed job link can be gone by the time Send is tapped | `ASK-composer-remount-link-loss` | PR #6187, `e8a15de41` (earlier PR #5477 `d507d0ca4`, PR #5522 `512acc834`) |
| #5463 | Concurrent sends through one personal link answer 400 and create nothing | `ASK-concurrent-send-deadlock` | PR #5676, `5dd0c49bb` |
| #5461 | Two career readers still request D-1211 refused hosts | `JOBS-refused-host-readers` | PR #5640, `5652a0cbb` |
| #5368 | Picker: light 5 goes red for 45-90 s of every API rollout | `PICKER-release-ahead-grace` | PR #5373, `06afa1f4c` |
| #5358 | Flaky on main: personal-link e2e "Sign in and send" starts no sign-in | `FIX-e2e-personal-link-flake` | PR #5464, `e515fd830` |
| #5357 | Picker: D-986 re-issues the same verification re-sync forever | `PICKER-verify-carrier` | PR #5362, `04413c099` |
| #5355 | Flaky on main: myCompanyInbox.stepUp cannot find Confirm under full-suite load | `FIX-stepup-confirm-flake` | PR #5466, `d63af8140` |
| #5219 | Android: the send button's lower 36px sit under the sticky bottom nav | `ASK-keyboard-send-clearance` | PR #5529, `d1409aa4a` |
| #5214 | /requests reads "Open requests 11 of 3" while the plan gate allows the ask | `SLOTS-meter-holding-asks` | PR #5347, `743c37c9e` |
| #5212 | "Sign in to review" appears twice on /reviewer-sign-in | `REFER-signin-duplicate-button` | PR #5314, `551573ace` |
| #5169 | Landing search box loses the typed words during start-up on a phone | `ASK-link-typed-words`, `LANDING-search-typed-words` | PR #5472 `421c01628`; PR #5318 `637dcfbda` |
| #5167 | Install sheet never offered when a referrer accepts before the deferred code mounts | `INSTALL-success-before-mount` | PR #5240, `095c52cf1` |
| #4974 | JOBS-page-seed: the seed is discarded on every first load | `JOBS-page-seed-first-load` | PR #5071, `cc5aa0d16` |
| #4818 | P0: the first job on /jobs takes 2.4-10s because the page fetches its list twice | `PERF-jobs-lighthouse` | PR #5537, `fe2db19a9` |

- **Out of scope.** #2935 and #2914 (One Tap; `bug,automated`) belong to `QA-verify-fixed-bug-issues`
  (row 1113, `owner`): open draft PR #4083 re-checked them and the remaining acceptance leg needs the owner's
  Android device. #2239 (phone /explore 7.86 s baseline) is covered by `PERF-phone-budget-2500-next` (row 1354,
  `todo`) and `GROWTH-perf-budget` (row 864, `todo`) — open work, not fixed-but-unclosed.
- **Board and pull requests checked 28 Dec 2026:** 115 open pull requests name none of the 18 issues, and no
  open row tracks this closure batch.

## What to do (`owns`)

- **For each of the 18 issues**: run the issue's own check on the live canonical release (skipwait.me and its
  live API), record the URL/command, measured result, deployed release SHA, date and the fixing PR/commit (and
  whether an existing test covers it) in `docs/qa/fixed-bug-issues-verification-6.md`.
- Close each verified-fixed issue with one evidence comment naming the live release SHA and the check.
- Leave any issue that still reproduces open with the exact failing check and report `blocked` so a fix row
  can be registered; never close an issue on code reading alone.
- Leave #2935, #2914 and #2239 untouched and named as out of scope in the record.
- **`docs/plans/QA-verify-open-bug-issues.md`** and its row file
  **`docs/plans/rows/1688-QA-verify-open-bug-issues.json`** — Status line and row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change. Docs-only; required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the bug list can trust that every open `bug` issue is either a live defect or
  awaiting evidence; no fixed-but-unclosed noise remains from 22-26 Dec outside the three named exclusions.
- Truth: a close comment carries the live release SHA, the measured check and the fixing commit; a fix that
  is not live is never called fixed live.
- Privacy: no personal data, account id, token or employer secret in the verification record or comments.
- Failure stays honest: an unverifiable check keeps the issue open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-bug-issues-verification-6.md` has one row per issue with the live check, result, release
  SHA, date and fixing PR/commit; each verified issue is closed with its evidence comment; any
  still-reproducing issue is left open with its failing check and a reported block. Required CI green on the
  exact head; docs-only.

## Status

- QA-verify-open-bug-issues: done — ZCode DeepSeek V4.1 Flash · d64d — 2026-12-28 — branch agent/queue/qa-verify-open-bug-issues: verified 17 of 18 issues on live web/API `ec9e09781a` (live curl + Playwright 1280/390; shipped 38 test files 1980 passed / 1 skipped on the live release tree) and closed them with evidence comments, recorded in `docs/qa/fixed-bug-issues-verification-6.md`; #5774 left open and reported blocked — live-tree `rollbackTarget.mjs web-target` targets the live API commit (PR #6240 reversed #6002) and live web/API `ec9e09781a` is 244 commits behind main with client-only #6260 `c75d14f4f` not live, and `/sw.js` + `/sw-prefetch.js` still answer `max-age=14400`; #2935, #2914 and #2239 untouched.

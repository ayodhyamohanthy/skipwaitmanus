# QA-verify-unmarked-fixed-bug-issues: verify and close three open bug issues fixed on live with no closure path

| Field | Value |
|---|---|
| Task / tier | `QA-verify-unmarked-fixed-bug-issues` / Tier 2 |
| Lane / branch | `qa-verify-unmarked-fixed-bug-issues` / `agent/queue/qa-verify-unmarked-fixed-bug-issues` |
| Depends on | none |
| Tracked issues | #2823, #3449, #3404 |
| Checked | main `5989e243c`, live web `cb156940c`, live API `1bdd8b3e`, D-884 |

## Why

The stand-in focus "open GitHub issues labelled bug or incident that no queue row covers yet" found three
open issues whose fixing commits are already in the live canonical release (or, for the CI issue, in the
latest green main CI) but which no queue row can close. The D-633 audit counted all three as covered by a
fix row or PR; those fixes have since landed, the issues are still open, and nothing now covers their closure.
No open row or pull request names any of the three for verification or closure (board and open pull requests
checked 20 Dec 2026).

- **#3449, `bug,automated`:** "Live QA: /jobs page=2 resets to page 1 under country default". Fix PR #3451
  (`fa92e9c46`) is an ancestor of both live SHAs. The issue has **no `live-qa-key` marker**, and the scheduled
  QA routes check `/jobs` only at its base path, not `?page=2`, so `scripts/qa-file-bugs.mjs` can never close
  it. Its one comment (owner, 19 Dec 2026) says the fix is live at both widths and the issue stays open for a
  matching later live QA pass (D-409).
- **#2823, `bug,automated`:** "Main red: install bar e2e fails at 320x568". Fix PR #2859 (`45e94e29e`) is an
  ancestor of both live SHAs; the latest main CI on the live web commit, run 50606162301, succeeded including
  all four `e2e journeys` shards. The issue has no `live-qa-key` marker. Its row `FIX-red-main-install-bar-outcomes`
  is still `todo` in the assignment file, although the picker counts it done through the merged fix PR, and no
  row covers closing the issue.
- **#3404, no labels:** "Twelve company pages answer 503: a failing board is refused before the stale-board
  open read runs". The follow-up of closed #2912; its fix landed as PR #3424 (`2822fce0f`), an ancestor of
  both live SHAs. Because it lacks every label, the picker's bug flow and all QA-verify rows ignore it. The
  issue body's "Owed after deploy" is exactly the live check recorded below.

### Evidence checked (live 20 Dec 2026; main `5989e243c`)

| Issue | Open symptom | Fix merged on main (ancestor of live) | Evidence |
|---|---|---|---|
| #2823 | `e2e/mobile-install-everyone.e2e.ts` failed at 320×568 because the typeahead's place field moved the install bar; main and PR builds differed | PR #2859 `45e94e29e` (17 Dec 11:53Z) | Main CI 50606162301 on live web `cb156940c` is success, including `e2e journeys` 1/4–4/4; PR #2859 sets `VITE_COMPANY_TYPEAHEAD` on the e2e job and checks the bar at the person's scroll without removing an assertion |
| #3449 | `/jobs?page=2` dropped the page under the country default | PR #3451 `fa92e9c46` (19 Dec 01:20Z) | Fresh headless Chromium context at 1280×800, no saved location, connection country India, 20 Dec 2026: `/jobs?page=2` settles at `/jobs?location=India&page=2`; the pager's `aria-label="Page 2"` link has `aria-current="page"`; no page errors |
| #3404 | Twelve company pages answered 503 because a failing board source was refused before the guarded on-open read | PR #3424 `2822fce0f` (18 Dec 22:45Z) | `curl -o /dev/null -w '%{http_code}'` on the twelve reported pages (cloudflare, databricks, datadog, deliveroo, elastic, flexport, godaddy, hellofresh, helsing, jfrog, spacex, verkada) and the 1password control: all thirteen HTTP 200 on 20 Dec 2026 |

### Duplicate check

The in-review `QA-verify-fixed-bug-issues` (D-633) lists 14 other issues and the done
`QA-verify-orphaned-fixed-bug-issues` (D-831) closed #3576, #3585, #3586 and #3587. The other open labelled bugs
are covered by `QA-scheduled-capture-starvation` (the keyed network-QA issues), `SEARCH-api-paging` (#3396) or
`GROWTH-perf-budget` (#2239). No open row or PR names #2823, #3449 or #3404 for closure.

## What to do (`owns`)

- **For each of the 3 issues**: run the exact check on the live canonical release (skipwait.me and its live API)
  and, where applicable, the shipped test on the live release SHA (the method in
  `docs/qa/fixed-bug-issues-verification-2.md`):
  - #2823: record the latest green main CI run on a commit that contains PR #2859 and its `e2e journeys` result,
    or run `e2e/mobile-install-everyone.e2e.ts` at 320×568 with `VITE_COMPANY_TYPEAHEAD=true` on the live-release
    files; a PR-only build is not the check, because the failure was main-only.
  - #3449: fresh browser contexts at 1280 and 390 with no saved location under the India default, visit
    `/jobs?page=2` and `/jobs?page=3`, and check that the numbered page survives the location fill and that the
    pager marks the requested page current. Also run the shipped `jobsLocationDefault` test on the live-release
    files.
  - #3404: request the same thirteen URLs the issue owes (twelve reported pages plus the 1password control),
    record each status code and the page's job list, and note that #2912 is the closed duplicate.
  - Record the URL or command, measured result, deployed release SHA, date and fixing PR/commit in
    `docs/qa/fixed-bug-issues-verification-4.md` (one row per issue).
- Close each verified-fixed issue with one evidence comment naming the live release SHA and the check.
- Leave any issue that still reproduces open with the exact failing check and report `blocked` so a fix row
  can be registered; do not close an issue on code reading alone.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change. Docs-only; focused script tests and required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the bug list can tell a live regression from a fixed-but-unclosed issue.
- Truth: a close comment carries the live SHA, the measured check and the fix commit; a fix that is not live is
  never called fixed live.
- Privacy: no personal data, account id, token or employer secret in the verification record or comments.
- Failure stays honest: an unverifiable check keeps the issue open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-bug-issues-verification-4.md` has one row per issue with the live check, result, release SHA,
  date and fixing PR; each verified issue is closed with its evidence comment; any still-reproducing issue is
  left open with its failing check and a reported block. Required CI green on the exact head; docs-only.

## Sources

- Live 20 Dec 2026: `GET https://skipwait.me/api/health` → `commitSha 1bdd8b3e736cdbbd0075524b8bbd0924f1e06c62`,
  `schemaReconciled: true`; `<meta name="git-commit">` on `/` → `cb156940c7b8b99cb02c63b44bb9074c69a4988f`.
- GitHub 20 Dec 2026: `gh issue view 2823|3449|3404` → all OPEN; #2823 has 0 comments and labels `bug,automated`,
  #3449 has labels `bug,automated` and the owner's one comment, #3404 has no labels and 0 comments;
  `gh pr view 2859|3451|3424` → all MERGED, merge commits `45e94e29e`, `fa92e9c46`, `2822fce0f` are ancestors
  of both live SHAs (`git merge-base --is-ancestor`).
- CI: main CI run 50606162301 on `cb156940c`, conclusion success, jobs `e2e journeys (shard 1/4)` through
  `(shard 4/4)` success.
- Source: `scripts/qa-file-bugs.mjs` (marker required to close), `scripts/live-qa-signed-in.mjs` (scheduled
  routes do not include `?page=2`), `docs/plans/FIX-red-main-install-bar-outcomes.md`,
  `docs/qa/fixed-bug-issues-verification-3.md`, `docs/plans/QA-verify-orphaned-fixed-bug-issues.md`.
- Decisions: D-633, D-831, D-607, D-409, D-591, D-434, D-085.

## Status

- QA-verify-unmarked-fixed-bug-issues: done — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/qa-verify-unmarked-fixed-bug-issues. Verified on live (web `cb156940c`, API `47fb0d200`): #2823 main CI `50618589234` on `db05237f3` success with all four `e2e journeys` shards (and CI `50606162301` on live web `cb156940c` success); #3449 fresh Playwright contexts at 1280 and 390 settle `/jobs?page=2` and `?page=3` at `/jobs?location=India&page=2|3` with the pager marking 2/3 current and `jobsLocationDefault.test.tsx` 5/5; #3404 all thirteen URLs (twelve reported pages plus 1password) answer 200 with their job list. All three issues closed with evidence comments; record in `docs/qa/fixed-bug-issues-verification-4.md`.

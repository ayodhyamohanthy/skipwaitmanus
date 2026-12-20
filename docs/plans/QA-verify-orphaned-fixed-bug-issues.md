# QA-verify-orphaned-fixed-bug-issues: verify and close the four open bug issues already fixed on live

| Field | Value |
|---|---|
| Task / tier | `QA-verify-orphaned-fixed-bug-issues` / Tier 2 |
| Lane / branch | `qa-verify-orphaned-fixed-bug-issues` / `agent/queue/qa-verify-orphaned-fixed-bug-issues` |
| Depends on | none |
| Tracked issues | #3576, #3585, #3586, #3587 |
| Checked | main `3611d1020`, D-831 |

## Why

The stand-in focus "open GitHub issues labelled bug or incident that no queue row covers yet" found four
open `bug` issues whose fix is already in the live canonical release but which nobody verified on live and
closed. Live 20 Dec 2026: API `4834fab273644d7b5297f2d8d325fe133c912b99` (`GET /api/health`) and web
`6c6d5c73966f6d2880d04136a61e23720aeae11c` (`<meta name="git-commit">`). Every fixing commit below is an
ancestor of both (git merge-base --is-ancestor, 20 Dec 2026). All four issues are state OPEN with 0 comments
(20 Dec 2026), and no queue row or open pull request covers them:

- #3585, #3586 and #3587 carry only the `bug` label (no `automated`, `ai-tester` or `ux-gap`), so the
  picker's bug-issue flow never queues them (`eligibleBugIssue` requires `bug` + `automated`/`ai-tester` or
  `ux-gap`, `scripts/nextTaskCore.mjs:160-167`).
- #3576 is `bug,automated`, but its merged fix makes the picker count `BUG-3576` done; the issue itself stays
  open.
- The in-review row `QA-verify-fixed-bug-issues` (D-633) names 14 other issues and its "Covered elsewhere"
  list names none of these four; `QA-verify-newer-fixed-bug-issues` (D-703, done) names 12 other issues; the
  open pull request #3489 (D-642, `QA-verify-fixed-ai-tester-bugs`) covers four other issues (board and open
  pull requests checked 20 Dec 2026).

`docs/qa/perf-jobs-cold.md` also records that the first live readback (web/API `e6587d164`, 19 Dec 2026) found
the company page still made two `/api/companies/stripe/jobs` requests and said "#3585 cannot close on this
pass"; the D-753 `preferLocation` fix (PR #3659, `62cb2d068`) and follow-up #3668 (`b44544221`) followed, both
now live, with "Live readback: pending the deploy of this commit" and no later live check recorded. #3585 needs
a fresh live check before it can be closed or reported reproducing.

### Evidence checked (main `3611d1020`, 20 Dec 2026)

| Issue | Open bug | Fix merged on main (ancestor of live) | Evidence |
|---|---|---|---|
| #3576 | Skippy cannot read large job pages such as Google Careers | PR #3577 `ab0476d60` (19 Dec 09:07Z), PR #3608 `2fe073f9d` (19 Dec 14:10Z, `SKIPPY-large-job-pages`) | `fetchJobText` bounded 2 MB / 10 s read, linear script stripping; public preview keeps its 512 KB default |
| #3587 | SKIPPY-3576: the job-page reader refused anything over 512 KB | PR #3608 `2fe073f9d` (same reader commit) | issue body names branch `skippy-large-job-pages`; reader bounded 2 MB / 10 s |
| #3585 | PERF-jobs-cold: the company page fetched its first jobs page twice | PR #3620 `2cdd8b182` (19 Dec 11:34Z), PR #3659 `62cb2d068` (15:21Z, D-753 `preferLocation`), PR #3668 `b44544221` (15:44Z) | `docs/qa/perf-jobs-cold.md`: readback on `e6587d164` still showed two requests; D-753 fix applied, live readback pending |
| #3586 | PERF-jobs-cold: the notification badge raced the job list on first paint | PR #3620 `2cdd8b182` (19 Dec 11:34Z) | `useAfterFirstPaint` gates the bell read; signed-out live shows no bell read; signed-in Live QA covers the after-first-paint read |

### Duplicate check

Board and open pull requests checked 20 Dec 2026: no open row or PR names #3576, #3585, #3586 or #3587 for
verification or closure; `QA-verify-fixed-bug-issues` (in-review), `QA-verify-newer-fixed-bug-issues` (done)
and the open PR #3489 (D-642) each list other issue numbers only.

## What to do (`owns`)

- **For each of the 4 issues**: run the exact check on the live canonical release (skipwait.me and its live
  API) and the shipped tests on the live release SHA (the method in `docs/qa/fixed-bug-issues-verification-2.md`):
  - #3585: signed-out `/explore/stripe` at 390 and 1280, resource timings for `/api/companies/stripe/jobs`:
    record one request or the exact second request and timing if it still reproduces.
  - #3586: the signed-in notification bell read after first paint (signed-in Live QA or the shipped
    after-first-paint timing tests on the live release SHA), and the signed-out no-bell-read check.
  - #3576 and #3587: the shipped bounded-read tests (`server/skippieSeekerDeps.test.ts`) on the live release
    SHA and, where a signed-in Skippy check is possible, a large job page such as Google Careers.
  - Record the URL/command, measured result, deployed release SHA, date and fixing PR/commit in
    `docs/qa/fixed-bug-issues-verification-3.md` (one row per issue).
- Close each verified-fixed issue with one evidence comment naming the live release SHA and the check.
- Leave any issue that still reproduces open with the exact failing check and report `blocked` so a fix row
  can be registered; do not close an issue on code reading alone.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change. Docs-only; focused script tests and required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the issue list can trust that every open `bug` issue is either a live defect or
  awaiting evidence; no fixed-but-unclosed noise.
- Truth: a close comment carries the live SHA, the measured check and the fix commit; a fix that is not live
  is never called fixed live.
- Privacy: no personal data, account id, token or employer secret in the verification record or comments.
- Failure stays honest: an unverifiable check keeps the issue open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-bug-issues-verification-3.md` has one row per issue with the live check, result, release SHA,
  date and fixing PR; each verified issue is closed with its evidence comment; any still-reproducing issue is
  left open with its failing check and a reported block. Required CI green on the exact head; docs-only.

## Sources

- Main `3611d1020`, 20 Dec 2026: `scripts/nextTaskCore.mjs:160-167`; `docs/qa/perf-jobs-cold.md`;
  `docs/qa/fixed-bug-issues-verification-2.md`; `docs/plans/QA-verify-newer-fixed-bug-issues.md`;
  `docs/plans/PERF-jobs-cold.md`; `docs/plans/GROWTH-playbook.md:398`.
- Live 20 Dec 2026: `GET https://skipwait.me/api/health` → `commitSha 4834fab273644d7b5297f2d8d325fe133c912b99`;
  `<meta name="git-commit">` on `/` → `6c6d5c73966f6d2880d04136a61e23720aeae11c`; `gh issue view 3576|3585|3586|3587`
  → all OPEN, 0 comments; `gh pr view 3577|3608|3620|3659|3668` → all MERGED, fixing commits are ancestors of
  both live SHAs.
- Decisions: D-633, D-642, D-703, D-751, D-753, D-409, D-591, D-434, D-085.

## Status

- QA-verify-orphaned-fixed-bug-issues: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · b466 — 2026-12-20 — branch agent/queue/qa-verify-orphaned-fixed-bug-issues. Verified all four issues on live skipwait.me (API `4834fab27`, web `6c6d5c739`): #3576/#3587 read a 1,438,043-byte Google Careers page into 36,779 chars (preview default still 512 KB); #3585 one `/api/companies/stripe/jobs?preferLocation=India` request at 390 and 1280; #3586 zero signed-out `/api/notifications` requests and 131 shipped tests pass on live-release files; closed all four with evidence comments; recorded in `docs/qa/fixed-bug-issues-verification-3.md`; docs-only.

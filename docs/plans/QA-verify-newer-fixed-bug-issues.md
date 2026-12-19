# QA-verify-newer-fixed-bug-issues: verify and close the newer open bug issues already fixed on live

| Field | Value |
|---|---|
| Task / tier | `QA-verify-newer-fixed-bug-issues` / Tier 2 |
| Lane / branch | `qa-verify-newer-fixed-bug-issues` / `agent/queue/qa-verify-newer-fixed-bug-issues` |
| Depends on | none |
| Tracked issues | #3402, #3397, #3164, #3152, #3150, #3148, #3041, #3039, #2843, #2804, #2240, #3049 |
| Checked | main `b4cb3ad3c`, D-703 |

## Why

The stand-in focus "open GitHub issues labelled bug or incident that no queue row covers yet" found twelve
more open `bug` issues whose fix is already merged on `main`, but which nobody verified on the live canonical
release and closed. The in-review row `QA-verify-fixed-bug-issues` (D-633) verifies and closes a different list
of fourteen issues and its "Covered elsewhere" list names none of these twelve, so they stay open and make the
bug-issue audit (D-591) unable to tell a fixed-but-unclosed issue from a live regression.

Evidence checked on main `b4cb3ad3c`, 19 Dec 2026 (all twelve issues are open):

| Issue | Open bug | Fix merged on main | Evidence |
|---|---|---|---|
| #3402 | Explore search box squeezes the search words to 18px on desktop | PR #3403, `c881959dc` (2026-12-18 21:11Z) | `client/src/pages/Explore.tsx` dual bar now `@container` with `@3xl:flex-row` so it stacks until there is room |
| #3397 | Jobs search ranks Sales Development Representative first for `dev` | PR #3414, `c19013f26` (2026-12-18 23:17Z) | `server/search.ts` / `shared/jobTitleTerms.ts` short role words read as whole words |
| #3164 | Picker hands out LAND for a PR that changes no files | PR #3212, `7535842b5` | picker empty-landing guard |
| #3152 | Flaky unit test: push quiet-hours fields overwrite an early edit | PR #3153, `53298aa8e` | `client/src/components/push/webPushControls.test.tsx` and component race |
| #3150 | Auto-land never merges a green PR whose first mergeability read is unknown | PR #3165, `028794960` | `scripts/autoLand.mjs` REST path |
| #3148 | Flaky e2e: device-auto-prompt races One Tap, cookie notice and passkey visit | PR #3149 (merged 2026-12-18 01:18Z) | `e2e/device-auto-prompt.e2e.ts` awaiting assertion and ceremony stub |
| #3041 | Flaky: reasons-coach drawer test counts every fetch call | PR #3043, `2b61b9657` | test scope |
| #3039 | Sentry privacy test fails when a random port/id contains a payment value | PR #3040, `ff9953a5a` | sentry privacy test |
| #2843 | Main red: outcome counts test fails after the SEO company door release | fixed on main (`f358533c8`, PR #2989 recorded its green main CI) | `client/src/pages/explore/companyOutcomes.test.tsx` |
| #2804 | Main CI runs cancel each other, so no release deploys | PR #2805, `c27e00778` | CI concurrency on main |
| #2240 | Scope and queue checks exceed the default git stdout buffer | PR #2365, `b9a58c939` | bounded 64 MiB Git stdout reader |
| #3049 | Flaky: install bar 'Escape closes the bar like Close' asserts before the close finishes | PR #3050 (FIX-red-main-install-bar-escape, D-567) | install bar test |

## What to do (`owns`)

- **For each of the 12 issues**: run the exact check on the live canonical release (skipwait.me and its live
  API), record the URL/command, measured result, deployed release SHA and date, and the fixing commit/PR in
  `docs/qa/fixed-bug-issues-verification-2.md`.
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

- `docs/qa/fixed-bug-issues-verification-2.md` has one row per issue with the live check, result, release SHA,
  date and fixing PR; each verified issue is closed with its evidence comment; any still-reproducing issue is
  left open with its failing check and a reported block. Required CI green on the exact head; docs-only.

## Status

- QA-verify-newer-fixed-bug-issues: done — 03e0cfd8c — Claude Code · ec9f — 2026-12-19 — branch agent/queue/qa-verify-newer-fixed-bug-issues. Verified all 12 issues on live skipwait.me and its API (live API and live web `ad00f0649`), closed each with an evidence comment, recorded every check in `docs/qa/fixed-bug-issues-verification-2.md`; none still reproduces, docs-only.


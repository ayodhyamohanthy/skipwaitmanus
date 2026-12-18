# PICKER-landed-scan-depth

**Row:** D-212 · **Tier:** 2 · **Lane:** picker-landed-scan-depth · **Synced to:** D-424

## Why

Most finished rows in `docs/plans/assignments.json` keep `status: "todo"`. The picker counts one as done when it
finds the row's merged pull request (`collectLandedEvidence` in `scripts/nextTaskCore.mjs`). It reads closed pull
requests newest first, `maxPages = 12` pages of 100, and caches what it finds per clone
(`<git common dir>/skipwait-next-task/merged-pulls.json`). The cache is marked complete only after a full read, and
later runs then stop as soon as a page reaches back to that time.

The repository passed 1,200 closed pull requests (about 1,650 on Nov 30 2026), so a full read can no longer finish
inside 12 pages. Every clone made since then stays incomplete for good: this session's cache shows
`completeAt: null` with 925 cached heads and 22 todo rows uncached. A row whose landing PR is older than the newest
1,200 is "landed state UNKNOWN", which the picker treats as not landed, so it is handed out again as new work.
Seen Nov 30: `D-174-seeker-journey-build.jobs-list` (landed in PR #1447 on Nov 21) was taken over by
GPT-6.1 Sol · 1cac and shown RED on the board.

## Change

- `@scripts/nextTaskCore.mjs`: `collectLandedEvidence` defaults to `maxPages = 60` (6,000 closed pull requests).
  The first run in a clone reads every page once (about 17 calls today) and writes a complete cache, and later runs
  read one page as before. The loop still stops at a short page, a failed read, or once every candidate is found.
- `@scripts/nextTaskLandedMarkerContinuity.test.ts`: with the default cap, 17 full pages followed by a short page
  complete the read, record `completeAt`, and find a candidate merged on page 16.

## Acceptance

- Red first: the new test fails with the old default (the read stops at page 12, incomplete, the candidate unknown)
  and passes with the change. The existing explicit-`maxPages` tests are unchanged.
- Required CI green.

## Status

- Nov 30 2026: registered by Claude Code · 77ec under the hourly supervision authorized in D-415 (1).
- Nov 30 2026: built by Claude Code · 77ec. Red first (default-cap test unknown on 12), green on 60; picker suites
  219/219. Live in this clone: the first run read to the end, the cache completed (completeAt set, 925 -> 1,262 heads)
  and the "landed state UNKNOWN" warning is gone. Row registered by PR #1819; this pull request lands the fix.

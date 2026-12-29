# PICKER-report-merge-into-main: a landed report that says "merged into main as <sha>" names its merge

**Registration · 24 Dec 2026 · `todo` · Tier 2.** [D-1212](../decisions/D-1212.md) (2), (3)(b) · `agent/queue/picker-report-merge-into-main` · no dependencies.

**Who it is for:** the sessions the picker hands work to. A false "mark it done" re-sync costs a session a full fetch, a packet read and a report. It also invites the wrong close: the very thing D-1129 forbids.

## Reproduce

On main, 24 Dec 2026:

```
node -e 'import("./scripts/nextTaskCore.mjs").then(m => console.log(m.reportMergeSha("PR #5324 merged into main as c6b04863d")))'
null
```

`c6b04863d` changed only `docs/plans/EXPLORE-real-device-paint.md`. Because the merge is not named, `mergeDocsOnly` stays unset and `isDocsOnlyLanding` fails open (D-1125). The docs-only verification then counts as the row's build landing, and D-942 hands out "mark it done" (EXPLORE-real-device-paint, blocked by `deepseek-v4.1-flash · 0d9f`).

## What

In `reportMergeSha` (`scripts/nextTaskCore.mjs`), also read these forms:
- "merged into main as <sha>"
- "merged into main (<sha>"
- "merged to main as <sha>"

Keep the existing rules:
- Every form the function reads today returns the same value.
- A note that names no merge still returns `null` (fail-open, as D-1125 decided).
- No other picker change, and no change to the report stream.

## Owns

`scripts/nextTaskCore.mjs`, `scripts/nextTask.test.ts`, `docs/plans/PICKER-report-merge-into-main.md`, `docs/plans/tasks/1443-PICKER-report-merge-into-main.json`, `docs/plans/assignments.json`

## Acceptance

- A red-first test in `scripts/nextTask.test.ts` with these fixtures:
  - the exact 9427 note: "PR #5324 merged into main as c6b04863d" gives `c6b04863d`;
  - "merged into main (`abc1234`" gives `abc1234`;
  - "merged to main as abc1234" gives `abc1234`.
- The existing D-1125 fixtures keep their results, and so do notes that name no merge (`null`).
- `pnpm check`, the focused picker tests, and required CI green on the pull request head.

**Rollback:** revert the commit.

## Status

- PICKER-report-merge-into-main: in review — Claude Code · db76 — 2026-12-24 — branch agent/queue/picker-report-merge-into-main, PR [#5400](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5400). Red first (`expected null to be 'c6b04863d'`), then `scripts/nextTask.test.ts` 216 passed and `pnpm check` clean. Registered by the EXPLORE-real-device-paint unblock (D-1212).

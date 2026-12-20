# BOARD-landed-report-status

Status: todo — registered by CEO review (D-942), 2026-12-21. The builder sets this line to in progress and sets this task's own row to done in its landing pull request; D-934's and D-938's landed resync rows are the reason that own-row check is explicit.

## Why

At main `46bd87961` and reports log `b458f5221` (21 Dec 2026), 163 tasks whose latest `agent/reports/log` entry is `landed` still have a `docs/plans/assignments.json` row whose `status` is not `done`. The newest-first parser over `git log --format=%s origin/agent/reports/log` and the rows at `git show origin/main:docs/plans/assignments.json` reproduce the list. Examples:

| task | latest report | row |
| --- | --- | --- |
| `BOARD-landed-rows-resync` (D-934) | `landed` `9770c1218` | `todo` |
| `FREE-credits-card-release-resync` (D-938) | `landed` `b6007b4bc` | `todo` |
| `REFER-wall-link-gate` (D-935) | `landed` `86ea69c03` | `todo` |
| `REFER-find-candidates-gate` (D-933) | `landed` | `todo` |
| older landed rows | `landed` | not `done` |

D-934's board re-sync fixed four rows whose `syncedTo` trailed a naming decision; its own row remains `todo`, and D-938's resync row remains `todo` too. The visible `--status` board already shows these rows as done through GitHub landed evidence (`v.done` wins over a stale row in `scripts/nextTaskCore.mjs`), so a reader of that page is not currently misled. The durable register and the report stream are what disagree.

The converse is also true: `ANALYTICS-funnel-visit` (D-937) merged in PR #4112 (`fb4b8d083`) and its row is `done`, but its latest report is still `review` (`e2d1a1e8c`); the implementer never emitted `landed`. The latest report is therefore not a complete authority either. The picker at 02:04 IST on main `46bd87961` returns `P0 7 · P1 16 · P2 1 · P3 1 open` and `NEXT: CEO REVIEW (D-085)`; the P1s `REFER-company-verify-link` (D-940) and `PERF-phone-budget-2500` (D-941) are in progress by other sessions. No eligible build is idle. This task is durable truth, not new product work.

## Ruling

Register Tier 2 row `BOARD-landed-report-status` (row `ROADMAP`, lane `board-landed-report-status`, branch `agent/queue/board-landed-report-status`, packet `docs/plans/BOARD-landed-report-status.md`, `syncedTo: D-942`, `dependsOn: []`). Make the latest report and the row status agree in both directions, so a latest-landed task is never counted open or handed as an open build when GitHub landed evidence is unavailable, and a row marked done has a landed record. Keep the visible board's landed-evidence display; report the mismatch instead of silently trusting either side.

No live product code, switch, environment key, schema, migration, price, money, login, identity, privacy, legal or ranking-order change. The live release hold D-520(5) remains; this is an internal registry and picker repair.

## What to build

1. Reconcile the 163 rows: for every task whose latest `agent/reports/log` report is `landed` and whose assignment row is not `done`, set the row's `status` to `done`, preserving `syncedTo`, `owns`, `note` and every other field. Include `BOARD-landed-rows-resync`, `FREE-credits-card-release-resync`, `REFER-wall-link-gate`, `REFER-find-candidates-gate` and the older rows. Do not change rows whose latest report is `review`, `red`, `blocked`, `green` or missing; do not change `owner` rows or invent work. Record the reconciled count in the PR.
2. Repair the converse: `ANALYTICS-funnel-visit`'s row is done after PR #4112 but its latest report is `review`. Its lander or builder emits `--report landed` with the PR and main reference. Add a check that reports any row done whose latest report is not `landed`, so the same silence is visible next time.
3. Add the guard, red-first, in `scripts/nextTaskCore.mjs` and/or `scripts/next-task.mjs`, with tests in `scripts/nextTask.test.ts`. `outOfSyncOf` only covers rows trailing a naming decision; add the report-vs-row case: a latest-`landed` task with a non-done row must be shown as stale and withheld from the open-build hand-off (or re-synced), never handed as a build; a row done with a latest report other than `landed` must be flagged; a row done with a latest `landed` report is clean; a row todo with a latest `green`/`review` report remains open as usual. Use the real report-subject parser and the register, not a hand-written table. Keep the existing landed-evidence display and its `v.done` precedence.
4. Set this task's own row to `done` in the landing PR and emit `--report landed`; demonstrate the guard on its own row. D-934's and D-938's landed resync rows are the existing failures.
5. Update `docs/plans/assignments.json` (canonical with `node scripts/queueJsonCanonical.mjs --write`), this packet's Status line, and the task file. Run `queueJsonCanonical --check`, `taskRows --check`, `validateAssignments` (must print `[]`) and the relevant `scripts/nextTask*.test.ts` and `scripts/registerShape.test.ts`.

## Acceptance

- The 163 rows are `done`; no row whose latest report is not `landed` and whose row is not already done is changed.
- `ANALYTICS-funnel-visit` has a `landed` report and its row remains `done`; a row done without a landed report is reported by the new guard.
- A latest-`landed`/todo fixture is withheld from the open-build hand-off and is shown as stale or re-synced; a latest-`landed`/done fixture is clean; a latest-`review`/todo fixture stays open; a latest-`review`/done fixture is flagged. The tests fail before the change.
- This task's row is `done` in its landing PR and the PR carries `--report landed`.
- No product, live, switch, schema, migration, price, money, login, identity, privacy, legal or ranking-order change; the D-520(5) hold is untouched.

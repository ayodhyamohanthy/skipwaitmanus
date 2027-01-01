# QA-tablet-fix: verify the merged tablet /jobs filter-sheet harness fix (PR #7818) on a full-tier real-device run and close #7816

**Done · 1 Jan 2027 · `done` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · row `docs/plans/rows/9000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-QA-tablet-fix.json` · branch `agent/queue/qa-tablet-fix`.

| Field | Value |
|---|---|
| Task / tier | `QA-tablet-fix` / Tier 2 |
| Lane / branch | `qa-tablet-fix` / `agent/queue/qa-tablet-fix` |
| Depends on | none |
| Tracked issue | #7816 (open, `bug`, `automated`, 1 Jan 2027 01:32:19Z) |
| Out of scope | #7876, #7875, #7847, #7856, #5774, #2935, #2914; the harness fix itself (merged PR #7818); any code change |
| Checked | main `26456724258e4a00941940c61c36be4d5fd3c5f2`, live API/web `19993d34754dc658657056be1ee25c9fb1bcb5c3`, D-9000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000 |

## Why

`gh issue list --state open --label bug` returns 7 issues (#7876, #7875, #7847, #7816, #5774, #2935, #2914) and `--label incident` returns 1 (#7856); six are carried by active claim branches, open pull requests, done rows or the owner. One open issue is not: **#7816** (`bug`, `automated`) — the nightly full-tier real-device run (`live-qa-devices-live.yml`) has failed its tablet leg at `jobs-filters-sheet` on every run checked (31 Dec run 52872267268; 1 Jan run 53065543580, build `skipwait-devices-53065543580`, iPad 9th session `1b2d8a293bf3f35b1561211c7e57e2d0c01f490d`). Its fix is **merged** — PR #7818, merge `3dbf10407cbef44e18af9ee9216bda1ddb46f4eb` (1 Jan 2027 02:45:37Z; `e2e/devices/journeys.ts`, `scripts/deviceJobsFiltersLayout.test.ts`, `docs/plans/QA-automated-testers.md`) — but no row, packet, decision or open pull request tracks the verification of the fix on a full-tier real-device run or the closure of the issue, and the issue has no `live-qa-key` marker so `scripts/qa-file-bugs.mjs` (D-409) will never auto-close it.

The harness, not the product, was wrong: `/jobs` renders its filters inline at 641 CSS px and up, so every iPad gets the inline group with no Filters button and no sheet trigger; the step's `/filter/i` fallback matched **Reset filters** and waited 30 s for a sheet that cannot exist. PR #7818 narrows the trigger name to `/^filters\b/i` (`e2e/devices/journeys.ts:541`) and reads the layout before opening a sheet (`jobsFiltersLayout`, `:545`): at 641 px and up the inline group is recorded (`jobs-filters.layout=inline`, viewport width, controls, touch targets, screenshot, `:873-892`) and the step passes without the phone sheet's focus-trap, scroll-lock and focus-return checks, which stay on the unverified list for that device; a phone width with no trigger still fails.

- **Tests on the merged fix:** red-first `scripts/deviceJobsFiltersLayout.test.ts` failed 6/6 before the fix; with `scripts/deviceJobsFiltersScroll.test.ts` and `scripts/deviceSearchLocator.test.ts` 18/18 passed after it.
- **No full-tier run since the merge:** every device run after 02:45Z answers `TIER: quick` (53088984068, 53095685785, 53098793720, 53114238767, 53116120502), so no tablet leg ran; the last full-tier scheduled run 53065543580 (00:56Z, head `d2b199f8c1`) predates the merge. The full-tier nightly is the `47 19 * * *` UTC cron (`.github/workflows/live-qa-devices-live.yml:48`; next 19:47 UTC on 1 Jan), and `workflow_dispatch` accepts `tier=full` (`:49-56`).
- **Board, rows and pull requests checked 1 Jan 2027 (origin/main `2645672425`):** `grep -rlE '7816|7818' docs/plans/rows/` returns no file; `gh pr list --state all --search 7816` returns only merged PR #7818 (`Refs #7816`); no open packet, decision or open PR names the verification or closure of #7816.

## What to do (`owns`)

`docs/qa/tablet-jobs-filters-verification.md`, `docs/plans/QA-tablet-fix.md` and `docs/plans/rows/9000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-QA-tablet-fix.json`.

1. **Confirm the fix on main.** `git merge-base --is-ancestor 3dbf10407cbef44e18af9ee9216bda1ddb46f4eb origin/main`; read `e2e/devices/journeys.ts` (`JOBS_FILTERS_TRIGGER_NAME = /^filters\b/i` at `:541`, `jobsFiltersLayout` at `:545`, inline branch at `:873-892`) and run `./node_modules/.bin/vitest run scripts/deviceJobsFiltersLayout.test.ts scripts/deviceJobsFiltersScroll.test.ts scripts/deviceSearchLocator.test.ts --maxWorkers=2` on main; record file and test counts.
2. **Read the next full-tier real-device run whose head contains the fix** — the scheduled `47 19 * * *` UTC nightly, or dispatch `live-qa-devices-live.yml` with `tier=full` by hand. Record the run id, head sha, build name (`skipwait-devices-<run id>`), the BrowserStack tablet session id from the job summary, the tablet's `jobs-filters.layout=inline` measurement (viewport width, controls/touch targets) and the phones' unchanged sheet readings (small and large iPhone, small and large Android). If the dispatch is chosen, record the provider allowance reading first and say the number if it is low (AGENTS.md BrowserStack rule: full tier is five sessions, about 50 minutes).
3. **Record and close.** Write `docs/qa/tablet-jobs-filters-verification.md` with the run id, head, build name, BrowserStack session id, measurements and checks. When the tablet's `jobs-filters-sheet` step passes with `jobs-filters.layout=inline` on that session, close #7816 with one comment naming PR #7818 `3dbf10407c`, the run id, build name, tablet session id and measurements. If the leg fails, or no full-tier run with the fix is available, leave #7816 open with the exact failing check or missing run and report blocked so a fix row can be registered; never close on code reading alone.
4. **Do not touch** the other open issues (#7876, #7875, #7847, #7856, #5774, #2935, #2914), the harness or any code.
5. Update this packet's Status and the row state only; no code, runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- A maintainer reading the device tracker sees #7816 closed with a named BrowserStack tablet session and `jobs-filters.layout=inline`, or left open naming the exact failing check.
- Truth (D-153): a pass is only called a pass from the run id, build name, session id and measured layout line on a head containing PR #7818; code reading is never a pass.
- Privacy: no personal data, account id, token or employer secret in the verification record or issue comment.
- Failure stays honest: an unavailable or failing full-tier run keeps #7816 open and reports the exact gap.

## Acceptance

- `docs/qa/tablet-jobs-filters-verification.md` records the main sha and test counts for PR #7818, the full-tier run id/head/build name/tablet session id and the tablet `jobs-filters.layout=inline` measurement plus the unchanged phone sheet readings; #7816 is closed with one evidence comment, or left open with the failing check recorded.
- `required CI` green on the exact head; docs-only change (verification doc, packet Status, row), no code or runtime change.

## Sources

- Issue #7816 (open, `bug`, `automated`, 1 Jan 2027 01:32:19Z); fix PR #7818 merge `3dbf10407cbef44e18af9ee9216bda1ddb46f4eb` (02:45:37Z); `e2e/devices/journeys.ts`, `scripts/deviceJobsFiltersLayout.test.ts`, `docs/plans/QA-automated-testers.md` (BUG7816 line).
- Nightly runs: 52872267268 (31 Dec), 53065543580 (1 Jan schedule, head `d2b199f8c1`, failure), post-merge quick runs 53088984068, 53095685785, 53098793720, 53114238767, 53116120502.
- `.github/workflows/live-qa-devices-live.yml:40-56` (`47 19 * * *` nightly full tier; `workflow_dispatch` tier input), `:180-181` tier resolution.
- Main `26456724258e4a00941940c61c36be4d5fd3c5f2`; live API/web `19993d34754dc658657056be1ee25c9fb1bcb5c3` (1 Jan 2027 09:18Z).
- Decisions: D-9000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000, D-409, D-150000000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-tablet-fix: done — Claude Code · db76 (took over from DeepSeek · de6b after 3 h quiet) — 2027-01-01 — full-tier device run 53125523024 (head `b74ddd2765`, contains PR #7818 `3dbf10407c`; build `skipwait-devices-53125523024`): iPad 9th session `e0eff6f463908ada3a5882c61ed9a54513d9c4db` passed `jobs-filters-sheet` with `jobs-filters.layout=inline`, width 810, 11 controls, 0 under 44 px, 0 page errors; every phone's sheet reading unchanged. Record: `docs/qa/tablet-jobs-filters-verification.md`; #7816 closed with that evidence.

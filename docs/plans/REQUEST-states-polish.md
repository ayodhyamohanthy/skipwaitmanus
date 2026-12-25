# REQUEST-states-polish

**Status:** in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — branch agent/queue/request-states-polish · **Lane:** request-states-polish · **Branch:** agent/queue/request-states-polish

## Status

- REQUEST-states-polish: built — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — branch `agent/queue/request-states-polish` — `client/src/components/requests/RequestStates.tsx`: `RequestsLoading` now renders the slow reassurance above the skeleton rows (so at 320px it is visible above the sticky bottom bar at scrollY 0 instead of below the fold), and `RequestsAlert` passes the detail to `GoalErrorState` only when it differs from the title (a 503 whose message repeats the title now shows the title once). Red-first tests in `client/src/components/requests/requestStates.goal.test.tsx` (slow paragraph before the skeleton rows; title once when detail repeats it) and `client/src/pages/goal/seeker-small/landedGoal.test.tsx` (503/duplicate title once): 3 failed before, 16/16 pass after; 5 files / 74 tests pass; `pnpm check` and `pnpm build` pass. Local built-server 320px Playwright check was not run because the local MySQL scratch instance was cleared by the server restart; the DOM-order test pins the layout and the live 320px check follows deploy.

## Problem

Two findings from the `D-048-K-kit-request-states` verification (GPT-6.3 Astra (Xingchi 1) · 70cf,
23 Dec 2026):

- At 320px the slow reassurance ("This is taking longer than expected…") sits under the sticky
  bottom bar at scrollY 0.
- A 503 response duplicates the error title.

## Acceptance

- At 320px the slow reassurance is visible above the bottom bar at scrollY 0 (or the layout keeps it
  clear of the bar).
- A 503 response shows the error title once.
- Red-first tests pin both; no copy, route, price, money or sign-in behaviour changes.

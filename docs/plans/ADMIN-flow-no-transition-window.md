# ADMIN-flow-no-transition-window: the D-018 baseline's "Asks with no state-machine record" counts all time and includes the sandbox (D-018)

| Field | Value |
|---|---|
| Task / tier | `ADMIN-flow-no-transition-window` / Tier 2 |
| Lane / branch | `admin-flow-no-transition-window` / `agent/queue/admin-flow-no-transition-window` |
| Depends on | none |
| Tracked issue | #3466 |
| Checked | main `ac99955ca`, D-727 |

## Why

The D-018 admin flow-health baseline is a 28-day, sandbox-excluded view of the marketplace (D-393 (a)). One
data-quality number breaks both rules: "Asks with no state-machine record" (`asks_without_transition`) calls
`source.countRequestsWithoutTransitions()` with no time bound, and its SQL filters only
`isNull(referralTransitionEvents.id)`, so it counts every request row ever written — including the sandbox demo
seeker — while every other figure comes from the baseline window and `loadRequests` excludes the sandbox. The
founder reads the flagged number to decide whether real recent asks are missing their state-machine record; it
cannot answer that as written (issue #3466).

## Evidence (main `ac99955ca`, 19 Dec 2026)

- `server/flowBaseline.ts:52-58`: `weeks = baselineWeekStarts(nowMs, options.windowDays ?? BASELINE_WINDOW_DAYS)`,
  `windowStartMs = nowMs - weeks.length * WEEK_MS`, then `Promise.all([... source.loadTransitionsSince(windowStartMs),
  ..., source.countRequestsWithoutTransitions()])` — `loadTransitionsSince` is windowed, the count is not.
- `server/flowBaselineSource.ts:28,61-66`: `countRequestsWithoutTransitions(): Promise<number>` takes no argument;
  the drizzle query is `select({ id: referralRequests.id }).from(referralRequests).leftJoin(referralTransitionEvents,
  ...).where(isNull(referralTransitionEvents.id))`.
- `server/flowBaselineSource.ts:35-40`: `loadRequests` reads the sandbox seeker (`SANDBOX_SEEKER_EMAIL`) and
  filters `ne(referralRequests.jobSeekerId, sandboxSeekerId)`; the count has no such filter.
- `server/flowBaseline.ts:196`: hint is `"A request row with no transition event at all; the next read of that ask
  should be audited."` — no window or sandbox wording.
- In-memory drizzle fixture run on main (`createInMemoryDrizzle`): four requests — id 101 old (60 days, no
  transition), id 102 sandbox (2 days, no transition), id 103 recent with a claim transition, id 104 recent with no
  transition — give `countRequestsWithoutTransitions = 3` (101, 102, 104), while `loadRequests` returns
  `[101, 103, 104]` (102 sandbox excluded). The windowed, sandbox-excluded answer is 1 (id 104).

### The existing branch's fix does not work as written

The pushed branch `baseline-no-transition-window` (`6acd22d95`, authored 19 Dec, no PR) widens the interface to
`sinceMs` but builds `base.where(and(isNull(...), gte(referralRequests.createdAt, ...)))` and then returns
`base.where(ne(referralRequests.jobSeekerId, sandboxSeekerId))`. Drizzle's select builder sets
`this.config.where = where` on every call (`node_modules/drizzle-orm/mysql-core/query-builders/select.js:610-618`),
so the second `.where()` drops the first condition: running that pattern through the same in-memory fixture returns
`[101, 103, 104]` (every non-sandbox request, transitioned or old) instead of `[104]`. The builder must combine all
three predicates in one `and(...)`.

## Change

- `server/flowBaselineSource.ts`: `FlowBaselineSource.countRequestsWithoutTransitions(sinceMs: number): Promise<number>`;
  in `drizzleFlowBaselineSource` read the sandbox seeker id once, then build a single predicate
  `and(isNull(referralTransitionEvents.id), gte(referralRequests.createdAt, new Date(sinceMs)), ...(sandboxSeekerId === null ? [] : [ne(referralRequests.jobSeekerId, sandboxSeekerId)]))`
  and pass it to one `.where(...)` (no second `.where()`).
- `server/flowBaseline.ts`: pass `windowStartMs` to `source.countRequestsWithoutTransitions(windowStartMs)`; update
  the `asks_without_transition` hint to say the row is "in this window" and "sandbox excluded" (match the branch's
  wording or equivalent). Every other metric, bucket, demand and coverage calculation is unchanged.
- **Tests, red-first:**
  - `server/flowBaseline.test.ts`: the fixture source records the argument and asserts
    `buildFlowBaseline(fixture, { nowMs })` passes `NOW - baseline.windowDays * DAY`; the data-quality row hint
    contains "in this window" and "sandbox excluded".
  - New `server/flowBaselineNoTransition.test.ts` using `createInMemoryDrizzle` (`server/inMemoryDrizzle.testkit.ts`):
    seed users (real + `SANDBOX_SEEKER_EMAIL`), one job, four referral requests (old, sandbox, recent with a
    transition, recent without) and one transition; call `drizzleFlowBaselineSource(store.db as never)
    .countRequestsWithoutTransitions(nowMs - 28 * DAY)` and assert it returns 1 (the recent unrecorded ask). This
    test fails on the double-`where` form of `6acd22d95` (it would return 3).
  - Existing `server/flowBaseline.test.ts` and `server/flowHealth.test.ts` stay green. Check any fixture
    implementing `FlowBaselineSource` in those files still type-checks with the new argument (a zero-argument
    `async () => 0` remains assignable; update only if TypeScript asks).

## Acceptance

- `pnpm check`, `LANG=en_US.UTF-8 pnpm vitest run server/flowBaseline.test.ts server/flowBaselineNoTransition.test.ts server/flowHealth.test.ts`,
  `node scripts/design-token-audit.mjs` (no UI change expected), `pnpm build`, and required CI on the exact head pass.
- A fixture or test shows a sandbox request and an out-of-window request are absent from the count, and a
  transitioned recent request is absent; only an in-window, non-sandbox, transition-less request is counted.
- Live check on `/admin/flow-health` after release confirms the data-quality row reads as a windowed, sandbox-excluded
  count (readback recorded in the packet Status).

## Rollback

Revert the single commit: the count returns to the earlier all-time query; no schema, migration, env or API shape
changes, and no data is written.

## Sources

- Issue #3466; main `ac99955ca`; `server/flowBaseline.ts:52-58,196`; `server/flowBaselineSource.ts:28,35-40,61-66`;
  `shared/flowBaseline.ts:16,98`; `server/flowBaseline.test.ts:8-20`; `server/inMemoryDrizzle.testkit.ts`;
  branch `baseline-no-transition-window` (`6acd22d95`).
- D-727, D-018, D-393, D-309, D-085.

## Status

- ADMIN-flow-no-transition-window: done — 1840c24e2 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 43f2 — 2026-12-19 — branch agent/queue/admin-flow-no-transition-window. `countRequestsWithoutTransitions(sinceMs)` now reads the sandbox seeker once and passes one `and(isNull(event.id), gte(request.createdAt, sinceMs), ne(request.jobSeekerId, sandboxSeekerId))` predicate to a single `.where(...)` (no second `.where`); `buildFlowBaseline` passes `windowStartMs` and the data-quality hint says "in this window" and "sandbox excluded". Red-first: `flowBaseline.test.ts` failed with `sinceMs` undefined and new `flowBaselineNoTransition.test.ts` returned 3 instead of 1; after the fix `flowBaseline.test.ts` + `flowBaselineNoTransition.test.ts` + `flowBaselineSource.test.ts` + `flowHealth.test.ts` pass 36/36; `pnpm check` 0; token audit OK; migration lint OK; deploy triggers OK; `pnpm build` 0; scope-check 6 owned paths; full local vitest 24,978 passed with only the 3 known macOS script flakes and one unrelated parallel-load failure that passes in isolation 49/49. Live `/admin/flow-health` readback follows deploy (unverified until then).

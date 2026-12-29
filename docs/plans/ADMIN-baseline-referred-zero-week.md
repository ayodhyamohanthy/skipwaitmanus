# ADMIN-baseline-referred-zero-week: the D-018 weekly "Referred ≤7d" column shows "—" for a measured zero on the live path

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9930.md) · `agent/queue/admin-baseline-referred-zero-week` · no dependencies. Implementation needs a separate assignment.

**Human:** An administrator reads the D-018 baseline weekly table on `/admin/flow-health`. A week with real asks and no timely referral shows `—` (not reported) in "Referred ≤7d" instead of `0`, while every other count column for the same week reads `0`.

## Evidence (28 Dec 2026, origin/main `eb4a770c7`; code read + runtime probe)

- **The reading.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:52-53` renders the weekly "Referred ≤7d" cell as `week.referredWithin7Days === undefined ? "—" : number(week.referredWithin7Days)` (the D-4100 fix, commit `3fe6a4d26`).
- **The builder leaves the field absent on a zero week.** `server/flowBaseline.ts:107` creates each weekly bucket as `{ weekStart, asks: 0, accepted: 0, passed: 0, expired: 0, declined: 0, withdrawn: 0, waiting: 0, uncovered: 0 }` with no `referredWithin7Days`, and `:186-187` assigns it only inside the timely-referral branch (`bucket.referredWithin7Days = (bucket.referredWithin7Days ?? 0) + 1`). A week with real asks and no ask first referred within 7 days therefore emits no field.
- **The runtime probe** (28 Dec 2026, main `eb4a770c7`, a `tsx` script calling `buildFlowBaseline` with a fake `FlowBaselineSource`): one real ask created `2026-10-12T09:00Z`, no transitions, `nowMs = 2026-10-16T12:00Z` → the `2026-10-12` week is `{"weekStart":"2026-10-12","asks":1,"accepted":0,"passed":0,"expired":0,"declined":0,"withdrawn":0,"waiting":1,"uncovered":1}` with `referredWithin7Days === undefined`.
- **Where the zero actually exists.** `shared/flowBaseline.ts:336` `emptyFlowBaseline` initialises every week with `referredWithin7Days: 0`; the live builder in `server/flowBaseline.ts` does not. D-4100's decision says "the server computes it for every bucket on current main (`server/flowBaseline.ts:336` initialises every week with `referredWithin7Days: 0`, `:187` increments it...)" — `:336` is in `shared/flowBaseline.ts`, not `server/flowBaseline.ts` (306 lines), and its UI pin `flowHealth.goal.test.tsx:281` feeds fixtures where the field is supplied directly, so the live builder's omission was never exercised.
- **Existing pins.** `server/flowBaseline.test.ts:62,64` use exact `toEqual({ weekStart: ..., asks: 0, ... })` on zero-ask weeks without `referredWithin7Days`, pinning the current shape; the one-referral assertions (`:409`, `:751`, `:775`) use `toMatchObject({ ..., referredWithin7Days: 1 | 2 })` and stay true with a zero default.
- **Not covered** (28 Dec 2026, origin/main `eb4a770c7`; rows on main and the files of open PRs checked): `ADMIN-north-star-pct` (row 1092) built the percentage; `ADMIN-baseline-weekly-scope` (row 1230), `ADMIN-baseline-hired-outcome` (row 1156) and `ADMIN-baseline-no-transition-buckets` (row 9000) cover other weekly counts; `ADMIN-baseline-referred-missing-zero` (row 4100, D-4100) covers only the client `undefined` → "—" fallback and assumed the server always emits the field; `ADMIN-baseline-paid-subscribers` (open PR 5631) touches the subscriber count; no row, packet, decision or open PR names the missing weekly bucket initialiser or a measured zero shown as "—"; no open PR touches `server/flowBaseline.ts` (its last commits are D-1480 and D-1351).

## What to build (`owns`)

`server/flowBaseline.ts`, `server/flowBaseline.test.ts`, this packet and its row file.

- In `server/flowBaseline.ts:107`, initialise every weekly bucket with `referredWithin7Days: 0` so the live builder reports the measured count for every computed week (a week with asks and no timely referral reads `0`; the increment at `:186-187` stays). Every other count, the `referredWithin7DaysPct` share, outcomes, expiries, latency, coverage, demand, subscribers and data-quality rows stay unchanged.
- Red-first test in `server/flowBaseline.test.ts`: a week with a real ask and no timely referral reports `referredWithin7Days: 0` (today the field is absent; fails before), the one-referral week keeps its `referredWithin7Days: 1`, and update the two exact weekly-equality expectations (`:62`, `:64`) to include `referredWithin7Days: 0`.
- Keep the client `—` handling for older API answers (`GoalFlowBaselinePanel.tsx:52-53`, D-4100) and `shared/flowBaseline.ts` unchanged.
- **Not in scope:** no change to the server routes, API shape, copy, UI, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the weekly count reports its measured zero instead of reading as not reported.
- **Any entry path and account:** the default admin account on `/admin/flow-health` at 390, 320 and 1280; an older API answer without the field still renders "—" through D-4100's client pin.
- **Accessibility and phone rules:** no layout or target change; cell text changes from `—` to `0` for a computed zero week.
- **Privacy:** aggregate counts only; no new field, read or identifier.

## Acceptance

- Red-first test in `server/flowBaseline.test.ts` fails before (zero week has no `referredWithin7Days`) and passes after (`referredWithin7Days: 0`); the one-referral weeks keep their values; all existing flow-baseline and flow-health tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `server/flowBaseline.test.ts` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- No server route, API shape, copy, UI, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `eb4a770c7`: `server/flowBaseline.ts:105-133,177-191`, `shared/flowBaseline.ts:38,336`, `server/flowBaseline.test.ts:62,64,409,751,775`, `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:52-53`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:280-290`, commit `3fe6a4d26`.
- Related rows and decisions: D-038-B, D-018, D-4100, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-baseline-referred-zero-week: done — b9cf7c464 — DeepSeek v4.1 Flash · 34cb — 2026-12-29 — branch agent/queue/admin-baseline-referred-zero-week. Built: `server/flowBaseline.ts:107` initialises every weekly bucket with `referredWithin7Days: 0` (increment at `:187` unchanged); red-first `server/flowBaseline.test.ts` test failed 1 (zero week reported undefined) before and passes 51/51 after; the two exact weekly-equality pins (`:62`, `:64`) updated; `flowHealth.goal.test.tsx` 69/69; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; live `/admin/flow-health` readback unverified.

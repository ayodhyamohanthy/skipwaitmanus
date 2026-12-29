# FLAGS-report-defaults

## Summary

`GET /api/flags` (admin-only, `server/flagsRoute.ts`) reads `runtimeFlagReadings()` from `shared/flagReport.ts` and reports each runtime flag's effective value and source. Its documented contract is that this is the same resolution `runtimeFlag()` performs — "a source that claims otherwise would be a second opinion, not a reading" (`shared/runtimeFlag.ts:83-88`) — and `RUNTIME_FLAG_DEFAULTS` is "The default each runtime flag falls back to when neither the environment nor the build says otherwise" (`shared/flagReport.ts:12`).

Two entries of that recorded map are wrong:

- `shared/flagReport.ts:16` records `REASONS_COACH_ENABLED: true`; its declaration is `runtimeFlag("REASONS_COACH_ENABLED", false)` (`shared/reasonsCoach.ts:13`, comment "The default stays off").
- `shared/flagReport.ts:17` records `REFERRER_CONTINUITY_ENABLED: true`; its declaration is `runtimeFlag("REFERRER_CONTINUITY_ENABLED", false)` (`shared/referrerContinuity.ts:11`, comment "The defaults stay off").

Both constants were `false` before the runtime reader (`2f0777ec9f`, `be5cc4f453`) and stayed `false` when the reader landed (`25f4ab5563`). The other five entries (`AGENT_PAYMENT_GRANTS_ENABLED`, `ERASURE_COMPLETION_ENABLED`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED`, `WEB_PUSH_ENABLED`, `JOIN_COVERAGE_NOTICE_ENABLED`) match their declarations.

## Failure mode

With neither the env var nor the build value set — local/dev, a Worker deployment where the var is absent, or the documented rollback that deletes the env var — `readFlags()` returns `{ value: true, source: "constant" }` for `REASONS_COACH_ENABLED` and `REFERRER_CONTINUITY_ENABLED` while `runtimeFlag()` resolves `false`. Production masks this today because `wrangler.jsonc:117-118` sets both env vars `"true"` and the Pages bundle inlines the `VITE_*` flags. `server/flagsRoute.test.ts:96` pins only `Object.keys(RUNTIME_FLAG_DEFAULTS)`, not the values, so the drift passes tests.

## Acceptance

- `RUNTIME_FLAG_DEFAULTS` equals the default each flag's declaration passes to `runtimeFlag()`: correct `REASONS_COACH_ENABLED` and `REFERRER_CONTINUITY_ENABLED` to `false`, or derive the defaults from one declaration so the two cannot drift.
- Red-first test in `server/flagsRoute.test.ts`: with the env and build values unset, every name in `RUNTIME_FLAG_NAMES` is reported with the same value the flag declaration resolves and `source: "constant"`. It fails on main `0a090fef7e` for the two flags and passes after the fix. Pin the declared defaults so a later default change updates both places.
- Keep `/api/flags` admin-only, its payload shape (`{ flags, commit }`), the two compile-time flags and the production values unchanged.
- Run the focused flags/config tests and `pnpm check` on the branch merged with main.

## Out of scope

No switch, config, environment key, dependency, schema, migration, price, money, login, identity, privacy, legal-text or ranking-order change. No change to `runtimeFlag()`'s resolution order or to the admin gate.

## Rollback

Revert the row's commit; the report returns to the recorded defaults with no runtime behaviour change either way.

## Status

- FLAGS-report-defaults: done — 637747ee39 — DeepSeek · d858 — 2026-12-29 — branch agent/queue/flags-report-defaults — takeover from the claim-only branch (DeepSeek V4.1 Flash · 22c1); `RUNTIME_FLAG_DEFAULTS` now matches every declaration (`REASONS_COACH_ENABLED: false`, `REFERRER_CONTINUITY_ENABLED: false`); red-first `server/flagsRoute.test.ts` cases fail on the pre-fix branch for both flags (`{ value: true, source: "constant" }` vs declared `false`) and pass after: every `RUNTIME_FLAG_NAMES` entry reports its declared default with source `constant` when env and build are unset, and every recorded default is pinned to its declaration; focused flags/config tests 85/85 (flagsRoute 8, runtimeFlag 20, configContract 57); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full vitest 35,411 passed with 7 unrelated failures (4 pass in isolation; the same 3 script tests fail identically on clean origin/main — macOS /private/var path prefix); `/api/flags` admin gate, `{ flags, commit }` payload, compile-time flags and production values unchanged; required CI and landing pending.

# FIX-red-main-0162-deploy-owned (red main 85c35c2d)

This registers the picker's red-main lock branch `agent/queue/fix-main-85c35c2d` ([PR #3239](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3239)) in the queue. It follows the `FIX-red-main-open-referrals-epoch`, `FIX-red-main-install-bar-escape`, `FIX-red-main-install-bar-outcomes` and `FIX-red-main-test-races` precedents: the D-166 queue gate refuses any branch that no row names, so this docs-only row exists only to let the fix land.

## What failed

Main CI runs [50265283889](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50265283889) (`664e0aa38`), [50265984587](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50265984587) (`85c35c2d3`) and [50270152583](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50270152583) (`db1fd3b81`) failed the `e2e journeys` job at the migration gate:

```
0162_pre_accept_questions.sql: ERROR 3141 (22032) at line 319: Invalid JSON text in argument 1 to function json_extract: "Invalid value." at position 0.
```

**Cause.** PR #2838 (`a989429cb`, `CLARIFY-backend`) added the Drizzle models for `preAcceptQuestions` and `preAcceptQuestionOutbox` to `drizzle/schema.ts`; the 0162 migration was already on main. On the next main push, the e2e base schema is built from the previous main revision (which now contains those models), so `drizzle-kit push` creates the two tables with the wrong shape (table collation, enum text, check literals). 0162's read-only preflight then rightly refuses through the JSON error. The two tables were missing from `DEPLOY_OWNED_TABLES`, so the base schema never dropped them for the migration to create (BUG-2366).

## Owning fix (PR #3239)

- `scripts/e2e-server.mjs`: add `"preAcceptQuestionOutbox", "preAcceptQuestions"` (children before parents) to `DEPLOY_OWNED_TABLES`, so the e2e base drops the Drizzle-pushed copies before deploy migrations run and 0162 creates them with its exact contract.
- `scripts/e2eServerBase.test.ts`: add `drizzle/deploy/0162_pre_accept_questions.sql` to the deploy-owned table completeness pin.
- `scripts/migrationGateCleanup.test.ts`: add the two tables to the expected drop list.

No product, migration, schema, money, login, identity or legal change; 0162 is untouched.

## Proof

- Red-first: `scripts/e2eServerBase.test.ts` failed on the missing `preAcceptQuestions`/`preAcceptQuestionOutbox` entries before the fix; now `scripts/e2eServerBase.test.ts` + `scripts/migrationGateCleanup.test.ts` pass (69 tests).
- Local reproduction of the CI gate (MySQL 8.0.46): `MIGRATION_BASE_SHA=85c35c2d3ef495ad976cf7d60d27fafd53565b10 node scripts/e2e-server.mjs prepare` failed on 0162 before the fix; after the fix it drops 30 deploy-owned tables, applies 0162 in run 1, skips it in run 2, reports `Migration gate: passed with warnings` and `database ready`.

Acceptance: required CI is green on the PR's exact commit, and main's CI is green after the merge.

## Status

- FIX-red-main-0162-deploy-owned: todo — fix pushed on `agent/queue/fix-main-85c35c2d` (commit `f2c9fb61d`), PR #3239 awaiting required CI.

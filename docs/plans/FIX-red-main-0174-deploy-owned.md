# FIX-red-main-0174-deploy-owned (red main 831cb700b)

This registers the picker's red-main lock branch `agent/queue/fix-main-831cb700` ([PR #3311](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3311)) in the queue. It follows the `FIX-red-main-0162-deploy-owned` precedent ([PR #3241](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3241)): the D-166 queue gate refuses any branch that no row names, so this docs-only row exists only to let the fix land.

## What failed

Main CI run [50314871489](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50314871489) (`831cb700b`) failed the `e2e journeys` job at the migration gate. PR #2939's run [50314284330](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50314284330) (`27c9393af`) failed the same way:

```
0174_ats_employer_submit.sql: ERROR 3141 (22032) at line 123: Invalid JSON text in argument 1 to function json_extract: "Invalid value." at position 0.
```

**Cause.** PR #3264 (`bd2f4df34`, `ats-employer-store`) added the Drizzle models for `atsEmployerConnections` and `atsEmployerSubmissions` to `drizzle/schema.ts` with migration `drizzle/deploy/0174_ats_employer_submit.sql`. On the next main push, the e2e base schema is built from the previous main revision (`bd2f4df34`), which contains both models, so `drizzle-kit push` creates the two tables with the wrong shape (table collation, enum text, check literals). 0174's read-only preflight then rightly refuses through the JSON error. The two tables were missing from `DEPLOY_OWNED_TABLES`, so the base schema never dropped them for the migration to create (BUG-2366).

## Owning fix (PR #3311)

- `scripts/e2e-server.mjs`: add `"atsEmployerSubmissions", "atsEmployerConnections"` (children before parents) to `DEPLOY_OWNED_TABLES`, so the e2e base drops the Drizzle-pushed copies before deploy migrations run and 0174 creates them with its exact contract.
- `scripts/e2eServerBase.test.ts`: add `drizzle/deploy/0174_ats_employer_submit.sql` to the deploy-owned table completeness pin.
- `scripts/migrationGateCleanup.test.ts`: add the two tables to the expected drop list.

No product, migration, schema, money, login, identity or legal change; 0174 is untouched.

## Proof

- Local reproduction of the CI gate (MySQL 8.0.46): `MIGRATION_BASE_SHA=bd2f4df3496565ec48612fc60573658c68bee514 node scripts/e2e-server.mjs prepare` failed on 0174 before the fix with the exact CI error (`ERROR 3141 (22032) at line 123`).
- PR #3311 reports the after-fix local run: `Base revision schema pushed: bd2f4df34965`, `Deploy migrations, run 1: 103 applied`, `run 2: 0 applied`, `Migration gate: passed with warnings`, `database ready` (exit 0); `scripts/e2eServerBase.test.ts` + `scripts/migrationGateCleanup.test.ts` 72/72 and `pnpm check` clean.

Acceptance: required CI is green on PR #3311's exact commit, and main's CI is green after the merge.

## Status

- FIX-red-main-0174-deploy-owned: todo — fix pushed on `agent/queue/fix-main-831cb700` (commit `2a13f84b0`), PR #3311 awaiting required CI.

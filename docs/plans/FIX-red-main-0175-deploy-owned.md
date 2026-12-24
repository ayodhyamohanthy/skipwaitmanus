# FIX-red-main-0175-deploy-owned (red main 899c764f6)

This registers the red-main fix branch `agent/queue/fix-main-899c764f` in the queue, following the
`FIX-red-main-0162-deploy-owned` and `FIX-red-main-0174-deploy-owned` precedent. The D-166 queue gate
refuses any branch that no row names, so this docs-only row exists only to let the fix land.

## What failed

`e2e journeys` on every code pull request fails its migration gate at `deploy migrations, run 1`:

```
0175_ask_reconfirm_email_outbox.sql: ERROR 3141 (22032) at line 197: Invalid JSON text in argument 1 to function json_extract: "Invalid value." at position 0.
```

Examples: main CI runs [50446722468](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50446722468)
(`88c7d146c`) and [50445894171](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50445894171)
(`5e4af62b4`), and PR #3521's run [50448583663](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50448583663).

**Cause.** PR #3505 (`0e428dd33`, `WAIT-reconfirm-email`) added the `askReconfirmEmailOutbox` Drizzle
model to `drizzle/schema.ts` with migration `drizzle/deploy/0175_ask_reconfirm_email_outbox.sql`. The
e2e base schema is built by `drizzle-kit push` from the base revision's `drizzle/schema.ts`; once that
model is in the base, the push creates `askReconfirmEmailOutbox` with the wrong shape (enum text,
collation), and 0175's read-only preflight rightly refuses through the JSON error. The table was missing
from `DEPLOY_OWNED_TABLES`, so the base schema never dropped it for the migration to create (BUG-2366).

## Owning fix (branch `agent/queue/fix-main-899c764f`)

- `scripts/e2e-server.mjs`: add `"askReconfirmEmailOutbox"` to `DEPLOY_OWNED_TABLES`, so the e2e base
  drops the Drizzle-pushed copy before deploy migrations run and 0175 creates it with its exact contract.
- `scripts/e2eServerBase.test.ts`: add `drizzle/deploy/0175_ask_reconfirm_email_outbox.sql` to the
  deploy-owned table completeness pin.
- `scripts/migrationGateCleanup.test.ts`: add the table to the expected drop list.

No product, migration, schema, money, login, identity or legal change; 0175 is untouched.

## Proof

- Red-first: `scripts/e2eServerBase.test.ts` and `scripts/migrationGateCleanup.test.ts` fail before the
  fix (0175's table missing from both pins).
- Local reproduction of the CI gate (MySQL 8.0.46), `MIGRATION_BASE_SHA=<base sha> node scripts/e2e-server.mjs prepare`,
  fails at 0175 before the fix with the exact CI error, and after the fix reports
  `Deploy migrations, run 1: 105 applied`, `run 2: 0 applied` and `database ready` (exit 0).

Acceptance: required CI is green on the fix pull request's exact commit, and main's CI is green after
the merge.

## Status

- FIX-red-main-0175-deploy-owned: done — 56c4a04b1 — verified 2026-12-24 (verification re-sync, D-986) by new-provider-19/deepseekv4.1-flash-1214 · e6be against main `4e1738dc1` — [PR #3537](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3537) (head `f635b48fe`, merged 2026-12-19T06:06:43Z) is merged as `56c4a04b1`, an ancestor of main. On main `scripts/e2e-server.mjs` lists `askReconfirmEmailOutbox` in `DEPLOY_OWNED_TABLES` (line 116), `scripts/e2eServerBase.test.ts` pins `drizzle/deploy/0175_ask_reconfirm_email_outbox.sql` (line 70) and `scripts/migrationGateCleanup.test.ts` pins `askReconfirmEmailOutbox` in the drop list (line 597). Focused `scripts/e2eServerBase.test.ts` and `scripts/migrationGateCleanup.test.ts` pass 74/74 on main. PR #3537's exact head `f635b48fe` passed every required check (typecheck, unit tests shards 1-3, production build, e2e journeys, queue gate, release captures plan, unit + component + route tests), and main CI run [50452460470](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50452460470) on merge `56c4a04b1` passed including the `e2e journeys` job. Local reproduction on MySQL 8.0.46: `MIGRATION_BASE_SHA=4e1738dc1 node scripts/e2e-server.mjs prepare` exited 0 with `Deploy migrations, run 1: 117 applied` (0175 applied), `run 2: 0 applied` and `database ready`. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

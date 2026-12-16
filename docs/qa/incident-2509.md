# Incident #2509: API readiness and session-revocation schema validation

Refs [#2509](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2509); this is a nonclosing evidence record.
Status: production metadata comparison is confirmed; protected reconcile failure keys and restoration remain unverified.

## Ownership and source state

- Primary: `GPT-6.1 Sol · 4042`.
- Task: `BUG-2509`.
- Source branch: `agent/bug/2509-p0-api-readiness-fails-during-session-revocation-schema-validation`.
- Claim: `77d614f79a13e65e211eb749cc7d7af8e4507938`.
- Base main: `590e0bf78dc66aae39fa4994a053eb41250fbc60`.
- Fetched main: `0c925eeadb1b4e0856edd7ad07ae6fe2702d0a2d`.

The fetched main adds the docs-only registered `P0-2509-readiness` packet through [PR #2515](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2515).
The primary has not yet claimed that row. No assignment/status row is edited for the synthetic BUG claim; registered carrier handoff remains pending.

The primary completed preflight: BRIEF, PRD, DECISIONS through D-513, AGENTS, COLLABORATION,
BUILD_CONTINUITY, KIT build plan and BUGFREE_GATE were read.
D-019, D-212, D-370, D-437, D-497 and D-509 remain binding.

## User moment and 10/10 precheck

A seeker returns to saved work, a referrer opens a request, and an administrator checks health.
They want continuity and access; they fear lost progress or a false healthy signal.
Human: uncertainty reduction (Hirsh, Mar and Peterson, 2012; `docs/PSYCHOLOGY.md`) means reporting readiness truthfully and preserving recovery.

The 10/10 bar is the same existing flow for every audience, language, keyboard or screen-reader user,
device, country, entry path and network condition. A valid schema readies; strict schema drift fails.
This repair adds no DDL and changes no session data, user data, authentication behavior, money or UI.
Growth loop: L6 continuity. Observe existing boot failures and readiness; add no new analytics.

## Observed failure and limits

[PR #2151](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2151), merged as `40faf837f87b1a15a6df226754ad7b2f8243bf7f`, added the offending custom normalizer.
The last observed live API SHA was `82f16f0f82bda20b288bf3a02408d9160fb7973c`: readiness returned HTTP 503 and schema validation failed.
Failed deploy evidence: [48753644610](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48753644610)
and [48765503696](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48765503696).

Locally, MySQL 8.0.43 returns escaped literal delimiters in `CHECK_CLAUSE`; the custom
session normalizer mishandles that valid representation. Actual local reconciliation
passed five of six session metadata checks; the CHECK-expression check was false.
The `CURRENT_SCHEMA` alias theory was disproven: the full metadata SELECT was accepted locally.

[Run 48780628176, job 149967801854](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48780628176/job/149967801854)
(attempt 1, main `590e0bf78d`) reports three allowlisted CHECKs, all `ENFORCED=YES`.
The [official MySQL batch contract](https://dev.mysql.com/doc/refman/8.4/en/mysql-command-options.html#option_mysql_raw)
documents only `\n`, `\t`, `\0` and `\\` escapes. Strict decode then re-encode reproduced every field exactly. Decoded JSON:

```json
{"reason":"(`reason` = _utf8mb4\\'logout\\')","user":"(`userId` > 0)","uuid":"regexp_like(`sessionChainId`,_utf8mb4\\'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$\\',_utf8mb4\\'c\\')"}
```

Pure evaluation: the old normalizer fails reason and UUID; the shared parser matches all three expected checks.
Production representation and comparison are confirmed without a new admin/raw mode;
actual protected reconcile failure keys and restored readiness remain unverified.

## Repair and regression scope

The repair reuses the existing strict `feedbackSchemaCheckExpression` parser,
guards the expected parse against null, retains all six metadata checks, and
exports the validator for real E2E verification. Unit regressions accept the valid
escaped representation and reject literal case drift, regex drift, a missing end
anchor, charset drift, malformed syntax, enforcement drift and foreign-key drift.
The MySQL E2E calls the actual exported validator and executes all six metadata
SELECTs on empty, replayed and populated 0135 schemas. It covers all 13 drift
cases and preserves all 37 original assertion lines.

## Recorded local verification

Both red runs used exactly:

```sh
env -u DATABASE_URL -u TEST_DATABASE_URL pnpm vitest run server/schemaReconcile.test.ts -t 'accepts MySQL escaped CHECK metadata' --maxWorkers=1 --no-cache
```

| Check | Recorded result |
| --- | --- |
| Red reproduction 1, before repair | 1 failed, 120 skipped; 17.20 s |
| Red reproduction 2, before repair | 1 failed, 120 skipped; 19.36 s |
| `pnpm vitest run server/schemaReconcile.test.ts server/feedbackSchemaCheckExpression.test.ts server/feedbackMigration.test.ts server/healthRoutes.test.ts server/schemaDeployGuard.test.ts --maxWorkers=1` | 5 files, 193 tests passed; 236.62 s |
| `pnpm check --incremental false` | Passed; no errors |
| `pnpm build` | Exit 0; 234.461 s |
| Design-token audit | Exit 0; 544 files |
| Migration lint; deploy-trigger check | Both exit 0 |
| `E2E_DATABASE_URL` set to the local fixture URL at `localhost:43306`; `pnpm exec playwright test --config "$PROOF/playwright.config.mts" session-revocation-schema.e2e.ts` | 22 passed; 31.0 s |
| Standalone E2E TypeScript check using a temporary alias-aware project | Passed |
| Full startup `session-readiness.e2e.ts` | 1 test discovered; not yet executed |

The MySQL E2E ran on local MySQL 8.0.43 with `lower_case_table_names=2`;
production mode `lower_case_table_names=1` remains unproven.

Red logs `red-unit-1.log` and `red-unit-2.log` are retained outside the repository in the local `bug-2509-proof-4042` directory, not as public durable evidence links.
The command and observed results are recorded above. The build had no production environment;
warnings concerned missing optional build variables, JSON attributes and chunk sizes. Success is not configuration proof.

Pending: full prepared-database validation and full startup execution; production `lower_case_table_names=1` proof;
required full CI; registered carrier handoff; canonical exact-SHA and direct-origin verification; signed-in smoke checks.
No completion or release proof is claimed. Issue #2509 stays open for matching later QA.

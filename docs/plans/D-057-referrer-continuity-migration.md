# D-057 continuity migration: durable ownership and single-use receipts first

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), and [the contract packet](D-057-referrer-continuity-contracts.md).

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.migration` / 1 |
| Lane / branch | `d057-continuity-migration` / `agent/queue/d057-continuity-migration` |
| Depends on | `D-057-referrer-continuity.contracts` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Goal, rules and evidence

Apply the contract's additive tables/constraints before schema-dependent runtime lands. D-057 prohibits joining two people's business state; D-400 protects the founder; D-370 keeps migration-first and required CI. Current `drizzle/schema.ts:5-31,59-73` has canonical people, aliases and audits but no continuity-intent or multi-email uniqueness tables. Existing work-email receipts (`:679-688`) are enrollment evidence, not a general linking challenge.

## Scope

Own only `drizzle/deploy/*_referrer_continuity.sql`, new `e2e/referrer-continuity-schema.e2e.ts`, this packet and the migration reservation in `docs/KIT_V4_BUILD_PLAN.md` §5. Read the exact blueprint published by the contracts row before SQL. Do not edit schema models, reconciliation, auth, users' financial/referral rows or provider configuration. No migration number is allocated by this planning PR.

## Implementation

1. Fetch current main, inspect `drizzle/deploy/`, §5 and open migration reservations; reserve the next free number in the same PR. Do not copy a number from another task.
2. Implement `identityEmailOwners`, `referrerContinuityIntents`, `referrerEmploymentEvents` and the blueprint's additive alias retirement metadata with information-schema guards. Preserve existing keys and data. Foreign keys must match owning user/person columns and the blueprint's restrict/cascade behavior exactly.
3. Populate unique email ownership only from consistent verified canonical anchors and verified aliases. Normalize with the same trim/lowercase rule as the resolver. Multiple representations of the same user/person become one claim. Distinct users/persons, even apparently empty ones, cause a count-only migration refusal and private review; never `INSERT IGNORE` away a conflict, reparent, freeze, delete, grant access or print an email. No conversion of unverified email into verified evidence.
4. Keep reruns safe after any completed statement. No destructive rollback; rollback leaves new ownership/proof/retirement evidence intact. Forward fixes preserve receipts.

## Red-first MySQL proof

The new e2e file runs on the existing localhost CI MySQL harness, with isolated fictional rows and no provider call. Cover clean install, apply twice, partial-install replay, expected indexes/FKs, duplicate normalized email from competing owners, multiple equivalent aliases, unverified alias exclusion, per-source operation uniqueness, foreign-user references, intent conditional consumption and unique person/employment version. Assert persisted ownership and failed conflicting transactions, not only table existence. Include the protected-founder fixture as ordinary immutable ownership data; never real addresses.

Use `docs/LOCAL_E2E_DATABASE.md` if local MySQL is absent; it is not a task-wide block. Run the focused schema journey plus `bash scripts/lint-deploy-migrations.sh` once after implementation; exact required CI is mandatory. Commit/push as `feat(identity): add continuity ownership and proof storage`.

## Production acceptance and done

Land this migration-only PR through protected auto-merge. Inspect the owning Deploy API run's migration gate and the checksum ledger for this exact filename/SHA-256 on the production target. Record the run and safe checksum/schema readback here; workflow success alone is not the readback. The storage/runtime children cannot land until this evidence exists. Apply no raw database alterations, no manual data repair and no unapproved provider/settings operation.

Review checklist: the exact locked blueprint, no allocated-number collision, consistent normalization, all conflict branches fail closed, no data reparenting, guarded replay, explicit forward recovery and production checksum evidence. Stop only for an actual incompatible stored ownership or external execution failure; unresolved old-employer request policy does not prevent empty additive tables.

## Execution scope (partial)

The current partial build is bounded to `drizzle/deploy/0129_referrer_continuity.sql`, `e2e/referrer-continuity-schema.e2e.ts`, and `e2e/referrerContinuitySchema.testkit.ts`, plus this packet and its §5 reservation. It is schema-only and mutates no existing rows or data. This is not backfill acceptance or production SQL readback: the required application-normalized, conflict-checked, writer-fenced import mechanism remains part of this task, and no landing is authorized until that mechanism is implemented and verified. The existing backfill, conflict, replay, rollback/recovery and production-acceptance requirements remain in force; none are delegated to another row.

## Status

D-057-referrer-continuity.migration: schema-only partial built — GPT-6.1 Sol · 887f — 2026-12-01 — prior takeover `1b9be39c1`; `0129_referrer_continuity.sql` reserved; 9 real MySQL 8.0.46 checks (43.6 s) plus 11 contract checks, typecheck and migration lint green; application-normalized backfill, conflict/fence verification and production acceptance remain unverified.

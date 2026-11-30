# D-099 bonus migration: storage before schema-dependent code

## Goal and authority

Supply the existing D-099/D-374 migration-first prerequisite under D-200/D-223, following `BANDED-schema-migration` and PR #1395. Growth loop L5 remains the owner's neutral, sourced company-page fact line, never a bonus-led acquisition page. This split changes no product, price, money rule or activation authority.

PR #1594 bundles migration 0127 with schema-dependent bonus code. On inspected main `f41f14c4bac8c35b7b2ae7b8e64bc033564aeea8`, that SQL is absent. Its source is preserved on `agent/claude/d099-bonus-pages` at `475a9079e108b1771c49fc09fa4c999cd7a93475`; the holder's current integration keeps its bytes unchanged. Main's Group migration reservation explicitly leaves 0127 to this PR and uses 0128.

## Task and owned paths

- ID `D-099-bonus-migration`; Tier 1; lane `seo-bonus-migration`; branch `agent/queue/d099-bonus-migration`; epic `D-099`.
- `@drizzle/deploy/0127_company_referral_bonuses.sql`: copy only the preserved SQL.
- `@e2e/referral-bonus-migration.e2e.ts`: focused real-MySQL behavior proof.
- This packet and the eventual registry status.
- SHA-256 `7e808db44e4e1254d1b2040458539024eca692ea7fe95fed85726ce5284d4251`.

The SQL creates empty `companyReferralBonuses` and `companyBonusReports` tables with guarded creates, company foreign keys, a unique bonus per company and report lookup indexes. It rewrites no existing row, grants no balance, and performs no backfill. It contains no application schema model, boot reconcile, runtime reader, public page, email, provider call or feature switch.

## Build and focused verification

1. Complete BUILD_CONTINUITY and claim this row normally. Read the parent packet's D-374 scope and current decisions. Recheck main and open migration reservations, source SHA and checksum before copying; never renumber or alter an applied file.
2. Copy only the exact SQL, not the parent's runtime/schema commits. Add a test using the existing CI MySQL service and local-only `E2E_DATABASE_URL` guard. Run the actual migration, not a hand-built replacement DDL.
3. Prove both empty tables, the one-bonus-per-company constraint, valid and invalid company foreign keys, report reason/status defaults and lookup indexes. Seed only fictional test-owned companies/rows. Preserve a control company and its existing fields throughout.
4. Seed a bonus and report, replay the exact SQL, and prove both rows and their values survive unchanged. Run the normal prepare/apply-twice and drift checks; extra new tables relative to main's old model are expected, missing old-model schema is not. Keep test data isolated by a unique suffix and delete only the test's own rows.
5. Run migration lint, the focused MySQL test, `pnpm check`, `pnpm build` and required exact-head CI. Use the protected PR and merge-commit auto-merge; D-370 requires no independent-review marker. Keep this row `todo` until production acceptance is recorded.

## MySQL ENUM verification correction

The takeover's [CI run 46492838528](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46492838528) reproduced the failed assertion at the omitted `reason` insert: MySQL accepts it and stores the first ENUM member, `figure_changed`, even though information_schema reports no explicit default. The focused suite now checks that stored value separately and proves explicit NULL is refused with `ER_BAD_NULL_ERROR`; invalid enum members, uniqueness, foreign keys, replay preservation and the exact SQL checksum stay covered. This corrects the verification contract, with no migration-byte or runtime change.


## Production acceptance and recovery

The existing Deploy API workflow on green main is the only executor: release gate, `migrate-db`, then runtime classification/deployment. Do not connect directly to production, deploy a branch, change a workflow/secret, or apply SQL by hand.

Record the merged commit, main CI and Deploy API run. Inspect the migration job for `apply 0127_company_referral_bonuses.sql` and a successful gate, or a matching-checksum ledger skip. Record the checksum and canonical readiness/web identities, distinguishing an unchanged runtime from a new image. Perform only read-only, signed-out smoke checks; no bonus flag is enabled.

On a migration failure, preserve the exact output and partial state; do not retry around it or weaken a gate. The workflow stops before dependent runtime. Retain unused additive tables on rollback; any needed forward fix uses the normal guarded runner.

Only after production acceptance may this row become done. The parent holder then merges current main, retains the same SQL/checksum, satisfies its own source/QA contract and obtains fresh required CI before its schema-dependent code lands. This child does not complete slice A, build slice B or activate bonuses.

## Status

D-099-bonus-migration: make-green takeover — Cline GPT-6 · 5ae6 — 2026-11-30 — [PR #1801](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1801): integrated main `acb2d4dff`; correct the MySQL ENUM omission assertion and retain explicit NULL/invalid-value rejection; exact SQL checksum unchanged; composed-head MySQL CI and production acceptance pending.

# XP-request-role-title-migration: additive title and privacy storage first

## Goal and authority

Supply [XP-request-role-title](XP-request-role-title.md)'s storage prerequisite under D-200/D-223 and D-430. This is a Base Tier 1 migration-only row, not a product release, title backfill, price change or authorization for manual production SQL. Its branch is `agent/queue/xp-request-role-title-migration`, lane `xp-request-title-migration`, epic/row `ROADMAP`.

Main `90ac25c43d30401a17f08d9e3539780d22cbc2be` has neither proposed column (`drizzle/schema.ts:418-439`). `createCompanyReferralRequest` creates its own synthetic job (`server/db.ts:2402-2403`), with a nonnull company-request idempotency key. `createReferralRequest` references an existing job and sets no such key (`2018-2023`). Existing private URL/opportunity rows have exact sentinels (`1948-1949,2035-2037,2167-2179`); catalog clones can instead carry the public source snippet (`2104-2117`), and linkless requests have a distinct private description (`2189-2199`). These are the local witnesses; never infer private status from a job's real-looking title or an employer name.

## Exact contract and scope

Allocate the next free deploy migration number only after fetching current main and checking open migration reservations/PRs. No number is reserved by this packet. Do not edit, renumber or replace an applied file.

The guarded, re-runnable SQL adds exactly:

- `jobs.referralRoleTitle VARCHAR(180) NULL`, no nonnull default: presentation metadata only.
- `jobs.isPrivateReferral BOOLEAN NOT NULL DEFAULT FALSE`: explicit exclusion for synthetic company-request targets.

Backfill **only** `isPrivateReferral` from false to true where either:

1. `jobs.title = 'Role from shared job link'` or `jobs.description = 'Private referral request routed from a Target Role URL.'`; or
2. `jobs.description = 'Private referral request to this company, with no specific job selected.'`; or
3. an existing `referralRequests` row for that job has `idempotencyKey IS NOT NULL` (the dedicated company-request writer's witness).

Do not mark a genuine public job private merely because an ordinary legacy existing-job referral references it with a null key. Do not join on URL/company/name similarity. Do not backfill `referralRoleTitle` or change any old title, description, price, status, fingerprint, wallet, attachment or application timestamp. There is no network fetch, provider call or email. The privacy update is monotonic and idempotent. Explicitly preserve `jobs.updatedAt` during the update; the column is auto-updated by the database, so an unchanged title is not sufficient proof of unchanged data.

Read the current SQL runner's syntax and use its existing information_schema/prepared-statement pattern for add-column guards. Assert compatible definitions on partial/existing columns; incompatible type/null/default state must fail loudly through the existing drift gate, not be silently accepted. Keep both columns on rollback, along with all true privacy bits. A subsequent forward fix repairs any failed application through the same runner.

Owned paths:

- `@drizzle/deploy/`: one newly allocated `NNNN_referral_role_title.sql` only.
- `@e2e/referral-title-migration.e2e.ts`: isolated real-MySQL proof using the actual SQL and local-only E2E database guard.
- `@docs/KIT_V4_BUILD_PLAN.md`: the migration allocation and final application receipt in §5.
- This packet and `@docs/plans/assignments.json` for the row's truthful status.

Out: Drizzle application models, boot reconcile/readiness, server/client runtime, feature switches, workflows, credentials/settings, destructive DDL, historical title recovery and every other migration. Parent runtime must not land with this prerequisite still unverified.

## Build and red-first verification

1. Complete BUILD_CONTINUITY; claim this exact row normally and preserve published history. Recheck the parent contract, current decisions and source witnesses before SQL allocation. Confirm both target column names remain unused.
2. Write isolated MySQL scenarios against the intended contract before the migration. Seed only fictional, test-owned jobs/referrals; retain a public control and exact before-images. Use the actual existing CI/local schema and deterministic setup, not substitute DDL that bypasses the runner.
3. Apply the exact migration on an old schema with neither field. Verify type, length, null/default definitions, public default false and title default null. Cover the URL title sentinel, description-only opportunity target, linkless target, and real-title/catalog-snippet target with a company-request key. Every private witness marks true; a public job with only a null-key legacy referral remains false; a public job without a request remains false.
4. Compare **all** preexisting job/referral fields, including created/updated timestamps, prices/classification metadata, request fingerprint and idempotency key. Only the new privacy bit may differ. Verify there are no new title snapshots, requests, ledger entries, notifications or emails.
5. Replay the exact SQL: stored rows/privacy/snapshots and public controls remain identical. Cover the partial-application cases (each column already present in turn) and a fully applied schema. Existing nonnull title snapshots and true privacy bits survive. Check incompatible-column drift is refused rather than rewritten. Clean up only test-owned rows.
6. Run migration lint, the focused real-MySQL journey, normal prepare/apply-twice/drift verification and exact-head required CI. Use the protected PR and merge-commit auto-merge. D-370 adds no independent-review wait. Record failures, never weaken money/privacy assertions or bypass a guard.

The parent model is deliberately absent until this migration lands. Extra additive columns relative to the old model are expected; missing/incompatible preexisting schema is not. A local database gap is setup work, not a global block; use [LOCAL_E2E_DATABASE](../LOCAL_E2E_DATABASE.md).

## Production acceptance and recovery

The existing Deploy API workflow on green main is the only production executor: release gate, `migrate-db`, checksum-ledger gate, then ordinary runtime classification. Do not apply SQL by hand, deploy the branch, alter secrets/settings or create a new migration transport.

Record the migration PR/merge SHA, exact-head/main CI, SQL SHA-256 and Deploy API run/job showing successful apply plus the checksum gate (or a matching-checksum ledger skip). Confirm canonical API readiness and the expected web/API identities, distinguishing a migration-only deploy from a runtime release. No privileged direct database read is required or claimed when only the runner's receipt was inspected.

A failure preserves its exact evidence/partial state and stops dependent runtime. Do not retry around the gate or relax drift checks. Retain additive columns and privacy marks on rollback. Only after the production receipt may this row become done and the parent's schema-dependent code land. Registration, merged SQL, or a green upload alone is not production application proof.

## Definition of done / review checklist

The exact guarded SQL passes old/partial/applied-schema scenarios and replay preservation, the migration allocation is recorded, protected exact-head CI is green, and the normal production runner/checksum/readiness receipt is linked. No title backfill, original-field/timestamp rewrite, public-control reclassification, payment, credential, setting, switch or product acceptance is claimed.

Stop only for a genuine unresolved contract/owner/external prerequisite under D-407. An unfinished parent, local setup or acceptance still to produce is not a global block. Report the actual outcome through the picker and continue under D-235.

## Implementation evidence

`0130_referral_role_title.sql` follows the existing information-schema/PREPARE runner pattern. It checks both preexisting column definitions before adding either; incompatible definitions take an ADD path that refuses with `ER_DUP_FIELDNAME`, without MODIFY or data writes. Binary sentinel equality avoids treating public lookalikes as exact private witnesses. The backfill explicitly assigns `updatedAt` to itself and never sets a title snapshot.

The isolated journey copies the actual prepared CI tables with `CREATE TABLE ... LIKE`, removes only the two new fields in its own scratch schema, and exercises old, each partial and applied schemas plus seven incompatible definitions. Exact before-images include every preexisting job/request field and timestamps; ledger, notification and review-delivery tables remain empty. URL, opportunity, linkless and keyed catalog targets become private; a null-key legacy referral and public case/whitespace lookalikes do not. Existing snapshots and true bits survive replay.

Red first: the old-schema scenario failed because the required migration file did not exist. With the SQL, all 11 real-MySQL 8.0.46 scenarios passed in 7.9 seconds. Migration lint passed. The normal `e2e-server.mjs prepare` pushed base `ecaf1f38eda8`, applied 60 deploy files including 0130, then applied zero on replay. Its drift result passed with the existing Group-only extras and the two expected additive job columns; application models deliberately remain unchanged. This is local database evidence, not a production migration receipt or parent feature acceptance.

SQL SHA-256: `2d1761d4e157afd3ffdd215cbe2b55281b3a54951e4b2ed4a1a2691755db80a8`. [PR #1860](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1860) merged as `694030fecbc78e214d8f6085e858f28ef5a81bc9` after required [CI 46599964220](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46599964220) passed. [Deploy API 46600577156](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46600577156) records `apply 0130_referral_role_title.sql`, `migration gate passed: 1 applied`, then exact runtime convergence on that merge SHA with state ready and direct origin closed. Read back on December 2; source checksum matches. This is the normal runner/checksum/readiness receipt, not a privileged direct production SQL read or parent feature acceptance.

## Status

- XP-request-role-title-migration: production receipt verified — GPT-6.1 Sol · c9cd — 2026-12-02 — [PR #1860](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1860), required CI and [Deploy API 46600577156](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46600577156) applied matching-checksum 0130 and converged ready; e730's local SQL/scenario evidence is preserved above. Parent runtime and live title acceptance remain separate.

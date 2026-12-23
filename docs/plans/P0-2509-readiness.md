# P0-2509-readiness: restore truthful API readiness

> Read `docs/BRIEF.md`, `AGENTS.md` and `COLLABORATION.md` first. This is incident
> repair registration under D-019/D-200, not a new product decision or a runtime fix.

| Field | Value |
|---|---|
| Task / status location | `P0-2509-readiness`; this packet's Status section |
| Risk / lane | Tier 1: boot identity/schema validation; `release-readiness` |
| Runtime carrier | `agent/queue/p0-2509-readiness`, absent on origin at registration |
| Dependencies | None; secure diagnosis is a repair prerequisite, not a queue dependency |
| Checked against | `aad762a7fbe38aea9de61a87c880f628668f80c1`, 2026-12-11; decisions through D-513 |
| Authority | D-019 restoration, D-200 packet registration, D-212 incident repair, D-370 required CI, D-497 release proof without date gates, D-509 computed P0 |

## 1. Human moment and 10/10 precheck

A seeker returns to saved work, a verified referrer opens a private request, and
an administrator checks the service. They want continuity and accurate access;
they fear lost progress, exposed identity and a service falsely called healthy.
Human: reduce uncertainty (Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`) by
restoring the existing readiness contract and preserving their saved state.
They would thank us for a repair whose safety checks remain effective.

10/10 means repeatable startup on the actual supported MySQL schema, truthful
validating/failed/ready states, and correct retry/recovery without schema writes.
Every audience, keyboard/screen-reader user, supported language, desktop/phone,
country and direct/saved-link entry keeps the existing flow. Empty, error, slow
and offline states never imply successful authentication or healthy readiness.
No UI changes are registered. If diagnosis requires auth changes, amend scope
first and prove each affected signed-in journey at 1280/390 with captures.
This repairs the foundations supporting L6 saved progress; no new funnel event
is needed. Measure failed boot checks, canonical readiness and auth/admin smoke.

## 2. Evidence and uncertainty

Evidence as of 2026-12-11, approximately 12:00 UTC; [public diagnostic update](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2509#issuecomment-7620147381).

- Canonical `https://skipwait.me/api/health/ready` returned HTTP 503,
  `state: failed`, on `82f16f0f82bda20b288bf3a02408d9160fb7973c`.
- Failure started after `40faf837f87b1a15a6df226754ad7b2f8243bf7f`
  ([#2151](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2151), per-device
  sign-out): [failed deploy 48753644610](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48753644610).
  The `82f16f0f` deploy and retry also failed:
  [48757073131](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48757073131),
  [48765503696](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48765503696).
  This sequence does not identify the failing validation or its root cause.
- Main `590e0bf78d` has [green CI 48775079616](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48775079616),
  but its delta from `82f16f0f` is docs-only and contains no readiness repair.
- `/api/health/latency` completed SELECT round trips and reported
  `lowerCaseTableNames: 1`. Connectivity is not application-schema readiness.
- The reserved-alias `CURRENT_SCHEMA` theory is **disproven as a general MySQL 8
  parse issue**: the exact SELECT parsed on existing localhost MySQL 8.0.43.
  Its metadata read against `information_schema` returned zero rows; this proves
  parsing only, not the application schema or production-version compatibility.
- With application DB environment variables cleared, the existing
  `server/schemaReconcile.test.ts` run passed 109 tests. Execution is stubbed;
  this is not a real-MySQL schema proof. An alias-only guess is unsupported.
- Later Dec 11 read-only production [db-rehearsal 48780628176](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48780628176)
  succeeded on main `590e0bf78d`; visible engine, columns, indexes, named checks
  and FK match. Batch `CHECK_CLAUSE` displays escaped quote delimiters, e.g.
  `_utf8mb4\\'logout\\'`; batch transport also escapes backslashes, so raw driver
  bytes remain unconfirmed. `normalizeCheckClause()` (`server/schemaReconcile.ts:1287`)
  accepts `_utf8mb4` immediately before a quote, not a backslash before that
  delimiter; immutable migration 0135 removes `CHAR(92)` before check comparison.
  A normalization mismatch is a candidate, **not a confirmed root cause**:
  establish the exact admin failed check or raw driver values before choosing a fix.
- Incident #2509 remains open and unassigned. Registration claims no runtime
  owner, implementation, fix, recovery dispatch or restored readiness.
- Registered-carrier contributions by GPT-6.1 Sol · 16d8 are retained in claim
  `954e0d4f9`, ownership record `4db7e70c2` and diagnostic scope amendment
  `86a418e8e`. GPT-6.1 Sol · d91e took over in `74b5a941d`; this does not
  discard the prior diagnosis or controls.
- Accepted [#2516](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2516)
  predecessor work by GPT-6.1 Sol · 4042 is published on
  `agent/bug/2509-p0-api-readiness-fails-during-session-revocation-schema-validation`
  at `0b128659e3918563c24d4ff9cd3fb44b1e285316`. Its incident evidence records
  the repair, unit regressions and actual-validator MySQL E2E results, with
  `lower_case_table_names=2` locally. Preserve that source and evidence through
  a separate history-preserving merge after the main merge is committed.
  Those recorded results do not prove the newly integrated tree, production
  case mode 1, protected reconciler diagnosis or canonical restoration.

Read-only source boundaries at this base: `validateSessionRevocationsSchema`
and `reconcileSchema` in `server/schemaReconcile.ts`; the latter checks the full
schema and catches validation errors without marking readiness true.
`server/healthRoutes.ts` projects those states; no health-response defect is
established. Existing migration tests do not by themselves prove boot reconcile.

## 3. Prerequisites and bounded target scope

Before choosing a patch, obtain the sanitized `firstError` and failed result keys
from existing protected `GET /api/admin/schema/reconcile`, or a closed driver
code from the existing safe `[schema-validation]` diagnostics. Confirm the
release SHA; obtain production MySQL version and `sql_mode` if material.
Keep credentials, raw SQL errors, database/customer data and private captures
out of public comments. Use established secure operator diagnostics; create no
public diagnostic endpoint, secret, account or authentication bypass.

**Technical execution scope amendment under D-200, 2026-12-11 (before
implementation).** The existing workflows cannot return production reconciler
failed result keys or call the protected admin GET: `live-qa.yml` explicitly
excludes `/admin`, while `db-rehearsal.yml`'s `session-revocations-check` runs
metadata SQL without the actual `reconcileSchema()`. The successful rehearsal
in §2 therefore leaves both the failed validation and raw CHECK bytes unproven.
Extend the existing DB rehearsal workflow with a metadata-only
`schema-reconcile-check` mode using only its current NEW DB repository
configuration and secrets. This reversible, read-only incident tooling is an
execution amendment, not a new numbered owner decision. Its guarded runner
fulfills the protected-diagnosis prerequisite above by obtaining the actual
failed statement keys or a closed driver code **before choosing any patch**;
scope registration alone does not fulfill it.

The diagnostic implementation must enforce all of these controls:

- Execute the current actual reconciler from the exact pushed commit in an
  isolated process. Acquire one mysql2 connection and run
  `START TRANSACTION READ ONLY`; route all reconciler SQL through that connection
  via the wrapped singleton database handle's `execute`. Apply a bounded metadata
  SELECT guard on a database-enforced read-only transaction, supporting the
  current queries with bounded allowlists of metadata catalogs and known SQL
  routines, plus source-known table-name parameters. Retain query-count and time
  limits without copying each current query into a separate SQL template. Reject
  non-SELECT statements, multi-statements, comments, file operations, locking
  reads, unapproved routines and application tables before calling the driver,
  with only the exact singleton-read exception below. The four harmless
  `getDb()` `SELECT 1` warmups occur before the wrapper and are not intercepted.
- Read schema metadata only, except for the existing reconciler's bounded
  `reasonsCoachControl LIMIT 2` singleton validation when its current checks
  require it. That is the sole application-row read exception; never print its
  values. Never read session receipts, users, customer records or other app rows.
- Emit only a strictly validated report: `ready`/`failed`, statement keys and
  closed allowlisted error codes, `VERSION()`, `sql_mode`,
  `lower_case_table_names`, and `HEX(CHECK_CLAUSE)` for exactly
  `session_revocations_user_ck`, `session_revocations_uuid_ck` and
  `session_revocations_reason_ck`. Suppress raw module/driver logs and errors,
  stacks, CHECK text, singleton values, secrets, hosts and the database name.
  Unrecognized failures map to a fixed closed code, never an error message.
- Prove the finite query guard and output redaction with focused tests before a
  manual branch dispatch. A read-only dispatch may run this mode on that exact
  tested, pushed commit using the existing secret transport. Production mutation
  release gates remain unchanged; this mode cannot migrate, deploy or alter
  readiness. No new public route, account, auth method, key, environment binding,
  schema, setting, payment or dependency change is authorized. Original migration
  0135 remains immutable.

**Predecessor integration scope amendment under D-200, 2026-12-11 (before
integration).** Add the published `e2e/session-revocation-schema.e2e.ts` and
`docs/qa/incident-2509.md` to integrate accepted #2516 source and evidence on
this registered carrier. Retain the diagnostic paths and controls above.
Merge main `aad762a7fbe38aea9de61a87c880f628668f80c1` first without rewriting
history, commit it, then merge predecessor head
`0b128659e3918563c24d4ff9cd3fb44b1e285316` separately. This scope amendment
itself edits no runtime source and claims no new test or release result.

**Diagnostic helper scope amendment under D-200, 2026-12-11 (before
implementation).** Add only `scripts/schemaReconcileDiagnosticGuard.ts` for
the bounded SQL lexer/allowlist, `scripts/schemaReconcileDiagnosticGuard.test.ts`
for rejection/acceptance proof and `scripts/schemaReconcileDiagnosticReport.ts`
for the strict closed safe report. Keep guarded execution, SQL admission and
report contracts individually below 300 lines under AGENTS.md; the existing
`schemaReconcileDiagnostic.ts` and its test remain the runner and runner tests.
All helpers implement only the existing read-only mode and controls above;
this split grants no additional authority or broader file ownership.

Editable runtime-task paths after these amendments, and no others:

- `@server/schemaReconcile.ts`: the proven validation boundary only.
- `@server/schemaReconcile.test.ts`: focused regressions and existing controls.
- `@e2e/session-readiness.e2e.ts`: new real-MySQL boot-reconcile regression.
- `@e2e/session-revocation-schema.e2e.ts`: published actual-validator regression from #2516.
- `@docs/qa/incident-2509.md`: published predecessor diagnosis, contributions and proof.
- `@docs/plans/P0-2509-readiness.md`: status, diagnosis, commands and proof.
- `@docs/BUGFREE_GATE.md`: current incident and verified recovery truth.
- `@.github/workflows/db-rehearsal.yml`: the guarded read-only diagnostic mode.
- `@scripts/schemaReconcileDiagnostic.ts`: guarded read-only diagnostic runner.
- `@scripts/schemaReconcileDiagnostic.test.ts`: runner and output-redaction proofs.
- `@scripts/schemaReconcileDiagnosticGuard.ts`: bounded SQL lexer and SELECT allowlist.
- `@scripts/schemaReconcileDiagnosticGuard.test.ts`: SQL rejection/acceptance proof.
- `@scripts/schemaReconcileDiagnosticReport.ts`: strict closed safe report contract.
- `@docs/plans/assignments.json`: this row's scope/status only; preserve every other row.

Read only: `server/healthRoutes.ts`, `server/privateReferralRoutes.ts`,
`server/_core/index.ts`, `server/_core/sdk.ts`, `drizzle/schema.ts`,
`drizzle/deploy/0135_session_revocations.sql`, `e2e/playwright.config.ts` and
`docs/DEPLOY.md`. Applied migrations, including 0135, are immutable.

If exact diagnosis needs any different target or mandated current-doc update,
inspect it, document the reason and explicitly amend packet/row scope before
editing; no speculative broad ownership is granted here. If schema truly
drifts, use a separately scoped new additive migration through the authorized
migration-first path and verify it before schema-dependent code lands.

## 4. Repair plan and controls

1. Recheck current main, incident evidence and ownership through the normal
   picker. Securely identify the failed validation/closed code before a fix.
2. Reproduce that exact root cause red first in `e2e/session-readiness.e2e.ts`
   using isolated local MySQL with the matching application schema, production
   case mode (`lower_case_table_names=1`) and material version/SQL-mode behavior.
   Execute the actual boot reconciler and SQL; do not replace execution with
   fixtures, inspect only migration metadata, or accept a skipped test as proof.
3. Make the smallest evidence-supported repair in `server/schemaReconcile.ts`.
   Preserve SELECT-only startup, complete strict validation, same-schema owner
   FK and exact target/actions, indexes, enforced CHECK expressions, columns,
   identity/session-revocation behavior and immutable migration 0135.
4. Prove valid deployed schema passes, intentional schema drift still fails,
   driver errors cannot mark readiness true, and retry/recovery remains sound.
   Preserve uniqueness/ownership, cross-schema rejection and revocation controls.
   No blanket bypass, swallowed errors, weakened tests, boot DDL or forced-ready
   health response. No legal, pricing, secret, account or sign-in-policy change.
5. Record sanitized before/after evidence and update only affected current-doc
   truth after the final scope is established. Missing diagnosis or real-MySQL
   reproduction leaves the repair unverified; report that exact prerequisite.

## 5. Verification, deployment and rollback

For this docs-only registration: parse JSON, `parseDecisionRegister` plus
`validateAssignments`, compute the new row's P0, prove `releaseFixTasks`
recognizes #2509, preserve existing row content/order and canonical two-space
JSON, and run `git diff --check`. No runtime suite/build is registration proof.

For the later runtime repair, retain red/green outputs and run:

- `pnpm vitest run server/schemaReconcile.test.ts` and affected existing
  auth/admin/schema suites without weakening any assertion.
- `pnpm exec playwright test --config=e2e/playwright.config.ts session-readiness.e2e.ts session-revocation-schema.e2e.ts`
  against the isolated prepared local MySQL; record version/case mode/SQL mode.
- `pnpm check`, `pnpm build`, and the applicable required gate from
  `docs/BRIEF.md` after latest-main integration.

Land through a protected PR with exact-head required CI and green main CI
(D-370); no independent review/model gate or direct-main push. Keep incident
repair association in the row note; registration neither closes #2509 nor
waives the red-release hold. Runtime deploy follows `docs/DEPLOY.md` and the
target's own green-main release gate, serialized writers and migration checks.

Done requires canonical exact-SHA HTTP 200 `state: ready`, expected active
Worker/container identity, direct Worker `workers.dev` HTTP 404, and appropriate
no-money seeker/referrer authentication and admin smoke. If auth is affected,
include affected signed-in desktop/phone journeys and captures. Then record
proof in this packet/BUGFREE_GATE and close #2509. Never close at registration.
No calendar date, watch period or second release word gates completion (D-497);
post-release Sentry/watchdog monitoring continues afterward.

Rollback uses the existing `rollback.yml`/`docs/DEPLOY.md` path with an exact
known-good schema-compatible target and its CI/identity checks; no readiness
bypass, destructive DDL, migration edit or Container application deletion.

## Status

- `P0-2509-readiness`: done — 6b36b7311 — DeepSeek V4.1 Flash 1214 · 9291 — 2026-12-22 — branch agent/architect/p0-2509-readiness. Verification re-sync (D-986): PR #2517 merged as `6b36b7311` (head `fa4fa946d`, 2026-12-11T17:44:16Z); live API `https://skipwait.me/api/health/ready` answers HTTP 200 `state: ready` on `57b2d2097` (on main, includes the merge); deploy API run 51032570965 deployed target `57b2d2097`, passed "Verify administrator sign-in gate", "Verify active Cloudflare container release" and "Assert production serves the commit this run deployed", and set the `api-runtime` tag to `57b2d2097`; direct Worker `https://skipwaitmanus.ayodhya-711.workers.dev/api/health/ready` answers 404; live QA (signed in) run 51033101043 signed in as seeker, referrer and employer and visited the routes (200 ok); incident #2509 is closed (2026-12-13T05:52:15Z).
- `P0-2509-readiness`: in progress — takeover by GPT-6.1 Sol · d91e — 2026-12-11 — branch agent/queue/p0-2509-readiness; main aad762a7 integrated in 0f8b5e3a1, published #2516 source 0b128659 integrated in staged history-preserving merge pending primary commit; focused five-file suite passed 193 tests (69.46 s), typecheck exited 2 on out-of-scope goal-ui/content.json imports and CompanyClaim.tsx implicit-any; protected diagnosis, integrated real-MySQL regression, global typecheck and release proof pending.

# SESSION-per-device: signed in on every device, for as long as possible (D-437)

> Read `docs/BRIEF.md` first. Two Tier 1 rows through the picker: `SESSION-revocation-migration`, then `SESSION-per-device-signout`.

## Status
SESSION-revocation-migration: 0135 applied in production run 46858202489 / job 143383617195; independent migration-ledger checksum and post-create schema readback remain unverified. December 2 local proof: 21 migration checks, typechecks and 27 Vitest pass — GPT-6.1 Sol · a035.
SESSION-per-device-signout: local tests-only WIP checkpoint — GPT-6.1 Sol · 3879 — 2026-12-05 — 0135 applied in run 46858202489 / job 143383617195; independent ledger checksum and post-create shape remain unverified; no implementation in this checkpoint, not ready for a pull request. Later takeover is recorded below.

### December 5 read receipt and migration prerequisite

Read receipt: current main `217dc274a`, task branch `agent/queue/session-per-device-signout` at `0c9142909`; source instructions and decisions D-437–D-468 checked for this tests-only checkpoint. The older picker repair [PR #1782](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1782) already landed; do not repeat it. This records existing task execution, not a new owner decision or release permission.

Production evidence supplied by the parent: migration [PR #1942](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1942), [comment 7342917077](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1942#issuecomment-7342917077), [CI run 46858202625](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46858202625), and [production migration run 46858202489 / job 143383617195](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46858202489/job/143383617195) record application of `0135_session_revocations.sql`. Expected SQL SHA-256: `cad42392a793ffc99248ca3e423c5cac992243c5ea2ccb9638666abf76d98187`. Application evidence does not establish the independent ledger/checksum and post-create shape readback required below.

**Next prerequisite:** through the existing protected NEWDB transport, perform SELECT-only production reads of the migration ledger and `information_schema`. Record that 0135's applied checksum matches the digest above, then verify the actual base table and InnoDB engine, exact column types/defaults/nullability/extra attributes and binary UUID collation, complete primary/user BTREE indexes, restrictive same-database user foreign key, and named enforced UUID/user/reason checks against the frozen contract below. Missing or incompatible evidence keeps schema declarations, readiness and runtime implementation pending. Do not repeat the migration or change production data to obtain this proof.

This worker cannot perform that readback: existing routes provide insufficient metadata, no database credentials are available locally, and GitHub API reads returned 403. Keep the prerequisite explicit until the SELECT-only protected transport produces independently recorded checksum and metadata evidence; no bypass or new runtime is authorized here.

### Red-first SDK evidence (December 5, 2026)

`PATH=/usr/local/bin:$PATH pnpm vitest run server/_core/sdk.perDevice.test.ts --maxWorkers=1` completed **before the hosted-SID fixture correction**: exit 1, **9 failed / 3 passed (12 tests)**, duration 5.62 s. Collection succeeded. Failures reproduced account-wide logout, missing stored-chain enforcement, global revocation during renewed-cookie logout, absent legacy UUID, accepted malformed SSID, 30-day issuance/renewal and premature idle expiry, and swallowed logout read/write failures. Independent login chains, explicit global cutoff and daily provenance-preserving renewal passed.

The corrected fixtures give A/B distinct cookie-only session chains; only the 366-day provenance test explicitly supplies a hosted SID. The explicit global-reset control remains. Retained log `sh_2469f90910026c2Bg51bUq91Cf.out` confirms the corrected focused run of `pnpm vitest run server/_core/sdk.perDevice.test.ts --maxWorkers=1`: **9 failed / 3 passed (12 tests), 4.39 s**, with the same nine behavior gaps above. No repeat Vitest run was made for this evidence correction.

The combined command was interrupted after `pnpm check` started `tsc --noEmit`, with no completion or exit status. This final correction attempted `PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin pnpm check` once in the background with a 120-second limit; the tool returned `opencode-pty request timed out` without a completion or exit status. Typecheck remains **unverified**; no retry or further environment debugging was performed.

The parent reports later task-remote takeover by GPT-6.1 Sol · 67b9 at `d67e614d9`. Preserve this local test/packet checkpoint separately and reconcile its tests as source material, not ownership or implementation authority. This checkpoint contains no runtime, schema or readiness implementation; it is WIP, not green acceptance or release proof.

## 10/10 precheck (D-437 (4))
**What a person expects:**
- Signed in on laptop and phone at once.
- Signing out on the phone leaves the laptop signed in.
- Never asked to sign in again on a device they use.
- If a device is lost, one tap in Settings signs out everywhere.

**What would break trust:**
- Being signed out unexpectedly.
- A signed-out device that still works.
- A stolen cookie that outlives a password reset.

### Sign-out 10/10 checklist (D-437/D-438; proof pending)
- **People and entry paths:** seekers finishing requests, referrers reviewing and administrators managing the service keep simultaneous desktop/phone sessions through every permitted sign-in method. Each chain is independent; renewal preserves the original authentication time, credential and method, without weakening referrer work-email proof or founder access.
- **Security and continuity:** sign-out ends that chain, including original, renewed and legacy cookies; a stolen replay never regains access. Explicit all-device revocation, password reset, suspension and administrator action still end every chain. Missing legacy chain IDs derive one stable UUID; malformed supplied IDs are refused.
- **Persistence and recovery:** revocations survive process changes; storage failures fail closed for access and remain distinguishable from an unauthenticated/revoked cookie at logout. Offline or failed sign-out never claims completion; a truthful error offers a safe retry that affects only the intended chain.
- **Lifetime and proof:** 365-day idle JWT and cookie lifetimes match, with daily renewal preserving provenance beyond a year. Signed-in seeker/referrer/admin journeys, slow/offline recovery, keyboard and screen-reader use, supported languages and 1280/375 captures remain required. This checklist and the SDK regressions are test/planning work only; production migration ledger/checksum/schema readback precedes schema, readiness and runtime implementation.

### Migration-only 10/10 precheck (D-437/D-438)
Acceptance defined before implementation in checkpoint `01c33210a`; local migration evidence follows below, not production or journey proof:
- **User moment:** a seeker returns to finish a request, a referrer returns to review, or an administrator returns to manage the service. The additive migration must leave their sessions, permissions and journeys unchanged across every supported language, keyboard and screen-reader use, device, entry path and country, including slow or offline networks. No UI or auth behavior is activated here.
- **Empty, populated and repeated apply:** clean-schema creation and repeated application, including populated replay, must preserve every existing revocation and user without deleting or reviving any session or changing users. A replay must never reassign a session chain to another owner.
- **Schema contract:** verify valid column types, nullability, primary-key uniqueness, the user index, timestamp precision compatible with application timestamps, and key/ownership constraints against the actual schema. The implementation contract below finalizes the foreign key, reason and enforced checks without changing authentication.
- **Privacy and trust:** no raw tokens, cookies, credentials or email addresses in the table, fixtures, logs or verification evidence; only the required session-chain identifier and revocation metadata. Preserve sign-in methods, referrer work-email proof and founder access.
- **Visible failure:** an unavailable database or incompatible schema must visibly fail migration/verification, never be reported as success or permit the dependent auth activation. Leave existing auth behavior unchanged and record a safe retry or forward-fix path without deleting revocations.
- **Proof boundary:** `SESSION-per-device-signout` owns the signed-in desktop/phone journeys for each audience and the slow-network/offline sign-out and retry behavior. Those journeys, accessibility/language behavior and live screenshots are not proven here; D-438's dedicated QA and Hindi rows remain separate.

## Today (main, Dec 1 2026)
- `sdk.revokeSession` (used by `/api/auth/workos/logout`, `/api/auth/otp/logout` and dev logout) calls `db.revokeUserSessions`. That moves `sessionsValidAfter` on the user and on the canonical person, so every device is signed out.
- WorkOS logout also revokes every hosted session for every subject (`revokeHostedSessions`).
- `ACCESS_TTL_MS` is 30 days, sliding (renewed once a day while in use).

## Rows
**SESSION-revocation-migration.** An additive table `sessionRevocations`:
- columns `sessionChainId` (the token's `ssid`, primary key), `userId`, `revokedAt` and `reason`;
- an index on `userId`;
- idempotent, applies twice cleanly, and is verified in production before the next row lands.

### Migration contract and reservation (0135)

**Finalized reservation: 0135.** `drizzle/deploy/0135_session_revocations.sql`, paired with `e2e/session-revocation-schema.e2e.ts`, on this row's branch. Before SQL creation, fresh main `f247678831dcfde89b7be8232a5d21750e4dba15` ended at 0134; all 98 open PR file lists, including paginated files for #1932, had no competing migration. Rechecked against the same main on December 2 at 09:30 UTC; fresh main `b60f64b55e19a1d616b8da6957a017fa45733a5f` still ends at 0134. Recheck main/open PRs immediately before integration. Local SQL SHA-256: `cad42392a793ffc99248ca3e423c5cac992243c5ea2ccb9638666abf76d98187`.

| Column | Final contract |
|---|---|
| `sessionChainId` | `CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL`, primary key; the app token's `ssid`, never `jti`, WorkOS `sid`, a token or cookie. |
| `userId` | Signed `INT NOT NULL`, positive via `session_revocations_user_ck`; `session_revocations_user_idx (userId)`; `session_revocations_user_fk` references same-database `users(id)` with `ON DELETE RESTRICT ON UPDATE RESTRICT`. |
| `revokedAt` | `DATETIME(3) NOT NULL`, supplied by the application in UTC, with no default, database clock or automatic update. |
| `reason` | `ENUM('logout') NOT NULL`; `session_revocations_reason_ck` requires `reason = 'logout'`, including rejection of non-strict empty-enum coercion. |

`session_revocations_uuid_ck` matches the existing SDK validator exactly: `^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`. It accepts lowercase versions 1–8 with the existing variant bits, not arbitrary strings, uppercase, nil or max UUIDs. The global primary key permits multiple chains for one user but refuses a duplicate chain for either the same or another owner. Global reset, suspension, administrator and all-device revocation continue to use the existing global cutoff, not additional table reasons.

**Preflight and scope:** SELECT-only `information_schema` inspection checks the base table/InnoDB engine, exact columns/defaults/nullability/extra attributes, binary UUID collation, complete visible BTREE indexes, restrictive same-database FK and named enforced check expressions. Missing or partial metadata is not permission to repair. An incompatible existing table raises `ER_INVALID_JSON_TEXT_IN_PARAM` before `CREATE TABLE IF NOT EXISTS`; there is no ALTER, backfill, user/cutoff write, cleanup, token storage or activation. Compatible empty and populated retries retain all rows. No schema manifest is required. This supports continuity of saved progress (loop L6); this slice changes no user-facing flow or analytics.

**Apply, retry and forward fix:**
1. Require the protected exact-head CI and guarded production migration path; verify the applied SQL checksum and schema metadata before any schema-dependent code lands or activates. Local proof and a reserved number are not production application proof.
2. On connection failure or lost response, retry the same unchanged file through the guarded runner. An absent table is created; a compatible existing table is retained. Never delete a receipt to make a replay succeed or reassign its owner.
3. On drift, stop the dependent runtime release, retain the table and all receipts, inspect the mismatch read-only and register a separately numbered, reviewed forward fix. Do not silently ALTER the table or rewrite an applied migration/checksum.
4. Rollback means retaining this additive storage while the existing auth implementation remains in use; never DROP the table, delete revocations, reset cutoffs or restore old sessions.

**Schema ownership handoff (D-200/D-314/D-370):** this migration stays SQL-only; inspected `drizzle/schema.ts` and `server/schemaReconcile.ts` remain unchanged. The dependent sign-out row explicitly owns the matching declaration/readiness work below, implemented only after recorded production migration proof. Keeping unused declarations with their first consumer avoids two-PR churn; this is execution scope/ownership clarification, not a new product decision.

### Local verification (December 2, 2026)

The DB-only temporary Playwright config omits the app web server. Every database test creates only its own random localhost `sw_session_*` database on the shared localhost service and closes connections/drops that database in nested `finally` cleanup; no existing application database is selected; no service is started, stopped or reconfigured; no global sweep is used. Fixtures contain only fictional numeric owners and UUIDs. The temporary config is removed after the focused runs.

| Actual command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Existing locked dependencies installed; first 120-second attempt timed out, retry succeeded. No dependency/lockfile change. |
| `pnpm exec playwright test -c e2e/playwright.config.ts session-revocation-schema.e2e.ts --list` before creating SQL | Red first: exit 1, `Error: ENOENT: no such file or directory, open '…/drizzle/deploy/0135_session_revocations.sql'`, at `session-revocation-schema.e2e.ts:7`; `Total: 0 tests in 0 files`. SQL is loaded at module scope, so this proof needed no MySQL. |
| Same collection command after SQL | Exit 0; `Total: 21 tests in 1 file`. |
| `pnpm exec playwright test -c /private/tmp/opencode/session-revocation-a035.playwright.config.mjs` | Final run: **21 passed (10.1s)**, comprising one static and 20 real local-MySQL tests. |
| `pnpm check` | Passed. |
| `pnpm exec tsc --noEmit --strict --target esnext --module esnext --moduleResolution bundler --esModuleInterop --skipLibCheck e2e/session-revocation-schema.e2e.ts` | Passed; separately checks the e2e file outside the normal tsconfig include. |
| `bash scripts/lint-deploy-migrations.sh` | Passed. |
| `pnpm vitest run server/schemaDeployGuard.test.ts server/schemaReconcile.test.ts --maxWorkers=1` | **27 passed**, two files. |
| `git diff --check` | Passed. |

Coverage includes empty and populated apply-twice, unchanged users/canonical-person cutoffs, millisecond preservation across UTC/+05:30/−07:00 sessions, all SDK UUID versions/variants, multiple chains and cross-owner duplicate refusal, exact column/index/FK/check metadata, nulls, invalid UUID/time/reason/owner values, non-strict ENUM coercion and FK delete/update restriction. Thirteen drift cases plus an incompatible table prove visible refusal without changing rows or DDL.

Failures encountered and resolved, not hidden: the initial static assertion mistook `REPLACE(...)` and FK clauses for mutation; its replacement checks SQL statement constructs and has unsafe/safe regression examples. The first complete DB run had 20 passes and one fixture error: MySQL forbids `ON UPDATE CASCADE` on checked `userId`. That fixture now changes only the update rule to valid `NO ACTION`, isolating drift from the exact `RESTRICT` contract without removing the positive CHECK or weakening the refusal assertion. No SQL contract change was needed after real execution.

**Remaining proof:** December 5 application/CI evidence is recorded above; independent production migration-ledger checksum and post-create schema readback remain unverified. The dependent sign-out row implements declaration/readiness and runtime only after that proof. No full suite/build was run in this worker slice. Signed-in seeker/referrer/admin desktop/phone journeys, accessibility/language behavior, slow/offline sign-out/retry and live screenshots belong to the next child and D-438 QA/language rows, not this local migration proof.

**SESSION-per-device-signout.**
- **Schema/readiness:** owns the `sessionRevocations` export in `drizzle/schema.ts`, matching the frozen 0135 SQL, and its SELECT-only readiness contract in `server/schemaReconcile.ts`; implement only after recorded production migration apply/checksum/schema proof.
- **Sign-out:** writes this session's chain id to `sessionRevocations`, and revokes only this device's WorkOS hosted session (the token's `sid`). `verifySession` refuses a revoked chain, and renewal keeps the chain id.
- **Unchanged:** password reset, suspension, admin action and Settings → "Sign out of all devices" still move `sessionsValidAfter` and end every session.
- **Session length:** `ACCESS_TTL_MS` becomes 365 days, with the same daily sliding renewal and matching cookie `maxAge`.
- **Tests (red first):**
  - signing out on device A leaves device B signed in;
  - a revoked chain is refused even with a valid signature;
  - renewal does not resurrect a revoked chain;
  - revoke-others and password reset still end every session;
  - a token older than 365 days is refused.
- **Journey:** two browser contexts (one desktop, one phone viewport) on the same account.
- **Captures:** at 1280 and 375.

## Unchanged
- Sign-in methods and the founder-locked login rule.
- Referrer work-email proof for referrer actions (D-057, D-245).
- Founder access (D-400).

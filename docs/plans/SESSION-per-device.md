# SESSION-per-device: signed in on every device, for as long as possible (D-437)

> Read `docs/BRIEF.md` first. Two Tier 1 rows through the picker: `SESSION-revocation-migration`, then `SESSION-per-device-signout`.

## Status
SESSION-revocation-migration: production migration proof recorded — migration 0135 applied in [PR #1942 / run 46858202489](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46858202489); checksum confirmed by [run 47493615159](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47493615159). The read-only metadata check passed at this task head in [run 47620210685](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47620210685): `sessionRevocations` is InnoDB with the exact `CHAR(36)` ascii_bin UUID, `INT` user, `DATETIME(3)`, `ENUM('logout')`, primary key and user index, three enforced checks, and same-schema `users(id)` FK with RESTRICT/RESTRICT. This is schema evidence only; auth behavior and live journeys remain unverified.
SESSION-per-device-signout: route repair checkpoint — Cline GPT-6 · b9bd — 2026-12-09 — [PR #2151](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2151), continuing `2e7bfacab` and main `2241271122`; caller-only WorkOS cleanup with cookie-preserving retry (3 regressions red first), password/session fixture compatibility, merged schema checks and two collected browser journeys. Typecheck, 161 schema/reset/WorkOS tests and 32 password/freshness tests pass; full suite has local failures, build cannot resolve the existing shared Devanagari package, and CI, real-MySQL/browser execution, captures and canonical release remain unverified. Make-green takeover — Claude Code · db76 — 2026-12-11: the branch had no CI on its tip and conflicted with main; merged main (two parents), kept both sides in `server/_core/otpLogin.test.ts` (main's typed `checkCode` with this row's step-up revocation mock) and `server/schemaReconcile.test.ts` (this row's sessionRevocations readiness checks with main's coach-storage tests), re-applied this row's `owns` line to main's registry; 41 suites / 957 tests and `tsc` pass locally. Then: CodeQL's missing-rate-limiting alert on the rewritten `/api/auth/workos/logout` got an in-process 60-a-minute per-address allowance (429 in plain words before any session or provider work; CodeQL recognises only npm limiters, so its alert may stay open, and adding one needs the owner's approval), and the `ssid` check in `server/_core/sdk.ts` keeps the 0135 migration's exact literal pattern that `e2e/session-revocation-schema.e2e.ts` pins. CodeQL then flagged the referrer's `/api/auth/otp/logout` the same way: both sign-out routes now spend one shared allowance from `server/_core/signOutLimit.ts` (60 a minute per address, `no-store`, the same plain 429 before any step-up or session work; red-first regression in `server/_core/otpLogin.test.ts`). CodeQL still cannot see an in-process limiter, so its two alerts may stay open until the owner dismisses them as mitigated or approves an npm limiter.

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

**Sign-out precheck (acceptance, unverified):** For seekers, referrers and administrators, prove laptop and phone legacy/renewed sessions together: same-device logout blocks replay and renewal, the other device persists, and password-reset, suspension, admin and explicit all-device cutoffs remain. DB/network failures refuse completion with a visible retry; logs contain no tokens, PII or hosted `sid`. Desktop 1280 and phone 390/320 journeys stay unchanged for keyboard/screen-reader users and every supported language, entry path and country, including slow/offline networks; empty/error states never claim unconfirmed sign-out. Production migration apply/checksum/schema evidence is recorded above. This schema/readiness slice follows that prerequisite; auth behavior and live acceptance remain unverified.

**Human:** A seeker returning to a request, a referrer returning to review, or an administrator returning to manage the service wants continuity and control, fears lost progress or lingering access, and expects logout on one device to leave the other usable. Apply [Fogg's effort reduction and Hirsh, Mar & Peterson's (2012) uncertainty reduction](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here): avoid repeated sign-in work and state whether logout completed or needs a retry. They would thank us for predictable control and honest recovery.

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

**Schema ownership handoff (D-200/D-314/D-370):** migration 0135 remains unchanged and SQL-owned. At the migration-only slice, `drizzle/schema.ts` and `server/schemaReconcile.ts` were unchanged; the dependent sign-out row owns and now adds the matching declaration/readiness work below, after the production migration proof recorded in Status. Keeping unused declarations with their first consumer avoids two-PR churn; this is execution scope/ownership clarification, not a new product decision.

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

**Remaining proof:** the applied migration, checksum and read-only schema metadata are verified as recorded in Status. Exact-head CI for this schema/readiness change remains pending; auth behavior, signed-in seeker/referrer/admin desktop/phone journeys, accessibility/language behavior, slow/offline sign-out/retry and live screenshots remain unverified and belong to the next child and D-438 QA/language rows. No full suite/build was run for the original migration-only worker slice.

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

## Status

- **SESSION-per-device-signout: built and closed as built — Instinct · 2026-12-23.** The row's behaviour was already on main; no source change was needed or invented. One device signing out writes an immutable session-chain receipt (`server/_core/sdk.ts:143-157`, `revokeSession` → `revokeSessionChain` in `server/_core/sessionRevocations.ts:37`) and never touches `sessionsValidAfter`, so a second device of the same person stays signed in. Every sign-out path uses it: `server/_core/otpLogin.ts:189`, `server/_core/workosAuth.ts:513` (which also revokes only that device's own hosted sid), `server/_core/devAuth.ts:151` and `server/routers.ts:32`. Sessions stay 365-day sliding with daily renewal (`server/_core/sdk.ts:10`, `server/_core/sessionRenewal.ts:9`). Global cutoffs remain explicit and separate: `revokeUserSessions` (`server/db.ts:588`) from password reset (`server/db.ts:1514`) and `POST /api/account/sessions/revoke-others` (`server/accountSessions.ts:225`). Pinned by `server/_core/sdk.perDevice.test.ts:97` ("refuses device A after logout while device B of the same person stays signed in") plus its revoked-chain, renewal, global-cutoff and 365-day cases. Local evidence on main `7e8eeda`: `server/_core/sdk.perDevice.test.ts`, `sessionRevocations.test.ts`, `sdk.session.test.ts`, `sdk.security.test.ts` and `hostedSessionRevoke.test.ts` — 5 files, 124 tests, all passing. Not executed here: `e2e/session-multi-device.e2e.ts` and the 1280/375 captures, which the browser journey row still owes.

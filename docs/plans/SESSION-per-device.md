# SESSION-per-device: signed in on every device, for as long as possible (D-437)

> Read `docs/BRIEF.md` first. Two Tier 1 rows through the picker: `SESSION-revocation-migration`, then `SESSION-per-device-signout`.

## Status
SESSION-revocation-migration: in progress — GPT-6.1 Sol · a035 — 2026-12-02 — branch agent/queue/session-revocation-migration; implementation and production application unverified.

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

### Migration-only 10/10 precheck (D-437/D-438)
Acceptance to prove during implementation, not proof from this docs checkpoint:
- **User moment:** a seeker returns to finish a request, a referrer returns to review, or an administrator returns to manage the service. The additive migration must leave their sessions, permissions and journeys unchanged across every supported language, keyboard and screen-reader use, device, entry path and country, including slow or offline networks. No UI or auth behavior is activated here.
- **Empty, populated and repeated apply:** clean-schema creation and repeated application, including populated replay, must preserve every existing revocation and user without deleting or reviving any session or changing users. A replay must never reassign a session chain to another owner.
- **Schema contract:** verify valid column types, nullability, primary-key uniqueness, the user index, timestamp precision compatible with application timestamps, and key/ownership constraints against the actual schema. Exact foreign-key behavior, reason values and SQL checks remain for the next implementation inspection; this checkpoint does not finalize them.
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

**Proposed migration reservation:** `0135`, pending an immediate fresh-main/open-PR recheck before creating the SQL and again before integration. Intended exact SQL/test paths are `drizzle/deploy/0135_session_revocations.sql` and `e2e/session-revocation-schema.e2e.ts`; this checkpoint creates neither. Inspect `drizzle/schema.ts` and `server/schemaReconcile.ts` for the matching schema/compatibility contract during implementation. **SQL first:** apply and verify the production migration through the guarded deployment path before schema-dependent `SESSION-per-device-signout` lands or activates; a reservation or green local check is not production application proof.

**SESSION-per-device-signout.**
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

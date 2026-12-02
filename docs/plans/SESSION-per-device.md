# SESSION-per-device: signed in on every device, for as long as possible (D-437)

> Read `docs/BRIEF.md` first. Two Tier 1 rows through the picker: `SESSION-revocation-migration`, then `SESSION-per-device-signout`.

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

## Today (main, Dec 1 2026)
- `sdk.revokeSession` (used by `/api/auth/workos/logout`, `/api/auth/otp/logout` and dev logout) calls `db.revokeUserSessions`. That moves `sessionsValidAfter` on the user and on the canonical person, so every device is signed out.
- WorkOS logout also revokes every hosted session for every subject (`revokeHostedSessions`).
- `ACCESS_TTL_MS` is 30 days, sliding (renewed once a day while in use).

## Rows
**SESSION-revocation-migration.** An additive table `sessionRevocations`:
- columns `sessionChainId` (the token's `ssid`, primary key), `userId`, `revokedAt` and `reason`;
- an index on `userId`;
- idempotent, applies twice cleanly, and is verified in production before the next row lands.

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

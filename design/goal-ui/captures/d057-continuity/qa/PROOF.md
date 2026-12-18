# D-057 continuity QA proof — first composed slice (2026-12-18)

Session `new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7c02`, branch `agent/queue/d057-continuity-qa`.

## What ran

- **Database:** local e2e MySQL 8 (`mysql://root:e2e@127.0.0.1:3306/skipwait`), already prepared with the deploy migrations. Fictional rows use a per-test `qa-continuity-<suffix>` suffix; cleanup by owned ids leaves zero fixture rows (`users/canonicalPeople/identityEmailOwners = 0`, no orphan intents).
- **Code under test (real modules, no mocks inside them):** `createContinuitySourceResolver`, `createReferrerPersonalLoginService` (`enabled: () => true` for the journeys, `() => false` for the rollback refusal), the real continuity/ownership/login stores, and `resolveLoginIdentity`. The WorkOS password/Google clients and mail sender are simulated at the dependency boundary (no network, no real inbox or provider); `identityLinkAudits`, aliases, owners, wallet and ledger rows are real MySQL.
- **Command:** `E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait pnpm exec playwright test -c e2e/.tmp-continuity.config.ts` (throwaway DB-only config, removed before commit).
- **Result:** `3 passed (33.3s)`.

## Exercised matrix cells (partial)

1. **Personal password link, one owner.** Start sends one link email; confirm sets the password once and commits one `personal_login.linked` result. Same canonical person/user/openId; `workos` + `workos_password` aliases for the same subject; `identityEmailOwners` row owned by the same pair; wallet and ledger unchanged; profile employer unchanged; replay returns the identical committed result with no extra alias/owner/audit rows; `resolveLoginIdentity` resolves the personal login to the same user/person.
2. **Refusals with unchanged data.** Wrong reset token refuses `proof_invalid` before password reset and changes no alias/owner/audit; a revoked session chain refuses the pending proof `reauth_required` and leaves the intent pending with no attachment; `enabled: () => false` refuses start `not_available` without sending mail.
3. **Google link method.** Start returns a WorkOS authorization URL carrying the bound state and sends no email; `completeGoogleLinkProof` refuses a missing source (`reauth_required`) and a wrong state (`proof_invalid`) before any provider exchange; with the exact state and simulated `GoogleOAuth` attestation it records `proven`, `attachPersonalLogin` commits `personal_linked`, the `workos` alias resolves by `resolveLoginIdentity` to the same user/person, and a replayed attach returns the same committed result.

## Not exercised in this slice (unverified; no completion claim)

- Real Google/provider capability and callback route/browser framing (the provider is simulated at the boundary); wrong-subject/cancellation provider failures are not all exercised.
- Two-connection races (P vs Q, explicit linking vs ordinary first login), crash/rollback between writes, response-loss recovery beyond the committed replay.
- Employment move/gap, policy refusal, old-employer/own-employer privacy, founder protection, Find/UI browser journeys at 1280/390/320, D-433 hand-back and captures.

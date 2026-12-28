# D-057 continuity QA proof — first composed slice and remaining matrix (2026-12-18 / 2026-12-19)

Session `new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7c02` (first slice, PR #1835) and
`DeepSeek V4.1 Flash 1214 · e3ce` (remaining matrix, branch `agent/queue/d057-continuity-qa-matrix`).

## What ran

- **Database:** local e2e MySQL 8 (`mysql://root:e2e@127.0.0.1:3306/skipwait`), already prepared with the deploy
  migrations. Fictional rows use a per-test `qa-continuity-<suffix>` suffix; cleanup by owned ids leaves zero
  fixture rows (`users/canonicalPeople/companies/companyDomains/intents/events = 0`).
- **Code under test (real modules, no mocks inside them):** `createContinuitySourceResolver`,
  `createReferrerPersonalLoginService` (`enabled: () => true` for the journeys, `() => false` for the rollback
  refusal), `createReferrerEmploymentService` with the real `handBackOldWorkTx`, the real continuity/ownership/
  login/employment stores, `assertReferrerEmploymentAccessTx`, `readEndedContinuityCredentialTx`,
  `readContinuityState`, `resolveLoginIdentity`, `assertNotOwnEmployer` with `drizzleOwnEmployerStore`, and
  `setUserSuspended`. The WorkOS password/Google clients, the OTP sender and the mail sender are simulated at the
  dependency boundary (no network, no real inbox or provider); `identityLinkAudits`, aliases, owners, employment
  events, requests, grants, posts, deliveries, links, notifications, wallet and ledger rows are real MySQL.
- **Command:** `E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait pnpm exec playwright test -c e2e/.tmp-continuity.config.ts`
  (throwaway DB-only config, removed before commit).
- **Result:** `13 passed (4.5s)` on the composed head; focused Vitest continuity suites `9 files / 199 tests`
  pass; `pnpm check` clean.

## Exercised matrix cells

1. **Personal password link, one owner.** Start sends one link email; confirm sets the password once and commits
   one `personal_login.linked` result. Same canonical person/user/openId; `workos` + `workos_password` aliases
   for the same subject; `identityEmailOwners` row owned by the same pair; wallet and ledger unchanged; profile
   employer unchanged; replay returns the identical committed result with no extra alias/owner/audit rows;
   `resolveLoginIdentity` resolves the personal login to the same user/person.
2. **Refusals with unchanged data.** Wrong reset token refuses `proof_invalid` before password reset and changes
   no alias/owner/audit; a revoked session chain refuses the pending proof `reauth_required` and leaves the intent
   pending with no attachment; `enabled: () => false` refuses start `not_available` without sending mail.
3. **Google link method.** Start returns a WorkOS authorization URL carrying the bound state and sends no email;
   `completeGoogleLinkProof` refuses a missing source (`reauth_required`) and a wrong state (`proof_invalid`)
   before any provider exchange; with the exact state and simulated `GoogleOAuth` attestation it records
   `proven`, `attachPersonalLogin` commits `personal_linked`, the `workos` alias resolves by
   `resolveLoginIdentity` to the same user/person, and a replayed attach returns the same committed result.
4. **Two-connection race for one personal email (item 3).** P and Q both start a password link for the same
   address, then confirm on two independent pool connections at the same time: exactly one commits, the other
   refuses `alias_conflict`; one `identityEmailOwners` row, one `workos` alias, one `personal_login.linked` audit,
   one committed intent; the loser has no alias/owner/audit and no mixed canonical user.
5. **Explicit linking vs ordinary first login (item 3).** P's Google attach and Q's `resolveLoginIdentity` race
   for one address: one owner row, one alias, the owner pair matches the winner, the loser gets no alias/owner
   row and no person has two canonical users.
6. **Response loss, replay and mid-transaction failure (item 4).** After a committed password link, the same
   owner-bound result returns from a renewed session with the switch off and after the intent TTL, with one
   provider reset; a real MySQL `BEFORE INSERT` trigger on `identityLinkAudits` fails the Google attach after the
   alias/ownership writes, the transaction rolls back (no alias, no owner, intent stays `proven`), and the resumed
   attach commits without a second provider exchange; an unknown provider outcome refuses `proof_expired` with no
   local success and no alias/owner row.
7. **Revocation, suspension, another account and expiry (item 5).** Another account cannot adopt the pending
   Google intent (`proof_invalid`); a revoked session chain refuses `reauth_required` before any provider
   exchange; suspension refuses `reauth_required` and unsuspending leaves the intent pending and usable; an
   expired intent refuses `proof_expired`; a stale interactive sign-in (20 minutes old) refuses `reauth_required`
   at source resolution; a renewed session with the same binding and a fresh sign-in works.
8. **Employment move and D-433 hand-back (item 6 + D-433).** With a linked personal password, P verifies a new
   employer through the real in-portal receipt: the move commits with disposition `{releasedUnaccepted: 3,
   reopenedAccepted: 1, retainedReferred: 1, revokedGrants: 2, closedPosts: 1, releasedAllocations: 3,
   cancelledDispatches: 2}`; the claimed, accepted-not-Referred, first-look and sibling-domain requests reopen to
   other verified employees and never the leaver; the Referred request stays `intro_made` with its grant revoked;
   the accepted ask's grant is revoked; the old-company post closes; pending/leased dispatch is revoked and the
   sent row is not recalled; old-company review links are consumed; the leaver's save is removed; one seeker
   notice per reopened request and one count-only leaver summary; the seeker wallet and ledger are unchanged;
   the profile moves to the new company; the old work alias is retired (`moved`, version 1); the new work alias
   is inserted; one `moved` employment event and one `employment.changed` audit; `assertReferrerEmploymentAccessTx`
   refuses the old company (`stale_employment`) and accepts the new company (version 1);
   `readEndedContinuityCredentialTx` reports the old work alias retired; `resolveLoginIdentity` with the old work
   email refuses `ACCOUNT_NOT_ACTIVE` (a recycled inbox never enters P's record); `readContinuityState` shows
   linked, verified at the new company, version 1, history `{acceptedCount: 2, referredCount: 1}`; replay of the
   same operation changes nothing more.
9. **Gap (item 7).** With a linked personal password, `enterEmploymentGap` commits a gap: profile work domain
   cleared, old work alias retired (`gap`), personal aliases kept, no current-company delivery, hand-back notice
   sent, old-company access refused, `readContinuityState` shows gap with history preserved. Without a usable
   personal login the gap refuses `personal_login_required` before any profile/alias/request/grant change.
10. **Old-work policy refusal (item 8).** An unclassifiable pending assignment at the old company refuses
    `active_referrals_require_policy`; profile, aliases, requests, grants, deliveries, slots, ledger and
    employment events are unchanged.
11. **Own-employer guard (item 9).** `assertNotOwnEmployer` blocks the current employer domain, its listed
    sibling domain and a subdomain; a replay with the same idempotency key returns without throwing; an
    unverified work email never blocks; another company's domain is allowed.
12. **Founder protection (item 10).** `setUserSuspended` refuses `FounderProtectedError` for the founder, a
    sibling row of the founder's canonical person and a separate person holding a verified alias with the founder
    address; the founder stays unsuspended and admin; self-service linking refuses the founder's canonical person
    with `identity_review_required` before any provider call or mail.
13. **Flags off (item 12).** With `enabled: () => false`, start refuses `not_available` with no provider call,
    mail or intent; a committed result still recovers with the switch off; after a move the retired credential
    stays retired and the ownership/alias rows stay durable.

## Not exercised in this slice (explicit named gaps; no completion claim)

- **Real WorkOS provider capability and callback route/browser framing** (the provider is simulated at the
  dependency boundary; real password/inbox and Google attestations, same-account later sign-ins, exact-release
  verification and the 24-hour Sentry watch remain the owner's release prerequisites in the release packet).
- **Find/Settings/record browser journeys at 1280/390/320 and captures (item 11):** the continuity UI is behind
  `REFERRER_CONTINUITY_ENABLED = false` in production; the sheets, nudge and panel are covered by component tests
  (`client/src/components/continuity/*.test.tsx`), but a switch-on browser capture against a seeded session was
  not run in this slice. This is a named gap, not a pass.
- **Millisecond clock finding (for the owning implementation row):** with a `now` that has non-zero milliseconds,
  MySQL `TIMESTAMP(0)` rounds `profiles.workEmailVerifiedAt` up, and `readContinuityEmploymentTx` then refuses
  `identity_review_required` (`verifiedAt > now`). The composed tests use a whole-second application clock (as the
  unit tests do); the owning row should align the column precision or the comparison.

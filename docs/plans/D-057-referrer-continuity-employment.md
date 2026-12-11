# D-057 employment and history: change proof, never change the person

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), contracts, migration and storage packets.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.employment` / 1 |
| Lane / branch | `d057-continuity-employment` / `agent/queue/d057-continuity-employment` |
| Depends on | `D-057-referrer-continuity.storage` |
| Checked | main `0410338f233b6e1aa215d9370bc3a66b7bff0e94`, D-437; prior #1825 was dependency-only, storage #1821 is now merged |

## Goal and governing rules

D-057: "the referrer profile moves to the new company, the old company's access ends, and the record carries over"; in a gap the person keeps the record "with referrer features off until a current work email is verified". D-245 invalidates earlier session proofs when employment changes. D-398 keeps chosen names owned; D-400 preserves founder identity; D-414/D-415 protect the current employer across aliases/domains. D-038/D-076/D-147 money and document lifecycle rules are not reinterpreted here. D-370 requires protected green CI.

## Current behavior, verified by symbol

- `drizzle/schema.ts:75-84`: a profile holds one current work domain/verified time; no gap/history or credential-retirement receipt.
- `server/db.ts:1713-1761`, `completeWorkEmailOtpEnrollment({ receipt,email,userId,inviteCode? })`: account/email/purpose-bound receipt consumption and profile upsert in one transaction, followed by recoverable waiting delivery. The existing receipt is not selected-session bound.
- `server/db.ts:1764-1780`, `saveVerifiedWorkEmail(userId,email)`: profile upsert plus first-visibility delivery. It is not a complete employer-change transition.
- `server/_core/otpLogin.ts:81-95`: standalone code login resolves the work credential and can enroll a profile that has no current work access. Ended credentials need an independent durable denial to prevent restoring a former employer.
- `server/db.ts:1344-1370,1427-1444`: current impact readers require work access; the broader summary also calls `ensureTokenWallet`. Do not reuse that mutating/wallet-bearing reader for gap history.
- `server/db.ts:1471-1504`: chosen fast-track names are retained on employer change; public resolution already requires a current matching verified profile. Preserve, do not recycle or reconstruct this identity.
- `server/ownEmployerGuard.ts:45-69`: every verified profile of the canonical person participates in current-employer privacy.

## Exact scope

New `server/referrerEmployment.ts`, `server/referrerEmployment.test.ts`, `server/referrerEmploymentStore.ts`, `server/referrerEmploymentStore.test.ts`, `server/referrerHistory.ts`, `server/referrerHistory.test.ts`, and this packet. Consume the storage/model contract. Existing auth, DB enrollment/access, delivery/notification, post/link and route call sites belong to the integration row. No new schema, money/ledger change, dependency, provider setting, legal wording or activation.

Required contract corrections in this row also own `shared/referrerContinuity.ts`, its contract tests, and `server/referrerContinuityState.ts`: confirm carries the exact transient work email (the intent/receipt retain only its HMAC); employment results may carry the D-433 strict count-only disposition; expose the existing transaction-local personal-login reader rather than duplicating it. Existing v1 results without a disposition remain readable. New writes remain dark until the integration release; no SQL or version reinterpretation is introduced.

`createReferrerEmploymentService` requires a transaction-local D-433 hand-back adapter, implemented by the integration owner using existing transitions, and a post-commit delivery/error adapter. Neither has a no-op/default implementation. A failed hand-back aborts identity/profile/receipt changes; integration must serialize old-company actions on the same canonical-person employment lock. No real-MySQL scheduling or live composition is claimed by this service boundary.
Documentation synchronization also owns the continuity living-map line in `AGENTS.md`, the PRD continuity paragraph, the parent's superseded old-policy text and the integration packet's exact service handoff. The shared history reader is corrected once, for every caller, so a seeker's confirmation after reassignment cannot credit an earlier acceptor.

## Implementation precheck (D-434/D-437)

Referrer moment: keep a private record after a job change without exposing it to a recycled work inbox or leaving former-company access open. 10/10 requires the same canonical owner, source/session-bound proof, atomic hand-back with no money movement, personal-login recovery, retry-safe results and honest failures. Keyboard/screen-reader, every supported language, desktop/phone and slow/offline entry paths must consume the same server contract; this service-only row does not claim their UI or live journey proof. Integration owns existing auth, delivery and access callers; both creation switches remain off.

## Service contract and transaction

1. `startEmploymentChange(source,{operationId,email,expectedEmploymentVersion})` validates the fresh active source and selected session, work-domain policy, exact current version, durable limits and personal-login recovery before a move/gap. Prove a replacement with the existing in-portal OTP sender/verify service; bind its receipt digest, exact HMAC work-email fingerprint, source session and purpose to the continuity intent. A standalone login or D-245 referrer-actions proof cannot authorize this operation.
2. `verifyEmploymentChange(source, { intentId, email, code })` consumes the shared public confirmation schema. The receipt-based commit helper is private to the service; it and `enterEmploymentGap(source,{operationId,expectedEmploymentVersion})` use the common lock order and app clock. Lock the canonical person/current user and current-employment version before old-work inspection or mutation. Ambiguous multiple canonical users/employments require review, not automatic consolidation. Recheck revocation/suspension, exact receipt/version and method before consumption.
3. **Old-company work (D-433, owner, Dec 1).** In the same transaction as the move or gap, after the version lock and before the profile change: release unaccepted allocations/claims through the D-038 lapse transition with exclusion reason `employment_change`; reopen accepted-not-Referred requests exactly as the D-038 referred lapse (revoke the grant, no ledger row, credit stays with the reopened ask); keep accepted-and-Referred history and revoke any still-active grant; end old-company request-thread access; close live old-company posts and release capacity allocations; mark pending/leased old-work dispatch cancelled before send. Queue one seeker notice per affected request and one leaver summary through the existing transactional path. No new debit, refund, transfer or retained access. Any state the code cannot classify still refuses `active_referrals_require_policy` with nothing changed, and every partial failure rolls back the whole change.
4. For a decided safe case, claim the newly proved work email and attach its `work_email_otp` provider alias to the same canonical user/person in the profile/event/intent transaction; a foreign owner refuses before mutation. Write one employment event/result, move that user's profile to the newly proved domain/time, or clear current verification for a gap. Never create/reparent a user/person, combine history, rewrite acceptance events, touch a wallet or grant free delivery. Existing history remains on the same user. No usable personal login -> gap refuses `personal_login_required` before mutation.
5. Retire former work credentials durably without deleting/recycling ownership. An old work-email code/login or work-bound passkey cannot re-enter the private record, restore old employment or count as proof for the new employer. Keep these denials when creation switches are rolled back. Address reassignment is a neutral conflict/private review, never entry to the former employee's record.
6. Invalidate old session-bound employment proofs using the new verification/version and existing revocation boundaries; do not upgrade an existing personal session into a code session. Current/new work actions still require D-245/D-408 proof. Preserve usable personal login and founder access while ending obsolete work-credential authority.
7. Keep a chosen screen name reserved to its original person. A gap pauses public link access without releasing the name; a move uses the existing D-398 link behavior. Public lookup and queued first-look/posted-role actions recheck the current company; old URLs reach nobody, never a colleague. The integration row owns those existing callers.
8. Delivery/notification eligibility and actions must use the same current-employment version. The integration row acquires this guard before request locks for current-company referrer mutations and before committing allocation/delivery authorization; a move cannot race a new old-company claim or document grant after its eligibility check. Preserve existing seeker-wallet/request lock discipline and perform no network call while a transaction is open. Deferred email/Slack work rechecks current eligibility before a new dispatch; already-dispatched external messages cannot be recalled and are not reported as recalled.
9. Post-commit current-company waiting delivery uses the existing keyed delivery/reconcile path. A delivery error is logged/alerted and retried by the existing scheduler, not a reason to roll back an already acknowledged employment change or bill anything twice. New pending-action notices use the existing transactional notification/email path, preferences and D-060 cap, with direct safe links and no private identity in public evidence.

## Private history projection

`readPrivateReferrerHistory(userId)` authenticates/validates the exact canonical user and reads immutable outcome/transition evidence for that user only, independent of current employment. Return private aggregate introductions/outcomes/history counts, not active request IDs, seeker identity, documents, DMs, employer tooling, wallets, rankings or share-card metrics. An ambiguous multi-user canonical person refuses review rather than summing their state. A failed read is an error, never zero. The new projection works in a personal session/gap but confers no referrer action permission.

## Red-first tests and races

Cover initial enrollment versus replacement, valid same-user move, usable-personal-login gap and gap refusal without it; wrong source/session/purpose/fingerprint, stale version, used/expired receipt, old login/passkey/proof resurrection, another canonical person's state/history denial, ambiguous-user refusal, stable chosen-name reservation, all-domain own-employer behavior and no wallet access by the history reader. Every unresolved old-work/grant case leaves all source/referral/ledger rows byte-for-byte unchanged. Failure during profile/event/intent writes rolls back; lost response returns the same owned operation. Concurrent move versus move and claim/allocation/accept versus move must serialize using the version/lock boundary; real scheduling proof belongs to QA.

## Steps, acceptance and stop

Implement the disabled service/store/private projection together with meaningful regression fixtures. Run the dedicated employment/history suites and affected existing work-email/impact/link/own-employer controls plus `pnpm check` once; runtime build and exact required CI still apply. Commit/push `feat(referrer): preserve private history across bounded employment changes`; update this one-line Status. Protected auto-merge; both creation switches stay off.

Done is the tested disabled service/store/private-history boundary, not activated employer change. D-433 has settled the policy; integration must supply its real old-work/notice/dispatch adapter and every current-employment access guard before release. Real-MySQL contention, signed-in desktop/phone journeys and canonical/watch proof remain in the QA/release children.

## Status

D-057-referrer-continuity.employment: implemented — GPT-6.1 Sol · 66bb — 2026-12-02 — [PR #1825](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1825); disabled employment/store/retirement and epoch-scoped private history; typecheck, 225/225 affected tests, token/migration/deploy-trigger gates and production build pass; required CI, composed MySQL/browser and live acceptance unverified.
- 2026-12-01 — Claude Code · cb1d — re-synced to D-433 (owner's old-company disposition); prior dependency-only source/history retained.

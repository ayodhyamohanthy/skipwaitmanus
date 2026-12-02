# D-057 continuity integration: one resolver and one existing-flow cutover

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), storage/linking/employment contracts and source audits.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.integration` / 1 |
| Lane / branch | `d057-continuity-integration` / `agent/queue/d057-continuity-integration` |
| Depends on | `D-057-referrer-continuity.linking`, `D-057-referrer-continuity.employment` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Goal and authority

Compose the new services into every relevant existing boundary without introducing a second identity rulebook. D-057 keeps one person, ends former-company access and preserves a private record; D-245 keeps in-session step-up separate; D-398 names never recycle; D-400 founder access cannot be removed; D-406/D-408 methods stay; D-414/D-415 own-employer privacy applies across aliases and all company domains. D-370 requires protected green CI without a review/model dependency.

## Verified existing boundaries

- `server/db.ts:169-270`, `resolveLoginIdentity`: exact provider-subject resolution precedes verified-email allocation; additional verified emails need the shared email-owner boundary before a new person is allocated.
- `server/_core/workosSession.ts:60-85`: ordinary completion resolves a credential before issuing its session; the linking callback must dispatch before it.
- `server/_core/workosAuth.ts:294-329,355-425`: existing configured callback URI and normal return state. Linking needs a purpose-discriminated branch; never replace normal login's method/standing rules.
- `server/routers.ts:22`, `server/accountSessions.ts:66-95`, and WorkOS/OTP logout routes are separate revocation entry points. Pending continuity proof must be invalidated by the relevant actual sign-out/revocation, not only by a browser cookie disappearing.
- `server/privateReferralRoutes.ts:1050-1055` and `GoalReferrerImpact.tsx:45-97` are the current gated impact path; the private aggregate record is a separate own-account projection, not a bypass for current-company data.
- `server/ownEmployerGuard.ts:45-69` reads every verified profile of the canonical person. Employment mutation must leave no stale verified projection that would misidentify the current employer.

## Exact ownership

This is the single integration owner for hot existing server files:

- `server/db.ts`: ordinary alias/email resolution and existing work-email enrollment/change orchestration only; no wallet, ledger or unrelated referral transition rewrite.
- `server/_core/index.ts`: continuity route/dependency registration only.
- `server/_core/workosAuth.ts`: linking-purpose callback dispatch and pending-proof revocation; ordinary login/admin rules unchanged.
- `server/_core/otpLogin.ts`: ended-work-credential guard and revocation only.
- `server/referrerSessionGate.ts`, `server/referrerStepUp.ts`: current-employment/version invalidation only, without weakening D-245.
- `server/_core/passkeyLogin.ts`: ended/current employment integration with the actual D-408 referrer-passkey implementation; preserve its existing methods/window.
- `server/privateReferralRoutes.ts`: work-email enrollment dispatch, existing caller access and safe history wiring only.
- `server/coverageDelivery.ts`, `server/referralReviewDispatch.ts`, `server/referrerDocumentAccess.ts`: current-employment/version authorization integration only; preserve existing delivery, privacy and recovery logic.
- `server/accountSessions.ts`, `server/routers.ts`: scoped pending-intent invalidation on the existing revoke/logout paths only.
- New `server/referrerContinuityRoutes.ts`, `server/referrerContinuityRoutes.test.ts`, `server/db.referrerContinuity.test.ts`, `server/referrerContinuityRevocation.test.ts`.
- This packet and `AGENTS.md`'s affected auth/continuity map.

No new provider/redirect setting, dependency, money movement, legal copy, public history or feature activation. Keep business implementations in the named services, not copied into route handlers. Use the existing DB/identity/session source and shared contract. Narrow additional scope only through an explicit plan update if current source moved.

## Implementation precheck and read receipt (D-437)

Current main: `987ee3289`, merged into this task branch as `435939681`. Read `docs/BRIEF.md`, `AGENTS.md`, `docs/DECISIONS.md` through D-438 and the December 2 D-200 employer-talent ruling, `docs/BUILD_CONTINUITY.md`, `docs/PRD.md`, `docs/BUGFREE_GATE.md`, this packet and the parent/contracts/storage/linking/employment packets. Prior branch outcome: `63abde9df`, `1338d0998`, `756dfeb7b`, `4c8b57689` were claim/takeover markers only; no source delta or task PR. Dependency PRs #1824/#1825 are merged. No current decision changes this integration beyond D-433, already reflected below.

10/10 moment: a referrer changing employers wants one private record without a recycled inbox or old-company access exposing it; a seeker expects hand-back without another charge. Preserve exact-subject precedence, verified-email single ownership, source-session binding, current employment/version checks and D-433's same-transaction hand-back. Regressions must prove refusal, replay/response-loss recovery and cross-person/company boundaries; never merge identities or alter money, document policy or founder access outside the assigned transitions. Existing screens and login methods remain unchanged. This server-only row does not claim accessible desktop/phone journeys, real-MySQL races or live proof; those remain with the assigned UI/QA/release rows.

Passkey evidence: PR #1754 is open with failing unit checks; its current diff adds `passkeyReferrerPolicy` and changes `referrerSessionGate.ts`, not `passkeyLogin.ts`. Preserve that branch and its off-state; do not claim D-408 integration until its actual implementation is on main. D-437 session-revocation rows remain separate; this task adds no session ledger.

## Existing-flow cutover

1. Ordinary first-time verified-email resolution and explicit attachment share `identityEmailOwners` under the same lock order, preserving exact-subject precedence and unverified-email isolation. A personal password/Google alias and later first-time D-406 email-code credential resolve to the same canonical user, not a new person. Backfilled owner conflicts are explicit refusal; no empty-account merge. Every identity mutation preserves the founder through the existing helper, including sibling/verified-alias cases. Do not add another founder definition.
2. Register authenticated, `private, no-store` routes under `/api/account/referrer-continuity`: GET own state/history; POST personal/password/start, personal/password/confirm, personal/google/start, personal/confirm, employment/start, employment/confirm, gap and cancel. Route contracts come from the shared module. Source identity/session is server-selected. Trusted-origin JSON guards and durable per-person/address/IP limits precede mail/provider work. Do not accept arbitrary return URLs or owner IDs.
3. Dispatch the Google callback's linking purpose using its existing registered URI, before ordinary login resolution/session issuance. State-purpose confusion, another source or missing/expired proof refuses. Ordinary login/admin callbacks retain their current behavior. The password linking fragment submits to the personal/password/confirm endpoint, never the ordinary reset finalizer; no new reset-route workaround.
4. Cut over existing in-portal employer-change callers, not only the new UI. While the employment switch is off preserve current creation behavior; after activation, changing current employment uses the same intent-bound, versioned transaction as the new flow. A caller cannot sidestep old-work refusal, retirement, idempotency or source binding by submitting the old enrollment endpoint. Rechecking the same current employer/address remains the existing authorized operation, not a move or account merge.
5. Attach each newly proved work-email alias to the existing canonical user; standalone OTP then mints the session for that canonical account's `openId`, not a new email-named account. Every former-work credential remains unable to re-enroll the old company or reach the person's record after retirement, including after switch rollback. Alias collisions/recycled inboxes fail neutrally and never reassign the former person's account. Existing WorkOS/personal login standing still refuses work-email credentials on seeker/social/password entry; linked personal emails are not misclassified merely because their owner is a referrer.
6. On actual current-employer/version change, prior D-245 proofs, old code sessions and D-408 work-email passkeys cannot authorize new-company actions. Gap has no referrer powers. Preserve private counts and permanent chosen referral name; no new referrer notification, email/Slack link, queue allocation or share-card access derives from ended employment. The employment service's transaction owns data changes; integration does not invent a second transition.
7. Logout cancels pending intents for the selected source session; global logout/suspension invalidates all of that person's intents through durable revocation epochs. Revoking another hosted session cancels its intents without signing out the current device. The existing hosted revocation lag is not authorization for a pending sensitive linking operation. Handle partial external revoke failures visibly; never report full revocation when only a cookie was cleared.
8. Switch-off new routes refuse before provider/creation effects. Private recovery/result reads, committed ownership and retired-credential denials remain durable. Existing seeker/referrer/admin basics remain intact. New failures are sanitized in logs/Sentry and shown plainly; no token, raw address, query/fragment or provider payload in diagnostics.

**Old-company hand-back (D-433).** Wire the employment service's disposition into the existing owners: the D-038 lapse/referred-lapse transitions in `server/db.ts`, grant revocation in `server/referrerDocumentAccess.ts`, cancel-before-send in `server/referralReviewDispatch.ts`, and reopened-ask redelivery through the keyed path in `server/coverageDelivery.ts`. Same lock order, one transaction with the employment change, no network call inside it; notices only after commit.

Employment handoff: instantiate `createReferrerEmploymentService` with the existing `workEmailOtpService`, actual selected-session/freshness assertion, `handBackOldWorkTx`, `deliverCurrentCompany` and sanitized `reportDeliveryFailure`. The required hand-back runs inside the employment transaction under the person/version lock and returns strict count-only `EmploymentDisposition`; no no-op is provided. `verifyEmploymentChange` obtains/pins the existing enrollment receipt itself; public confirm additionally carries the transient exact email, compared to the stored HMAC, never persisted in the intent. Recovery/cancel retain owner/session/revocation scope after switch-off. `assertCurrentEmploymentTx` must precede request locks in claim/allocation/accept/grant/dispatch paths; no existing caller is cut over by the service row. Work aliases use an opaque 64-character openId, so ordinary OTP issuance must resolve the canonical account rather than reconstruct that alias key. Private history uses `readPrivateReferrerHistory` and the shared acceptance-epoch reader, not the wallet-bearing impact summary.


## Red-first controls and acceptance

Add HTTP/real-resolver regressions, not handler echoes: later personal email-code returns the same person; exact aliases win; unverified and foreign credentials cannot attach; cross-user/private-history denial; mixed Bearer/cookie binding; missing Google method and replay/response loss; old enrollment endpoint cannot bypass move rules; gap/retired OTP/passkey/step-up refusal; own-employer all-domain guard after linking/move; every actual logout/revoke/suspension invalidates pending proof; founder identity/role/aliases survive ambiguity; provider/storage failure causes no partial commit. Keep existing login-rule, password witness/reset, OTP, SDK, step-up, referrer-session-gate, own-employer, privacy and admin controls green.

Run the dedicated integration tests and those affected controls plus `pnpm check` once after the coherent change; use the runtime build/gate and exact required CI. Commit/push `feat(identity): integrate continuity across existing auth and employment flows`; update this Status and the living map. The QA row supplies real-MySQL contention/browser proof; this row does not claim it from SQL fixtures.

## Integration risks and stop conditions

Inspect current PR #1754 (`DEVICE-SIGNIN-referrer-passkeys`, published takeover `bd38925bc`, GPT-6.1 Sol · a7dd at audit), the owner-present seeker release #1755 and the existing password/SDK/own-employer changes before composition. Preserve them; shared files are not serialization dependencies under D-309/D-314. If the referrer-passkey implementation is not yet on main, coordinate its exact employment guard interface and keep its off-state unchanged; never build a second implementation. Its output is required before claiming the passkey part of composed acceptance.

Do not publish unfixed private security detail. Preserve positive D-400 invariants with isolated tests and the private advisory route for sensitive evidence. An unavailable source or real owner policy holds only its affected action; it does not justify disabling a guard, changing money/document rules or marking the whole feature done.

## Status

D-057-referrer-continuity.integration: takeover — GPT-6.1 Sol · d212 — 2026-12-02 — merged latest main `987ee3289` as `435939681`; carried branch had no source changes or PR; integration and composed acceptance unverified.
- 2026-12-01 — Claude Code · cb1d — re-synced to D-433 (owner's old-company disposition); docs only.

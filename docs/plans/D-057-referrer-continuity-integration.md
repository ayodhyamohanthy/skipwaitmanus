# D-057 continuity integration: one resolver and one existing-flow cutover

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), storage/linking/employment contracts and source audits.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.integration` / 1 |
| Lane / branch | `d057-continuity-integration` / `agent/queue/d057-continuity-compose` (fresh since the Dec 4 split; the old branch landed the session-provenance child) |
| Depends on | `D-057-referrer-continuity.linking`, `D-057-referrer-continuity.employment` and the eight child rows below |
| Checked | `origin/main` `e0822aa93e3331cc34d9b39d2d154db45e2a4a8b`; decisions through D-448 |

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
- `server/_core/sdk.ts`, `server/_core/devAuth.ts`, `server/_core/workosSession.ts`, `server/_core/seekerEmailCode.ts`, `server/_core/reviewerLogin.ts`: signed selected-credential provenance and account resolution across issue/verify/renewal; no new login method.
- `server/referrerSessionGate.ts`, `server/referrerStepUp.ts`: current-employment/version invalidation only, without weakening D-245.
- `server/referrerStepUpRoutes.ts`: preserve selected-credential provenance when renewing the selected app cookie after step-up.
- `server/_core/passkeyLogin.ts`: ended/current employment integration with the actual D-408 referrer-passkey implementation; preserve its existing methods/window.
- `server/_core/sdk.ts`, `server/_core/devAuth.ts` and their focused session controls: preserve the verified credential's alias separately from the canonical account in code-session tokens and identity projection, retain it on renewal, and enforce retirement/current employment before code authority or access. Canonical openId alone cannot distinguish personal continuity from an ended work-code session. No new session ledger or sign-in method.
- `server/privateReferralRoutes.ts`: work-email enrollment dispatch, existing caller access and safe history wiring only.
- `server/coverageDelivery.ts`, `server/referralReviewDispatch.ts`, `server/referrerDocumentAccess.ts`: current-employment/version authorization integration only; preserve existing delivery, privacy and recovery logic.
- `server/accountSessions.ts`, `server/routers.ts`: scoped pending-intent invalidation on the existing revoke/logout paths only.
- New `server/referrerContinuityRoutes.ts`, `server/referrerContinuityRoutes.test.ts`, `server/db.referrerContinuity.test.ts`, `server/referrerContinuityRevocation.test.ts`, `server/referrerContinuityAuth.ts`, `server/referrerContinuitySource.ts`, `server/referrerEmploymentAccess.ts`, and `server/referrerEmploymentHandBack.ts`.
- Focused controls: `server/db.loginIdentityLinking.test.ts`, `server/db.loginIdentityFastPath.test.ts`, `server/_core/otpLogin.test.ts`, `server/_core/otpLogin.amr.test.ts`, `server/_core/sdk.session.test.ts`, `server/_core/devAuth.session.test.ts`, `server/_core/workosAuth.test.ts`, `server/_core/workosIdentity.test.ts`, `server/accountSessions.test.ts`, `server/referrerSessionGate.test.ts`, `server/referrerSessionGate.requestId.test.ts`, `server/referrerStepUp.test.ts`, and `server/referrerStepUp.seedFixture.test.ts`.
- This packet and `AGENTS.md`'s affected auth/continuity map.

No new provider/redirect setting, dependency, money movement, legal copy, public history or feature activation. Keep business implementations in the named services, not copied into route handlers. Use the existing DB/identity/session source and shared contract. Narrow additional scope only through an explicit plan update if current source moved.

## 10/10 precheck (D-434/D-437; decisions checked through D-448)

Named moment: a referrer changes jobs and fears losing their private record, having an old employer retain access, or having a recycled work inbox take over the account. They expect the same canonical person to keep their history, prove the new work email in the existing flow, and lose old-company authority only through the committed employment transition. A seeker whose request is handed back expects no extra charge or false claim that the request is already visible.

Before implementation, the 10/10 bar is:

- **Every audience and access need:** referrers can continue through existing work-email and personal-session entry paths; seeker and administrator sign-in and safety boundaries remain intact. Keyboard-only and screen-reader use of existing entry and recovery controls must remain operable, and no new untranslated message or hidden state is introduced.
- **Every device and entry path:** desktop and phone, direct route and in-product entry, code verification, personal sign-in, callback, renewal, recovery, and sign-out all preserve the same source/session binding. A personal session never silently becomes a work-code session, and a retired credential never regains former-company access.
- **Every location and network:** behavior is country-independent; slow, interrupted, and offline requests do not create duplicate identities, consume proof twice, or report success before durable completion. Retry or recovery returns the same committed result only to its source.
- **Empty, error, and offline states:** no current employment, no private history, an expired or mismatched proof, a foreign/recycled alias, an unavailable provider/store, partial logout/revocation, and an unclassifiable old-company item each produce a safe, truthful refusal or recovery path—never empty-as-success, cross-user disclosure, silent failure, or a partial hand-back.
- **Trust and word of mouth:** private history remains owner-only; former-company access, documents, dispatches, and request visibility follow the current employment version; no accounts or wallets are merged or moved, no money rule changes, and every user-facing result states only what actually committed. A referrer should be able to trust the account will still be theirs after a job change and recommend the flow without caveats.

This integration row is server-only and adds no new UI. The D-442 30-second gauge therefore remains for the owning user-surface rows; this row must not add a confusing or misleading wait. Its tests can establish resolver, source/session, revocation, hand-back and authorization contracts, but cannot certify screen-reader/keyboard journeys, every supported language, real-MySQL scheduling, desktop/phone journeys or live behavior. Those remain explicit unverified evidence until the owning QA/release work proves them. Creation switches remain off.

## Current-main read receipt

Read `origin/main` `e0822aa93e3331cc34d9b39d2d154db45e2a4a8b`, `AGENTS.md`, `docs/BRIEF.md`, `docs/DECISIONS.md` through D-448 (including the Dec 2 D-200 employer-talent acceptance ruling), `docs/BUILD_CONTINUITY.md`, `docs/PRD.md`, `docs/BUGFREE_GATE.md`, `COLLABORATION.md`, this packet, the D-057 parent and contracts/storage/linking/employment packets. The composed integration still depends on the already merged linking/employment outputs (#1824/#1825).

Decision check: D-437's precheck/proof and selected-device expectations apply; this row preserves source-session intent cancellation and does not replace the separate session-revocation work. D-438's accessibility, slow/offline, answer-time and Hindi rows do not add integration ownership; D-439–D-442 change company/search/sign-in presentation or user-surface measurement, not this server contract. D-443/D-444 keep agent actions within the user's own authorization and add no continuity authority. D-434–D-436, D-445–D-448 and the Dec 2 D-200 employer-talent ruling do not change this task's scope, dependencies or acceptance; D-448 explicitly lists no affected tasks. D-433 remains the governing old-company hand-back contract. No founder-reserved action is required or changed here: this work spends no money, changes no live price or legal text, acts in no founder's name, and changes neither the locked sign-in rule nor super-administrator rule.

Branch outcome: the task branch is at `a86b5501302b622685ea793e0c6eea57b582b988`, with pushed commits `1e3a11d9dc0f7c25a4993815c9b4e7cbbe7093c5` and `a86b5501302b622685ea793e0c6eea57b582b988`. The first preserves optional signed `credentialOpenId` while retaining baseline `sessionsValidAfter` revocation and absent legacy `auth_time`; its focused SDK session/security tests passed 43. The second preserves credential alias, `authTime`, and `ssid` on D-245 step-up cookie re-sign; its focused step-up/fixture tests passed 31. Aggregate `pnpm check` exited 0 after four compile fixes. The initial combined focused run on dirty WIP remains 255 passed/24 failed across 8 failed files; it is not erased or treated as composed acceptance. Existing dirty source WIP is preserved and this resync edits no source.

Current integration is incomplete. Passkey behavior must use the actual D-408 implementation and remain off until its release; this row must not duplicate it or claim it from a guard stub. D-437's per-device revocation/session rows remain distinct; this row must enforce actual selected-session validity for continuity operations. Resolver, logout/revocation, D-433 hand-back and current-employment/access caller routes remain unfinished. Required CI, merge with current main, real-MySQL contention, browser journeys and live acceptance are unverified.

**Resolver cutover step 1 only — session read receipt (2026-12-06).** `Codex GPT-6 · cb60` checked current main `042d9c1d8` (predecessor `b6762a744`): primary read `docs/BRIEF.md`, `docs/BUILD_CONTINUITY.md`, this integration packet and `docs/DECISIONS.md` D-468–D-477 in full; latest `AGENTS.md`/`docs/PRD.md` read via the preflight agent. Prior branch had claim/takeover markers and main merges only (latest prior holder `GPT-6.1 Sol · 6ea5`, `a8b0f1f1f`), with no implementation delta. D-469–D-477 and the Dec 6 full-description ruling do not alter resolver scope; no new policy. Existing 10/10 precheck and pending QA remain.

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

Public employment confirmation is `{ intentId, email, code }` through
`employmentChangeConfirmSchema` and `verifyEmploymentChange`. The code is six
ASCII digits, including leading zeros. The service alone issues, pins and
consumes the enrollment receipt; receipt-only and code-plus-receipt public
bodies are refused. This corrects the unmounted HTTP contract without changing
v1 stored intents, proofs, results, SQL or either creation switch.


## Red-first controls and acceptance

Add HTTP/real-resolver regressions, not handler echoes: later personal email-code returns the same person; exact aliases win; unverified and foreign credentials cannot attach; cross-user/private-history denial; mixed Bearer/cookie binding; missing Google method and replay/response loss; old enrollment endpoint cannot bypass move rules; gap/retired OTP/passkey/step-up refusal; own-employer all-domain guard after linking/move; every actual logout/revoke/suspension invalidates pending proof; founder identity/role/aliases survive ambiguity; provider/storage failure causes no partial commit. Keep existing login-rule, password witness/reset, OTP, SDK, step-up, referrer-session-gate, own-employer, privacy and admin controls green.

Run the dedicated integration tests and those affected controls plus `pnpm check` once after the coherent change; use the runtime build/gate and exact required CI. Commit/push `feat(identity): integrate continuity across existing auth and employment flows`; update this Status and the living map. The QA row supplies real-MySQL contention/browser proof; this row does not claim it from SQL fixtures.

## Integration risks and stop conditions

Inspect current PR #1754 (`DEVICE-SIGNIN-referrer-passkeys`, published takeover `bd38925bc`, GPT-6.1 Sol · a7dd at audit), the owner-present seeker release #1755 and the existing password/SDK/own-employer changes before composition. Preserve them; shared files are not serialization dependencies under D-309/D-314. If the referrer-passkey implementation is not yet on main, coordinate its exact employment guard interface and keep its off-state unchanged; never build a second implementation. Its output is required before claiming the passkey part of composed acceptance.

Do not publish unfixed private security detail. Preserve positive D-400 invariants with isolated tests and the private advisory route for sensitive evidence. An unavailable source or real owner policy holds only its affected action; it does not justify disabling a guard, changing money/document rules or marking the whole feature done.

### D-433 notice prerequisite — December 7, 2026

At integrated head `60281d78c`, the assumed existing transactional email path does not support both required recipients. `notifications` in `drizzle/schema.ts` stores in-app notices only. `notifyEmail` in `server/privateReferralRoutes.ts` sends independently after the write and retains no durable delivery obligation. `createTransactionalEmailSender` in `server/emailDelivery.ts` is provider transport, while `referralReviewDeliveries` and `referrersEmailedSince` in `server/poolReviewEmail.ts` serve request-review emails to referrers; they cannot represent a seeker notice or one aggregate leaver summary.

Before completing `handBackOldWorkTx`, supply the bounded notice contract: the two notice kinds, request/operation idempotency, preferences and D-060 admission, a transaction-local durable email obligation, and a post-commit recovery consumer. Any necessary persistence extension needs its own contracts/additive-migration prerequisite; this child does not invent storage. Existing leased dispatches also need a shared send-authorization boundary consumed by initial, retry and pool senders; reopening must preserve the original debit/visibility and safely reuse the keyed delivery path. These remain composed acceptance requirements, not proof supplied by in-app notice rows.

The independent `server/referrerEmploymentAccess.ts` checkpoint acquires the existing canonical owner lock, reuses `readContinuityEmploymentTx`, and asserts exact current company/version. Its version-zero baseline remains the existing strict reader's baseline; no production caller is wired and no selected credential/session is authorized by the snapshot alone. Full D-433 hand-back and caller integration remain blocked on the prerequisite above. Both creation switches stay off.

## Split into child rows (Dec 4 2026, D-223)

From Dec 1 to Dec 4 this row was claimed or taken over eight times and produced two commits. It touched a dozen hot sign-in and identity files, more than one session can finish. Each cutover step below is now its own Tier 1 row, with its own branch and owned files. Each lands on green required CI, behaviour-preserving or behind the switches that stay off. This row becomes the composed acceptance: the red-first controls below across all children, plus the `AGENTS.md` map. It lives on a fresh branch so a child's landing never reads it as done. Shared files (`server/db.ts`, `server/referrerStepUp.ts`, `server/referrerSessionGate.ts`) need no dependency edge (D-309/D-314); the second lander merges main and keeps both changes.

| Child row | Cutover step | Depends on | Owns (plus this packet and the registry) |
|---|---|---|---|
| `.session-provenance` (done in the pull request that registers this split) | Session tokens carry the signed-in credential; step-up renewal keeps sign-in time, session chain and credential | linking, employment | `server/_core/sdk.ts`, `server/referrerStepUpRoutes.ts`, `server/referrerSessionGate.ts` (type only) and their tests |
| `.resolver` | 1 | linking, employment | `server/db.ts` resolver, `db.loginIdentityLinking`/`FastPath`/`referrerContinuity` tests |
| `.routes` | 2 and 8 | session-provenance | `server/referrerContinuityRoutes.ts`, `referrerContinuityAuth.ts`, `referrerContinuitySource.ts`, `server/_core/index.ts` registration |
| `.google-callback` | 3 | routes | `server/_core/workosAuth.ts`, `workosSession.ts` and their tests |
| `.otp-canonical` | 5 | session-provenance, resolver | `server/_core/otpLogin.ts`, `server/_core/devAuth.ts` and their tests |
| `.employment-access` | 6 and the D-433 hand-back | session-provenance | `server/referrerSessionGate.ts`, `referrerStepUp.ts`, `_core/passkeyLogin.ts`, `coverageDelivery.ts`, `referralReviewDispatch.ts`, `referrerDocumentAccess.ts`, new `referrerEmploymentAccess.ts`/`referrerEmploymentHandBack.ts`, the D-038 lapse transitions in `server/db.ts` |
| `.enrollment-cutover` | 4 | resolver, employment-access | `server/privateReferralRoutes.ts`, new `server/referrerContinuityEnrollment.test.ts` |
| `.revocation` | 7 | routes, SESSION-per-device-signout | `server/accountSessions.ts`, `server/routers.ts`, `referrerStepUp.ts` (`revokeForSession`) and their tests |

Unchanged by the split: every rule in this packet, D-245/D-398/D-400/D-406/D-408/D-414/D-415, the off switches, and no money, legal, login-rule or founder change. A child that finds the packet wrong stops and reports; it does not widen its scope.

## Resolver implementation receipt (December 6, 2026)

`Cline · bbef` took the official resolver takeover `6db8004c2`, retained PR #2177 and all published predecessor commits, then merged current main `6b9128a2a`. Read current `instructions.md`, `AGENTS.md`, BRIEF/PRD, BUILD_CONTINUITY, BUGFREE_GATE, COLLABORATION, parent/storage/linking/employment contracts and decisions through D-477. D-469–D-477 add no different resolver authority; the packet's 10/10 precheck remains the requirement, not a measured journey score. No prior unpublished work was copied. The dependency directory is linked; manifests are unchanged.

Scope is `resolveLoginIdentity` and private helpers in `server/db.ts`, its three resolver test files, the existing `server/founderAdminRole.test.ts` fixture/positive controls, this packet and the auth/continuity map in `AGENTS.md`. The founder fixture gains the migration's nullable retirement fields and a changed-email non-promotion regression; the founder definition and rule stay untouched. No new exported signature, table, migration, provider setting, login method, wallet operation or activation.

Verified personal email resolution now discovers `identityEmailOwners` before the historical anchor; claims serialize on the same unique ownership key used by explicit attachment, followed by the canonical person/user and aliases. Provisional allocation, alias and audit writes roll back together. Conflicts refuse without freezing or merging people; duplicate/lock losers retry at most three fresh transactions. Exact subjects remain read-only on return, with consistent canonical-pair/suspension/review/retirement checks and the later revocation boundary. Unverified emails never claim another person's ownership. Existing sign-in errors remain the public boundary.

Evidence: regressions first failed 9/11 against the original resolver while the two existing files passed 9/9. After repair, the six-file resolver/ownership/explicit-linking/founder run passed 80/80. Further bounded-lock and legacy consistency controls are included in final verification. `git diff --check`, token audit, deploy-migration lint and trigger coverage passed. Exact final typecheck/build/full-suite/required-CI and canonical deployment remain pending until recorded below. Real-MySQL contention, browser continuity and activation remain with the owning QA/release rows; fixture scheduling is not database proof. Both creation switches remain off.

Continuation preflight, December 8: `GPT-6.1 Sol · 84c0` read main
`27afc941d430b81385973fdaaac007237cda50b9`, BRIEF/PRD, current instructions,
continuity/collaboration/delegation/gate, board/roadmap, this packet and the
storage/linking boundaries. PR #2177's prior receipt reports 32 focused tests
but no completed required CI on its published tip. D-480 authorizes the clean
worktree continuation and registers the existing founder/map paths; D-478 adds
no resolver authority. Preserve every published commit and both packet histories,
using D-480's decision stamp. The existing 10/10 precheck remains binding; this
server-only integration supplies no UI, provider or real-MySQL journey proof.
Current work is the bounded merge and resolver/caller validation, not an account
merge, new sign-in method, money change or continuity activation. Dependencies
were symlinked immediately; neither package manifest is edited by this task.

Current local proof: six focused files pass **82/82**, including additional-email
resolution, unverified isolation, exact-alias precedence, retirement/conflicting
ownership refusal, bounded retries, rollback and founder preservation. Registry
validation passes 781 rows with zero violations; task-owned whitespace is clean.
The first caller run timed out after reporting three WorkOS route failures;
`pnpm check` also hit its 180-second deadline without diagnostics. The host's
observed load average was 116.95; this is not a claim that CI or those tests pass.
The WorkOS route file mocks `resolveLoginIdentity`, so its reported failures do
not establish a resolver defect. Required CI must resolve the integrated head's
actual state. Whole-merge whitespace warnings are in unchanged incoming main
files (`client/src/index.css`, `scripts/liveQaSeekerJourneySetup.test.ts`,
`server/feedbackMigration.test.ts`); this task does not restyle or edit them.

Exact-head [CI 47925812021](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47925812021)
on merge `0d1c99796c8b4d567318291b3bfdee6cc826b416` passes typecheck,
all three unit shards, scope/token/deploy checks and both production builds.
The logs show all six focused files and eight real login-caller suites passing
(203 tests), including all 43 WorkOS route tests that timed out locally.
The local caller retry also reached its 180-second deadline; it is not a pass.
E2E fails before any journey at migration `0137_board_discovery.sql:313`,
MySQL 3141: the migration deliberately refuses an incompatible base schema.
The candidate and main have identical blobs for that immutable migration,
`drizzle/schema.ts` and `scripts/e2e-server.mjs`; this resolver changes none of
them. The owning schema/board-discovery lane was notified on
[coordination #2363](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7497309577).
Do not weaken the migration check, rewrite immutable SQL or infer journey proof
from unit/build success. PR #2177 remains draft; no auto-merge, deployment,
continuity activation or completed release is claimed. Code-scanning triage is
separate from this failed E2E gate; no rule or source suppression is introduced.

Continuation receipt, December 8: `GPT-6.1 Sol · ef2a` continued the resolver takeover from `aa4cd9899` on `agent/queue/d057-continuity-resolver`, with `origin/main` `b34b0e806`. Read current `AGENTS.md`, BRIEF/PRD, DECISIONS through D-480, BUILD_CONTINUITY, COLLABORATION, DELEGATION and BUGFREE_GATE; the integration packet was read by the primary and reread here. Prior #2177 outcomes at `4a49b1426` and `437a7dc3a` are retained. The current focused run reports 4 files / 32 tests passing in 22.22s; broader checks, required CI and live acceptance remain unverified. Separate read-only diagnosis attributes the E2E pre-journey failure to the scratch DB table inheriting MySQL's default collation while migration 0137 requires `utf8mb4_bin`; repair is owned by PR #2356 (`Codex GPT-6 · e544`) and is not changed here. No runtime change, migration rewrite, dependency install or weakened check.

## December 8 prerequisite and carrier recovery (D-200/D-373 (6)/D-437)

Official `.revocation` claim `609f920ebe7b6ac6c54a7a5af5aff49774485c1f`,
GPT-6.1 Sol · 3b14, checked main `b34b0e806` through D-480. The prior
[routes PR #2128](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2128)
merged head `188a9b951c0644ba59e751d04e51c8c646c8cbbf` as
`ae36e80d9b8c083ec6b3d8b2135b162808ce5d27`. Its body and final implementation
comment explicitly leave production source/session/routes unfinished; main has
only the work-code schema/service correction and `referrerContinuityRoutes.test.ts`.
`referrerContinuityRoutes.ts`, `referrerContinuityAuth.ts` and
`referrerContinuitySource.ts` are absent. No replacement open route PR was found.

Apply the existing partial-merge rule, not a new task: `.routes` remains `todo`
in its original FIFO position, lane, tier, scope and dependencies, now on fresh
`agent/queue/d057-continuity-routes-runtime-20261208`. The old PR and every landed
contract remain history. This registration neither claims the new carrier nor
supplies a runtime/source module, verdict or completed acceptance.

The `.revocation` row also needs the actual selected-session revocation output
from `SESSION-per-device-signout`, an output dependency rather than shared-file
serialization. [PR #2151](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2151)
at `900996cca34411d7a03046c26217bcb567298166` remains an unfinished red checkpoint;
main's `sdk.revokeSession` still calls global `revokeUserSessions`, and no
`server/_core/sessionRevocations.ts` consumer exists. Keep that row/holder and its
0135 migration proof obligations intact. A second session ledger, invented digest
convention, no-op `assertSessionTx` or new whole-person cutoff is not a substitute.

Resume revocation wiring against the routes child's real credential-selected
source/session and `ContinuityContext.assertSessionTx`, plus the session child's
durable selected-session validity. Its fresh runtime carrier is
`agent/queue/d057-continuity-revocation-runtime-20261208`: docs-only recovery
[PR #2369](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2369) and claim
`609f920eb` remain history, not a completed implementation or a claim on the new
branch. This prevents the recovery's own merge from hiding unfinished runtime.
D-315/D-399 build-ahead and other independent work remain allowed;
only integration/landing needs the missing outputs. Global epoch and suspension
tests, targeted remote-session cancellation, current-device preservation,
pending/proven versus committed receipts, response loss and visible partial
provider failures remain required. Both creation switches stay off. The D-437
precheck above and QA/release desktop/phone, accessibility/language, slow/offline
and canonical acceptance remain unproven; no owner, login, money, schema or
activation rule changes here.

## December 8 resolver integration continuation

Official MAKE GREEN takeover `fa81dff4dc4dd23546fe7d9c0fc9b59decd066d7`,
`Cline GPT-6 · 8e5f`, preserves PR #2177 and predecessor `fbf5`'s integration of
main `2241271122e3e4792e42158ba4323a5356d30c4c`. Current entry instructions,
BRIEF/PRD, continuity/collaboration/delegation/gate, queue, decisions through
D-480, the parent/integration packets, actual resolver/ownership/linking/founder
controls and prior PR/CI outcomes were inspected. Main is already an ancestor;
no new runtime merge is needed. Shared dependencies were linked immediately;
package manifests are unchanged and no install ran.

On takeover head `fa81dff4dc`, the six focused resolver, ownership, explicit
linking and founder files pass **98/98 tests** (`pnpm vitest run
server/db.referrerContinuity.test.ts server/db.loginIdentityLinking.test.ts
server/db.loginIdentityFastPath.test.ts server/identityEmailOwnership.test.ts
server/referrerPersonalLogin.test.ts server/founderAdminRole.test.ts
--maxWorkers=1`, 224.90 seconds). Registry validation reports 781 rows with no
errors; whitespace, token audit, migration lint and deploy-trigger coverage
pass. Scope/queue scripts exit zero through their documented `ENOBUFS` error
fallback; this is **not** successful scope enforcement and remains with
[PROCESS-git-stdout-bounds #2365](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2365).

Exact-head [CI 48053682809](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48053682809)
passes typecheck, all three unit shards, aggregate tests and production build.
Its [E2E job](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48053682809/job/147433573128)
fails before application startup: immutable `0137_board_discovery.sql` line
313 refuses the Drizzle-created base `2241271122e3` with MySQL 3141 on migration
run 1. The job log was read directly; [BUG-2366](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366)
retains its active shared-schema owner and exact collation/CHECK-expression
repair. No duplicate schema repair, migration change or gate bypass is supplied.
The local root typecheck did not finish within ten minutes on this loaded host;
CI's exact-head success is recorded separately. Required E2E, real-MySQL
contention, provider, desktop/phone and canonical acceptance remain unverified.
Keep this PR draft with no landing or activation until the shared repair is
integrated and this carrier's required checks pass.

Human: a returning referrer expects the same private account and fears an
inbox change taking it away. Autonomy and uncertainty reduction
(`docs/PSYCHOLOGY.md`) require exact ownership, truthful refusal and preserved
recovery. The existing 10/10 precheck remains the bar, not an achieved score.

## December 10 employment-access split (D-223, D-373 (6))

`.employment-access` was claimed or taken over about 20 times from Dec 5 to Dec 10 and produced one source commit,
`baa8b3c77` (the unwired transaction-local guard, [PR #2127](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2127)).
Its red check was `e2e journeys` on Dec 8, the 0137 preflight that BUG-2366 fixed on main. Once that PR goes green,
auto-land would merge it from the row's own branch and the picker would read the whole row as done, as it now reads
`.routes` after an empty pull request (#2418) merged from that row's fresh carrier. So the row is split by owned files.
Every rule in this packet is unchanged.

| Child row | Branch | Depends on | Owns (plus this packet and the registry) |
|---|---|---|---|
| `.employment-access.guard` | `agent/queue/d057-continuity-employment-access` (PR #2127) | session-provenance | `server/referrerEmploymentAccess.ts` and its test, `AGENTS.md` |
| `.employment-access.sessions` | `agent/queue/d057-continuity-employment-sessions` | guard | `server/referrerSessionGate.ts`, `referrerStepUp.ts`, `_core/passkeyLogin.ts` and their tests |
| `.employment-access.callers` | `agent/queue/d057-continuity-employment-callers` | guard | `server/coverageDelivery.ts`, `referralReviewDispatch.ts`, `referrerDocumentAccess.ts`, the claim/allocation/accept lock order in `server/db.ts`, new `server/referrerEmploymentCallers.test.ts` |
| `.employment-access.handback` | `agent/queue/d057-continuity-employment-handback` | guard | new `server/referrerEmploymentHandBack.ts` and its test, the D-038 lapse transitions in `server/db.ts` |

`.employment-access` itself moves to the fresh branch `agent/queue/d057-continuity-employment-access-compose` and
becomes the composed acceptance of the four children. `server/db.ts` is shared by `.callers` and `.handback`, so the
second lander merges main and keeps both changes (D-309/D-314). `.enrollment-cutover` still depends on the parent.

## December 17 route group continuation (D-373 (6), D-520)

`DeepSeek V4.1 Flash · 6f26` took over `agent/queue/d057-continuity-routes-runtime-20261208` at main `f4d8d052f`, salvaged the previous session's uncommitted contract test, and merged concurrent contract commit `1fd32ebcd` and current main `e2de328ba`. Read: `AGENTS.md`, `docs/BRIEF.md`, `docs/BUILD_CONTINUITY.md`, newest decision rows through D-537 (titles/summaries; none names `.routes`; D-433/D-480 rulings read in full), the parent/storage/linking/employment packets and this packet's cutover steps 2 and 8. Cutover step 2 now has `server/referrerContinuityRoutes.ts` (the authenticated private no-store `/api/account/referrer-continuity` group: GET own state/history; POST personal password/Google start and confirm, employment start/confirm/gap, cancel and GET owner-bound operation recovery), `server/referrerContinuityAuth.ts` (trusted-origin JSON guard, shared closed refusal mapping and statuses, durable per-person/address/IP admission before provider work, sanitized diagnostics) and `server/referrerContinuitySource.ts` (server-selected source binding/digest from the verified credential, locked owner facts and employment version; transaction-local freshness/digest/chain-revocation assertion). `server/_core/index.ts` registers the group and passes `{ resolveSource, completeGoogleLinkProof }` to `createWorkosAuthRoutesRegistrar`. Step 8 holds: both creation routes refuse `not_available` (404) before body, origin, auth, limits or provider work; GET state is gated by `REFERRER_CONTINUITY_ENABLED`; owner-bound operation recovery and cancellation stay available with both switches off. Employment wiring uses the existing in-portal OTP service and `deliverWaitingAsksToReferrer`; `handBackOldWorkTx` stays fail-closed (`provider_unavailable`, never a no-op) until `.employment-access.handback` lands. Evidence: `server/referrerContinuityRoutes.test.ts` 48/48 (HTTP, real source resolver, real personal service start/recovery over the fixture DB, switch/signed-out/origin/limit/refusal/sanitization/recovery/cancel/transport-rate-limit controls), shared contract 13/13, focused continuity suites 148/148, `pnpm check` clean. Full gate/required CI, real-MySQL contention, WorkOS/Google/provider calls, browser journeys and activation remain unverified; no switch changed.

## Session employment guard (December 17, 2026)

`referrerSessionGate.ts` reads the current employment snapshot through the existing `readCurrentReferrerEmploymentTx` guard, while `readReferrerCallerEmploymentTx` keeps legacy no-event accounts on their existing profile checks and refuses retired/ambiguous managed accounts (optional `readEmployment` dependency so older isolated harnesses stay valid; every production path gets it from `defaultReferrerSessionGateDeps`). A work-code session, cookie, D-245 step-up proof, D-408 passkey session or D-494 password session passes only when that credential's work email matches the current verified employment version (verified state, exact company domain and work-email fingerprint, and no proof older than the current verification). A gap, an ended work address, an unreadable guard or a proof from an ended employment version refuses with the existing closed `work_email_code_required` answer. `isFreshStepUpProof` enforces the same snapshot when supplied and keeps its legacy check when no guard is configured. The passkey branch consumes the existing `passkeyReferrerPolicy.ts`; no second passkey implementation or schema change is added. Both creation switches remain off.

## Status

- D-057-referrer-continuity.session-provenance: done in this pull request — Claude Code · db76, 2026-12-04, from GPT-6.1 Sol · d212's commits `1e3a11d9d` and `a86b55013` on `agent/queue/d057-continuity-integration`. Session tokens carry `credential_open_id`; a legacy token reads its account as the credential, and a malformed claim signs out. Step-up renewal keeps `auth_time`, the session chain and the credential. Before, it minted a fresh sign-in time, so an old session looked freshly authenticated. Merged with main and fixed against it: `GateIdentity` gains the `authTime` devAuth already projects, and the renewed cookie keeps a passkey or work-code `amr`. The session-scoped logout test and a current-employment gate stub were unfinished work for `.revocation` and `.employment-access`, so main's logout test is back. `pnpm check` is clean, and the 15 session-related server test files pass (348 tests).
- D-057-referrer-continuity.resolver: make-green takeover — deepseek-v4.1-flash · 6209 — 2026-12-16 — merged current main `c09bccc92` into `agent/queue/d057-continuity-resolver` (two-parent merge, conflicts resolved in AGENTS.md and DECISION-REVIEW.md; the continuity row now lives in docs/SYSTEM_MAP.md); local pnpm check clean, six focused resolver/ownership/linking/founder files 98/98 pass; exact-head CI pending on the pushed head; canonical acceptance, real-MySQL contention, provider and browser journeys remain with the QA/release rows; no activation.
- D-057-referrer-continuity.routes: make-green takeover — DeepSeek V4.1 Flash · 5849 — 2026-12-17 — merged current main `305dc00cc` (includes `abe522cbf`, which drops `referralOutcomeReports` before replaying 0145 and fixes the red e2e migration gate) into `agent/queue/d057-continuity-routes-runtime-20261208` at `745842e86`; previous outcome preserved: private route group, session authority, durable admission, recovery/cancel and callback dispatch with both switches off (source `2d4713aaa`); focused routes/contract/employment 82/82, `pnpm check`, token/migration/deploy checks and build clean; exact-head CI pending; real-MySQL contention and live/provider/browser acceptance remain unverified and `.employment-access.handback` still supplies the transaction-local hand-back.
- D-057-referrer-continuity.google-callback: built ahead of `.routes` (D-315/D-399), waiting on it to land — Claude Code · db76 — 2026-12-10 — takeover of GPT-6.1 Sol · a6af's claim (no source on the branch). The existing `/api/auth/workos/callback` now sends any state with the `continuity-link.` prefix to `completeContinuityGoogleLink` (`server/_core/workosSession.ts`) before the sign-in return cookie, the code exchange, ordinary login resolution and session issuance, including a provider cancellation that carries `error` and no code. It calls the injected `ContinuityGoogleLinkDispatch` (`resolveSource(req)`, the credential-selected source session or null, and the linking service's `completeGoogleLinkProof`), then answers 302 `no-store` to `/settings#purpose=continuity-link&result=<state>` or `&refused=<closed refusal>`; a malformed value is `proof_invalid` and an unexpected failure is `provider_unavailable`, logged by error type only. With nothing injected (today: no start route exists and the switch is off) a linking state is refused `not_available`. Ordinary and administrator callbacks are unchanged. Red first: 15 new cases failed (400 from the ordinary path), then `workosAuth.test.ts` 59/59; 25 affected auth/linking/login-rule files 421/421; `tsc --noEmit` clean. Left for `.routes`: build `resolveSource` in `referrerContinuitySource.ts` and pass `continuity: { resolveSource, completeGoogleLinkProof }` to `createWorkosAuthRoutesRegistrar` in `server/_core/index.ts`. Left for `.ui`: read and clear the `/settings` fragment before render, then recover the operation from the owner-bound state read. Open question for the composed acceptance: a linking proof is not a sign-in, so it writes no `auth.*` activity row (D-393); the attach writes `identityLinkAudits`. Required CI, real WorkOS/Google and browser journeys are unverified.
- D-057-referrer-continuity.otp-canonical: done — 6b9b1d794 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · fd91 (takeover of DeepSeek V4.1 Flash · e03e) — 2026-12-17 — work-email code login validates the stored work alias (retired, incomplete retirement or owner mismatch refuses neutrally before the resolver), resolves the existing canonical account and attaches a newly proved work alias to it, mints the session for `account.openId` with the exact work-email alias as `credentialOpenId`, and rate-limits the verify route; real-resolver HTTP regression plus focused auth/identity tests pass, `pnpm check`/token/migration/deploy/scope/build clean (full vitest on the prior head 20,697 pass with 3 macOS `/var` script-env failures and 2 unrelated flakes); exact-head CI, MySQL contention and live journeys unverified.
- D-057-referrer-continuity.employment-access: built — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f55a — 2026-12-18 — branch `agent/queue/d057-continuity-employment-access-compose` — compose wiring after the four children landed: the default employment service now takes the real transaction-local `handBackOldWorkTx` adapter (no `provider_unavailable` stub) and a best-effort post-commit hand-back notice email (`deliverEmploymentHandBackEmails`, D-060 daily key) for move and gap commits, with `commitEmploymentChangeTx` returning the count-only disposition and old company domain from inside the transaction; a failed notice reports through the existing delivery-failure path without reversing the commit, and replays or first enrollments send nothing. Tests: `server/referrerEmployment.test.ts` 25/25 (4 new compose tests), `server/referrerContinuityRoutes.test.ts` 49/49 (default-service wiring pin), hand-back 8/8, access 21/21 and callers 28/28 (131 total); `pnpm check` clean. Required CI, real-MySQL contention, browser and live acceptance remain unverified; both creation switches stay off.
- D-057-referrer-continuity.employment-access.guard: make-green — Claude Code · db76 — 2026-12-10 — takeover of [PR #2127](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2127) (`baa8b3c77`), merged main `839b69bc7` (855 commits) with the `AGENTS.md` map row kept from both sides; `server/referrerEmploymentAccess.test.ts` and six neighbouring continuity/session suites 161/161, `tsc --noEmit` clean. The Dec 8 red `e2e journeys` was the 0137 preflight fixed on main by BUG-2366. Unwired; no caller, switch or migration change.
- D-057-referrer-continuity.employment-access.sessions: done — 983f666e9 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 564b — 2026-12-18 — landing takeover of [PR #2763]: merged current main and re-ran the full gate (focused 106/106, full vitest 22,984 pass with the 3 known macOS script-harness failures, pnpm check, token audit, migration lint, deploy triggers and build pass); switch-free session-employment guard; required CI and live checks follow.
- D-057-referrer-continuity.employment-access.callers: built — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 5fd9 — 2026-12-17 — managed moved/gap current employment is asserted before request locks across claim, allocation/delivery, review/accept, document/detail/review-link, deferred email/Slack prepare+lease and share-card paths while legacy no-event accounts keep existing profile checks; new `server/referrerEmploymentCallers.test.ts` 28/28, 76 affected server suites 1001/1001, `pnpm check`/build and migration/token/deploy checks clean, [PR #2736](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2736); exact-head CI, real-MySQL contention and live journeys unverified.
- D-057-referrer-continuity.employment-access.handback: done — ZCode DeepSeek V4.1 Flash · c138 — 2026-12-17 — `779a1e31c`: new `server/referrerEmploymentHandBack.ts` `handBackOldWorkTx` (strict count-only `EmploymentDisposition`; D-433 release of claimed/allocated/first-look old-company requests as action/reason `employment_change` through the D-038-shape transitions added in `server/db.ts`, accepted-not-Referred reopen with no ledger row, retained-Referred history with live assignee cleared, all active old-company grants revoked, old-company posts closed, capacity allocations released with the active key freed, pending/leased dispatch revoked before send, leaver review links consumed, keyed colleague pool-release notices, one plain seeker notice per released/reopened request and one count-only leaver summary in the transaction) and exported `deliverEmploymentHandBackEmails` post-commit helper capped by the existing `operationalActivityLogs` daily key `d433_handback_email:<recipientUserId>:<yyyy-mm-dd>`; `shared/passReasons.ts` gains the `employment_change` exclusion code (added to this row's owns). 8 focused tests + 173 related employment/lapse/flow-baseline tests pass and `pnpm check` is clean; the post-commit email helper awaits service wiring in the integration/parent row, and composed real-MySQL/browser journeys, exact-head CI and activation remain unverified; both switches stay off.
- D-057-referrer-continuity.enrollment-cutover: built — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f55a — 2026-12-18 — branch `agent/queue/d057-continuity-enrollment-cutover` — `server/privateReferralRoutes.ts` `POST /api/company-referrals/verify-work-email`: while the employment-change switch (`REFERRER_EMPLOYMENT_CHANGE_ENABLED` / injected `employmentChangeEnabled`) is off, behavior is unchanged (no gate read); once on, the authenticated account's current continuity employment is read with `readCurrentReferrerEmploymentTx` (server-selected user id only) and a managed referrer whose current employer differs from the submitted work-email domain, or who is in a gap, gets a 409 `employment_change_required` with `Cache-Control: private, no-store` before any receipt consumption, profile write, reward, alert or activity record; rechecking the same current employer domain stays the existing authorized flow; legacy/unmanaged accounts keep first-time enrollment; a missing gate result fails closed with 503; personal-email validation answers as before. Tests: new `server/referrerContinuityEnrollment.test.ts` 7/7 (switch off unchanged, move refused with no writes, gap refused, same-employer allowed, legacy allowed, fail-closed 503, personal-email 400 intact); `pnpm check` clean. Required CI, real-MySQL contention, browser and live acceptance remain unverified; both creation switches stay off.
- D-057-referrer-continuity.revocation: built — DeepSeek v4.1 Flash · 6f7a — 2026-12-17 — branch agent/queue/d057-continuity-revocation-runtime-20261208 at main `1c0847b75`. The shared logout hook (`revokeReferrerStepUpsForSessionToken`, called by both `/api/auth/otp/logout` and `/api/auth/workos/logout` before the chain receipt) now ends the selected account/session's pending and proven continuity intents through `revokeContinuityIntentsForSession` (account + `sha256(sessionKey)` scoped, live rows only, committed results and other sessions/people untouched, best-effort beside the durable receipt). `DELETE /api/account/sessions/:id` and `/revoke-others` end the other hosted session's intents and step-up before the provider revoke and report `pendingProofsCancelled`; a local failure is 502 without a provider call, a provider failure after cancellation is 502/partial, never full revocation. The tRPC `auth.logout` now revokes the chain and pending proof instead of reporting success for a cookie-only clear (no cookie stays idempotent). Global logout/suspension remain epoch-bound (`sessionsValidAfter` on person + user, already written by `revokeUserSessions`/`setUserSuspended`; pinned by new refusal tests). Evidence: new `server/referrerContinuityRevocation.test.ts` 12/12, `server/accountSessions.test.ts` 17/17, `server/referrerStepUp.test.ts` 29/29; 13 affected auth/continuity/session suites 342/342; `pnpm check` clean. Known boundary outside this row's owns: `/api/dev-auth/logout` still only calls `sdk.revokeSession`. Remaining: full gate/required CI, real-MySQL contention and browser journeys; no switch, money, login, schema or activation change.
- D-057-referrer-continuity.integration: done — 3829818b3 — Claude Opus 5.5 · 6381 — 2026-12-18 — branch `agent/queue/d057-continuity-compose`; composed acceptance across the landed resolver, routes, callback, OTP, employment-access, enrollment-cutover and revocation children; closed the remaining dev-auth logout boundary by ending the selected session's step-up and pending continuity proof before the app-chain receipt, with red-first `server/_core/devAuth.session.test.ts` 7/7; 17 affected continuity/auth/employment suites 437/437 and `pnpm check` clean; exact-head CI and full gate follow; real-MySQL contention, browser journeys and live acceptance remain with the QA/release rows. Prior outcome: composed acceptance, waiting on the eight child rows; fresh branch (Claude Code · db76, 2026-12-04). Before the split: GPT-6.1 Sol · d212 checked `e0822aa93`; an early combined run of uncommitted work was 255 passed and 24 failed. That work was never pushed and is not counted here.
- D-057-referrer-continuity.resolver: done — Instinct · 2026-12-23 — the row's work landed as [PR #2177](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2177), merge `c8a5eff38b19e72e120a8a6dd72b3082f3db23ec` on 2026-12-16T17:01Z with auto-merge enabled after the shared 0137 E2E prerequisite repair (#2383) reached main, carrying implementation `4a49b14269b94b31368ae67e0040106f902d2ba4`. `resolveLoginIdentity` and explicit attachment share `identityEmailOwners` under one lock order (email ownership, then canonical person/user, then the exact alias); exact provider subjects keep precedence, unverified and foreign emails never attach, and the founder is preserved through the existing `adminIdentity` helper. On main: the resolver in `server/db.ts` plus `server/db.loginIdentityLinking.test.ts` (4 cases), `server/db.loginIdentityFastPath.test.ts` (7), `server/db.referrerContinuity.test.ts` (9), `server/identityEmailOwnership.test.ts` (9), `server/referrerPersonalLogin.test.ts` (19) and `server/founderAdminRole.test.ts` (6). This commit is the registry re-sync only (row `todo` → `done`); it changes no source. Not proven here: real-MySQL contention, provider inbox/Google completion, signed-in browser journeys and canonical release acceptance, which stay with the QA/release rows; both creation switches stay off.

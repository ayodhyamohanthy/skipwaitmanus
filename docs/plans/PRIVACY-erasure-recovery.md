# PRIVACY-erasure recovery: truthful completion and durable notice delivery

> Execution ruling under D-200/D-223/D-436, not activation or a change to legal text. Each child needs its own normal picker claim. `ERASURE_COMPLETION_ENABLED` stays false.

## Evidence and authority

Official unblock: Cline GPT-6 · f00f, claim `35fc9c990`, December 2, 2026. Read current instructions, BRIEF/PRD/AGENTS, continuity/collaboration/delegation/gate, roadmap, source and decisions through D-438 against main `a6e060f44`. Prior implementation #1941 is merged; acceptance [PR #1954](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1954), head `722990cb41188f537038fb6a894265777e45c684`, is open and draft. Its green [CI 46876416113](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46876416113) and synthetic/real-MySQL acceptance are retained as bounded evidence, not a release certificate.

The existing [safety probe at that head](https://github.com/ayodhyamohanthy/skipwaitmanus/blob/722990cb41188f537038fb6a894265777e45c684/e2e/privacyErasureRecoveryProbe.ts) was independently executed against main's unchanged erasure implementation in an isolated worktree:

```sh
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 NODE_ENV=test ./node_modules/.bin/tsx e2e/privacyErasureRecoveryProbe.ts
```

It exited 1 with two intended-contract violations: identity removal failure leaves one identity and `in_review` but sends one completion email (expected zero); failure saving the email checkpoint then retry sends two emails (expected one). This is red-first evidence, not a passing test. No database, provider, network or real account was used.

Root causes: `shared/privacyErasure.ts` orders `completion_email_sent` before `identity_removed`; `server/privacyErasure.ts` records progress after each side effect and locks only within one process; `server/emailDelivery.ts` returns a boolean delivery result without an erasure-specific durable receipt/reconciliation contract. Reordering alone cannot recover after recipient removal or an uncertain send. Do not change the probe's expected values to bless either defect.

## User moment and 10/10 precheck

A seeker/referrer deleting their account wants every alias/device, file and personal identity removed, fears false completion or retained data, and expects one truthful notice. The administrator needs exact durable progress and a safe recovery action. Counterparts keep their own history; finance keeps only the existing permitted identity-free records. Trust means no false success, duplicate notice, invented refund or concealed retention.

Prove seekers, referrers, both-role people, administrators and protected founder aliases; English and every released language; keyboard/screen-reader access; desktop 1280 and phones 375/390/320, direct/admin/settings entry, refresh/back and installed-app entry where supported. Include empty/loading/read-error, every failed step, slow/offline connections, restart, separate workers, retries and lost responses. No physical-device, production admin, external-provider or broad audience proof is claimed by this packet.

## Execution rows and ownership

Insert these Base children immediately before the retained release. Existing unrelated order, holders, release branch and source evidence stay intact.

| Row | Dependency | Owned boundary | Acceptance |
|---|---|---|---|
| `PRIVACY-erasure-recovery-contracts` | existing workflow | Shared recovery/version/state schemas and storage blueprint | Strict schemas and executable failure/replay examples; no storage or send |
| `PRIVACY-erasure-recovery-migration` | contracts | Additive SQL and schema E2E only | Next free number at build time; apply twice; unique receipt/claim constraints; verified production migration before schema-dependent landing |
| `PRIVACY-erasure-recovery` | migration | Models/readiness, store/orchestrator, scoped delivery adapter, admin recovery and QA | Original probe green plus real-MySQL cross-worker/crash/response-loss proof; switch off |
| `PRIVACY-erasure-release` | workflow and recovery | Existing activation/acceptance carrier | All existing gates, repair evidence and exact canonical release proof; never enabled by planning |

Each row's exact `owns` is in `docs/plans/assignments.json`; status lives here. One runtime owner integrates the store, sender and UI. No migration number, environment key, dependency, provider account or spending is reserved here. The test-only work on #1954 may land separately when its own gates pass, with no activation; preserve/integrate its tests and captures rather than rebuilding or discarding them.


## Contracts before storage

The contracts child fixes a versioned schema and additive storage blueprint before SQL/business logic:

- One recovery receipt per erasure request, authoritative canonical subject/account scope, version/fencing token, deletion phase, notification phase, attempts, timestamps, lease and closed error reasons. Unique request/notice keys prevent competing workers from creating separate obligations.
- A short-lived, access-restricted, authenticated-encrypted delivery obligation may preserve the last verified recipient across identity removal. No address in `resolution`, logs, activities, captures or public responses. Specify key source/rotation, exact purge/expiry and crash recovery before implementation. Ciphertext remains personal data, never proof of erasure or a legal-retention exemption; an unmet approved Privacy sentence retains the existing founder gate.
- Distinguish deletion confirmed, notification pending/sending/sent/uncertain/failed, recipient purged, and full workflow completed. Only confirmed deletion permits a completion notice; only settled notice (or proven no verified recipient) and purged temporary recipient permit the full completed response. Email failure after identity removal is a retryable notification state, never rerun deletion or lose the recipient silently.
- Preserve existing `erasure-v1` persisted step positions. Do not reinterpret historical strings by swapping array entries. Define compatible decoding and execution order; old premature-email or incomplete logs cannot certify the new contract. Reject malformed/inconsistent state before effects.
- Admin responses expose progress and permitted recovery actions without recipient/provider credentials. Specify existing-route compatibility and failure copy; no change to login, money, provider retention or legal policy.

## Durable runtime and delivery rules

1. Lock/version the request and recovery receipt transactionally. Capture the verified recipient before removal into the minimized delivery obligation. Persist intent and checkpoint each effect; re-read after uncertain writes. Cross-process fences replace correctness reliance on `running: Set`.
2. Confirm every required deletion before enabling the notice obligation. Remove identity and record deletion truth atomically where the same database is involved. External storage/WorkOS effects retain the existing verified, idempotent adapters and failure gates. Retain no unrelated identity as a recovery shortcut.
3. Claim delivery durably before sending. Separate definite rejection from unknown acceptance. A lost provider response or a crash after send must enter an explicit uncertain state, never blindly send again or mark sent. Reconcile by a provider-documented idempotency key or delivery lookup; absent that capability, stop automatic retries, preserve a safe reconciliation obligation and keep release blocked. An outbox/lease alone cannot promise exactly-once external delivery. Do not invent ZeptoMail or Resend guarantees, switch providers, add a paid service or change other transactional emails.
4. Success acknowledgment plus receipt settle once; purge the temporary recipient. Retry after progress-save loss, restart or another worker must observe the durable outcome. Expose plain admin pending/error/reconcile actions and alert/log closed reasons without PII. Define bounded retries, terminal operator recovery and recipient expiry without silently declaring success.
5. Keep the existing founder refusal and identity-review gate before effects, account ownership and counterpart boundaries, financial retention and withdrawal/lapse behavior. This packet grants no new payment, refund, identity merge, provider-retention exemption, legal wording or live-erasure authority.

## Verification and release

- Turn both original probe contracts green without weakening their expectations. Add deterministic tests for notification failure after deletion, missing verified recipient, legacy log decoding, malformed state, final-save loss and recipient purge.
- Real local MySQL: restart after each checkpoint; two independent workers/administrators; stale fencing/lease takeover; rollback and concurrent completion; no duplicate notice/refund/lapse. Prove recipient confidentiality and cleanup, counterpart/financial preservation, all aliases' existing SDK sessions/future-login denial and founder refusal. Fixtures only, local database guards retained.
- Test provider definite rejection, success with lost response and failure saving its receipt using the scoped transport/reconciler. No resend in an uncertain state. Real provider capability evidence is required before claiming exactly-once delivery.
- Existing focused contracts/service/steps/routes/admin suites plus new tests, `pnpm check`, build, token audit and exact required CI. Migration applies twice and must be verified before schema-dependent landing. No test is replaced with a passing expected-failure wrapper.
- Signed-in sandbox journeys, real Tab/keyboard/screen-reader states, desktop/phone captures and slow/offline failure recovery; then the retained release's canonical SHA/readiness checks and separate founder-named disposable live account. Preserve provider/continuity-retention, active-storage and personal-link-hold gates. Report the exact unmet Privacy sentence without changing it.

Rating 9/10: a durable recovery boundary addresses reproduced false completion and duplication; the strongest counterargument is that no local transaction makes an external send exactly once. The explicit uncertain state and release gate prevent that unsupported promise. Loop L6: trustworthy saved account state and recovery; no fabricated conversion or retention metrics.

## Status

- Cline GPT-6 · f00f — 2026-12-02 — two probe violations reproduced against main `a6e060f44`; 187 picker + 29 queue/scope tests pass, 596 assignments valid with unrelated rows/order preserved; three repair children registered; runtime, migration, provider guarantees and activation remain unverified/off.

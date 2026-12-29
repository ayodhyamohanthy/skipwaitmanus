# PRIVACY-erasure recovery: truthful completion and durable notice delivery

> Execution ruling under D-200/D-223/D-436, not activation or a change to legal text. Each child needs its own normal picker claim. The shared default is `false`, but [#4823](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4823) set `ERASURE_COMPLETION_ENABLED` in `wrangler.jsonc` and `VITE_ERASURE_COMPLETION_ENABLED` in `deploy-pages.yml` to `true`. These settings are not proof of live deletion or delivery; the contracts row changes neither.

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

### Locked v2 contract and storage handoff

`shared/privacyErasureRecovery.ts` is a pure contract, not the runtime repair. It
exports strict receipt/subject/deletion/recipient/notice/delivery-observation/admin
schemas, `decodeLegacyErasureRecovery`, `erasureRecoveryNextAction` and the safe
`erasureRecoveryAdminView` projection. `server/privacyErasure.ts` projects the
receipt and `GoalAdminPrivacyRequests.tsx` validates the response. This contract
does not send, encrypt, delete or store anything.

**Truth and compatibility.** v2 deletion order is access, open work, profile,
documents, messages, provider, identity. Keep the eight `ERASURE_STEPS` positions
and `erasure-v1:` serialization unchanged. The legacy decoder distinguishes no
log, invalid/unknown-version/inconsistent log and historical progress; it never
certifies deletion or completion. Even `dddddddd` needs re-verification. Once the
first six legacy checkpoints are settled, the email may have been sent even if
its checkpoint is pending: a send followed by a lost progress write is possible.
Persist that risk as `legacyNotice: uncertain`, separately from the new pending
notice. Re-verify deletion without repeating completed financial/lapse effects;
then reconcile the old notice, never silently resend it. If identity removal
already lost the address, use `recipient: unavailable`, not `verified_absent`.
A historical email sent before deletion is not a truthful v2 notice certificate;
an unresolvable case remains an explicit operator/release gate, not a new policy.

**Exact prospective storage.** The migration child allocates the next free SQL
number and creates one empty additive InnoDB `privacyErasureRecovery` table:

| Columns | Required shape / constraints |
|---|---|
| `requestId`, `v` | `INT` primary key, FK to `privacyRequests.id` with `RESTRICT`; version exactly `2`. One obligation per reviewed erasure request, never a cascade that loses recovery. |
| `subjectUserId`, `subjectPersonId`, `accountIdsJson` | Non-null `INT` user FK and nullable canonical-person FK, both `RESTRICT`; sorted unique positive 32-bit account IDs containing the primary user. Capture only the server-resolved canonical scope under identity/request locks. No email, name or provider-account identifier. Existing erased account/person rows remain opaque; never merge identities. |
| `revision`, `fence` | Positive `BIGINT UNSIGNED`, capped at JavaScript's safe-integer maximum. Every mutation increments revision; every new lease/expiry cancellation increments fence. No wraparound or unchanged-version success. |
| `leaseToken`, `leaseClaimedAt`, `leaseExpiresAt` | Nullable ASCII/binary UUID and `DATETIME(3)` pair, all null or all present; expiry is exactly claim + 30 seconds. A lease is not provider idempotency. |
| `deletionStepsJson`, `deletionConfirmedAt`, `deletionReason` | Seven required named states, an ordered settled prefix with at most one failed step, closed existing non-email reason; confirmation is non-null iff every deletion is verified. Database identity removal and final confirmation commit together. |
| `noticeKey`, `messageDigest`, `legacyNotice` | Non-null unique ASCII/binary UUID, non-null lowercase SHA-256 hex digest, and `none`/`uncertain`. Key, scope and digest are immutable. The digest binds the notice key, fixed template version and exact message body, never the address. Recipient binding is authenticated separately by the envelope AAD, so key rotation changes neither message identity nor expiry. |
| `noticeState`, `noticeAttempts`, `noticeProvider` | Exact exported enums, attempts `0..5`; provider pinned before first dispatch and unchanged thereafter. No provider fallback or blind replay. Pending/not-needed have zero attempts; every sending/uncertain/failed/sent state has a recorded dispatch. |
| `noticeAttemptedAt`, `noticeRetryAt`, `noticeAcceptedAt`, `noticeEvidenceDigest` | Nullable `DATETIME(3)`/SHA-256 hex fields with schema parity. Only definite rejection has a retry time, at least 60 seconds after dispatch. Only accepted evidence has both acceptance time and evidence digest. `sent` means provider acceptance, never inbox delivery. |
| `recipientState`, `recipientCheckedAt`, `recipientCapturedAt`, `recipientExpiresAt`, `recipientPurgedAt` | Exact tagged states; only a pre-removal verified absence waives a notice. Captured expiry is exactly capture + 24 hours, never renewed by retries. Purge retains only timestamps. |
| `recipientAlgorithm`, `recipientKeyId`, `recipientIv`, `recipientTag`, `recipientCiphertext` | Present only for `encrypted`, otherwise all null. `A256GCM`, key fingerprint 64 lowercase hex, fresh 12-byte IV, 16-byte authentication tag and at most 1,280 ciphertext bytes (schema hex encoding). No plaintext or address hash. These fields are private, never an admin projection. |
| `createdAt`, `updatedAt`, `completedAt` | Application-sampled UTC `DATETIME(3)`, never correctness comparisons with database `NOW()`. Completion only after verified deletion, settled notice, no legacy uncertainty, no ciphertext and no lease. |

Indexes: unique `noticeKey`; due-work `(noticeState, noticeRetryAt, requestId)`,
lease `(leaseExpiresAt, requestId)` and purge `(recipientState, recipientExpiresAt,
requestId)`. Enforce scalar ranges, enum/nullability, atomic lease/envelope field
groups and timestamp relationships with DDL checks where expressible; validate
the entire reconstructed strict receipt on reads and before writes. JSON checks
do not prove account ownership: creation re-resolves every scoped account under
the canonical identity fence. No backfill or inferred completion from old logs.
Apply-twice/drift/uniqueness/FK/concurrent-claim tests and production checksum/
schema proof precede schema-dependent landing. Rollback retains opaque receipts,
fences and evidence; it neither clears uncertainty nor extends address retention.

**Encryption, expiry and rotation.** Runtime must declare/wire a dedicated secret
key ring through `.env.example`, runtime validation and Worker passthrough; this
child provisions no key or environment variable. It must contain an explicit
active 32-byte random AES key plus retained decrypt-only keys, indexed by each
key's SHA-256 fingerprint; never derive it from rotating session/OTP secrets.
AES-256-GCM authenticates the version, request ID, canonical scope digest, notice
key, key fingerprint and capture/expiry timestamps as AAD. Only the last verified
email (at most 320 Unicode characters / 1,280 UTF-8 bytes) is encrypted. Validate
the envelope, key fingerprint and GCM tag before use; schema-valid ciphertext is
not authentication proof. Rotation re-encrypts with a new IV and active key under
CAS while preserving notice binding and original expiry; retain an old decrypt
key until no unexpired row needs it. Missing/invalid keys fail closed and alert
without logging envelope values; no recapture or TTL reset after identity loss.

Purge immediately after settled acceptance, and at the fixed 24-hour expiry
regardless of notification success. The runtime owner supplies a bounded oldest-
first purge/recovery tick at least once a minute, including while creation is
off. Expired ciphertext cannot be decrypted or dispatched; expiry purge may
cancel an active fence/lease, marking an in-flight send uncertain. A stale worker
cannot commit success afterward. Confirm actual nulling by readback within that
tick; a failed purge remains failed/alerted, never reported as erased. Expiry
does not prove that no verified address existed, settle a notice or complete the
workflow. Keep an identity-free operator obligation after purge; never silently
abandon it. This temporary ciphertext is personal data, with provider retention
and the unchanged Privacy sentence still release gates, not a retention waiver.

**Dispatch, fences and response loss.** Lock `privacyRequests` then its recovery
row, bind authoritative scope, compare revision/fence and acquire one lease in a
transaction; no network under those locks. Re-read/validate before each effect.
Checkpoint `sending`, provider, fixed message/key/digest, attempt increment and
lease durably *before* network dispatch. Conclusive rejection alone permits
`failed` and a delayed retry, at most five total dispatches inside the unchanged
recipient lifetime; cap exhaustion requires an operator. Timeout, ambiguous
response, crash or failure persisting acceptance means `uncertain`, including an
expired `sending` lease. A new worker reconciles that same provider/key/payload;
it never converts a lease expiry into send permission. Observations must use
`erasureDeliveryObservationSchema` (`accepted`, `not_accepted`, `uncertain`),
bound to the original key/provider with evidence digest for conclusive answers.
The generic `{ sent: boolean }` adapter is insufficient. A lookup miss or 404 is
not proof of non-acceptance without the provider's documented guarantee.
Actual idempotency/lookup capability, its horizon and evidence must be checked
before release; neither provider is certified by these schemas.

On a lost database response, re-read durable revision, fence and notice state
before deciding. On a lost final response, replay the same completed receipt;
do not rerun deletion, resend or emit another completion audit. Final purge,
receipt `completedAt` and `privacyRequests.status=completed`/active-key release
are transactional (or a prior verified purge plus that same closing transaction).
Neither process-local `running` nor a historical `isErasureComplete` result is
completion authority. The pure next-action helper grants no lease or effect.

**Existing-route and admin contract.** Keep the existing authenticated review
endpoint, origin/admin/founder/identity-review checks and request body. Preserve
the existing `request`/`erasure` fields and incomplete/completed semantics; add an
optional strict `recovery` view for the updated admin consumer. It contains only
request ID/revision, status, deletion truth, notice/recipient/legacy states and
one closed next action. It contains no subject IDs, envelope, recipient, provider
receipt, key, credentials or arbitrary error text. Render the shared fixed action
copy, distinguishing deleted-but-not-notified from fully completed; failed reads,
clock regression or malformed progress authorize no effect. The old `resolution`
stays the bounded historical note/log, never v2 state or ciphertext.

D-1148: `send_notice` requires confirmed deletion, an encrypted recipient, no
unresolved legacy send, and a pending or definitively failed notice. The receipt
still controls retry timing, attempt limits, expiry and leases. The request status
and erasure outcome must agree. When `recovery` is present, it must describe the
same request ID and status. A legacy response may omit it.

Human: the person leaving wants control and a truthful end, fears retained data
or a false notice, and expects one clear result. Uncertainty reduction (Hirsh,
Mar & Peterson 2012, `docs/PSYCHOLOGY.md`) means distinguishing deletion from
delivery honestly; they would see exactly the remaining obligation, not a false
success. Contract fixtures do not prove a mounted audience/device journey.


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

## Migration 0142 local evidence — December 7, 2026

`0142_privacy_erasure_recovery.sql` creates only the empty additive InnoDB table:
36 columns, 14 enforced checks, seven indexes (primary/notice uniqueness included)
and three signed-parent `RESTRICT` foreign keys. Preflight compares exact column,
index, constraint, FK and CHECK definitions before CREATE; unknown/incompatible
tables, views, triggers, partitions and disabled integrity checks refuse without
rewriting existing definitions or rows. Expected CHECK literals alone are encoded
to MySQL metadata's quote representation; actual metadata is never normalized.

Red-first boundary proof reproduced a valid UUID plus newline being silently
truncated by MySQL's fixed-width string assignment, despite strict mode. UUID/hex
columns now use VARCHAR capacity one above the contract maximum, with unchanged
exact-length/alphabet checks: suffixes remain visible for rejection. Nil and
lowercase max UUIDs plus mixed-case versions 1–8 are valid; uppercase/mixed-case
max, bad versions/variants and whitespace suffixes are rejected, matching the
installed Zod contract. Runtime models must preserve these physical widths and
continue validating the complete strict receipt before writes and after reads.

Local MySQL 8.0.46 (`lower_case_table_names=2`), explicitly owned loopback schemas,
temporary no-web-server Playwright configuration: **35/35 pass**. This includes
fresh apply/replay, populated replay with byte/millisecond/parent preservation,
connection-loss recovery, FK/unique refusal, every ordered deletion prefix,
malformed scalar/JSON/envelope/notice/completion states, exact drift refusal and
independent concurrent claims, stale fences/expiry cancellation and rollback.
All per-test schemas are cleaned; the test-only CAS seam is not a runtime repair.
Strict E2E TypeScript and `pnpm check` pass; five focused contract/migration-gate
suites pass **119/119**. Migration lint, deploy-trigger and design-token audits pass.
SQL SHA-256: `95011e5527fd19f2765b7b0f23617de83f155b2358f774506bd9891b17b73b18`.

Build, exact-head CI/all E2E (including Linux `lower_case_table_names=0`), protected
landing, production guarded application/checksum/schema/readiness remain pending.
No schema-dependent runtime landing before verified production migration. Scope
ownership, immutable bindings, monotonic mutations, provider idempotency/evidence,
encryption and purge orchestration remain the runtime child's obligations. Original
probe, legal/provider/live-account and activation gates remain; completion is off.

## December 8 migration verification

Official make-green takeover `GPT-6.1 Sol · 4f81`, `8b1607d63`, retains
implementation `033783101` and integrated main `b34b0e806`; decisions D-438
through D-480 do not alter this storage-only contract. The registry now names
the already-committed schema fixture explicitly, without changing task order,
dependencies, carrier or status. No SQL or runtime change is supplied here.

Independent local proof on owned loopback MySQL 8.0.46
(`lower_case_table_names=2`): the committed
`e2e/privacy-erasure-recovery-schema.e2e.ts`, through a temporary configuration
without a web server, passes **35/35**; all temporary test schemas are removed.
The original UUID/hex suffix, malformed-state, replay, restrictive-parent,
concurrent-claim, stale-fence and rollback cases remain unchanged. The five-file
focused run below passes **78/78**; this is distinct from the prior 119-test run:

```sh
LANG=en_US.UTF-8 pnpm vitest run shared/privacyErasureRecovery.test.ts shared/privacyErasure.test.ts scripts/migrationGate.test.ts scripts/lintDeployMigrations.test.ts server/deployMigrations.test.ts --maxWorkers=1
```

[Exact takeover CI 47971102776](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47971102776)
passes typecheck, all three unit shards and production build. E2E fails before
0142 is reached: unchanged `0137_board_discovery.sql` rejects the scratch schema
at line 313 (MySQL 3141). The same failure is in inherited
[CI 47952465466](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47952465466).
The initial scratch-schema repair request on
[PR #2356](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2356#issuecomment-7503930468)
is historical. The active prerequisite is now
[BUG-2366](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366), owned by
`GPT-6.1 Sol · 5415` on its existing `agent/bug/2366-ci-canonical-drizzle-schema-fails-migration-0137-compatibility-preflight`
carrier. Integrate its published repair through the normal landing path, then
rerun #2347's exact integrated CI; do not duplicate it or weaken immutable 0137.
Local `pnpm check` exceeded its 180-second command deadline without diagnostics;
the exact-head CI pass is separate evidence, not a local pass.

Shared package links pointed into a removed temporary worktree; an isolated
symlink view reuses the intact installed payloads without an install, manifest
change or shared-tree mutation. Linux case-sensitive/integrated E2E, protected
landing and production guarded checksum/schema/readiness proof remain pending.
PR #2347 stays draft; no schema-dependent consumer lands before that proof and
`ERASURE_COMPLETION_ENABLED` remains false.

## December 8 make-green continuation

Official takeover `Cline · 1563` at `7ae6a4de76` independently checked the
published migration and retained the existing carrier. Current main
`2241271122` is already an ancestor; D-438 through D-480 and the prior
#2347/#2366 outcomes preserve this storage contract and completion-off state.
The isolated checkout immediately links the existing dependency installation;
no manifest, lockfile, shared package or SQL change is made.

Fresh focused checks pass **121/121** across six files:

```sh
LANG=en_US.UTF-8 pnpm vitest run shared/privacyErasureRecovery.test.ts shared/privacyErasure.test.ts scripts/migrationGate.test.ts scripts/lintDeployMigrations.test.ts scripts/registerShape.test.ts scripts/briefContract.test.ts --maxWorkers=1
```

Direct migration lint passes and the unchanged 0142 SHA-256 matches the
recorded value above. The committed standalone schema suite also independently
passes **35/35** on an isolated MySQL 8.0.46 loopback instance with
`lower_case_table_names=2`, using a temporary no-web-server Playwright config
and the existing tests unchanged. Apply/replay, exact schema drift refusal,
parent preservation, two-connection claims and stale fencing all pass; readback
confirms no `sw_erasure_*` scratch schema remains. This macOS run is not Linux
or integrated migration proof.
[Exact takeover CI 48035779200](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48035779200)
passes typecheck, all unit shards/aggregate and production build, but its
[E2E preparation](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48035779200/job/147372052387)
again fails at `0137_board_discovery.sql:313`, MySQL 3141, before 0142 or
journeys. The owning generator, Drizzle schema and immutable 0137 are identical
to main. BUG-2366's published carrier still contains its ownership marker only;
no prerequisite repair is available to integrate. Keep #2347 draft and do not
weaken migration refusal, duplicate the existing repair, claim production
application or enable erasure completion.


## Status

- PRIVACY-erasure-recovery-contracts: built — new-provider-6/gpt-6.3-astra · 10e0 — 2026-12-23 — D-1148, [claim 447e80f70](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/447e80f7077f9a4becb74f78ea18b22ee6908c6a), `agent/queue/privacy-erasure-recovery-contracts-repair`: 15 invalid cases accepted before the fix, 0 after (38/38 contract tests). With main `1fee9edc5`, 165/165 tests across 9 focused suites passed, plus both synthetic recovery probes (0 notices on identity failure, 1 across lost progress and retry), typecheck, token audit, migration lint, deploy triggers and build. Exact-head CI and live behavior unverified; no switch change, live deletion or delivery.

- PRIVACY-erasure-recovery-contracts: todo — GPT-6.3 Astra (Xingchi 10) · e51e — 2026-12-23 — D-986/D-1129 verification of PR #2185 (merge `90b51d357`, [CI 47619560130](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47619560130)): 29/29 existing tests passed, but 2 of 6 additional synthetic schema cases failed on inconsistent administrative recovery states (report `69f782463`). Cross-field validation and regression tests remain necessary before closure. No live deletion, delivery or release was tested.
- PRIVACY-erasure-recovery-contracts: todo — new-provider-19/deepseekv4.1-flash-1214 · 6be8 — 2026-12-23 — verification re-sync (D-986): PR #2185 merge `90b51d357` is an ancestor of main `b6e99577c`; `shared/privacyErasureRecovery.test.ts` passes 21/21 on main. Re-probed the two contradictory states on main and both still validate: `erasureRecoveryAdminViewSchema` accepts action `send_notice` with `deletionConfirmed: false` (`shared/privacyErasureRecovery.ts:157`), and `erasureRecoveryCompletionResponseSchema` accepts a completed response whose recovery view is `status: "in_review"` (`shared/privacyErasureRecovery.ts:197`); valid controls also pass. Cross-field validation and regression tests remain necessary before closure; no live deletion, delivery or release was tested.
- PRIVACY-erasure-recovery-contracts: todo — new-provider-18/deepseekv4.1-flash-1214 · 9753 — 2026-12-23 — CEO review (D-1148, D-200, D-373 (6), D-986, D-1129): the row's own branch `agent/queue/privacy-erasure-recovery-contracts` already has merged PR #2185, so the picker keeps handing verification re-syncs instead of the build the blocked report asks for; moved to fresh build carrier `agent/queue/privacy-erasure-recovery-contracts-repair` with the same id, lane, tier and `todo`. PR #4946 (`a70524759`) is a verification re-sync that left the row todo; both contradictory recovery states still validate (`send_notice` with `deletionConfirmed` false; completed response with `in_review` recovery). The fresh carrier carries the cross-field validation and regression tests; no live deletion, delivery or activation is claimed.
- PRIVACY-erasure-recovery: done — c2cf82b77 — DeepSeek V4.1 Flash · e03e — 2026-12-17 — branch agent/queue/privacy-erasure-recovery: v2 receipt store (`server/privacyErasureRecoveryStore.ts`, `drizzle/schema.ts`), pure transitions (`server/privacyErasureRecoveryState.ts`), AES-256-GCM recipient envelope + pinned single-provider delivery adapter (`server/privacyErasureDelivery.ts`), orchestrator rewrite (`server/privacyErasure.ts`), 0142 schema readiness (`server/privacyErasureRecoverySchema.ts`), expiry-purge/lease-recovery tick (`server/privacyErasureRecoveryTick.ts`, production container loop every 60 s plus hourly job), key ring `ERASURE_RECOVERY_KEY_RING` (`.env.example`, `src/worker.ts`), admin recovery view copy. Original probe green (0 violations: 0 emails on identity failure, 1 email across lost-save retry); focused suites pass; local `pnpm check`/`pnpm build` pass. Real-MySQL recovery E2E added (`e2e/privacy-erasure-recovery.e2e.ts`, all four tests green in CI) and schema readiness verified locally against MySQL 8.0.46; exact-head CI/landing and production migration proof pending; `ERASURE_COMPLETION_ENABLED` stays false.
- PRIVACY-erasure-recovery-migration: make-green — ZCode GPT-6.1 Sol · 44c7 — 2026-12-09 — [PR #2347](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2347), takeover `e32f92a13f`, pushed checkpoint `8921c824e8`: exact main `5ffa728c71` integrated; prior six focused suites pass 121/121 (21.30 s), local `pnpm check` passes without diagnostics (168.01 s within 180 s), migration lint passes (12.75 s), 0142 checksum unchanged. Follow-up four-suite validation passes 95/95 (30.65 s). [Checkpoint CI 48275239268](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48275239268) is green: typecheck, all unit shards/aggregate, build, “Base schema, deploy migrations applied twice, drift check” and [E2E Journeys](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48275239268/job/148203167831) pass. Final integrated CI and production proof pending; completion off.
- PRIVACY-erasure-recovery-migration: done — 76430c3ef — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `c447dbf80` — [PR #2347](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2347) (head `facb138de`, merged 2026-12-09T11:10:30Z) is merged as `76430c3ef`, an ancestor of main. On main `drizzle/deploy/0142_privacy_erasure_recovery.sql` exists (SHA-256 `95011e5527fd19f2765b7b0f23617de83f155b2358f774506bd9891b17b73b18`) and migration lint passes. `e2e/privacy-erasure-recovery-schema.e2e.ts` passes 35/35 on main `c447dbf80` against local MySQL 8.0.46 (`E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait`): 0142 creates exactly one empty additive table with exact metadata, replays twice, preserves every byte and millisecond across reconnect, enforces request/notice uniqueness and signed FK RESTRICT, refuses every metadata drift before CREATE, and the storage seam has one claim winner with stale revision/fence/expired lease writes failing after reconnect. Production migration verified in Deploy API run 51266095612 (commit `030badc33`, 2026-12-23 06:33 UTC): `skip 0142_privacy_erasure_recovery.sql (already applied)` and `migration gate passed: 0 applied`. The schema-dependent runtime row `PRIVACY-erasure-recovery` is done (`c2cf82b77`). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- Cline GPT-6 · f00f — 2026-12-02 — two probe violations reproduced against main `a6e060f44`; 187 picker + 29 queue/scope tests pass, 596 assignments valid with unrelated rows/order preserved; three repair children registered; runtime, migration, provider guarantees and activation remain unverified/off.
- PRIVACY-erasure-recovery-contracts: built — GPT-6.1 Sol · ab1b — 2026-12-06 — [claim 84343ed52](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/84343ed52383f5b0cdcdb76d01c43526f35ebfde); final-code contract tests 29/29 and focused strict TypeScript pass; earlier six-suite run 92/92, full typecheck and broader rerun timed out; protected CI, runtime repair, SQL, provider capability and activation remain unverified/off.
- PRIVACY-erasure-recovery-contracts: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — took over the quiet branch `agent/queue/privacy-erasure-recovery-contracts-repair` from new-provider-6/gpt-6.3-astra · 10e0; brought its unpushed implementation commit `d8cb41cf5` onto the branch (merged `e66262eff` and current main `b6e5a3ec4`), keeping the cross-field validation in `shared/privacyErasureRecovery.ts` (`send_notice` requires confirmed deletion, an encrypted recipient, no legacy uncertainty and a pending or failed notice; completion responses require request status to match the erasure outcome and any recovery view to match the request ID and status) and the red-first regression tests in `shared/privacyErasureRecovery.test.ts`; focused `shared/privacyErasureRecovery.test.ts` 38/38 pass; row status done.

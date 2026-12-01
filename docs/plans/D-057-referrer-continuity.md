# D-057 referrer continuity: execution split, not a shipped feature

> Read `docs/BRIEF.md` first. This packet implements the approved planning assignment; source work requires each child's own normal picker claim.

| Field | Value |
|---|---|
| Parent | `D-057-referrer-continuity`, §3b |
| Planning branch/session | `agent/architect/d057-referrer-continuity`, GPT-6.1 Sol · 1d65 |
| Risk | Tier 1 implementation family; this change is docs/registry only |
| Audited main | `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, November 30, decisions through D-424 |
| Prior outcome | `afbf01948` was claim-only, no published packet/PR; official takeover `f4d37a32c` preserves it |
| Goal / loop | Preserve referrer participation and private progress through job changes; L4 employee request-inbox and L6 saved progress |

## 1. Outcome and authority

A person proves a personal email/password or Google login inside the portal, then keeps the same private record after a new work-email code or a gap. A personal session shows the record/seeker side, not company-referrer powers. The omitted Find nudge offers that real linking flow before work-email-only users job-hunt. Planning completes only the packet/queue split below: no source claim, SQL, implementation, migration, provider call, recipient email or activation is created by registration.

Binding owner text:

- **D-057:** "from inside the portal a signed-in referrer can add a personal login ... to the same account, proven at the time of linking"; "the old company's access ends, and the record carries over"; during a gap, "with referrer features off until a current work email is verified"; "the record stays private". Linking never merges people with separate credits, requests or referrals.
- **D-245:** a personal-login session proves its current work email in that same account/session; standalone code login is not an in-session step-up.
- **D-398:** a chosen screen name stays with its person; old links reach them or nobody, never a new owner.
- **D-400:** no route, script, job, alias or administrator may suspend, demote, merge away or lock out the founder; use the existing fixed admin-identity helper, never another definition.
- **D-406/D-408:** personal link/code, password/social and work-email-bound passkeys keep their approved boundaries. No personal method on referrer-facing sign-in.
- **D-414/D-415:** own-employer privacy covers the canonical person, every company directory domain and subdomains; the Find nudge follows real continuity, not an unbuilt settings link.
- **D-200/D-223/D-309/D-370:** file-owned pieces, normal claims, output dependencies only, protected PR auto-merge on exact green required CI. No model or independent-review dependency; shared filenames alone do not stop isolated development.
- **D-421/D-422:** the mobile switches remain off with their comparison/phone acceptance; Group work remains parked. Neither decision releases continuity by implication.

## 2. Current source audit

Find symbols before relying on drifting line numbers. Inspected source, not runtime acceptance:

| Boundary | Current evidence and implication |
|---|---|
| Canonical identity | `drizzle/schema.ts:5-31,59-73`: one unique primary email anchor and exact provider/subject/openId aliases; identity audits are not single-use source/session proofs. `users.canonicalPersonId` is not unique. Ambiguous canonical users must be refused, never consolidated. |
| Login resolution | `server/db.ts:169-270`, `resolveLoginIdentity`: exact subject first; a new verified email otherwise allocates/locks its primary-email person. Additional-email ownership must be unique across ordinary login and explicit linking to avoid split people. |
| Provider completion | `server/_core/workosSession.ts:60-85`, `completeWorkosLogin`: resolves before `beforeSession`, then mints cookies. Do not use it to attach a target credential to a logged-in source. |
| Google/password proof | `workosAuth.ts:294-329,355-425` has ordinary login state/callback; `passwordWorkosClient.ts:18-25` has email-only create/reset; `passwordWitness.ts:18-60` records setter inbox proof. A dedicated linking purpose must preserve the source session and commit a matching witness atomically. |
| Work-email enrollment | `privateReferralRoutes.ts:695-769`, `workEmailOtp.ts:193-205`, `db.ts:1713-1780`: authenticated in-portal receipt/profile upsert and recoverable delivery exist, but do not form a complete session/version-bound move/alias/history transition. Existing alternative enrollment callers must use the same new guard after activation. |
| Employment/session proof | `profiles` at `schema.ts:75-84`, `getVerifiedWorkEmailAccess` at `db.ts:1344-1347`; D-245 checks profile domain/time. Current code-session, future work-passkey and ended-credential behavior must consume one explicit employment/version boundary, not alias ownership alone. |
| History | `db.ts:1352-1370,1427-1444`: impact requires work access; the broad summary also ensures a wallet. New private gap history must be read-only aggregates for the same canonical user, not a relaxation of active inbox, document or conversation access. |
| Links and privacy | `db.ts:1471-1504` retains chosen names and checks current profile at public resolution; `ownEmployerGuard.ts:45-69` reads current verified profiles across aliases. Historical employment must not be projected as current. |
| UI | `goal/settings/AccountSection.tsx:9-40` has verification/sessions/deletion, not linking or gap controls; `GoalReferrerImpact.tsx:45-97` gates the record; `GoalResetPassword.tsx:21-24` reads ordinary reset tokens. Reuse goal primitives with a distinct linking-fragment branch. |
| Find | `components/goal/nav.ts:9-19`, `GoalAppShell.tsx:28-54`, `Explore.tsx:53-79`; `/jobs` instead uses `JobExplorer.tsx:3-6` and `DiscoveryFrame.tsx:14-31`. A single shared nudge implementation needs both actual mounts. |
| Sign-out | `routers.ts:22`, `accountSessions.ts:66-95` and OTP/WorkOS logout are separate entry points. Sensitive pending proof must follow actual scoped/global revocation, not merely a cleared browser cookie. |

Primary provider evidence: [WorkOS identity linking](https://workos.com/docs/authkit/identity-linking), [authentication API](https://workos.com/docs/reference/authkit/authentication), and the pinned [Node v10.12.0 response](https://github.com/workos/workos-node/blob/v10.12.0/src/user-management/interfaces/authentication-response.interface.ts)/[serializer](https://github.com/workos/workos-node/blob/v10.12.0/src/user-management/serializers/authentication-response.serializer.ts). Exact `GoogleOAuth` method plus verified email is required; an absent optional method is not proof. A WorkOS profile lookup is not a password-setter witness. No SDK/provider call or inbox acceptance was exercised by this planning audit.

## 3. Decided technical boundaries under D-200

1. **Separate proof from attachment.** A ten-minute durable intent binds the active/fresh source canonical user/person, selected session digest, purpose/method, target, source revocation and expected employment version. Proof acquisition never resolves another local person or installs its session. Same-source finalization commits ownership, alias/witness/audit and one recoverable result atomically.
2. **One email owner.** Introduce a unique verified-email ownership boundary consumed by ordinary first-subject resolution and explicit linking. Preserve exact-subject precedence and unverified isolation. Another person, another canonical user or an apparently empty account is refusal/private review, never transfer, freeze or merge. Existing primary-email fields remain historical compatibility, not a competing additional-email allocator.
3. **Migration before models/runtime.** Contracts lock the exact blueprint before the additive migration. Required storage: unique email owners, durable source-bound intents/proof/result receipts, append-only employment events/version and additive alias retirement metadata. Existing audits are not authorization state. The migration child reserves the next free number and verifies real MySQL replay plus production checksum/schema before dependent code lands; none is reserved here.
4. **Current employment is not login ownership.** A new work-email receipt attaches the new work alias to the same canonical user while changing current employment atomically. Ended credentials never restore a previous company/gap. Private history remains read-only; company actions, D-245 proofs, work passkeys, links, allocation and delivery use current employment/version. Retirement/ownership and recovery survive switch rollback.
5. **Two independent creation switches, both initially false.** `REFERRER_CONTINUITY_ENABLED` for personal linking/private record/Find; `REFERRER_EMPLOYMENT_CHANGE_ENABLED` for move/gap creation. The personal release does not turn on employer mutation. No env key, dependency or provider/dashboard setting is planned. Use the existing OAuth callback URI with purpose dispatch, not a new allowlist setting.
6. **One integration owner.** New linking and employment services can build independently after storage; only integration changes existing DB/auth/session/enrollment/delivery boundaries. It mounts real APIs after both services exist, never stubs/no-ops. The UI/Find/QA/release chain consumes that composed result.
7. **No hidden policy default.** Unsettled old-work cases refuse before mutation and hold only employer/gap release; personal linking/history/Find proceed. Exact owner questions and recommendations are in the employer-release packet. This registration neither answers them nor claims a partial feature complete.

### 3.1. Shared v1 contract and persistence conventions

`shared/referrerContinuity.ts` owns the strict, recursive v1 schemas/types for start/confirm/cancel/recover, `ContinuityState`, operation responses, closed refusals and internal source/target/proof/intent receipts. Inputs never accept source authority. Public operation responses expose only `version, operationId, intentId, expiresAt, state` and, only when committed, `result`; no proof, subject, target address, state challenge or session digest. `REFERRER_CONTINUITY_ENABLED=false` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED=false` gate creation independently, not historical enforcement/recovery. This is a prospective blueprint, not SQL, a migration reservation or feature acceptance.

The exact types below are MySQL types; all new tables use InnoDB. `UUID` means `CHAR(36) CHARACTER SET ascii COLLATE ascii_bin` (canonical lowercase UUID); `DIGEST` means `CHAR(64) CHARACTER SET ascii COLLATE ascii_bin` (lowercase SHA-256 hex); `FINGERPRINT` means `CHAR(66) CHARACTER SET ascii COLLATE ascii_bin` (`h:` plus HMAC hex using `workEmailStorageKeys`' existing normalization/key, not a plain address hash or a newly normalized/rotated digest). Email/domain columns use `utf8mb4_bin`; normalize owner/personal emails by the resolver's trim/NFKC/lowercase rule, not collation or SQL `LOWER(TRIM())` alone. Domain normalization/validation follows the shared corporate-domain contract. Every column is explicitly marked `NOT NULL` or `NULL`; no new clock/default/update trigger or auto-generated business value is implied.

`TIME` below is `DATETIME(3)`, UTC supplied by the application and round-tripped to the shared exact `YYYY-MM-DDTHH:mm:ss.sssZ` format (years 1000–9999). All decisions use one captured app-clock instant per transaction; never MySQL `NOW()` or database/session timezone comparisons. All person/user IDs remain **signed `INT`**, positive at the API boundary, matching `canonicalPeople.id`/`users.id`. All new FKs below use `ON DELETE RESTRICT ON UPDATE RESTRICT`. Existing entities, primary-email compatibility anchors, profile columns and alias keys/FK behavior remain unchanged. `users.canonicalPersonId` is **not unique**: separate FKs do not establish a consistent user/person pair; readers/writers must lock and validate the exact pair and refuse ambiguous canonical users. Do not invent a referenced `(users.id, canonicalPersonId)` or alias composite unique key.

### 3.2. `identityEmailOwners`: the only verified-email allocator

| Column | Exact type / nullability | Meaning |
|---|---|---|
| `normalizedVerifiedEmail` | `VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL` | Full normalized verified address; primary key, shared `continuityEmailSchema` |
| `canonicalPersonId` | `INT NOT NULL` | FK `identity_email_owners_person_fk` → `canonicalPeople(id)` |
| `canonicalUserId` | `INT NOT NULL` | FK `identity_email_owners_user_fk` → `users(id)`; exact user of that person |
| `createdAt` | `TIME NOT NULL` | App time ownership was recorded, **not** invented provider verification time |

Keys: `PRIMARY KEY(normalizedVerifiedEmail)`; nonunique `identity_email_owners_person_idx(canonicalPersonId)` and `identity_email_owners_user_idx(canonicalUserId)`. No unique person/user key: a person may own multiple verified emails. A claim is immutable; duplicate email succeeds only for the same exact pair. Another user of the same person is still a conflict. Returning exact `(provider,subject)` aliases win over email lookup, subject to retired/suspended/revoked denial; a verified additional email never overrides a known subject. Unverified email never claims this table. Existing `canonicalPeople.normalizedVerifiedEmail` remains historical compatibility, not a second allocator.

**Backfill preflight, before ownership/data writes:** collect nonnull verified canonical anchors and nonnull verified alias emails, normalize with the same application function, and resolve every candidate to exactly one existing canonical user/person. Collapse equivalent evidence for that same pair only. Refuse the entire backfill with count-only diagnostics if an email has distinct owners, a candidate person has zero/multiple canonical users, an alias's user/person disagrees, a normalized value is invalid, or existing ownership disagrees. `users.email`/`loginMethod`/apparent emptiness is not verification or a tie-breaker. Do not choose a winner, merge/reparent, freeze/suspend, transfer, print addresses or use `INSERT IGNORE` to hide conflict. Revalidate the complete candidate set under a write fence/shared locking cutover before inserting, so preflight cannot race an ordinary resolver; the migration child must prove that fence and partial-replay behavior. A refusal leaves legacy identity/business data untouched and does not partially backfill claims.

### 3.3. `referrerContinuityIntents`: exact row ↔ shared receipt mapping

| Column(s) | Exact type / nullability | Shared v1 mapping |
|---|---|---|
| `intentId`, `operationId` | Each `UUID NOT NULL` | `intentId`, authenticated idempotency `operationId` |
| `version` | `TINYINT UNSIGNED NOT NULL` | Literal `1`, `continuityVersionSchema` |
| `sourcePersonId`, `sourceUserId` | Each `INT NOT NULL` | `source.sourcePersonId`, `source.sourceUserId`; FKs `continuity_intents_person_fk` → `canonicalPeople(id)`, `continuity_intents_user_fk` → `users(id)` |
| `sessionKeyDigest` | `DIGEST NOT NULL` | `source.sessionKeyDigest`, digest of the selected `workos:<sid>` or `app:<ssid>`; never the session key |
| `sourceRevocationEpoch` | `BIGINT UNSIGNED NOT NULL` | `source.sourceRevocationEpoch`, effective source user/person revocation boundary in Unix milliseconds |
| `expectedEmploymentVersion` | `INT UNSIGNED NOT NULL` | `source.expectedEmploymentVersion` |
| `purpose` | `ENUM('personal_login','employment_change','employment_gap') NOT NULL` | Derived discriminator: Google/password, work-email OTP, gap respectively; no independent client authority |
| `targetKind` | `ENUM('google','password','work_email_otp','gap') NOT NULL` | `target.kind`, expected method/purpose |
| `targetEmail` | `VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL` | Google/password `target.email` only |
| `expectedWorkosUserId` | `VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL` | Google/password `target.expectedWorkosUserId`; immutable provider pin matching shared nonempty `[A-Za-z0-9_-]` ID (max 255), never truncated |
| `resetTokenDigest` | `DIGEST NULL` | Password `target.resetTokenDigest`, never the reset token |
| `workEmailDomain` | `VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL` | OTP `target.workEmailDomain` only |
| `workEmailFingerprint` | `FINGERPRINT NULL` | OTP `target.workEmailFingerprint` only; no raw new work email in this row |
| `receiptDigest` | `DIGEST NULL` | OTP `target.receiptDigest`, digest of its purpose-bound enrollment receipt |
| `stateDigest` | `DIGEST NOT NULL` | `stateDigest`; digest of the random ceremony challenge/state (32–128 decoded bytes); never the challenge |
| `state` | `ENUM('pending','proven','committed','cancelled','expired') NOT NULL` | `state` |
| `attempts` | `SMALLINT UNSIGNED NOT NULL` | `attempts`, initialized explicitly to `0`; saturate/refuse at `65535`, never wrap |
| `proof` | `JSON NULL` | Entire strict `continuityProofReceiptSchema` value, or SQL `NULL` |
| `result` | `JSON NULL` | Entire strict `continuityResultSchema` value, or SQL `NULL`; immutable committed response snapshot |
| `createdAt`, `expiresAt` | Each `TIME NOT NULL` | Same-named fields; `expiresAt = createdAt + CONTINUITY_INTENT_TTL_MS` (600000 ms), never renewed |
| `consumedAt`, `cancelledAt`, `expiredAt` | Each `TIME NULL` | Same-named terminal timestamps; SQL `NULL`, not JSON null/sentinel dates |

Keys: `PRIMARY KEY(intentId)`; `continuity_intents_state_unique(stateDigest)`, `continuity_intents_operation_unique(sourceUserId,operationId)`, `continuity_intents_reset_unique(resetTokenDigest)` and `continuity_intents_receipt_unique(receiptDigest)` are UNIQUE (nullable digests allow multiple SQL NULLs); nonunique `continuity_intents_owner_idx(sourcePersonId,sourceUserId,createdAt)` and `continuity_intents_due_idx(state,expiresAt)`. Digest pins are immutable once assigned; do not clear/recycle them at terminal states. The unique receipt/reset keys supplement, not replace, atomic consumption of the existing OTP receipt/password witness.

**Reconstruction and validation:** reconstruct `source` from its five columns and `target` from its discriminator/columns, then parse the whole row with `continuityIntentSchema`; parse JSON on both write/read, never trust driver JSON as authorization. Google requires email, permits nullable expected subject and forbids all OTP/reset fields. Password requires email and pairs nullable expected subject/reset digest (both null before pinning, both nonnull once pinned). OTP requires domain/fingerprint, permits nullable receipt digest and forbids personal/subject/reset fields. Gap forbids every target payload column. Absent discriminated fields reconstruct as omitted, not extra null properties; `purpose` must agree. Full proof JSON binds `version,intentId,operationId,source,stateDigest,provedAt` and exactly one kind: Google has `GoogleOAuth`, matching subject/email, `emailVerified:true,impersonated:false`; password has matching subject/email/reset digest and the exact successful inbox-delivered `workos_password` setter witness with `setAt <= provedAt`; OTP has `purpose:'work_email_enrollment'` plus matching domain/fingerprint/receipt digest; gap has `personalLoginUsable:true` (local validation, not provider proof). No raw code, password, reset token, session, OAuth/access/refresh token or full provider response is persisted.

State/time invariants are the shared schema's: pending has no proof; proven/committed require proof; cancelled/expired may retain prior proof. Only committed has result and `consumedAt`; only cancelled has `cancelledAt`; only expired has `expiredAt`. Proof time (and password `setAt`) is within `[createdAt,expiresAt)`; consume/cancel is after any proof and before expiry; expiration is at/after expiry. `sourceRevocationEpoch <= createdAt` in epoch milliseconds. Commit result kind matches target; personal linking leaves employment version unchanged, OTP/gap increments it by exactly one and OTP result names the proved domain. Conditional transitions admit `pending → proven → committed` or cancellation/expiration, never terminal revival. No extension/reuse after expiry. Source/session/target/expected-version changes require a new operation and proof, not rebinding an old one.

### 3.4. `referrerEmploymentEvents` and additive alias retirement

| Column(s) | Exact type / nullability | Mapping / meaning |
|---|---|---|
| `canonicalPersonId`, `canonicalUserId` | Each `INT NOT NULL` | Committed intent's source pair; FKs `employment_events_person_fk` → `canonicalPeople(id)`, `employment_events_user_fk` → `users(id)` |
| `employmentVersion` | `INT UNSIGNED NOT NULL` | Committed `result.state.employmentVersion`; range `1..4294967295` |
| `operationId`, `intentId` | Each `UUID NOT NULL` | Exact committed operation/intent; FK `employment_events_intent_fk` on `intentId` → `referrerContinuityIntents(intentId)` |
| `version` | `TINYINT UNSIGNED NOT NULL` | Receipt contract literal `1` (not employment version) |
| `kind` | `ENUM('verified','moved','gap') NOT NULL` | First/currently-nonverified enrollment, verified-employer replacement, or gap |
| `previousCompanyDomain`, `nextCompanyDomain` | Each `VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL` | Locked prior employment and committed result's current domain |
| `previousWorkEmailFingerprint`, `nextWorkEmailFingerprint` | Each `FINGERPRINT NULL` | Exact prior/next verified work credential, never raw addresses |
| `previousVerifiedAt`, `verifiedAt`, `endedAt` | Each `TIME NULL` | Prior verification time; new OTP `proof.provedAt`; prior verified employer's end at commit |
| `createdAt` | `TIME NOT NULL` | App commit instant, same as intent `consumedAt` |

Keys: `PRIMARY KEY(canonicalPersonId,employmentVersion)`; UNIQUE `employment_events_operation_unique(canonicalPersonId,operationId)` and `employment_events_intent_unique(intentId)`; nonunique `employment_events_user_idx(canonicalUserId,employmentVersion)`. No extra current-employment table or changes to `profiles`. Before the first event, version is **0**, derived from the one unambiguous existing profile/verified work alias; do not manufacture a version-0 event, operation or proof. Under the canonical-person lock, read the latest event (or that baseline), require exact expected version, and append exactly `latest+1`. Refuse uint32 exhaustion before mutation; never wrap or use an unlocked `MAX()+1`. Every post-cutover enrollment caller uses this serialization boundary; migration invents no historical transitions.

Prior domain/fingerprint/verification form an all-null or all-present tuple; refuse an ambiguous/incomplete baseline rather than guess a fingerprint. `verified` has no previous verified employer and a complete next tuple; `moved` has complete prior/next tuples and `endedAt=createdAt`; `gap` has no next tuple and ends the prior employer if present (otherwise `endedAt=NULL`). New verification time is no later than commit. Event/intent/result/source pair must agree by locked application validation, not fictitious composite FKs. Update that exact user's existing profile atomically: next domain/verification, or clear both for gap; preserve chosen names and unrelated fields. `profiles.workEmailVerifiedAt` retains its existing second precision, so compare its UTC second projection to the millisecond event time; domain/status/latest version must otherwise agree or refuse review. Current company name/initials come from the existing current-company projection, never a historical event; history counts come from that user's existing immutable outcomes, not event counts or a wallet-creating reader.

`ContinuityState` maps `employmentVersion` to that latest event/version-0 baseline; verified employment requires a current corporate domain, while gap/unverified return **all** company fields null even if legacy profile text remains. `personalLogin:'linked'` requires a still-usable proved personal alias/witness, never `loginMethod` or a session email; gap and `canChangeEmployment:true` require linked, without granting company actions. `history.acceptedCount/referredCount` are private same-user aggregates; an unavailable/ambiguous reader is an error, never empty history.

`acceptedCount` counts distinct requests with that exact canonical user's own immutable acceptance; `referredCount` is the subset with their own subsequent referred/outcome evidence. Retain stepped-back/closed history; neither current assignment/status nor another actor's transition proves participation. Never consolidate ambiguous users, create/read a wallet for these counts, or expose request/seeker identifiers.

Add **only** these nullable columns to existing `verifiedLoginAliases`: `retiredAt TIME NULL`, `retiredEmploymentVersion INT UNSIGNED NULL`, `retirementReason ENUM('moved','gap') NULL`. Add nonunique `verified_login_alias_retired_event_idx(canonicalPersonId,retiredEmploymentVersion)` and FK `verified_login_alias_retired_event_fk` on that exact pair → the explicitly declared event primary key `(canonicalPersonId,employmentVersion)`, RESTRICT/RESTRICT. All three are null for live/personal aliases, or all present for an ended work alias; reason/time match that source user's ending event. Existing rows start null, not spuriously retired. Retire every former exact work credential in the profile/event/intent transaction; retain provider/subject/openId uniqueness, original ownership and verification evidence. Never delete/recycle/unretire an alias because a new code, recycled inbox, old work passkey or email lookup succeeded. Exact-subject precedence identifies the owner **then denies retired access**; it is not permission to resurrect the old employer or enter the private record. Unresolved metadata/legacy credential ambiguity fails closed, including key rotation: fingerprints alone cannot override exact alias ownership.

### 3.5. Transaction, counter, evolution and migration obligations

All consumers retain this lock order: **normalized verified-email ownership keys in lexical order → canonical person → canonical user → source intent → employment/version event → exact provider alias**. Discover exact-subject identity with nonlocking reads first, then recheck under the ordered locks before mutation; never take a provider-alias write lock first. Acquire a missing email key by unique insert/duplicate then locked read, not check-then-insert. Provisional new person/user rows may precede the ownership insert solely to satisfy its FKs; they carry no business state, and a losing claim rolls the whole transaction back (including provisional rows), then re-resolves the winner in a fresh transaction. Never lock a newly discovered foreign person/alias out of order, silently reparent or freeze a loser. Explicit linking uses the already-existing source pair, not provisional identities.

Before proof/commit, recheck active/suspension/founder protections, exact canonical pair and credential-selected session digest. Capture `sourceRevocationEpoch = Math.max(person.sessionsValidAfter.getTime(), user.sessionsValidAfter.getTime())` in exact UTC **milliseconds**, not floored seconds; require equality to the current effective boundary plus actual selected-session/scoped/global revocation checks. The schema rejects a future snapshot (`sourceRevocationEpoch > Date.parse(createdAt)`); it does not attest session validity. Equality at creation is valid, and a later subsecond revocation still invalidates the old proof. Require `assertFreshInteractiveSession` (15 minutes) for the sensitive action. Claim ownership, consume the matching existing receipt, attach alias/password-setter witness, write employment event/profile and alias retirement, identity audit and intent/result in **one** transaction as applicable; insert the event before setting its alias-retirement FK. Any failure rolls all of it back. Provider/network calls happen outside transactions. Lost-response recovery reads the immutable committed result only through its authenticated source/session predicate, without consuming again or reapplying employment; unknown provider completion needs fresh proof. Consumed proofs, ownership, retired denial and authenticated recovery remain effective with either creation switch off. Post-commit delivery uses existing keyed recovery, not a second identity/transaction or external call inside the lock window.

Founder protection is not bypassed by a self-service move: any transition that would retire or lock out a founder login refuses before mutation using the existing `server/_core/adminIdentity.ts` definition. Do not copy the address, make it configurable, demote/suspend the person, or treat an additional login as permission to remove protected access.

`sourceRevocationEpoch` and returned history counts are safe nonnegative JS integers (`<=9007199254740991`); read BIGINT losslessly and reject unsafe conversion. `employmentVersion` is uint32; attempts uint16; increments refuse/saturate, never overflow. Result JSON must validate private `acceptedCount/referredCount` as safe integers with `referredCount<=acceptedCount`. SQL checks must enforce scalar ranges/literal versions, target/purpose nullability and state/time/retirement/event tuple invariants where expressible; shared schemas plus locked service checks enforce nested proof/result equality, ownership, revocation and latest-version/profile agreement. JSON column validity alone is not a CHECK or proof. **Real MySQL CHECK enforcement, constraint/collation/FK parity, concurrent ownership/version races, conditional consumption, apply-twice/partial replay and production filename/checksum/schema acceptance are still owed** by migration/storage/QA; none has run or passed here. No SQL is executed and no migration number is reserved by contracts.

Consumers: migration translates this exact blueprint; storage/reconcile model it and parse row receipts; linking produces Google/password proofs and witnesses; employment produces OTP/gap proofs/events; integration cuts ordinary login, enrollment, session/passkey, privacy, allocation/delivery and alias checks over together; UI/Find/QA/release consume the strict public responses. Unsupported `version` is refusal, not reinterpretation; current v1 receipts/results/events stay readable and immutable across deployments/rollback. Any incompatible field, enum, digest/normalization or semantic change requires a new version plus an explicit additive migration/dual-reader consumer plan and coordinated amendments before writers change. Creation switches are not schema versions. No active old-work disposition is introduced: allocation/claim/accepted work, active grants (including closed requests), live old-company posts and pending/leased dispatches requiring policy still refuse **before proof consumption or any mutation** with `active_referrals_require_policy`; the employer-release owner question remains held.

## 4. Runnable child rows: append in this exact order

Each has its own packet, lane and `agent/queue/d057-continuity-<suffix>` branch; all use shared §3b row `D-057-referrer-continuity`, epic `D-057`, Tier 1 and D-424 sync. Status goes in its own packet. Existing queue rows/order/claims are preserved.

| Suffix / packet | Output dependencies | File-owned outcome | Initial state |
|---|---|---|---|
| [contracts](D-057-referrer-continuity-contracts.md) | parent planning, D-057-session-gate | shared schemas, off switches and exact persistence blueprint | todo |
| [migration](D-057-referrer-continuity-migration.md) | contracts | additive SQL, real-MySQL replay and production checksum/schema acceptance | todo |
| [storage](D-057-referrer-continuity-storage.md) | migration | matching models/reconcile and scoped ownership/intent readers | todo |
| [linking](D-057-referrer-continuity-linking.md) | storage | password/Google proof and atomic alias attachment services | todo |
| [employment](D-057-referrer-continuity-employment.md) | storage | versioned move/gap service, ended-credential guard and pure private history | todo |
| [integration](D-057-referrer-continuity-integration.md) | linking, employment | single existing-flow resolver/auth/enrollment/access/delivery cutover and mounted API | todo |
| [ui](D-057-referrer-continuity-ui.md) | integration | Settings, private record and purpose-bound password UI | todo |
| [find](D-057-referrer-continuity-find.md) | ui | real personal-login nudge on both existing discovery frames | todo |
| [qa](D-057-referrer-continuity-qa.md) | find | composed real-MySQL identity/race/privacy and browser matrix | todo |
| [release](D-057-referrer-continuity-release.md) | qa | personal linking/private record/Find activation and exact live proof | todo |
| [employment-release](D-057-referrer-continuity-employment-release.md) | release | owner-approved old-work disposition, employer/gap activation and exact live proof | owner |

No edge is added solely for a shared filename. Registration creates no source branch/claim and inherits no PASS from another row. `DEVICE-SIGNIN-referrer-passkeys` remains its own implementation; the audit saw PR #1754 with takeover `bd38925bc`, GPT-6.1 Sol · a7dd, and owner-present seeker release #1755. Integrate the actual current output, never duplicate or unpark it. Existing password, founder, own-employer, review-delivery, shell and automated-bug repairs retain their scope/holders. Group rows remain parked under D-422.

## 5. Owner question: old-employer work, not whether continuity is approved

The exact allocation/claim/accepted-work, document/conversation, credit/redelivery/notice and old-post/pending-notification disposition is not settled by D-057. Preserve every existing row/ledger/grant while unanswered; do not infer a refund or continued former-company privilege from "keep my record". The [employment-release packet](D-057-referrer-continuity-employment-release.md) owns the single question, rated recommendation and release condition. Only that row starts at `owner`; the other ten build through normal claims with switches off.

## 6. Verification, observability and definition of done

Implementation children write consumer-visible regressions first: verified proof/collision, cross-user/session denial, unique ownership under real DB contention, source revocation/suspension/founder protection, response-loss recovery, current employer and all-domain privacy, no old credential resurrection, chosen-name permanence and no money/document policy side effect. Tests cannot be source-text/default/echo assertions. Each child has exact commands and acceptance; no weakened existing tests. Runtime requires the repository gate and exact required CI. No independent-review/model gate.

Read-only aggregate history has no wallet creation, request IDs, seeker identity/files, DMs, ratings or public score. Metrics are private count-only link-start/proved/committed/denied, method-specific completion, recovery/conflict, move/gap refusal and Find acted/dismissed counts; use existing consent-respecting activity rails with closed reasons and no raw address, credential, query, fragment or provider payload. No production funnel baseline was read; no conversion gain is claimed. L4/L6 success is retained same-person participation and less lost progress; annoyance is repeated nudge/confusing conflict/re-auth failure.

UI reference lock is the existing goal Settings/step-up flow and `DESIGN.md`; one black action and one mobile step, not a redesign. Browser proof at 1280/390 plus the 320x568/390x664 constraint is mandatory for changed UI. Local provider doubles must be labeled simulated; real inbox/Google capability, canonical separate web/API SHAs, readiness/active revision and the 24-hour Sentry watch remain release evidence, not a fixture claim. Rollback stops new operations but retains proven ownership, retired-credential denial and recoverable results.

This planning row is done when all eleven packet-backed rows are registered, preserved queue content/order and dependency acyclicity are proven with the real validator, docs/links agree, and its protected PR has exact green required CI. The product stays unimplemented/unverified until child proof and releases exist. No runtime tests, migration or UI screenshots are claimed for a docs-only plan.

## 7. Recommendation quality and stop conditions

Architecture 9/10, not rounded up. Strongest counterargument: extra durable state and a coordinated resolver cutover increase migration/integration risk. The unique owner constraint, one integration owner, source-bound receipts, real MySQL races and independent creation switches address that risk. Missing for 10/10: the owner's exact old-work policy and observed provider/composed/production proof. Do not wait on one model, reuse an old review or pass a fixture off as that evidence.

A changed authoritative decision or provider capability pauses only its affected operation; update the exact contract/packet through normal routing. A missing local package/database/browser is a session issue under D-407, not a fabricated global block. Never make an owner call, merge people, alter money/legal/login rules, bypass CI or overwrite another writer to complete a packet.

## Status

D-057-referrer-continuity: planning-only landing handoff — GPT-6.1 Sol · a977 — 2026-12-01 — [PR #1812](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1812); real 506-row validator, preservation/order and packet links pass; scripts rerun: 105 files passed/1 failed, 2,435 tests passed/1 failed/1 skipped; isolated classifier: 53 passed/1 failed (400-commit fixture, unchanged 20 s timeout; local infrastructure limitation, not a global task block); exact-head required CI pending; runtime acceptance unverified.

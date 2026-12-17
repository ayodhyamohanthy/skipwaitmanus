# D-057 continuity contracts: one person, proven logins, one current employer

> Read `docs/BRIEF.md`, then [the parent packet](D-057-referrer-continuity.md). This is an implementation packet, not an enabled feature.

| Field | Value |
|---|---|
| Task | `D-057-referrer-continuity.contracts` |
| Tier / lane | 1 / `d057-continuity-contracts` |
| Branch | `agent/queue/d057-continuity-contracts` |
| Depends on | `D-057-referrer-continuity`, `D-057-session-gate` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |
| Status location | This packet; never mark the shared D-057 product row shipped |

## Goal and binding rules

Make the linking, current-employer, gap and recovery contracts executable before storage or business logic. D-057: "from inside the portal a signed-in referrer can add a personal login ... to the same account, proven at the time of linking"; "the record stays private". D-245 keeps employment proof bound to the account and session. D-398 keeps a chosen referral name permanently owned. D-400 forbids removing or locking out the founder through any identity. D-406/D-408 keep the existing sign-in methods. D-370 requires protected green CI, not an independent-review dependency.

## Current evidence

- `drizzle/schema.ts:5-31,59-73`: one unique canonical email anchor, provider/subject and alias-openId uniqueness, and identity audits; no multi-email ownership or continuity-intent constraints.
- `server/db.ts:169-270`, `resolveLoginIdentity`: exact subject precedes verified-email allocation; it is a login resolver, not source-bound attachment.
- `shared/referrerAccess.ts:16-51`: employment verification and session `codeRequired` are distinct; do not redefine either to mean personal-login continuity.
- `server/ownEmployerGuard.ts:45-69`: current verified profiles across the canonical person determine own-employer privacy.

## Owned files

- New `shared/referrerContinuity.ts` and `shared/referrerContinuity.test.ts`.
- This packet and the parent's contract/blueprint sections if a technical correction is required.
- Read only: schema, auth, step-up, password witness, employment and parent audit sources. No runtime routes, schema model, provider calls, dependencies or existing login pins changed here.

## Contract to implement

1. Export `REFERRER_CONTINUITY_ENABLED = false` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED = false`. The first gates personal linking/private-history UI; the second gates new move/gap creation. Existing durable retirement, consumed-proof and ownership checks must remain effective after rollback; they are not conditional on creation switches. Never change D-421's three mobile switches, passkey switches, prices or Group switches.
2. Zod input/output schemas are strict. Source user/person/session is derived on the server, never accepted in a body. An opaque operation ID is a UUID; opaque challenge/state is at least 32 random bytes and only its digest is persisted. API state contains no provider token, raw code, target credential subject or work-email address.
3. `ContinuityState`: `personalLogin: absent | linked`, `employment: verified | gap | unverified`, current company identity/domain only when verified, `employmentVersion` as a nonnegative integer, `canChangeEmployment`, and private aggregate history. Personal email may be masked for the owner's UI; do not expose every alias or provider subject. Do not infer `linked` from a session email or `loginMethod`.
4. Personal methods: `password` and `google`. A ten-minute intent binds source canonical person/user, a digest of the credential-selected `workos:<sid>` or `app:<ssid>`, source revocation epoch, expected method and exact normalized personal email. Renewal does not extend intent expiry. Require an interactive source sign-in within 15 minutes using `assertFreshInteractiveSession`, plus an active source identity. Work-email users reauthenticate with their work-email method; personal users use their existing method. Never substitute standalone login for an in-session step-up.
5. Google proof requires provider-attested `authenticationMethod === "GoogleOAuth"`, exact immutable WorkOS user ID, verified email, no impersonation, and the same bound ceremony. Missing/wrong method, pending/unverified email or changed subject is refusal. The pinned WorkOS 10.12.0 response makes `authenticationMethod` optional, so absence is not a successful Google proof. Do not use `oauthTokens.provider`: that field is not in the pinned SDK type.
6. Password proof requires the specific server-created reset-token digest, matching WorkOS user/email, successful inbox-delivered password setter and verified-email evidence; commit its `workos_password` witness with the ordinary WorkOS alias. A password, a pre-existing verified Google email, or `getUser()` alone is not setter inbox proof. Never call `finishPasswordLogin` to attach the target.
7. Intent states: `pending -> proven -> committed`, or `cancelled/expired`. Persist a typed proof receipt before attachment; one committed result per source/operation. Retry after a lost response returns that same result only to its authenticated owner. Unknown provider completion asks for fresh proof; it never fabricates success or automatically replays a consumed code/reset token.
8. Alias outcomes: unowned exact credential/email attaches to the existing caller's user/person; already owned by that exact user/person is idempotent; a different person or different canonical user is a neutral `alias_conflict`, with no transfer, merge, suspension, demotion or business-state movement. Apparent emptiness is not permission to merge.
9. Employment requests bind an expected employment version and an authenticated operation. New work email is proved through the existing in-portal OTP service and an intent-bound enrollment receipt, never `/api/auth/otp/*`. Moving or entering a gap preserves the same canonical user/person. The mutation refuses with `active_referrals_require_policy` while old-employer work requires the parent's unresolved policy; this is an explicit pending-owner boundary, not a refund/document default. A gap requires an already usable personal login to avoid stranding the person.
10. Closed refusals: `not_available`, `reauth_required`, `session_mismatch`, `proof_invalid`, `proof_expired`, `alias_conflict`, `identity_review_required`, `stale_employment`, `personal_login_required`, `active_referrals_require_policy`, `rate_limited`, `provider_unavailable`. Routes use 404 while their switch is off, 401 when signed out, 403 for an identity/session denial, 409 for a conflict, 429 with `Retry-After`, and sanitized 502/503 for provider/storage failure. No existence detail about another account.

**D-433 additions:** add exclusion reason `employment_change` (same class as `lapsed_claim`/`lapsed_allocation`: never a pass reason, not counted by the D-018 baseline), a typed old-work disposition summary on the committed employment result (counts per state only, no request IDs or seeker identity), and two notice kinds (seeker: request back with other employees; leaver: hand-back summary). `active_referrals_require_policy` stays only for a state the service cannot classify.

## Executable v1 handoff

`shared/referrerContinuity.ts` exports strict schemas and inferred types; parsing a receipt does not attest its evidence or grant authority.

| Boundary | Exports / consumers |
|---|---|
| Request bodies | `personalLoginStartSchema`, `personalPasswordConfirmSchema`, `continuityIntentActionSchema`, `employmentChangeStartSchema`, `employmentChangeConfirmSchema`, `employmentGapSchema`; linking, employment, integration and UI children |
| Public transport | `continuityStateSchema`, `continuityResultSchema`, `continuityOperationResponseSchema`, `continuityRefusalSchema`, `continuityRefusalResponseSchema`, `continuityRefusalHttpStatus`; storage, integration, UI, Find and QA children |
| Server-only facts | `continuitySourceBindingSchema`, `continuityTargetSchema`, `continuityProofReceiptSchema`, `continuityIntentSchema`; storage/linking/employment only, never accepted from client bodies or returned publicly |
| Employment confirmation | `employmentChangeConfirmSchema` / `EmploymentChangeConfirm` accept only `{ intentId, email, code }`, with the exact transient work email and a six-digit ASCII code. The employment service verifies it and creates/pins/consumes the enrollment receipt internally; clients never supply a receipt. |
| Scalars / controls | `continuityVersionSchema`, `continuityOperationIdSchema`, `continuityIntentIdSchema`, `continuityDigestSchema`, `continuityChallengeSchema`, `continuityEmailSchema`, `continuityTimeSchema`, `CONTINUITY_INTENT_TTL_MS` and the two creation switches |

Every exported object schema has a corresponding inferred domain type. Requests are route-selected v1; response and internal envelopes require literal `version: 1`. Unknown fields/versions fail closed. Changing a version requires a coordinated producer, persisted-receipt and consumer migration with compatibility proof. No public email-display field is provided in v1. The source revocation snapshot is exact UTC milliseconds, not a rounded second; services still check actual scoped/global session revocation and active source identity.

`.routes` (2026-12-17) adds only route-addressing and start-response exports to the same module without changing any v1 field: `REFERRER_CONTINUITY_BASE_PATH`, `REFERRER_CONTINUITY_PATHS`, `referrerContinuityOperationPath(operationId)` and `personalLoginStartResponseSchema` / `PersonalLoginStartResponse` (`{ response, authorizationUrl: string | null }`). Both creation switches remain off.

The parent §3 contract/blueprint handoff binds each column to these schemas. Migration, real row-lock races, provider attestation, mounted routes and production acceptance remain the respective child rows' work. Both creation switches remain off.

## Persistence blueprint handoff

Publish exact column types, nullability, indexes, foreign keys and lock order in the parent before this row lands. Required objects are:

- `identityEmailOwners`: unique normalized verified email -> canonical person and canonical user. Import only consistent verified canonical anchors/aliases; conflicting ownership refuses the migration with a safe count-only error, never chooses a winner or combines people. Ordinary new-subject login and explicit attachment use this one lock/uniqueness boundary; returning exact aliases retain precedence. Keep the existing canonical anchor for historical compatibility, not as an independent additional-email allocator.
- `referrerContinuityIntents`: source binding, purpose/method, normalized personal target or HMAC work-email fingerprint, expected provider subject, state digest, reset-token digest where applicable, source revocation epoch, expected employment version, app-clock expiry, attempts, typed proof facts, committed result and consumption/cancellation times. Unique state digest and `(sourceUserId, operationId)`; due/owner indexes. No raw secret, code, password, provider response or access/refresh token at rest.
- `referrerEmploymentEvents`: append-only source-owned transition receipt with unique `(canonicalPersonId, operationId)`, monotonically increasing employment version, previous/next company domain, previous/next work-email fingerprint, verified/ended times and kind `verified | moved | gap`. It preserves private history and prevents an ended credential from silently restoring old-company powers.
- Additive alias retirement metadata needed to refuse an ended work credential without deleting/recycling its identity. Old email ownership remains protected; a recycled company inbox never acquires the previous person's private record. No destructive migration or automatic reparenting.

The migration child allocates a number only after checking current main and open reservations. If implementation needs a different storage shape, amend this blueprint and all unlanded consumers first; never improvise in a migration or runtime row.

## Red-first checks and edge cases

In `shared/referrerContinuity.test.ts`, exercise actual schema consumers: both valid methods and every state round-trip; reject source identity fields/unknown properties, malformed operations, invalid versions and proof states; ensure a linked personal login never implies `verified` employment; validate gap/verified domain consistency and closed refusals. Include a missing/wrong Google method and absent password-setter witness as unsuccessful proof fixtures. These tests precede the contract implementation, not source-text or literal flag pins.

Contract changes must name their consumers and version transitions. Two simultaneous submissions have one operation; changing source/session, expected employment or target email cannot reuse a proof. UTC app timestamps only; no DB `NOW()` comparisons. No silent fallback from unavailable evidence to empty history or unverified employment.

## Steps, proof and done

1. Write the meaningful contract regressions; implement the schemas/types and exact persistence blueprint together.
2. Run `pnpm vitest run shared/referrerContinuity.test.ts --maxWorkers=1` and `pnpm check` once after the coherent change; required CI remains mandatory.
3. Commit/push as `feat(identity): define referrer continuity proof contracts`; update this one-line Status and the parent contract references. Protected PR with auto-merge; no deployment/feature acceptance claimed.

Review checklist: no new login method; no unverified-email linking; no client authority fields; no merge/empty-account exception; no inferred provider proof; founder and current-employer invariants explicit. Stop only the affected action if a provider cannot supply the required attestation or an owner rule conflicts. Source/session mismatch is not a reason to relax proof.

## Status

D-057-referrer-continuity.contracts: in progress — GPT-6.1 Sol · 2267 — 2026-12-01 — [published carrier](https://github.com/ayodhyamohanthy/skipwaitmanus/tree/agent/queue/d057-continuity-contracts); strict v1 contracts and blueprint in progress; focused checks, provider/storage/runtime acceptance unverified.
- 2026-12-01 — Claude Code · cb1d — re-synced to D-433 (owner's old-company disposition); docs only.

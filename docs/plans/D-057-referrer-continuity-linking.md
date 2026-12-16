# D-057 continuity linking: prove the target without switching the caller

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), contracts and storage packets.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.linking` / 1 |
| Lane / branch | `d057-continuity-linking` / `agent/queue/d057-continuity-linking` |
| Depends on | `D-057-referrer-continuity.storage` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Goal, rules and current behavior

D-057 permits a personal email/password or Google login, proved inside the portal and attached to the same account. It does not permit logging into the target first or merging its data. D-245 proofs remain purpose-specific. D-400 founder access is immutable. D-406/D-408 keep every existing sign-in option and the work-email-only referrer entry. D-370 requires protected green CI.

Current evidence: `server/_core/workosSession.ts:60-85` calls `resolveLoginIdentity` before `beforeSession` and mints the target account's cookies. `server/_core/workosAuth.ts:294-329,355-425` has ordinary login state and completion, not source-bound linking. `server/_core/passwordWorkosClient.ts:18-25` exposes email-only create/reset operations. `server/passwordWitness.ts:18-60` records setter inbox evidence for an already-owned WorkOS alias. `server/passwordResetRoutes.ts:40-81` finishes ordinary login; it is not the linking finalizer.

## Scope

Own new `server/_core/workosLinkProof.ts`, `server/_core/workosLinkProof.test.ts`, `server/referrerPersonalLogin.ts`, `server/referrerPersonalLogin.test.ts`, `server/identityLinkStore.ts`, `server/identityLinkStore.test.ts`, and this packet. Reuse the storage helpers and existing email/provider clients through explicit dependencies. Existing callbacks, password reset dispatch, logout and resolver integration belong to the integration row; do not change them here. No new dependency, provider setting, redirect URI, auth method, account merger or session issuance.

## Provider contract evidence

Before implementation read the pinned dependency version and official sources:

- [WorkOS identity linking](https://workos.com/docs/authkit/identity-linking): inbox control is the linking authority; provider email claims alone are not.
- [WorkOS authentication API](https://workos.com/docs/reference/authkit/authentication): authorization-code exchange and explicit pending-email verification.
- [WorkOS Node v10.12.0 response](https://github.com/workos/workos-node/blob/v10.12.0/src/user-management/interfaces/authentication-response.interface.ts) and [serializer](https://github.com/workos/workos-node/blob/v10.12.0/src/user-management/serializers/authentication-response.serializer.ts): optional `authenticationMethod` includes `GoogleOAuth` and is deserialized from `authentication_method`. The pinned OAuth token type has no provider field.

Recheck a changed SDK rather than invent a field. Missing Google method is refusal, not an inferred provider. Do not log or retain OAuth tokens.

## Functions and state transitions

1. `startPersonalLoginLink(source, input)` validates active/fresh source identity, selected session, existing personal/work-email standing and durable limits before provider work. Persist the ten-minute intent and operation result. No target user/person/session is created locally. A second identical start uses its existing pending operation rather than sending duplicate mail.
2. Password: use the existing email-only WorkOS user creation/reset semantics; store the exact returned subject and reset-token digest on the source intent. Send one purpose-specific transactional message through SkipWait's existing sender. Its action returns to the existing `/reset-password` route using an explicitly discriminated linking fragment, cleared before rendering. No new WorkOS redirect setting. Opening/scanning the link does not spend it; the owner's explicit password submission does. Require the original source session before spending the reset token, matching verified email/subject afterward, and a setter inbox witness. No password or token at rest or in telemetry.
3. Google: generate durable state tied to the source intent and use the existing configured OAuth callback URI with an explicit linking-purpose discriminator. `completeGoogleLinkProof` exchanges only the matching code and validates Google method, exact verified personal email/subject and absence of impersonation. It never calls `completeWorkosLogin`, clears the caller's sessions or installs the target's cookies. If an authenticated original source cannot safely be resolved on the callback, persist a pending result and require a same-source/same-session final POST; never weaken binding to accommodate redirects.
4. `attachPersonalLogin(source, intentId)` rechecks current source session, revocation, suspension, expiry and immutable provider facts. Under the common lock order claim the exact normalized email, reject every foreign/different-user ownership, insert the ordinary `workos` alias plus password witness when applicable, write one `identityLinkAudits` row, and commit the intent/result atomically. The original canonical user/openId remains. Do not change work-email verification, wallet, requests, referral records, screen name, role or admin status.
5. Provider-success/local-response loss: persist/reuse the proof receipt and operation result. If provider completion is unknowable, preserve pending state, show plain recovery and require a fresh ceremony; never replay a consumed token in a blind retry or claim the alias linked. Cancellation invalidates only the caller's intent.

The integration row must make later first-time email-code/WorkOS sign-in at the added personal email use the same unique email owner. This row's isolated attachment is not end-to-end completion.

## Red-first behavior tests

Use existing isolated identity fixtures, and synthetic provider responses with no real mail or provider call. Test both methods and caller unchanged; missing/wrong Google method, unverified/pending or mismatched email, wrong subject, provider cancellation/failure/timeout, wrong reset digest and planted-password witness refusal; account/session/state swaps, renewed session with unchanged binding, expiry/replay, logout/suspension during exchange and before commit; another person or apparently empty account unchanged on conflict; same owner idempotent; concurrent proofs with one alias/audit/result; failure between alias and audit rolls back; lost response returns the same owner-bound success; founder role/aliases remain protected. Assert no ordinary login completion or session-cookie installation, not merely a successful echo.

## Steps, proof and done

Implement provider proof and atomic attachment as one coherent disabled service change with its regressions. Run these focused suites and `pnpm check` once afterward, then the applicable runtime build/required CI. Commit/push `feat(identity): attach proven personal credentials without switching accounts`. Update this one-line Status. Protected PR with auto-merge; no switch activation or live linking claim.

Review checklist: exact source binding, provider capability evidence, inbox-setter witness, one email/alias owner, no merge/freeze/demotion, durable response-loss recovery, no credentials in logs/links. If the provider omits required attestation, report that exact external gap and keep the affected method unavailable; do not substitute a profile lookup or another login method.

## Status

D-057-referrer-continuity.linking: built behind REFERRER_CONTINUITY_ENABLED (off) — Claude Code · e451 — 2026-12-02 — unmounted services only: `workosLinkProof` (exact `GoogleOAuth` + verified email + no impersonator code exchange, email-only reset keeping the reset's own subject, one password set, `continuity-link.` state and `/reset-password` fragment), `identityLinkStore` (ordered-lock verified-email claim, `workos` alias, inbox setter witness, one audit and committed receipt in one transaction) and `referrerPersonalLogin` (start/confirm/Google proof/attach/recover/cancel); no route, callback change, session, cookie or `completeWorkosLogin`; pinned `@workos-inc/node` 10.12.0 supplies `authenticationMethod`, `impersonator`, `emailVerified` and `createPasswordReset.userId` (compile-time check), so no provider gap; focused 89/89, nearby continuity/ownership/witness/employment 140/140 and `pnpm check` pass; a callback without a resolvable source refuses before exchanging the code (restart, no unbound proof) and a lost Google challenge needs a new operation; integration dispatch/UI, real WorkOS/Google/inbox behaviour, real MySQL races, `pnpm build`, required CI and live acceptance unverified.

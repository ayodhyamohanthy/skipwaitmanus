# D-057 continuity storage: typed models and scoped transactional readers

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), and the contract/migration packets.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.storage` / 1 |
| Lane / branch | `d057-continuity-storage` / `agent/queue/d057-continuity-storage` |
| Depends on | `D-057-referrer-continuity.migration` |
| Checked | main `cebba3b3e5d60e0e1390612fc97d8040ed5dec96`, D-437; production migration receipt/readback `46658336878` |

## Goal and constraints

Model exactly the verified migration and expose one ownership/proof storage boundary. D-057: "linking never merges two people who each have their own credits, asks or referrals". D-245 separates session proof from identity; D-400 protects founder ownership; D-370 keeps migration-first and green required CI. `drizzle/schema.ts:5-31,59-73` shows existing people/aliases/audits; `server/db.ts:176-207` shows why one additional-email claim must serialize ordinary resolution and explicit linking.

## Owned files

- `drizzle/schema.ts`, limited to the contract's new models/additive metadata.
- `server/schemaReconcile.ts`, matching declarations only; no unrelated schema repair.
- New `server/referrerContinuitySchema.test.ts`: actual Drizzle metadata and SQL serialization parity with immutable migration 0129.
- `server/schemaDeployGuard.test.ts`: narrow guard repair for actual named/composite Drizzle FKs and ordered SQL FK tuples; preserve every protection/baseline rather than duplicate migrated constraints or alter DDL.
- New `server/identityEmailOwnership.ts`/`.test.ts`, `server/referrerContinuityStore.ts`/`.test.ts`/`.testkit.ts`, `server/referrerContinuityRows.ts`/`.test.ts`, and `server/referrerContinuityState.ts`. Separate strict row reconstruction, transaction operations and private-state readers; the dedicated simulated fixture supports receipt JSON and lossless BIGINT, which the existing scalar-only fixture does not.
- This packet and the living-map update in `AGENTS.md` for these new modules.

No edits to existing login completion, business transitions, routes, wallet/ledger, profile, provider or UI. The integration row owns `server/db.ts` call sites. Do not add a second pool, identity resolver, in-memory proof store or generic caching layer.

## Schema-step precheck and boundary

Referrer moment (D-434/D-437): changing jobs or entering a gap must not lose a private record, transfer it to a recycled mailbox, or leave old-company access active. For any audience, language, desktop/phone entry path and location/network state, 10/10 requires exact ownership, lossless IDs/times, retry-safe receipts and explicit failure rather than invented empty history. This schema-only step proves none of the UI, keyboard/screen-reader, offline or live journeys; those remain with integration/UI/QA/release. No login, provider, money or creation switch changes here.

Migration 0129 is already landed in #1874 (`32ac2212…`); production run `46658336878` recorded checksum `31815732db62a00419f342e21be6b4eadef43f4b4aeba956ece39fe913ff19ec` and three-table/three-column readback. The former migration hold is superseded, not a reason to alter SQL or execute DDL. The schema step models its exact named constraints; readiness declarations remain SELECT-only.

## Required storage API

Derive types from the migrated Drizzle models/shared Zod schemas. Expose transaction-taking helpers, not unscoped global lookups:

The three models and additive alias retirement metadata use signed owner IDs, unsigned counters, lossless BIGINT revocation, application-UTC `DATETIME(3)` and parsed shared proof/result JSON. The deploy guard inspects actual exported Drizzle FK metadata and table-scoped scalar/composite SQL tuples with positional pairing; it retains every prior baseline and adds no duplicate DDL. `referrerContinuityRows` rejects incompatible/undefined SQL fields, unsafe epochs and noncanonical persisted authority before returning a complete v1 receipt.

- `claimVerifiedIdentityEmailTx(tx, { personId, userId, normalizedEmail })`: one unique ownership lock; return own/existing-conflict without changing another owner.
- `readContinuityIntentTx`, `recordContinuityProofTx`, `commitContinuityIntentTx`: source person/user and selected-session digest in every predicate; expiry/revocation/expected-version checks and conditional state transitions. A committed response can be read again only by its source owner.
- `readContinuityState(userId)` and private aggregate-history readers: validate the authenticated account's exact canonical user/person, never accept an owner from client input. Ambiguous multiple canonical users return `identity_review_required`; never sum or consolidate their business histories. Aggregate only; do not return request IDs, candidate identity, document links, alias subjects, raw work emails or public scores. The existing own-employer privacy guard may still inspect sibling profiles for its separate deny decision.
- Employment receipt/version and ended-credential lookups needed by the employment service. Historical retirement reads remain enforced when creation switches are off.

Lock order for all consumers: verified-email ownership key(s) in normalized lexical order, canonical person, canonical user, source intent, employment/version row and exact provider alias. When a key does not exist, acquire it through the unique insert/duplicate path before reading it `FOR UPDATE`; no check-then-insert gap. The contracts row must publish the precise ordering and every consumer must use it. Do not perform provider/network operations while a database transaction is open.

`ContinuityContext` is server-derived: exact person/user, selected-session digest, revocation snapshot, expected employment version, one application time and a mandatory transaction-local `assertSessionTx` callback. The linking/integration service must implement that callback with fresh-interactive and actual scoped/global session checks; a parsed digest is not authorization. Never pass client owner authority or call a provider inside it. Email ownership helpers take an explicit verified marker; they are not provider verifiers.

`createContinuityIntentTx`, `pinContinuityTargetTx`, `recordContinuityAttemptTx`, `recordContinuityProofTx`, `commitContinuityIntentTx` and `cancelContinuityIntentTx` operate only inside the caller's transaction. Acquire needed email keys first. For employment completion, validate/lock the old employment version, commit the intent receipt, then append the matching event before retiring aliases and updating the profile/audit, all before transaction commit. Any failure must escape and roll back every write; never catch and commit a partial transition. The employment service owns the actual D-433 old-work policy, not this storage layer.

`readContinuityIntentTx` returns committed immutable results after intent expiry and later employment versions only to the original active source/session/revocation boundary. Pending operations still require the original current version and unexpired proof window. `readContinuityState(authenticatedUserId)` and private history require one unambiguous canonical user, validated current employment and exact same-user immutable participation; they do not inspect/create wallets or return request IDs. An ended-credential lookup validates retained retirement/event evidence regardless of creation flags. D-437's longer sessions and per-device sign-out remain the separate session rows; this layer requires their actual selected-session check rather than inventing one.

## Tests and races

Write deterministic cross-user/SQL-fixture consumer tests first: another source's challenge/result/history is absent; missing/expired/revoked intent never consumes; duplicate response loss returns one owned result; competing verified-email claims produce one owner; exact provider ownership cannot be overwritten; unverified email never claims; same person with a different canonical user refuses; app-clock boundaries are stable; founder ownership is immutable. Test transaction rollback after proof/alias/audit failure and an unavailable reader as an error, never zero history.

Fixtures do not prove real row-lock scheduling. The QA child must exercise ordinary-login-versus-link and link-versus-link races on real MySQL. Storage tests must not claim that concurrency proof.

## Steps, verification and done

1. Confirm the migration's production checksum/schema acceptance, then add exact models and typed scoped helpers.
2. Run focused `identityEmailOwnership`/`referrerContinuityStore` tests, schema reconciliation contract tests and `pnpm check` once after the coherent change; build and required CI follow the repository runtime gate.
3. Commit/push `feat(identity): model scoped continuity receipts and email ownership`; update this Status and `AGENTS.md` in that PR. Protected auto-merge only.

Done means compatible models/readers with negative ownership proof; not linked logins, changed employment, mounted UI or enabled switches. Review the absence of writes to another owner, exact migration parity, shared lock order, no public history, no raw tokens at rest and durable rollback behavior. Any new table/column outside the blueprint goes back through contracts and migration first.

## Status

D-057-referrer-continuity.storage: implemented — GPT-6.1 Sol · 7a80 — 2026-12-02 — models, strict receipt codec, scoped ownership/store/private-state readers and read-only reconcile added; PR #1821 head `dc4415641`, local merge of current main `8df3358a6` at `1eabfc04`; focused 134/134, `pnpm check`, `pnpm build`, migration lint, deploy-trigger check and `git diff --check` pass; merged-head required CI pending, no activation or browser/live acceptance claimed.

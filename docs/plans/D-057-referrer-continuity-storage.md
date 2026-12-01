# D-057 continuity storage: typed models and scoped transactional readers

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), and the contract/migration packets.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.storage` / 1 |
| Lane / branch | `d057-continuity-storage` / `agent/queue/d057-continuity-storage` |
| Depends on | `D-057-referrer-continuity.migration` |
| Checked | main `0eebd9776944dcfe239ef5d37a8994576dc661da`, D-430 |

## Goal and constraints

Model exactly the verified migration and expose one ownership/proof storage boundary. D-057: "linking never merges two people who each have their own credits, asks or referrals". D-245 separates session proof from identity; D-400 protects founder ownership; D-370 keeps migration-first and green required CI. `drizzle/schema.ts:5-31,59-73` shows existing people/aliases/audits; `server/db.ts:176-207` shows why one additional-email claim must serialize ordinary resolution and explicit linking.

## Owned files

- `drizzle/schema.ts`, limited to the contract's new models/additive metadata.
- `server/schemaReconcile.ts`, matching declarations only; no unrelated schema repair.
- New `server/identityEmailOwnership.ts`, `server/identityEmailOwnership.test.ts`, `server/referrerContinuityStore.ts`, `server/referrerContinuityRows.ts`, `server/referrerContinuityStore.test.ts`. Keep strict SQL row reconstruction separate from transaction operations so both modules remain reviewable and below the repository's 300-line limit.
- This packet and the living-map update in `AGENTS.md` for these new modules.

No edits to existing login completion, business transitions, routes, wallet/ledger, profile, provider or UI. The integration row owns `server/db.ts` call sites. Do not add a second pool, identity resolver, in-memory proof store or generic caching layer.

## Required storage API

Derive types from the migrated Drizzle models/shared Zod schemas. Expose transaction-taking helpers, not unscoped global lookups:

- `claimVerifiedIdentityEmailTx(tx, { personId, userId, normalizedEmail })`: one unique ownership lock; return own/existing-conflict without changing another owner.
- `readContinuityIntentTx`, `recordContinuityProofTx`, `commitContinuityIntentTx`: source person/user and selected-session digest in every predicate; expiry/revocation/expected-version checks and conditional state transitions. A committed response can be read again only by its source owner.
- `readContinuityState(userId)` and private aggregate-history readers: validate the authenticated account's exact canonical user/person, never accept an owner from client input. Ambiguous multiple canonical users return `identity_review_required`; never sum or consolidate their business histories. Aggregate only; do not return request IDs, candidate identity, document links, alias subjects, raw work emails or public scores. The existing own-employer privacy guard may still inspect sibling profiles for its separate deny decision.
- Employment receipt/version and ended-credential lookups needed by the employment service. Historical retirement reads remain enforced when creation switches are off.

Lock order for all consumers: verified-email ownership key(s) in normalized lexical order, canonical person, canonical user, source intent, employment/version row and exact provider alias. When a key does not exist, acquire it through the unique insert/duplicate path before reading it `FOR UPDATE`; no check-then-insert gap. The contracts row must publish the precise ordering and every consumer must use it. Do not perform provider/network operations while a database transaction is open.

## Tests and races

Write deterministic cross-user/SQL-fixture consumer tests first: another source's challenge/result/history is absent; missing/expired/revoked intent never consumes; duplicate response loss returns one owned result; competing verified-email claims produce one owner; exact provider ownership cannot be overwritten; unverified email never claims; same person with a different canonical user refuses; app-clock boundaries are stable; founder ownership is immutable. Test transaction rollback after proof/alias/audit failure and an unavailable reader as an error, never zero history.

Fixtures do not prove real row-lock scheduling. The QA child must exercise ordinary-login-versus-link and link-versus-link races on real MySQL. Storage tests must not claim that concurrency proof.

## Steps, verification and done

1. Confirm the migration's production checksum/schema acceptance, then add exact models and typed scoped helpers.
2. Run focused `identityEmailOwnership`/`referrerContinuityStore` tests, schema reconciliation contract tests and `pnpm check` once after the coherent change; build and required CI follow the repository runtime gate.
3. Commit/push `feat(identity): model scoped continuity receipts and email ownership`; update this Status and `AGENTS.md` in that PR. Protected auto-merge only.

Done means compatible models/readers with negative ownership proof; not linked logins, changed employment, mounted UI or enabled switches. Review the absence of writes to another owner, exact migration parity, shared lock order, no public history, no raw tokens at rest and durable rollback behavior. Any new table/column outside the blueprint goes back through contracts and migration first.

## Status

D-057-referrer-continuity.storage: takeover — GPT-6.1 Sol · fd08 — 2026-12-01 — migration 0129 production receipt and schema readback verified in run 46658336878; storage models/readers remain in progress.

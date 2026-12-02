# D-057 continuity storage: typed models and scoped transactional readers

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), and the contract/migration packets.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.storage` / 1 |
| Lane / branch | `d057-continuity-storage` / `agent/queue/d057-continuity-storage` |
| Depends on | `D-057-referrer-continuity.migration` |
| Checked | main `b8db2ac20`, D-437 |

## Goal and constraints

Model exactly the verified migration and expose one ownership/proof storage boundary. D-057: "linking never merges two people who each have their own credits, asks or referrals". D-245 separates session proof from identity; D-400 protects founder ownership; D-370 keeps migration-first and green required CI. `drizzle/schema.ts:5-31,59-73` shows existing people/aliases/audits; `server/db.ts:176-207` shows why one additional-email claim must serialize ordinary resolution and explicit linking.

## Owned files

- `drizzle/schema.ts`, limited to the contract's new models/additive metadata.
- `server/schemaReconcile.ts`, matching declarations only; no unrelated schema repair.
- New `server/referrerContinuitySchema.test.ts`: actual Drizzle metadata and SQL serialization parity with immutable migration 0129.
- `server/schemaDeployGuard.test.ts`: narrow guard repair for actual named/composite Drizzle FKs and ordered SQL FK tuples; preserve every protection/baseline rather than duplicate migrated constraints or alter DDL.
- New `server/identityEmailOwnership.ts`, `server/identityEmailOwnership.test.ts`, `server/referrerContinuityStore.ts`, `server/referrerContinuityRows.ts`, `server/referrerContinuityStore.test.ts`. Keep strict SQL row reconstruction separate from transaction operations so both modules remain reviewable and below the repository's 300-line limit.
- This packet and the living-map update in `AGENTS.md` for these new modules.

No edits to existing login completion, business transitions, routes, wallet/ledger, profile, provider or UI. The integration row owns `server/db.ts` call sites. Do not add a second pool, identity resolver, in-memory proof store or generic caching layer.

## Schema-step precheck and boundary

Referrer moment (D-434/D-437): changing jobs or entering a gap must not lose a private record, transfer it to a recycled mailbox, or leave old-company access active. For any audience, language, desktop/phone entry path and location/network state, 10/10 requires exact ownership, lossless IDs/times, retry-safe receipts and explicit failure rather than invented empty history. This schema-only step proves none of the UI, keyboard/screen-reader, offline or live journeys; those remain with integration/UI/QA/release. No login, provider, money or creation switch changes here.

Read receipt: applicable instructions and continuity packets checked against main `b8db2ac20` and decisions through D-437; the schema-only precheck above is retained.

Migration 0129 is already landed in #1874 (`32ac2212…`); production run `46658336878` recorded checksum `31815732db62a00419f342e21be6b4eadef43f4b4aeba956ece39fe913ff19ec` and three-table/three-column readback. The former migration hold is superseded, not a reason to alter SQL or execute DDL. The schema step models its exact named constraints; readiness declarations remain SELECT-only.

## Required storage API

Derive types from the migrated Drizzle models/shared Zod schemas. Expose transaction-taking helpers, not unscoped global lookups:

Schema progress: the three models plus additive alias retirement metadata are present with signed owner IDs, unsigned counters, lossless `bigint` revocation, app-UTC `DATETIME(3)` and shared proof/result JSON types. Those types are not authorization: strict complete-row reconstruction/parsing, ownership/session predicates and ordered transactional helpers are the next step. The deploy guard now inspects exported Drizzle FK metadata and table-scoped scalar/composite SQL tuples with equal-length, positional pairing. It preserves all existing baselines/protections; no duplicate constraints, schema edits or DDL changes are part of this guard repair. Focused verification results follow below.

Checkpoint scope: transaction, complete-row and private-history helpers/tests are **not present** here. Modules with unknown concurrent changes in the old isolated worktree are preserved but not accepted into this checkpoint; this is no global block. Next session: preserve checkpoint `8118dbc06` and resume on `agent/session/7a80-continuity-schema`, not the original working directory. Existing draft #1821 remains on the original task branch `agent/queue/d057-continuity-storage` at `75f21bba2`; do not duplicate the work or open a new source PR until the helpers are complete.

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

D-057-referrer-continuity.storage: schema-only checkpoint `8118dbc06` — GPT-6.1 Sol · 7a80 — 2026-12-02 — 33 focused tests, typecheck/build, token/migration/trigger audits and `git diff --check` passed; full suite timed out after 20 min (partial: 2,589 passed, 1 failed, 1 skipped; `scripts/classifyCiChange.test.ts` 400-commit marker-branch fixture, 60,336 ms); no final-suite result or causation proof; transactional row/ownership/intent/history helpers incomplete; exact-head CI/live unverified; not for landing.

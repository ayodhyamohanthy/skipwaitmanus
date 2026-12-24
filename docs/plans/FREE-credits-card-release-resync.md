# FREE-credits-card-release-resync: the D-219 (3) verified-card finishing row is stuck in conflicting, red PR #3958, so on main the switched-off rule still has no finishing row and FINAL-open-all still calls it deliberate off

| Field | Value |
|---|---|
| Task / tier | `FREE-credits-card-release-resync` / Tier 2 |
| Lane / branch | `free-credits-card-release-resync` / `agent/queue/free-credits-card-release-resync` |
| Packet | `docs/plans/FREE-credits-card-release-resync.md` |
| Checked | main `82c518bc6` (live API `bfe9cafa9`, web `e901356f`, read 2026-12-21), D-938 |
| Depends on | none |

## Why

D-219 (3) freezes the free allowance as "3 referrals a month at any level, Executive included,
with a verified card (anti-spam), no carry-forward". The server-side card check is built behind
`FREE_CREDITS_REQUIRE_CARD_VALIDATION` (`.env.example` false, absent from `wrangler.jsonc`) and
`FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = false` (`shared/planFamily.ts:76`), so the live product
grants 3 free referrals a month with no card.

D-873 registered the finishing row `FREE-credits-card-release` (owner) and corrected D-865's
`FINAL-open-all` §5.6 line that called the rule deliberate off, but that work sits only in open
PR #3958 (branch `docs/ceo-review-free-credits-card-20261220`, head `a0cdc23e0`), which is
`mergeable: CONFLICTING` / `mergeStateStatus: DIRTY` and fails `scripts/registerShape.test.ts`
("expected 'D-873 after D-887' to be null") and the unit test shards. On main:

- `docs/plans/assignments.json` has no `FREE-credits-card-release` row;
- `docs/plans/FINAL-open-all.md:263` still lists `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` as
  deliberate off (D-079/D-219);
- `shared/planFamily.ts:76` is still `false` with no finishing row on main.

No open row or pull request covers the resync: PR #3958 is the stuck carrier itself (board and
open PRs checked 21 Dec 2026).

## Ruling

Register Tier 2 row `FREE-credits-card-release-resync` (lane
`free-credits-card-release-resync`, branch `agent/queue/free-credits-card-release-resync`,
packet `docs/plans/FREE-credits-card-release-resync.md`, `syncedTo: D-938`, dependsOn none):
take over PR #3958's branch `docs/ceo-review-free-credits-card-20261220`, merge `origin/main`,
renumber D-873 to the next free decision ID on main at build time (updating its `Affects tasks:`
trailer and any references), resolve the `docs/DECISIONS.md` and `docs/plans/assignments.json`
conflicts by keeping main's lines and re-adding only the `FREE-credits-card-release` row and
the D-873 row, fix the register order so `scripts/registerShape.test.ts` passes, keep the
`FINAL-open-all` §5.6 correction and `docs/plans/FREE-credits-card-release.md`, and land the
pull request. No code, switch, price, money, login, identity, privacy, legal or ranking-order
change; `FREE_CREDITS_REQUIRE_CARD_VALIDATION` and `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` stay
false until the owner's yes and the release row's conditions.

## Why 7/10

The D-219 (3) verified-card rule is switched off and the only finishing row is in a conflicting,
red pull request, so the final-version list on main still says the rule is deliberately off and
a reader cannot find its row. The fix is a docs-only resync and renumber of the stuck PR.
**Strongest counterargument:** the row exists in an open pull request and the owner's yes is
still needed before anything flips; but the PR has been conflicting and red since 20 Dec and the
main register is the source the picker and every reviewer reads. Rated 7 not 8 because no user
sees a wrong page today.

## Unchanged

No application runtime, schema, migration, switch, environment key, dependency, provider call,
price, money, login, identity, privacy or legal-text change.

## Status

- FREE-credits-card-release-resync: in progress — DeepSeek V4.1 Flash 1214 · c1e7 — 2026-12-21 — branch agent/queue/free-credits-card-release-resync. Merged PR #3958's branch, renumbered D-873 to D-939, resolved the `FINAL-open-all` §5.9 conflict, kept main's lines and added the `FREE-credits-card-release` row; `scripts/registerShape.test.ts` 5 pass, `validateAssignments` [], `queueJsonCanonical --check`, `taskRows --check`, `decision-id-check` and `git diff --check` clean; PR opened.

# JOIN-coverage-notice-passthrough: forward the join coverage notice switch to the container while its release row waits on the owner

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3001.md) · `agent/queue/join-coverage-notice-passthrough` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker with an open referral request at a company is waiting because no verified employee works there yet. When a verified employee joins, the join coverage notice tells them — built in PR #6451 and shipped off behind `JOIN_COVERAGE_NOTICE_ENABLED = runtimeFlag("JOIN_COVERAGE_NOTICE_ENABLED", false)`. Its release row (`JOIN-coverage-notice-release`, D-2700) is parked at `owner` for the owner to read the two sentences, and its own packet makes the Worker passthrough a build step: without it a `wrangler.jsonc` flip alone leaves the container reading `undefined` and the default `false`.

## Evidence (28 Dec 2026, origin/main `ea1cbdf5e`; code read)

- **The finishing row and its owner gate.** `docs/plans/rows/3200-JOIN-coverage-notice-release.json` (D-2700) is `status: "owner"`: "the owner reads the two sentences in `shared/joinCoverageNotice.ts:20-27`; then the row returns to `todo` for the Worker passthrough, the switch flip, the sandbox proof and the live readback." Its packet `docs/plans/JOIN-coverage-notice-release.md` §"What to build" lists step 1 (owner's yes on the two sentences), step 2 (Worker passthrough: add `"JOIN_COVERAGE_NOTICE_ENABLED"` to `CONTAINER_ENV_KEYS` in `src/worker.ts` and add a focused test), step 3 (flip `wrangler.jsonc`), step 4 (sandbox proof and live readback).
- **The passthrough is missing and is a build step.** `src/worker.ts:5-51` `CONTAINER_ENV_KEYS` forwards the sibling runtime flags (`ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`, `REFERRER_CONTINUITY_ENABLED`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED` at `:14-16`) but not `JOIN_COVERAGE_NOTICE_ENABLED`; `src/worker.ts:59-65` copies only allowlisted keys into the container, so a `wrangler.jsonc` flip alone leaves the server reading `undefined` and `runtimeFlag("JOIN_COVERAGE_NOTICE_ENABLED", false)` (`shared/joinCoverageNotice.ts:8`) returns `false`. The config-contract test that catches missing passthroughs scans `process.env.<NAME>` statically (`server/configContract.test.ts:413-430`, `workerPassthroughKeys` at `:307-311`), and `runtimeFlag` reads `process.env[name]` dynamically (`shared/runtimeFlag.ts:22-25,71-73`), so the missing key is not caught today.
- **The passthrough does not depend on the owner's yes.** Adding the key to `CONTAINER_ENV_KEYS` changes no behaviour while the switch is off: `shared/joinCoverageNotice.ts:8` keeps its default `false`, `wrangler.jsonc` stays without the var, `.env.example` stays blank, and `server/privateReferralRoutes.ts:396` returns early unless `JOIN_COVERAGE_NOTICE_ENABLED` is true. The copy (`shared/joinCoverageNotice.ts:20-27`) and the send path are untouched, so the owner's read of the sentences stays the release gate for the flip and the proof.
- **The same shape D-1126 found.** §5.12 of `docs/plans/FINAL-open-all.md` split `FREE-credits-card-release` because its packet made the owner's yes conditional on a build (the client entry point) that could not happen while the row was the owner's alone. Here the passthrough is one allowlist entry plus a pinning test, and the row is parked at `owner` so the picker cannot hand it out.
- **Not covered** (28 Dec 2026, origin/main `ea1cbdf5e`; `docs/plans/rows/` and the files of the open pull requests checked): no row, packet, decision or open pull request names the Worker passthrough for `JOIN_COVERAGE_NOTICE_ENABLED`; `JOIN-coverage-notice-release` (D-2700) owns `src/worker.ts` only as part of the release row that is parked at `owner`; no open pull request touches `src/worker.ts` for this key.

## What to build (`owns`)

`src/worker.ts`, `shared/runtimeFlag.test.ts`, this packet and its row file.

- Add `"JOIN_COVERAGE_NOTICE_ENABLED"` to `CONTAINER_ENV_KEYS` in `src/worker.ts` beside the other runtime flags (`:14-16`), keeping the switch off (no `wrangler.jsonc` var, no `.env.example` value, `shared/joinCoverageNotice.ts` default `false` unchanged).
- Red-first test in `shared/runtimeFlag.test.ts`: read `src/worker.ts`'s `CONTAINER_ENV_KEYS` and assert every name in `RUNTIME_FLAG_NAMES` is forwarded (fails before for `JOIN_COVERAGE_NOTICE_ENABLED`), so a future runtime flag cannot be added without its passthrough.
- **Not in scope:** no change to the notice sentences, `shared/joinCoverageNotice.ts` behaviour, `server/privateReferralRoutes.ts`, `server/db.ts`, `server/notificationKinds.ts`, `wrangler.jsonc`, `.env.example` values, another switch, schema, migration, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the switch stays off and the notice still sends nothing.
- **Any entry path and account:** the container env allowlist only; no surface changes.
- **Accessibility and phone rules:** no UI change.
- **Privacy:** no new read, link, parameter or personal data.

## Acceptance

- Red-first test in `shared/runtimeFlag.test.ts` fails before (`JOIN_COVERAGE_NOTICE_ENABLED` is not in `CONTAINER_ENV_KEYS`) and passes after; `shared/runtimeFlag.test.ts` and `server/configContract.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `shared/runtimeFlag.test.ts` and `server/configContract.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- No server route, API, schema, migration, switch value, environment value, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `ea1cbdf5e`: `src/worker.ts:5-51,59-65`; `shared/joinCoverageNotice.ts:8,20-27`; `shared/runtimeFlag.ts:22-25,43,51,71-73`; `shared/runtimeFlag.test.ts:57-71`; `server/configContract.test.ts:307-311,413-430`; `server/privateReferralRoutes.ts:395-408,1058,1067`; `docs/plans/rows/3200-JOIN-coverage-notice-release.json`; `docs/plans/JOIN-coverage-notice-release.md`.
- D-2700, D-481, D-1126, D-865, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- JOIN-coverage-notice-passthrough: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · fdac — 2026-12-28 — branch agent/queue/join-coverage-notice-passthrough
- JOIN-coverage-notice-passthrough: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · fdac — 2026-12-28 — branch agent/queue/join-coverage-notice-passthrough — added `"JOIN_COVERAGE_NOTICE_ENABLED"` to CONTAINER_ENV_KEYS in `src/worker.ts` beside the other runtime flags; red-first pin in `shared/runtimeFlag.test.ts` reads CONTAINER_ENV_KEYS and asserts every `RUNTIME_FLAG_NAMES` entry is forwarded (failed before: JOIN_COVERAGE_NOTICE_ENABLED missing; 20/20 pass after); focused `shared/runtimeFlag.test.ts` + `server/configContract.test.ts` 2 files / 74 tests pass; check, token audit, migration lint, deploy triggers, build pass; switch stays off (no `wrangler.jsonc` var, `.env.example` unchanged blank, default false). Required CI and live readback pending (unverified).

# JOIN-coverage-notice-release: the join-time seeker notice is built and off with no finishing row (D-481, D-2700)

**Registration only · 28 Dec 2026 · `owner` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2700.md) · `agent/queue/join-coverage-notice-release` · no dependencies. Release condition: the owner reads the two sentences in `shared/joinCoverageNotice.ts:20-27`; then the row returns to `todo` for the Worker passthrough, the switch flip, the sandbox proof and the live readback.

**Human:** A seeker with an open referral request at a company is waiting because no verified employee works there yet. When a verified employee joins that company, `deliverWaitingAsksToReferrer` hands the waiting request to them and the seeker hears nothing. PR #6451 built the notice that tells those seekers — an in-app notification and one best-effort email with the sentence "A verified employee just joined <company>" / "Your referral request at <company> is waiting for them. Nothing has been claimed yet." — and shipped it behind `JOIN_COVERAGE_NOTICE_ENABLED = runtimeFlag("JOIN_COVERAGE_NOTICE_ENABLED", false)` so it never runs.

## Evidence (28 Dec 2026; main `06d365647`; code read, config grep, open pull requests checked)

- **The switch and the copy.** `shared/joinCoverageNotice.ts:8` `export const JOIN_COVERAGE_NOTICE_ENABLED = runtimeFlag("JOIN_COVERAGE_NOTICE_ENABLED", false);`; `:20-27` `joinCoverageNotice(companyLabel)` returns title/subject `A verified employee just joined <company>` and body `Your referral request at <company> is waiting for them. Nothing has been claimed yet.` with an escaped-html body; `:36-47` `seekersWithOpenRequests` selects pending requests in the company's domain family, one entry per person, never the joining employee. `shared/runtimeFlag.ts:43` carries the static `JOIN_COVERAGE_NOTICE_ENABLED: import.meta.env?.VITE_JOIN_COVERAGE_NOTICE_ENABLED` entry; `runtimeFlag` (`:59-68`) reads the server's `process.env.<name>` first, then the build value, then the default.
- **The send path is built.** `server/privateReferralRoutes.ts:395-408` `notifyJoinCoverage` returns early unless `JOIN_COVERAGE_NOTICE_ENABLED` is true and a company domain exists (`:396`), reads `seekersWithOpenRequestsAtCompany` (`server/db.ts:820-830`), and for each seeker sends one in-app notice through `notifyInApp` and a best-effort email through `notifyEmail` when they have an address, fail-soft; called after work-email verification at `:1058` and `:1067`. `server/notificationKinds.ts:2` adds the `join_coverage` kind. `server/joinCoverageNotice.test.ts` has 8 tests, all with the flag mocked to true. PR #6451 (`e2f08b198`, commit `a2d792e38`) says: "Ships off; the sentence goes to the owner before the flag is turned on."
- **Off and unreachable by config.** `JOIN_COVERAGE_NOTICE_ENABLED` appears in `shared/joinCoverageNotice.ts:8`, `shared/runtimeFlag.ts:43` and `server/privateReferralRoutes.ts:9,396` only — absent from `wrangler.jsonc` vars, `.github/workflows/deploy-pages.yml` and `.env.example`. `src/worker.ts:5-51` `CONTAINER_ENV_KEYS` forwards the sibling runtime flags (`ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, … at `:14-16`) but not `JOIN_COVERAGE_NOTICE_ENABLED`; `src/worker.ts:59-65` forwards only allowlisted keys into the container, so a `wrangler.jsonc` flip alone leaves the server reading `undefined` and the default `false`.
- **Red main is a separate build fix.** `server/configContract.test.ts` fails on main `06d365647` (CI run 52262183555) with "undeclared config keys (add to .env.example): VITE_JOIN_COVERAGE_NOTICE_ENABLED"; open PRs #6498 and #6503 add the blank `JOIN_COVERAGE_NOTICE_ENABLED=` and `VITE_JOIN_COVERAGE_NOTICE_ENABLED=` lines and leave `wrangler.jsonc` untouched. Neither is a finishing row.
- **No finishing row.** `JOIN-coverage-notice` appears in docs only in D-2200.md:18 and row 2700's "Not covered" notes (naming PR #6451 as already-landed work); no row, packet or decision names the switch, and no open PR (120 scanned 28 Dec 2026) adds one or touches the join-notice code.

## What to build (`owns`)

`src/worker.ts`, `wrangler.jsonc`, `.env.example`, `server/configContract.test.ts`, this packet, its row file and `docs/plans/FINAL-open-all.md`.

1. **Owner step (release condition).** Put the two sentences (`A verified employee just joined <company>` / `Your referral request at <company> is waiting for them. Nothing has been claimed yet.`) in front of the owner and record his yes. If he asks for different words, stop and report: the copy is not changed in this row.
2. **Worker passthrough.** Add `"JOIN_COVERAGE_NOTICE_ENABLED"` to `CONTAINER_ENV_KEYS` in `src/worker.ts` beside the other runtime flags (`:14-16`), and add a focused test (extend `server/configContract.test.ts` or the existing worker/config tests) proving the key is in the allowlist and reaches the container env.
3. **Flip.** Add `"JOIN_COVERAGE_NOTICE_ENABLED": "true"` to `wrangler.jsonc` `vars` beside the sibling runtime switches (`:114-121`), keeping `shared/joinCoverageNotice.ts:8`'s default `false` and `.env.example`'s blank declarations. Rollback: remove the var or set it `"false"` (the default is `false`).
4. **Proof (D-481, D-547).** On the D-393 sandbox first: verify a work email at a company domain with a waiting pending request → the seeker gets one in-app notification and, when an address exists, one email with the exact sentences; a seeker with no email still gets the in-app notice; a company with no waiting request sends nothing; the joining employee never hears their own company; a notice failure does not break enrollment. Then after deploy, the live readback (flag forwarded to the container and one join notice observed on the sandbox/test account), recorded in the Status line.
5. **Gate.** `server/joinCoverageNotice.test.ts`, `shared/runtimeFlag.test.ts`, `server/configContract.test.ts`, `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head (D-082).

**Not in scope:** the notice sentences, `shared/joinCoverageNotice.ts` behaviour, `server/privateReferralRoutes.ts`, `server/db.ts`, `server/notificationKinds.ts`, another switch, `.env.example` values (keep blank), schema, migration, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker waiting at a company:** with the switch on, a verified employee joining tells each waiting seeker once in-app, and by email when an address exists; no other seeker, company or the joining employee hears anything.
- **Truth (D-153):** the sentences state the join and stop — "Nothing has been claimed yet." — and the email leg is best-effort, matching the copy's comment; no claim is implied.
- **Privacy and safety:** the recipient rule is the existing pure function (pending requests, one per person, joining employee excluded) and the sends reuse the claim handler's helpers; no new read, link, parameter or personal data.
- **Empty, error, offline:** no waiting requests → nothing sent; seeker without email → in-app only; a notice failure stays fail-soft and never breaks enrollment; switch off → exact current behaviour.
- **Owner boundary:** the sentence is shown to the owner first; the release row stays at `owner` until his yes and never lands without it.

## Acceptance

- Owner's yes on the two sentences recorded in the Status line; row moved `owner` → `todo` then done after the proof.
- `CONTAINER_ENV_KEYS` carries `JOIN_COVERAGE_NOTICE_ENABLED` with a pinning test; `wrangler.jsonc` sets `JOIN_COVERAGE_NOTICE_ENABLED: "true"`; default stays `false` in shared and `.env.example` stays blank.
- Sandbox proof and live readback recorded (D-481, D-547); focused tests and the full gate on the exact head pass (D-082).
- No change to the notice copy, the send path, another switch, schema, migration, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on main `06d365647`: `shared/joinCoverageNotice.ts:8,20-27,36-47`; `shared/runtimeFlag.ts:43,59-68`; `server/privateReferralRoutes.ts:9,395-408,1058,1067`; `server/db.ts:820-830`; `server/notificationKinds.ts:2`; `src/worker.ts:5-51,59-65`; `wrangler.jsonc:114-121`; `.env.example`.
- Tests: `server/joinCoverageNotice.test.ts` (8); `shared/runtimeFlag.test.ts`; `server/configContract.test.ts`.
- PR #6451 (`e2f08b198`, commit `a2d792e38`, 28 Dec 2026); open PRs #6498 and #6503 (`.env.example` declarations only); CI run 52262183555 (red main config contract).
- D-481, D-520, D-865, D-1505, D-064, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- JOIN-coverage-notice-release: registered — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · dc5b — 2026-12-28 — branch docs/ceo-review-join-coverage-notice-release-20261228 — row at `owner` for the owner's read of the two sentences in `shared/joinCoverageNotice.ts:20-27`; then `todo` for the Worker passthrough, `wrangler.jsonc` flip, sandbox proof and live readback.
- JOIN-coverage-notice-release: in progress — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/join-coverage-notice-release — draft PR #6532 (build-ahead; row stays `owner`, never land): built the `src/worker.ts` `CONTAINER_ENV_KEYS` passthrough and its `server/configContract.test.ts` pin (red first: the allowlist assertion failed before the change, then 92 focused tests passed across configContract, joinCoverageNotice, runtimeFlag and scheduledJobsWorker; `pnpm check`, design-token-audit, migration lint, deploy-triggers and `pnpm build` pass on the branch merged with `origin/main` `e02e3b936`); not built: the `wrangler.jsonc` flip, sandbox proof and live readback (owner question below).
- JOIN-coverage-notice-release: owner question (build-ahead; the row stays `owner`): please read the two sentences in `shared/joinCoverageNotice.ts:20-27` — "A verified employee just joined <company>" / "Your referral request at <company> is waiting for them. Nothing has been claimed yet." — and say yes if this copy may ship and `JOIN_COVERAGE_NOTICE_ENABLED` may be turned on. Built ahead in this draft: the `src/worker.ts` `CONTAINER_ENV_KEYS` passthrough and its `server/configContract.test.ts` pin; the `wrangler.jsonc` flip, sandbox proof and live readback are not built and wait for your yes.

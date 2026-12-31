# FINAL-inventory-line-refs: 4 stale source references in the D-481 list's own inventory

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000000.md) · `agent/queue/final-inventory-line-refs` · no dependencies. Implementation needs a separate assignment.

**Human:** A session or the owner follows `wrangler.jsonc:111-113` for the Skippy agent access switches, `:114` for erasure completion, `:121` for the free-allowance card, or `server/db.ts:6517` for the `freeCreditsLockedFor` caller and lands on a Chargebee TEST-site comment, `CHARGEBEE_SITE`, a blank line, or a blank line — the `## 0. Inventory` table of the D-481 final-version list still carries line numbers from before `wrangler.jsonc` and `server/db.ts` grew.

## Evidence (31 Dec 2026, origin/main `f4a874f03c`; code, config, rows and open pull requests read)

- **No dark switch — the recount.** On main `f4a874f03c` (106 commits after §5.40's `ad8f6fc94f`), over the same switch set as §5.11–§5.40 (`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`), every switched-off feature still has a finishing row or a recorded deliberate-off decision. The only switch-file diff over `ad8f6fc94f..f4a874f03c` is `FLAGS-stale-comments-7`'s comment-only `.env.example` rewrite (3 insertions / 1 deletion); a diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`, `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` is empty: no switch was added and no switch value changed.
- **The 4 stale references in `docs/plans/FINAL-open-all.md`'s live `## 0. Inventory` table** (current config: `ERASURE_COMPLETION_ENABLED` `wrangler.jsonc:123`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:130`, `SKIPPIE_AGENT_ENABLED` `:140`, `SKIPPIE_AGENT_USER_IDS` `:141`, `SKIPPIE_AGENT_AUTOSEND_ENABLED` `:142`; `freeCreditsLockedFor(wallet)` caller `server/db.ts:6694`):
  - `:60` — Agent access row: "`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`, `SKIPPIE_AGENT_AUTOSEND_ENABLED=true` (released; `wrangler.jsonc:111-113`, commit `8c1cfedc2`)" — `wrangler.jsonc:111-113` sits inside the Chargebee TEST-site comment block, followed by `"CHARGEBEE_SITE": "skipwait-test"` (`:114`) and `"BANDED_SALES_ENABLED": "true"` (`:115`); correct lines `:140-142`.
  - `:67` — Account deletion row: "`ERASURE_COMPLETION_ENABLED` true (`wrangler.jsonc:114`, set by `RELEASE-nine-switches` `2dee7b0a9`, 23 Dec 2026)" — `:114` is `"CHARGEBEE_SITE": "skipwait-test"`; correct line `:123` `"ERASURE_COMPLETION_ENABLED": "true"`.
  - `:69` — Free allowance verified card row: "`FREE_CREDITS_REQUIRE_CARD_VALIDATION=true` (`wrangler.jsonc:121`, set by `RELEASE-nine-switches` `2dee7b0a9`, 23 Dec 2026)" — `:121` is the blank line between `"GROUP_PLAN_ENABLED": "false"` (`:120`) and the `RELEASE-nine-switches` comment (`:122`); correct line `:130` `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`.
  - `:69` — same row, server lock: "the server lock is restored by `FREE-credits-card-gate` (D-1259, done: `freeCreditsLockedFor` at `server/creditCycles.ts:34`, `server/db.ts:6517`)" — `server/creditCycles.ts:34` is correct; `server/db.ts:6517` is a blank line; the `freeCreditsLockedFor(wallet)` caller is `server/db.ts:6694`.
- **The dated §5.x recount sections are snapshots and are not corrected** (e.g. `:114-121`, `:117` in §5.14–§5.40 were the lines on their own dated heads); only the live `## 0. Inventory` table is corrected here, matching §5.19's `§0 correction`.
- **Parallel §5.41 recount (D-15000000).** A separate D-481 stand-in on main `87aeea57d39a` records a clean code-comment recount and registers no row; this finding is in the D-481 list's living `## 0. Inventory` table (documentation references, not code comments) and is not covered by that pass.
- **Already registered or covered — not repeated (31 Dec 2026).** `FLAGS-stale-line-refs` (D-2500000, row 2500000, `done`, PR #7294 merged `11fc72d4bf`) corrected the 7 remaining code-comment citations in 6 files (`shared/subscriptionManagement.ts:105`, `server/bandedCheckout.ts:3`, `client/src/lib/planFamilyFlag.ts:8`, `server/billingSettings.ts:50`, `client/src/components/continuity/ReferrerFindNudge.tsx:2,39`, `client/src/pages/goal/settings/AccountSection.tsx:2`); `FLAGS-stale-comments-7` (D-3000000) and `-8` (D-4000000) and `FLAGS-stale-line-refs-2` (D-6000000) are `done`. None owns `FINAL-open-all.md` for these lines.
- **The rest of the living inventory citations resolve.** `shared/referrerPasskeys.ts:4` (`REFERRER_PASSKEY_SIGNIN_ENABLED = true`), `shared/planFamily.ts:102` (`FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`), `server/creditCycles.ts:34` (`freeCreditsLockedFor`), `scripts/build-deploy-secrets.mjs:74`, `src/worker.ts:53`, `server/configContract.test.ts:137`, `.env.example:94,107` (`REVIEWER_SUSPENDED_PASSWORD_HASH`, `REVIEWER_SUSPENDED_PASSWORD`) all point at the named lines.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is owned by eight non-done rows for their own sections/lines — `QA-test-inbox-signin` (0024), `QA-device-cloud` (0093), `QA-test-inbox` (0146), `QA-demo-test-billing-release` (1120), `FREE-credits-card-release` (1294), `ANALYTICS-clarity-live` (1426), `JOIN-coverage-notice-release` (3200) and `ANALYTICS-umami-release` (4730) — and open PRs #5561 (Status lines 21-33) and #4905 (lines 35-43 and the end) touch other lines; lines 60, 67 and 69 are touched by none of them. No other file is in this row's `owns`.
- **Why it matters (D-068, D-153, D-12100).** The `## 0. Inventory` table is the first one-page read of which switch finishes which feature; each stale reference points a reader at an unrelated line instead of the switch value (or lock call site).

## What to build (`owns`)

`docs/plans/FINAL-open-all.md`, this packet and its row file.

- Correct the 4 stale references in the live `## 0. Inventory` table only (lines 60, 67, 69):
  - `:60` — `wrangler.jsonc:111-113` → `wrangler.jsonc:140-142` (`SKIPPIE_AGENT_ENABLED`, `SKIPPIE_AGENT_USER_IDS`, `SKIPPIE_AGENT_AUTOSEND_ENABLED`).
  - `:67` — `wrangler.jsonc:114` → `wrangler.jsonc:123` (`ERASURE_COMPLETION_ENABLED`).
  - `:69` — `wrangler.jsonc:121` → `wrangler.jsonc:130` (`FREE_CREDITS_REQUIRE_CARD_VALIDATION`), and `server/db.ts:6517` → `server/db.ts:6694` (`freeCreditsLockedFor` caller).
- Docs-only: change no runtime code, config, switch value, schema, migration, env key, dependency, price, money, login rule, identity, privacy or legal text, and no ranking order. Keep the rest of the table, every dated §5.x section and every other line untouched; stay canonical where the row file is checked (`node scripts/queueJsonCanonical.mjs --check`).

**Not in scope:** any switch value, `wrangler.jsonc`, `deploy-pages.yml`, `.env.example`, `server/db.ts`, any dated §5.x recount section (those are snapshots), the sites registered by `FLAGS-stale-line-refs` (D-2500000) or the done `FLAGS-stale-*` rows, any runtime behaviour, copy a user reads, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Acceptance

- Each of the 4 references in the `## 0. Inventory` table resolves on the build head to its switch value (or the `freeCreditsLockedFor` caller): `wrangler.jsonc:140-142`, `:123`, `:130`, `server/db.ts:6694`.
- No runtime change: a diff limited to `docs/plans/FINAL-open-all.md` plus this packet and its row file; no switch value, config, schema, migration, env key, dependency, price, money, login, identity, privacy or legal text change. `pnpm check` and required CI on the exact head pass (D-082).

## Status

- FINAL-inventory-line-refs: todo — registered by CEO review (D-085, D-515 stand-in, D-481 focus: a switched-off feature with no finishing row), 31 Dec 2026, origin/main `f4a874f03c`.

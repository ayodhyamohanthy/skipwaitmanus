# FINAL-inventory-line-refs-2: 4 stale source references in the D-481 list's own `## 0. Inventory` table

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-77777777777777777777.md) · `agent/queue/final-inventory-line-refs-2` · no dependencies. Implementation needs a separate assignment.

**Human:** a session or the owner opens `docs/plans/FINAL-open-all.md`, the D-481 final-version list, and reads its `## 0. Inventory` table to find where the live switches are. Four citations there send them to the wrong lines: `wrangler.jsonc:111-113` for the three Skippy agent switches (now `:144-146`; `:111-113` are the Chargebee settings and the D-393 demo-billing comment), `wrangler.jsonc:114` for `ERASURE_COMPLETION_ENABLED` (now `:127`; `:114` is the Chargebee TEST site comment), `wrangler.jsonc:121` for `FREE_CREDITS_REQUIRE_CARD_VALIDATION` (now `:134`; `:121` is the Group Plan off comment) and `server/db.ts:6517` for the `freeCreditsLockedFor` caller (now `server/db.ts:6749`).

## Evidence (31 Dec 2026; origin/main `3ad5757e87e5deb78f373f76bf57503ebc9fd81d`; code, config, rows and open pull requests read)

- **No dark switch — the recount.** On main `3ad5757e8` (534 commits after §5.43's `5a23fc5cac`, 563 after §5.42's `11e95fb58`, 255 after §5.44's `331dd0742`, 220 after §5.45's `f7973b490`, 53 after §5.47's `c731dfe47`), over the same switch set as §5.11–§5.47 (`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`), every switched-off feature still has a finishing row or a recorded deliberate-off decision. A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `c731dfe47..3ad5757e8` is empty; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added. All 43 code/env `wrangler.jsonc:<line>` citations resolve on `3ad5757e8` (0 stale), as §5.47 recorded.
- **The 4 stale references in the living `## 0. Inventory` table (`docs/plans/FINAL-open-all.md`):**
  - `:60` cites `wrangler.jsonc:111-113` for `SKIPPIE_AGENT_ENABLED`, `SKIPPIE_AGENT_USER_IDS`, `SKIPPIE_AGENT_AUTOSEND_ENABLED` — `:111` is `"CHARGEBEE_LIVE_DOMAIN": "skipwait.me"`, `:112` is `"CHARGEBEE_LIVE_SITE": "skipwait"`, `:113` is the D-393 demo test-billing comment; the switches are `:144` `"SKIPPIE_AGENT_ENABLED": "true"`, `:145` `"SKIPPIE_AGENT_USER_IDS": "all"` and `:146` `"SKIPPIE_AGENT_AUTOSEND_ENABLED": "true"`.
  - `:67` cites `wrangler.jsonc:114` for `ERASURE_COMPLETION_ENABLED` — `:114` is the Chargebee TEST site comment; the switch is `:127` `"true"`.
  - `:69` cites `wrangler.jsonc:121` for `FREE_CREDITS_REQUIRE_CARD_VALIDATION` — `:121` is the Group Plan off comment; the switch is `:134` `"true"`.
  - `:69` cites `server/db.ts:6517` for `freeCreditsLockedFor` — the caller `freeCreditsLocked: freeCreditsLockedFor(wallet)` is at `server/db.ts:6749`.
- **Older registration, not on main, targets stale too.** Open PR #7305 (opened 2026-12-30T20:50:40Z; squash auto-merge) registers `FINAL-inventory-line-refs` (D-10000000000, row 10000000000, packet `docs/plans/FINAL-inventory-line-refs.md`) for the same 4 sites with `wrangler.jsonc:140-142`, `:123`, `:130` and `server/db.ts:6694`; the +4 shift from PR #7511 (`wrangler.jsonc:103-106`) moved all four (current `:144-146`, `:127`, `:134`, `server/db.ts:6749`). `FINAL-inventory-line-refs` is not on main; nothing else on main names these 4 sites. `FLAGS-stale-line-refs` rows cover code and `.env.example` comments only; §5.46/§5.47 states dated docs are not swept.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #4905, #5561, #7305 and #7530 in §5.x sections, none on §0 lines 60, 67 or 69; this packet's path differs from #7305's packet. If #7305 lands first, re-check the 4 sites against current main and close this row as superseded if they already resolve.

## What to build (`owns`)

`docs/plans/FINAL-open-all.md`, this packet and its row file.

- Change the four inventory references to their current lines, keeping the switch or function name beside each: `:60` `wrangler.jsonc:111-113` → `:144-146`; `:67` `wrangler.jsonc:114` → `:127`; `:69` `wrangler.jsonc:121` → `:134` and `server/db.ts:6517` → `server/db.ts:6749`.
- Keep the §5.48 recount section unchanged; touch no dated §5.x recount section (those are snapshots).
- Doc-only: change no runtime code, config, switch value, schema, migration, env key, dependency, price, money, login rule, identity, privacy or legal text, and no ranking order.

**Not in scope:** any switch value, `wrangler.jsonc`, `deploy-pages.yml`, `.env.example`, any runtime file, the dated §5.x recount sections, PR #7305's packet or row, any other stale `docs/` line citation, copy a user reads, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

No runtime test is required; the check is a grep that the four inventory citations name the right lines (`sed -n '60p;67p;69p' docs/plans/FINAL-open-all.md` shows `:111-113`, `:114`, `:121`, `server/db.ts:6517` on `3ad5757e8`, and the resolved switches on `:144-146`, `:127`, `:134`, `server/db.ts:6749` after). `pnpm check` and the existing suites stay green.

## 10/10 precheck (D-437)

- **Any session or the owner reading the D-481 inventory:** lands on the switch value or the `freeCreditsLockedFor` caller, not on the Chargebee or Group Plan comment.
- **Truth (D-153, D-068):** §5.48 states the range, the counts, the off-switch set and the 4 stale inventory references accurately; no switch value changes and no feature is claimed on or off wrongly.
- **No new cost or risk:** doc-only edits to one table and one markdown section; no runtime behaviour, no schema, no switch, no dependency.
- **Overlap safe:** the edits sit on §0 lines no open PR touches; the implementer rebases over whichever PR lands first.

## Acceptance

- Red-first grep fails on `3ad5757e8` and passes after: the four inventory references point at `wrangler.jsonc:144-146`, `:127`, `:134` and `server/db.ts:6749`; required CI on the exact head passes (D-082).
- `docs/plans/FINAL-open-all.md` keeps §5.48 as recorded and drops no main line (D-868).
- No runtime change: a diff limited to the 4 numbers in the §0 table, this packet and its row file.

## Sources

- `docs/plans/FINAL-open-all.md:60,67,69`; `wrangler.jsonc:106,119,124,127,130,132,134,144-146`; `server/db.ts:6749`; `server/creditCycles.ts:34`; `docs/plans/FINAL-inventory-line-refs.md` (open PR #7305, not on main).
- Docs: `docs/plans/FINAL-open-all.md` §0, §5.43–§5.47; `docs/decisions/D-77777777777777777777.md`.
- Open PRs checked 31 Dec 2026: #4852, #5196, #7505, #6410, #6458, #4905, #5561, #7305, #7530.
- Decisions and rows: D-77777777777777777777, D-10000000000, D-481, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- FINAL-inventory-line-refs-2: todo — registered by CEO review (D-085, D-515 stand-in — the D-481 final-version list: a switched-off feature with no finishing row), 31 Dec 2026, origin/main `3ad5757e8`.
- FINAL-inventory-line-refs-2: in progress — DeepSeek V4.1 Flash 1214 · d3ec — 2026-12-31 — branch agent/queue/final-inventory-line-refs-2
- FINAL-inventory-line-refs-2: done — 21da9ad90 — DeepSeek V4.1 Flash 1214 · d3ec — 2026-12-31 — the 4 inventory references corrected on the branch merged with origin/main `71e278ada`: line 60 `wrangler.jsonc:111-113`→`:144-146`, line 67 `:114`→`:127`, line 69 `:121`→`:134` and `server/db.ts:6517`→`server/db.ts:6752` (db.ts grew 3 lines since registration's `:6749`; verified `freeCreditsLocked: freeCreditsLockedFor(wallet)` at `:6752`); red-first grep before/after shown; `queueJsonCanonical --check` and `git diff --check` clean; docs-only, no runtime change.

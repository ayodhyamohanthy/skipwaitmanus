# FLAGS-stale-line-refs-3: 3 code comments still cite the wrong wrangler.jsonc line for a switch (the two files the earlier line-ref sweeps excluded)

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-7413999999.md) · `agent/queue/flags-stale-line-refs-3` · no dependencies. Implementation needs a separate assignment.

**Human:** a session or the owner follows `wrangler.jsonc:109` for `BANDED_SALES_ENABLED` or `wrangler.jsonc:117` for `ERASURE_COMPLETION_ENABLED` and lands on a demo-billing comment or the Group Plan off comment, not the switch value — the config grew again and these three citations, in the two files the earlier line-ref sweeps had to leave out because open PRs #6437 and #6473 touch them, did not move with it.

## Evidence (31 Dec 2026; origin/main `5a23fc5cac`; code, config, rows and open pull requests read)

- **No dark switch — the recount.** On main `5a23fc5cac` (435 commits after §5.41's `87aeea57d39a` (and after §5.42's `11e95fb58`, D-5000000000)), over the same switch set as §5.11–§5.42 (`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`), every switched-off feature still has a finishing row or a recorded deliberate-off decision. A diff of `wrangler.jsonc`, `.env.example` and `server/billingSettings.ts` over `87aeea57d39a..5a23fc5cac` is empty; the only `.github/workflows/deploy-pages.yml` change is the `cp scripts/{…,journeyEvidence.mjs,…}` line in `a9b0829e43` (no switch value); no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added.
- **The 3 stale `wrangler.jsonc` line references across 2 files** (current lines: `BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `ERASURE_COMPLETION_ENABLED` `wrangler.jsonc:123`):
  - `shared/planFamily.ts:17` — "wrangler.jsonc:109 sets BANDED_SALES_ENABLED to \"true\"" — `wrangler.jsonc:109` is the D-393 demo test-billing comment; correct `:115` (`"BANDED_SALES_ENABLED": "true"`).
  - `shared/planFamily.ts:208` — "sales use BANDED_SALES_ON (this file:115) and wrangler.jsonc:109" — the same wrong line; correct `:115`.
  - `server/privateReferralRoutes.ts:294` — "uses ERASURE_COMPLETION_ENABLED (on: wrangler.jsonc:117; runtime default false)" — `wrangler.jsonc:117` is the Group Plan off comment (`// deploy-pages.yml. Turning the server on alone…`); correct `:123` (`"ERASURE_COMPLETION_ENABLED": "true"`).
- **Why earlier sweeps left them out:** `FLAGS-stale-line-refs` (D-2500000, row 2500000, done, `f2f8482c23`) and `FLAGS-stale-line-refs-2` (D-6000000, row 6000000, done) each recorded "excluded because open pull requests touch the same file: `shared/planFamily.ts:17,208` (PR #6437) and `server/privateReferralRoutes.ts:294` (PR #6473)" (§5.40, §5.41 too). Both PRs are still open on 31 Dec 2026; neither changes the cited lines: PR #6437's `shared/planFamily.ts` hunk is the free-allowance comment around line 93; PR #6473's `server/privateReferralRoutes.ts` hunks are at lines 69, 665 and 1825.
- **The rest resolve.** All 27 code-comment `wrangler.jsonc:<line>` references on `5a23fc5cac` were scanned: 24 target the named switch or comment (`:115` ×3, `:123` ×4, `:124` ×1, `:126` ×1, `:127` ×7, `:130` ×1, `:131` ×1, `:132` ×1, `:133` ×1, `:138` ×2, `:148` ×2), and the 3 above are the finding. Every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolves to its `VITE_*` line; no `.env.example:<line>` citation appears in code comments; the `shared/planFamily.ts` "this file:115" self-references resolve to `BANDED_SALES_ON = true`.
- **Not covered** (31 Dec 2026, origin/main `5a23fc5cac`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files and titles checked): `FLAGS-stale-line-refs` (row 2500000) and `-2` (row 6000000) are done and own none of these 3 sites; the `FLAGS-stale-comments` rows (1–8) cover state wording only; no row, packet, decision or open PR names these 3 sites.
- **Shared-file overlap declared (D-314).** `shared/planFamily.ts` is touched by open PR #6437 (lines 93–110 free-allowance comment) and `server/privateReferralRoutes.ts` by open PR #6473 (lines 69, 665, 1825 referrer session-guard callers), neither on the cited lines; the fix is comment-only and must rebase over whichever PR lands first, preserving its hunks.

## What to build (`owns`)

`shared/planFamily.ts`, `server/privateReferralRoutes.ts`, `docs/plans/FINAL-open-all.md`, this packet and its row file.

- **`shared/planFamily.ts:17` and `:208`** — change `wrangler.jsonc:109` to `wrangler.jsonc:115` in each comment and keep `BANDED_SALES_ENABLED` beside it (line 115 is `"BANDED_SALES_ENABLED": "true"`).
- **`server/privateReferralRoutes.ts:294`** — change `wrangler.jsonc:117` to `wrangler.jsonc:123` in the doc comment and keep `ERASURE_COMPLETION_ENABLED` beside it (line 123 is `"ERASURE_COMPLETION_ENABLED": "true"`).
- **`docs/plans/FINAL-open-all.md`** — add the §5.43 recount section after §5.42 as recorded by this decision: no dark switch over 435 commits since §5.41's `87aeea57d39a`, no switch added or changed, the 3 stale line refs in the two previously excluded files are registered as `FLAGS-stale-line-refs-3` (D-7413999999), the other 24 `wrangler.jsonc:<line>` citations and every `deploy-pages.yml:<line>` citation resolve, and the shared-file overlap (PRs #6437/#6473 on other lines) is declared.
- Comment-only apart from the recount section: change no runtime code, config, switch value, schema, migration, env key, dependency, price, money, login rule, identity, privacy or legal text, and no ranking order.
- At most one focused pin, only if it stays inside the `owns` list: a test or check that a cited `wrangler.jsonc:<line>` in these comments names the switch in the same comment; keep every existing test green.

**Not in scope:** any switch value, `wrangler.jsonc`, `deploy-pages.yml`, `.env.example`, the sites the earlier sweeps already corrected, any runtime behaviour, copy a user reads, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

No new runtime test is required; the check is a grep that the three cited lines hold the named switch (`shared/planFamily.ts:17,208` cite `wrangler.jsonc:115`; `server/privateReferralRoutes.ts:294` cites `wrangler.jsonc:123`), which fails on main `5a23fc5cac` and passes after. `pnpm check` and the existing flag/contract suites stay green.

## 10/10 precheck (D-437)

- **Any session or the owner following a switch citation:** lands on the switch value (`wrangler.jsonc:115` for `BANDED_SALES_ENABLED`, `:123` for `ERASURE_COMPLETION_ENABLED`), not on an unrelated comment.
- **Truth (D-153, D-068):** the §5.43 recount states the range, the 435 commits, the off-switch set and the one finding accurately; no switch value changes and no feature is claimed on or off wrongly.
- **No new cost or risk:** comment-only in two files plus one markdown section; no runtime behaviour, no schema, no switch, no dependency.
- **Overlap safe:** the edits sit on lines neither open PR #6437 nor #6473 touches; the implementer rebases over whichever lands first.

## Acceptance

- Red-first check fails on main `5a23fc5cac` (the three citations point at `:109`/`:117`) and passes after (`:115` for `BANDED_SALES_ENABLED` at both `shared/planFamily.ts` sites, `:123` for `ERASURE_COMPLETION_ENABLED` at `server/privateReferralRoutes.ts:294`); `pnpm check` and the existing flag/contract suites stay green; required CI on the exact head passes (D-082).
- `docs/plans/FINAL-open-all.md` carries the §5.43 recount after §5.42 with the same answer (no dark switch, 3 stale line refs registered) and no main line dropped (D-868).
- No runtime change: a diff limited to comments in the 2 files, the §5.43 section, this packet and its row file; no switch value, config, schema, migration, env key, dependency, price, money, login, identity, privacy or legal text change.

## Sources

- Code and config on origin/main `5a23fc5cac`: `shared/planFamily.ts:16-18,115,208`; `server/privateReferralRoutes.ts:294`; `wrangler.jsonc:109,115,117,123`; `.github/workflows/deploy-pages.yml:162,164,166,183,184,191,192`.
- Docs: `docs/plans/FINAL-open-all.md` §5.40, §5.41 (and §5.11–§5.39 recount list); `docs/plans/FLAGS-stale-line-refs.md`; `docs/plans/FLAGS-stale-line-refs-2.md`; `docs/plans/rows/2500000-FLAGS-stale-line-refs.json` (done); `docs/plans/rows/6000000-FLAGS-stale-line-refs-2.json` (done).
- Open PRs checked 31 Dec 2026: #6437 (`shared/planFamily.ts` hunk at line 93), #6473 (`server/privateReferralRoutes.ts` hunks at lines 69, 665, 1825).
- Decisions and rows: D-7413999999, D-481, D-2500000, D-6000000, D-3000000, D-4000000, D-15000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- FLAGS-stale-line-refs-3: in progress — DeepSeek · 6799 — 2026-12-31 — branch agent/queue/flags-stale-line-refs-3 — registered by CEO review (D-085, D-515 stand-in — the D-481 final-version list: a switched-off feature with no finishing row), 31 Dec 2026, origin/main `5a23fc5cac`.
- FLAGS-stale-line-refs-3: done — 3a1afde1f3 — DeepSeek · 6799 — 2026-12-31 — branch agent/queue/flags-stale-line-refs-3 — all 3 listed `wrangler.jsonc:<line>` references corrected to their live switch lines, comment-only (no executable line changed): `shared/planFamily.ts:17,208` `:109` → `:115` (`BANDED_SALES_ENABLED`), `server/privateReferralRoutes.ts:294` `:117` → `:123` (`ERASURE_COMPLETION_ENABLED`); the §5.43 recount is already carried in `docs/plans/FINAL-open-all.md` after §5.42 (added by registration `05b96ded35`) and was verified unchanged. `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and focused vitest (`shared/planFamily.test.ts`, `shared/privacyErasure.test.ts`, `server/configContract.test.ts` 88/88) pass on the branch merged with main; required CI on the exact head is the proof of record.
- FLAGS-stale-line-refs-3: takeover — DeepSeek · da7c — 2026-12-31 — branch agent/queue/flags-stale-line-refs-3 — no CI run existed on the previous tip `146c550da1`; merged latest `origin/main` (`e25f185357`) into the branch as a two-parent merge (`ee68be193b`, never a rebase), re-verified the three citations against live `wrangler.jsonc:115` (`BANDED_SALES_ENABLED`) and `:123` (`ERASURE_COMPLETION_ENABLED`), re-ran `pnpm check`, `node scripts/queueJsonCanonical.mjs --check`, `node scripts/check-deploy-triggers.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/design-token-audit.mjs` and focused vitest (`shared/planFamily.test.ts`, `shared/privacyErasure.test.ts`, `server/configContract.test.ts` 88/88) green, and pushed so required CI runs on the merged head.

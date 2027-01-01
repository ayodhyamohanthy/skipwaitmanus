# FLAGS-stale-line-refs: 7 code comments cite the wrong wrangler.jsonc line for a switch

**Tier 2 · ROADMAP.** [Decision](../decisions/D-2500000.md) · `agent/queue/flags-stale-line-refs` · no dependencies.

**Human:** A session or the owner follows `wrangler.jsonc:109` for `BANDED_SALES_ENABLED` or `wrangler.jsonc:121` for `REFERRER_CONTINUITY_ENABLED` and lands on a demo-billing comment or the `RELEASE-nine-switches` comment, not the switch value — the config grew today and the citations did not move.

## Evidence (30 Dec 2026, origin/main `e95d8539975d`; code, config and open pull requests read)

- **No dark switch — the recount.** On main `e95d8539975d` (after §5.36's `989b2bfaa5` and FLAGS-stale-comments-6 merged `1a68c77fb`), over the same switch set as §5.11–§5.36, every switched-off feature still has a finishing row or a recorded deliberate-off decision; no new `= false` constant, `runtimeFlag` declaration, `wrangler.jsonc` switch or `deploy-pages.yml` flag was added, and no switch value changed.
- **The 7 stale line references across 6 files** (current lines: `BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `REFERRER_CONTINUITY_ENABLED` `:127`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:130`):
  - `shared/subscriptionManagement.ts:105` — `wrangler.jsonc:109` → `:115` (`"BANDED_SALES_ENABLED": "true"`).
  - `server/bandedCheckout.ts:3` — `wrangler.jsonc:109` → `:115` (`"BANDED_SALES_ENABLED": "true"`).
  - `client/src/lib/planFamilyFlag.ts:8` — `wrangler.jsonc:109` → `:115` (`"BANDED_SALES_ENABLED": "true"`).
  - `server/billingSettings.ts:50` — `wrangler.jsonc:121` → `:130` (`"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`).
  - `client/src/components/continuity/ReferrerFindNudge.tsx:2` — `wrangler.jsonc:121` → `:127` (`"REFERRER_CONTINUITY_ENABLED": "true"`).
  - `client/src/components/continuity/ReferrerFindNudge.tsx:39` — `wrangler.jsonc:121` → `:127` (`"REFERRER_CONTINUITY_ENABLED": "true"`).
  - `client/src/pages/goal/settings/AccountSection.tsx:2` — `wrangler.jsonc:121` → `:127` (`"REFERRER_CONTINUITY_ENABLED": "true"`).
- **Excluded because open pull requests touch the same file (30 Dec 2026):** `shared/planFamily.ts:17,208` (`wrangler.jsonc:109` → `:115`; PR #6437) and `server/privateReferralRoutes.ts:294` (`wrangler.jsonc:117` → `:123`, `ERASURE_COMPLETION_ENABLED`; PR #6473). None of the 6 files in `owns` is touched by an open pull request.
- **`deploy-pages.yml` citations are clean:** every `deploy-pages.yml:<line>` citation in a code comment on `e95d8539975d` resolves to a `VITE_*` line (0 stale).
- **Why it matters (D-068, D-153).** The cited lines hold unrelated content (line 109 is a demo-billing comment; 121 is the `RELEASE-nine-switches` comment); a reader checking the switch finds no switch value.

## What to build (`owns`)

`shared/subscriptionManagement.ts`, `server/bandedCheckout.ts`, `client/src/lib/planFamilyFlag.ts`, `server/billingSettings.ts`, `client/src/components/continuity/ReferrerFindNudge.tsx`, `client/src/pages/goal/settings/AccountSection.tsx`, this packet and its row file.

- Correct each of the 7 `wrangler.jsonc:<line>` references to the live line (`:115` for `BANDED_SALES_ENABLED`, `:127` for `REFERRER_CONTINUITY_ENABLED`, `:130` for `FREE_CREDITS_REQUIRE_CARD_VALIDATION`) and keep the switch name beside it.
- Comment-only: change no runtime code, config, switch value, schema, migration, env key, dependency, price, money, login rule, identity, privacy or legal text, and no ranking order.
- Add one focused pin (in this packet's status or an existing flag-contract test the implementer's `owns` allow) that a cited `wrangler.jsonc:<line>` names the switch in that comment; keep every existing test green.

**Not in scope:** the two excluded files (open PRs #6437, #6473 touch them), any switch value, `wrangler.jsonc`, `deploy-pages.yml`, `.env.example`, any runtime behaviour, copy a user reads, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Acceptance

- Every one of the 7 `wrangler.jsonc:<line>` references resolves to its switch value; existing flag-pin tests stay green; `pnpm check` and required CI on the exact head pass (D-082).
- No runtime change: a diff limited to comments in the 6 files plus this packet and its row file; no switch value, config, schema, migration, env key, dependency, price, money, login, identity, privacy or legal text change.

## Status

- FLAGS-stale-line-refs: done — f2f8482c23

Evidence — GPT-6 · 336e — 31 Dec 2026 IST · `agent/queue/flags-stale-line-refs` @ `e560116dc3`, integrated main `a3902a6350`.

- Pin: parse `wrangler.jsonc` with TypeScript. For every citation in the six owned sources, match the switch on that or the preceding line to the `vars` key at the cited line and require `"true"`. Matches: 0/7 before → 7/7 after (3 × BANDED_SALES_ENABLED:115, 3 × REFERRER_CONTINUITY_ENABLED:127, 1 × FREE_CREDITS_REQUIRE_CARD_VALIDATION:130). Identical JS with comments removed: 6/6 files.
- Passed: 188/188 flag tests in 10 files, typecheck, token audit, migration lint, deploy triggers and build. Full local Vitest (passed/skipped/failed): 36,645/71/5 on `5e00ceda35`; 36,718/71/3 on `71f500fb6e`. Three Git/temp fixtures passed with corrected macOS paths; five affected server files passed 188/188 serially. An isolated Express 200 endpoint also saw 2 unexpected 401s in 3,000 requests; cause not established for all failures.
- Exact-head CI and release checks pending in PR handoff. No UI change.

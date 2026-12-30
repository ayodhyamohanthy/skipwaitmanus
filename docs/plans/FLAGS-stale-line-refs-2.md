# FLAGS-stale-line-refs-2: 4 code comments cite the wrong wrangler.jsonc line for a switch

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6000000.md) · `agent/queue/flags-stale-line-refs-2` · no dependencies. Implementation needs a separate assignment.

**Human:** A session or the owner follows `wrangler.jsonc:120` for `REASONS_COACH_ENABLED`, `:132` for `REFERRER_PREFERENCE_ROUTING_ENABLED`, `:126` for `SHARE_IMPACT_CARD_ENABLED` or `:142` for `FIRSTVISIT_EMAIL_STEPS_ENABLED` and lands on a different switch (`GROUP_PLAN_ENABLED`, `SHARE_IMPACT_CARD_ENABLED`, `REASONS_COACH_ENABLED` and `SKIPPIE_AGENT_AUTOSEND_ENABLED` respectively) — the config grew again after `FLAGS-stale-line-refs` corrected the earlier citations, and these four did not move with it.

## Evidence (31 Dec 2026, origin/main `ad8f6fc94f`; code, config, rows and open pull requests read)

- **No dark switch — the recount.** On main `ad8f6fc94f` (80 commits after §5.38's `0a3c9053de`), over the same switch set as §5.11–§5.38 (`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`), every switched-off feature still has a finishing row or a recorded deliberate-off decision. A diff of `wrangler.jsonc`, `.env.example`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`, `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` over `0a3c9053de..ad8f6fc94f` is empty: no switch was added and no switch value changed.
- **The 4 stale `wrangler.jsonc` line references across 4 files** (current lines: `REASONS_COACH_ENABLED` `wrangler.jsonc:126`, `SHARE_IMPACT_CARD_ENABLED` `:132`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`, `FIRSTVISIT_EMAIL_STEPS_ENABLED` `:148`):
  - `shared/reasonsCoach.ts:8` — "D-264: the server is on (wrangler.jsonc:120); the web stays deliberately hidden" — `:120` is `"GROUP_PLAN_ENABLED": "false"`; correct line `:126` (`"REASONS_COACH_ENABLED": "true"`).
  - `server/db.ts:6794` — "FIRSTVISIT-preference-routing (packet §2.5), on in wrangler.jsonc:132 (REFERRER_PREFERENCE_ROUTING_ENABLED "true"; env default off)" — `:132` is `"SHARE_IMPACT_CARD_ENABLED": "true"`; correct line `:138` (`"REFERRER_PREFERENCE_ROUTING_ENABLED": "true"`).
  - `client/src/index.css:526` — "VITE_SHARE_IMPACT_CARD "true" in deploy-pages.yml:164 and SHARE_IMPACT_CARD_ENABLED "true" in wrangler.jsonc:126" — `:126` is `"REASONS_COACH_ENABLED": "true"`; correct line `:132` (`"SHARE_IMPACT_CARD_ENABLED": "true"`). The `deploy-pages.yml:164` citation is correct.
  - `server/scheduledJobsContract.test.ts:81` — "FIRSTVISIT-seeker-email-steps adds dm-notification-digest (one daily digest per recipient; on: wrangler.jsonc:142)" — `:142` is `"SKIPPIE_AGENT_AUTOSEND_ENABLED": "true"`; correct line `:148` (`"FIRSTVISIT_EMAIL_STEPS_ENABLED": "true"`).
- **Already registered or covered — not repeated here (31 Dec 2026).**
  - `FLAGS-stale-line-refs` (D-2500000, row 2500000, `todo`) registers 7 other drifted citations across 6 files: `shared/subscriptionManagement.ts:105`, `server/bandedCheckout.ts:3`, `client/src/lib/planFamilyFlag.ts:8`, `server/billingSettings.ts:50`, `client/src/components/continuity/ReferrerFindNudge.tsx:2,39`, `client/src/pages/goal/settings/AccountSection.tsx:2`.
  - `FLAGS-stale-comments-7` (D-3000000, row 3000000, `todo`) registers 10 stale switch-state comment sites across 7 files.
  - `FLAGS-stale-comments-8` (D-4000000, row 4000000, PR #7264 merged, §5.39) registers 13 stale switch-state comment sites, including `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:233` (`wrangler.jsonc:117` → `:123`).
- **Excluded because open pull requests touch the same file (31 Dec 2026):** `shared/planFamily.ts:17,208` (`wrangler.jsonc:109` → `:115`; open PR #6437 touches the file) and `server/privateReferralRoutes.ts:294` (`wrangler.jsonc:117` → `:123`, `ERASURE_COMPLETION_ENABLED`; open PR #6473 touches the file).
- **The rest resolve.** Every `deploy-pages.yml:<line>` citation in a code comment resolves to the right `VITE_*` line (0 stale); every `.env.example` `wrangler.jsonc:<line>` / `deploy-pages.yml:<line>` citation resolves to the named switch or flag (0 stale); every `shared/*.ts:<line>` switch citation in code comments resolves to the named constant (0 stale).
- **Shared-file overlap declared (D-314).** `server/db.ts` is touched by open PRs #6458 (Chargebee subscription-event hunk) and #6410 (pending-recovery checkout hunk) on other lines; `client/src/index.css` is touched by open PR #4852 (focus-ring rule) on other lines; `shared/reasonsCoach.ts` is owned by `REASONS-coach-release` (row 0318, owner); `server/scheduledJobsContract.test.ts` appears only in `done` rows and no open PR touches it.
- **Why it matters (D-068, D-153, D-12100).** Each citation exists to point at the switch value; the cited lines now hold unrelated comments or other switches, the same defect class `FLAGS-stale-comments` through `-7` and `FLAGS-stale-line-refs` registered.

## What to build (`owns`)

`shared/reasonsCoach.ts`, `server/db.ts`, `client/src/index.css`, `server/scheduledJobsContract.test.ts`, this packet and its row file.

- Correct each of the 4 `wrangler.jsonc:<line>` references to the live line and keep the switch name beside it:
  - `shared/reasonsCoach.ts:8` — `wrangler.jsonc:120` → `:126` (`REASONS_COACH_ENABLED`).
  - `server/db.ts:6794` — `wrangler.jsonc:132` → `:138` (`REFERRER_PREFERENCE_ROUTING_ENABLED`).
  - `client/src/index.css:526` — `wrangler.jsonc:126` → `:132` (`SHARE_IMPACT_CARD_ENABLED`).
  - `server/scheduledJobsContract.test.ts:81` — `wrangler.jsonc:142` → `:148` (`FIRSTVISIT_EMAIL_STEPS_ENABLED`).
- Comment-only: change no runtime code, config, switch value, schema, migration, env key, dependency, price, money, login rule, identity, privacy or legal text, and no ranking order.

**Not in scope:** any switch value, `wrangler.jsonc`, `deploy-pages.yml`, `.env.example`, the two excluded files (`shared/planFamily.ts`, `server/privateReferralRoutes.ts`), the sites already registered by `FLAGS-stale-line-refs` or `FLAGS-stale-comments-7` or `FLAGS-stale-comments-8`, any runtime behaviour, copy a user reads, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Acceptance

- Every one of the 4 `wrangler.jsonc:<line>` references resolves to its switch value; `pnpm check` and required CI on the exact head pass (D-082).
- No runtime change: a diff limited to comments in the 4 files plus this packet and its row file; no switch value, config, schema, migration, env key, dependency, price, money, login, identity, privacy or legal text change.

## Status

- FLAGS-stale-line-refs-2: in progress — DeepSeek V4.1 Flash 1214 · 8026 — 2026-12-31 — branch agent/queue/flags-stale-line-refs-2 — registered by CEO review (D-085, D-515 stand-in, D-481 focus: a switched-off feature with no finishing row), 31 Dec 2026, origin/main `ad8f6fc94f`.
- FLAGS-stale-line-refs-2: done — 7b059bd38a — DeepSeek V4.1 Flash 1214 · 8026 — 2026-12-31 — branch agent/queue/flags-stale-line-refs-2 — all 4 listed `wrangler.jsonc:<line>` references corrected to their live switch lines, comment-only (no executable line changed): `shared/reasonsCoach.ts:8` `:120` → `:126` (`REASONS_COACH_ENABLED`), `server/db.ts:6794` `:132` → `:138` (`REFERRER_PREFERENCE_ROUTING_ENABLED`), `client/src/index.css:526` `:126` → `:132` (`SHARE_IMPACT_CARD_ENABLED`), `server/scheduledJobsContract.test.ts:81` `:142` → `:148` (`FIRSTVISIT_EMAIL_STEPS_ENABLED`). `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and focused vitest (`server/scheduledJobsContract.test.ts` 12/12) pass on the branch merged with main; required CI on the exact head is the proof of record.

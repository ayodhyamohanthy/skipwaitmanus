# FLAGS-stale-line-refs-4: 40 switch citations in comments are off by +4 after PR #7511 added 4 lines at wrangler.jsonc:103-106

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000.md) · `agent/queue/flags-stale-line-refs-4` · no dependencies. Implementation needs a separate assignment.

**Human:** a session or the owner follows `wrangler.jsonc:115` for `BANDED_SALES_ENABLED`, `:123` for `ERASURE_COMPLETION_ENABLED` or any of the 17 other cited switches and lands on an unrelated comment or a different switch — PR #7511 inserted four lines at `wrangler.jsonc:103-106` (`JOBS_CACHE_LOG`) and every citation from `:103` down stayed on its pre-insert number, across 19 code files and `.env.example`.

## Evidence (31 Dec 2026; origin/main `331dd07427a314088dcdb2d7ab0c7271936333de`, recounted after PR #7520; code, config, rows and open pull requests read)

- **No dark switch — the recount.** On main `331dd0742` (279 commits after §5.43's `5a23fc5cac`, 308 after §5.42's `11e95fb58`), over the same switch set as §5.11–§5.43 (`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`), every switched-off feature still has a finishing row or a recorded deliberate-off decision. `wrangler.jsonc` is the only switch file that changed since `5a23fc5cac`; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added and no switch value changed.
- **One new off var, a diagnostic log gate, not a feature.** PR #7511 ("jobs: instrument the facet cache, off unless JOBS_CACHE_LOG is set", `a87626040`, merged 2026-12-31T09:16:36Z) added `"JOBS_CACHE_LOG": "false"` at `wrangler.jsonc:106` (comment `:103-105`), forwarded in `src/worker.ts:46` and read per call at `server/jobExplorerStore.ts:101`: off unless `"1"`/`"true"`, one structured line per `/api/jobs/results` read for the cache probe. It gates log output, not a user-facing capability; off by design like `ENABLE_ADMIN_BOOTSTRAP` (`wrangler.jsonc:96`), so no finishing row is needed. PR #7520 added its missing `.env.example` declaration (merged 09:59:16Z as `75d3968c3`); before it, on `0f0ff991d5`, `server/configContract.test.ts` failed 2 of 57 assertions (undeclared config keys / worker passthrough keys missing from `.env.example`: `JOBS_CACHE_LOG`).
- **The 40 stale `wrangler.jsonc:<line>` citations (all off by +4).** Current switch lines: `BANDED_SALES_ENABLED` `:119`, `ERASURE_COMPLETION_ENABLED` `:127`, `AGENT_PAYMENT_GRANTS_ENABLED` `:128`, `WEB_PUSH_ENABLED` `:129`, `REASONS_COACH_ENABLED` `:130`, `REFERRER_CONTINUITY_ENABLED` `:131`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `:132`, `DEMO_TEST_BILLING_ENABLED` `:133`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:134`, `BYOR_LINK_ENABLED` `:135`, `SHARE_IMPACT_CARD_ENABLED` `:136`, `COMPANY_CLAIM_ENABLED` `:137`, `COMPANY_RESPONSE_SIGNAL_ENABLED` `:141`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:142`, `REVERIFY_ENFORCE` `:149`, `UNMATCHED_DOMAINS_ENABLED` `:151`, `FIRSTVISIT_EMAIL_STEPS_ENABLED` `:152`, `NO_SHOW_BAN_ENABLED` `:160`.
- **Code comments — 24 lines in 19 files:**
  - `client/src/lib/planFamilyFlag.ts:8` — `:115`→`:119` (`BANDED_SALES_ENABLED`).
  - `server/bandedCheckout.ts:3` — `:115`→`:119` (`BANDED_SALES_ENABLED`).
  - `shared/subscriptionManagement.ts:105` — `:115`→`:119` (`BANDED_SALES_ENABLED`).
  - `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:6`, `:235`, `:335` — `:123`→`:127` (`ERASURE_COMPLETION_ENABLED`).
  - `shared/privacyErasure.ts:10` — `:123`→`:127` (`ERASURE_COMPLETION_ENABLED`).
  - `server/seekerAgentRoutes.ts:12064` — `:124`→`:128` (`AGENT_PAYMENT_GRANTS_ENABLED`).
  - `shared/reasonsCoach.ts:8` — `:126`→`:130` (`REASONS_COACH_ENABLED`).
  - `client/src/components/continuity/ReferrerFindNudge.tsx:2`, `:39` — `:127`→`:131` (`REFERRER_CONTINUITY_ENABLED`).
  - `client/src/components/goal/goalBoundary.test.ts:192` — `:127-128`→`:131-132`; `:206` — `:127`→`:131` (`REFERRER_CONTINUITY_ENABLED`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED`).
  - `client/src/pages/goal/settings/AccountSection.tsx:2` — `:127`→`:131` (`REFERRER_CONTINUITY_ENABLED`).
  - `client/src/test/goalPagesBoundary.test.ts:160` — `:127-128`→`:131-132`; `:166` — `:127`→`:131` (`REFERRER_CONTINUITY_ENABLED`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED`).
  - `server/billingSettings.ts:50` — `:130`→`:134` (`FREE_CREDITS_REQUIRE_CARD_VALIDATION`).
  - `shared/askInvites.ts:9` — `:131`→`:135` (`BYOR_LINK_ENABLED`).
  - `client/src/index.css:551` — `:132`→`:136` (`SHARE_IMPACT_CARD_ENABLED`).
  - `client/src/pages/explore.test.tsx:951` — `:133`→`:137` (`COMPANY_CLAIM_ENABLED`).
  - `server/db.preferenceRouting.test.ts:2` — `:138`→`:142` (`REFERRER_PREFERENCE_ROUTING_ENABLED`).
  - `server/db.ts:6841` — `:138`→`:142` (`REFERRER_PREFERENCE_ROUTING_ENABLED`).
  - `server/referrerAskView.ts:194` — `:148`→`:152` (`FIRSTVISIT_EMAIL_STEPS_ENABLED`).
  - `server/scheduledJobsContract.test.ts:81` — `:148`→`:152` (`FIRSTVISIT_EMAIL_STEPS_ENABLED`).
- **`.env.example` — 16 lines (on main `75d3968c3`, after PR #7520 added 5 lines at 84–89):** `:11`, `:496`, `:499` `BANDED_SALES_ENABLED` `:115`→`:119`; `:17` `DEMO_TEST_BILLING_ENABLED` `:129`→`:133`; `:67` `FIRSTVISIT_EMAIL_STEPS_ENABLED` `:148`→`:152`; `:132`, `:543` `NO_SHOW_BAN_ENABLED` `:156`→`:160`; `:340` `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:130`→`:134`; `:351` `REVERIFY_ENFORCE` `:145`→`:149`; `:360` `COMPANY_RESPONSE_SIGNAL_ENABLED` `:137`→`:141`; `:398` `WEB_PUSH_ENABLED` `:125`→`:129`; `:426` `COMPANY_CLAIM_ENABLED` `:133`→`:137`; `:434` `BYOR_LINK_ENABLED` `:131`→`:135`; `:439` `UNMATCHED_DOMAINS_ENABLED` `:147`→`:151`; `:443` `SHARE_IMPACT_CARD_ENABLED` `:132`→`:136`; `:520` `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`→`:142`.
- **The 3 sites `FLAGS-stale-line-refs-3` targets also shifted:** `shared/planFamily.ts:17`, `:208` cite `:109` (now `:119`) and `server/privateReferralRoutes.ts:294` cites `:117` (now `:127`); its open PR #7462 writes the pre-shift `:115`/`:123`. Those files stay out of this row's `owns`; PR #7462 must land with `:119`/`:127`, or follow-up corrects its 3 lines after it merges.
- **The rest resolve:** every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`), the `shared/planFamily.ts` "this file:115" self-references, and no `.env.example:<line>` citation in code comments.
- **Not covered / overlap (D-314):** `FLAGS-stale-line-refs` (2500000), `-2` (6000000) are done; `FLAGS-stale-line-refs-3` (7413999999, todo) covers only its 3 sites; the `FLAGS-stale-comments` rows (1–8) cover state wording only; no row, packet, decision or open PR names these 40 sites. Open PRs touching these files on other lines: #4852 (`client/src/index.css` line 40), #5196, #7505 (`client/src/pages/explore.test.tsx` lines 161–190, 368–377), #6410, #6458 (`server/db.ts` lines 7426–7464, 7517–7530); PR #7520 merged `75d3968c3` added 5 lines to `.env.example` at 84–89 (the `.env.example` lines above are after it). Comment-only fix; rebase over whichever lands first.

## What to build (`owns`)

`.env.example`, `client/src/components/continuity/ReferrerFindNudge.tsx`, `client/src/components/goal/goalBoundary.test.ts`, `client/src/index.css`, `client/src/lib/planFamilyFlag.ts`, `client/src/pages/explore.test.tsx`, `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx`, `client/src/pages/goal/settings/AccountSection.tsx`, `client/src/test/goalPagesBoundary.test.ts`, `server/bandedCheckout.ts`, `server/billingSettings.ts`, `server/db.preferenceRouting.test.ts`, `server/db.ts`, `server/referrerAskView.ts`, `server/scheduledJobsContract.test.ts`, `server/seekerAgentRoutes.ts`, `shared/askInvites.ts`, `shared/privacyErasure.ts`, `shared/reasonsCoach.ts`, `shared/subscriptionManagement.ts`, `docs/plans/FINAL-open-all.md`, this packet and its row file.

- Change each of the 40 `wrangler.jsonc:<line>` numbers above to its current line (pre-insert +4), keeping the switch name beside it. `docs/plans/FINAL-open-all.md` already carries §5.44 from registration; verify it unchanged.
- Comment-only: change no runtime code, config, switch value, schema, migration, env key, dependency, price, money, login rule, identity, privacy or legal text, and no ranking order.
- Retained check (spot, or a focused pin inside `owns`): `wrangler.jsonc:<line>` cited in these comments holds the switch named beside it on `331dd0742`; keep every existing test green.

**Not in scope:** any switch value, `wrangler.jsonc`, `deploy-pages.yml`, `src/worker.ts`, `server/configContract.test.ts` (fixed by merged PR #7520), the 3 `FLAGS-stale-line-refs-3` sites (`shared/planFamily.ts`, `server/privateReferralRoutes.ts`), any runtime behaviour, copy a user reads, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

No new runtime test is required; the check is a grep that each cited line holds the named switch, which fails on main `331dd0742` (the 40 citations point at pre-insert lines) and passes after. `pnpm check` and the existing flag/contract suites stay green once PR #7520 lands.

## 10/10 precheck (D-437)

- **Any session or the owner following a switch citation:** lands on the switch value (`wrangler.jsonc:119` for `BANDED_SALES_ENABLED`, `:127` for `ERASURE_COMPLETION_ENABLED`, ...), not on an unrelated comment.
- **Truth (D-153, D-068):** §5.44 states the range, the 277 commits, the off-switch set, the new diagnostic `JOBS_CACHE_LOG` var and the 40 stale citations accurately; no switch value changes and no feature is claimed on or off wrongly.
- **No new cost or risk:** comment-only in 20 files plus one markdown section; no runtime behaviour, no schema, no switch, no dependency.
- **Overlap safe:** edits sit on lines no open PR touches; implementer rebases over whichever PR lands first.

## Acceptance

- Red-first check fails on main `331dd0742` and passes after: all 24 code-comment lines and 16 `.env.example` lines cite the current `wrangler.jsonc` switch line; `pnpm check` and the existing flag/contract suites stay green; required CI on the exact head passes (D-082).
- `docs/plans/FINAL-open-all.md` carries the §5.44 recount after §5.43 with the same answer and no main line dropped (D-868).
- No runtime change: a diff limited to the 40 comment numbers in 20 files, this packet and its row file; no switch value, config, schema, migration, env key, dependency, price, money, login, identity, privacy or legal text change.

## Sources

- Code and config on origin/main `331dd0742`: `wrangler.jsonc:96,103-106,119,124,127-142,149,151,152,160`; `.env.example:11,17,67,132,340,351,360,398,426,434,439,443,496,499,520,543`; the 19 code files above; `src/worker.ts:46`; `server/jobExplorerStore.ts:101`; `.github/workflows/deploy-pages.yml:162,164,166,180,183,184,191,192`.
- Docs: `docs/plans/FINAL-open-all.md` §5.42, §5.43 (and §5.11–§5.41 recount list); `docs/plans/FLAGS-stale-line-refs.md`, `-2.md`, `-3.md`; `docs/plans/rows/7413999999-FLAGS-stale-line-refs-3.json` (todo); `docs/decisions/D-100000000000.md`.
- Open PRs checked 31 Dec 2026: #4852, #5196, #7505, #6410, #6458, #7520 (other lines), #7462 (`FLAGS-stale-line-refs-3`).
- Decisions and rows: D-100000000000, D-481, D-7413999999, D-2500000, D-6000000, D-3000000, D-4000000, D-15000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- FLAGS-stale-line-refs-4: in progress — DeepSeek · 8ffa — 2026-12-31 — branch agent/queue/flags-stale-line-refs-4 — registered by CEO review (D-085, D-515 stand-in — the D-481 final-version list: a switched-off feature with no finishing row), 31 Dec 2026, origin/main `331dd0742` — corrected all 40 citations (+4 each: 24 code-comment lines in 19 files and 16 `.env.example` lines; `wrangler.jsonc` lines 119/127/128/130/131/132/133/134/135/136/137/141/142/149/151/152/160 verified to hold the named switch); comment-only, `FINAL-open-all.md` §5.44 unchanged; `node scripts/queueJsonCanonical.mjs --check`, `pnpm check`, 7 focused suites (291 tests), design-token-audit, lint-deploy-migrations and check-deploy-triggers green; PR open; landing held by main red (D-324) and live release red light 4 (D-212).
- FLAGS-stale-line-refs-4: done — PR #7542 merged into main as `18c54ff1c4`; row marked done by RESYNC after the landed report (D-942, D-100000000000).

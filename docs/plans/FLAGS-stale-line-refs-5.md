# FLAGS-stale-line-refs-5: 43 switch citations in code comments and .env.example are off by +7 after PR #8334 added 7 lines at wrangler.jsonc:108-115

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4023.md) · row `docs/plans/rows/202701022300-FLAGS-stale-line-refs-5.json` · branch `agent/queue/flags-stale-line-refs-5` · no dependencies. Implementation needs a separate assignment.

**Human:** a session or the owner follows `wrangler.jsonc:119` for `BANDED_SALES_ENABLED`, `:127` for `ERASURE_COMPLETION_ENABLED` or any of the 17 other cited switches and lands on an unrelated comment or a different switch — PR #8334 replaced `wrangler.jsonc:108` with eight lines (`AI_MODEL` block and `AI_PROVIDER_BASE_URL`) and every citation from `:109` down stayed on its pre-insert number, across 21 code files and `.env.example`.

## Evidence (2 Jan 2027; origin/main `58ea95ce3abfaee3bd24e17b1c6cb13ffab1003c`; switch files, stale sites, rows, decisions and open pull requests read)

- **No dark switch — the recount.** On main `58ea95ce3` (52 commits after §5.63's `5ce7b94c9d`, 7 after §5.63's merge `b45de0637d`, 72 after §5.62's `a2f8273cfa`, 116 after §5.61's `5819df7c2e`, 129 after §5.60's `2ebf2d7d91`, 184 after §5.59's `708a65ac72`), over the same switch set as §5.11–§5.63 (`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`), every switched-off feature still has a finishing row or a recorded deliberate-off decision.
- **No switch added and no switch value changed; wrangler.jsonc grew 7 lines.** `wrangler.jsonc` is the only switch file changed over `5ce7b94c9d..58ea95ce3` (`+8/-1` lines): PR #8334 (`af6f7055de`) and PR #8343 (`383369e7ab`) replaced `"AI_MODEL": "gpt-5.4-mini"` at `wrangler.jsonc:108` with six comment lines plus `"AI_MODEL": "openai/gpt-oss-20b"` and `"AI_PROVIDER_BASE_URL": "https://api.groq.com/openai/v1"` at `:108-115` — two plain vars, no switch value, no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag. The added non-test lines mentioning `false` are function parameters (`isPhoneViewport(width, height, coarsePointer = false)`, `oneTapPromptAllowed(..., coarsePointer = false)`, `snapshotInputOf(..., staleEvidence = false)`), `let lifecycleWatchInstalled = false`, and an existing `COMPANY_JOBS_ENABLED ?` conditional — not switches.
- **The 43 stale `wrangler.jsonc:<line>` citations (all off by +7).** Old line 108 is now `wrangler.jsonc:114`; every old line from 109 down is now +7. Current switch lines: `BANDED_SALES_ENABLED` `:126`, `ERASURE_COMPLETION_ENABLED` `:134`, `AGENT_PAYMENT_GRANTS_ENABLED` `:135`, `WEB_PUSH_ENABLED` `:136`, `REASONS_COACH_ENABLED` `:137`, `REFERRER_CONTINUITY_ENABLED` `:138`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `:139`, `DEMO_TEST_BILLING_ENABLED` `:140`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:141`, `BYOR_LINK_ENABLED` `:142`, `SHARE_IMPACT_CARD_ENABLED` `:143`, `COMPANY_CLAIM_ENABLED` `:144`, `COMPANY_RESPONSE_SIGNAL_ENABLED` `:148`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:149`, `REVERIFY_ENFORCE` `:156`, `UNMATCHED_DOMAINS_ENABLED` `:158`, `FIRSTVISIT_EMAIL_STEPS_ENABLED` `:159`, `NO_SHOW_BAN_ENABLED` `:167`.
- **Code comments — 27 lines in 21 files:**
  - `client/src/components/continuity/ReferrerFindNudge.tsx:2`, `:49` — `:131`→`:138` (`REFERRER_CONTINUITY_ENABLED`).
  - `client/src/components/goal/goalBoundary.test.ts:192` — `:131-132`→`:138-139`; `:206` — `:131`→`:138` (`REFERRER_CONTINUITY_ENABLED`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED`).
  - `client/src/index.css:630` — `:136`→`:143` (`SHARE_IMPACT_CARD_ENABLED`).
  - `client/src/lib/planFamilyFlag.ts:8` — `:119`→`:126` (`BANDED_SALES_ENABLED`).
  - `client/src/pages/explore.test.tsx:951` — `:137`→`:144` (`COMPANY_CLAIM_ENABLED`).
  - `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:6`, `:235`, `:335` — `:127`→`:134` (`ERASURE_COMPLETION_ENABLED`).
  - `client/src/pages/goal/settings/AccountSection.tsx:2` — `:131`→`:138` (`REFERRER_CONTINUITY_ENABLED`).
  - `client/src/test/goalPagesBoundary.test.ts:159` — `:131-132`→`:138-139`; `:165` — `:131`→`:138` (`REFERRER_CONTINUITY_ENABLED`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED`).
  - `server/bandedCheckout.ts:3` — `:119`→`:126` (`BANDED_SALES_ENABLED`).
  - `server/billingSettings.ts:50` — `:134`→`:141` (`FREE_CREDITS_REQUIRE_CARD_VALIDATION`).
  - `server/db.preferenceRouting.test.ts:2` — `:142`→`:149` (`REFERRER_PREFERENCE_ROUTING_ENABLED`).
  - `server/db.ts:7125` — `:142`→`:149` (`REFERRER_PREFERENCE_ROUTING_ENABLED`).
  - `server/privateReferralRoutes.ts:294` — `:127`→`:134` (`ERASURE_COMPLETION_ENABLED`).
  - `server/referrerAskView.ts:194` — `:152`→`:159` (`FIRSTVISIT_EMAIL_STEPS_ENABLED`).
  - `server/scheduledJobsContract.test.ts:81` — `:152`→`:159` (`FIRSTVISIT_EMAIL_STEPS_ENABLED`).
  - `server/seekerAgentRoutes.ts:13369` — `:128`→`:135` (`AGENT_PAYMENT_GRANTS_ENABLED`).
  - `shared/askInvites.ts:9` — `:135`→`:142` (`BYOR_LINK_ENABLED`).
  - `shared/planFamily.ts:17`, `:208` — `:119`→`:126` (`BANDED_SALES_ENABLED`); the `this file:115` self-reference still resolves to `BANDED_SALES_ON = true`.
  - `shared/privacyErasure.ts:10` — `:127`→`:134` (`ERASURE_COMPLETION_ENABLED`).
  - `shared/reasonsCoach.ts:8` — `:130`→`:137` (`REASONS_COACH_ENABLED`).
  - `shared/subscriptionManagement.ts:105` — `:119`→`:126` (`BANDED_SALES_ENABLED`).
- **`.env.example` — 16 lines:** `:11`, `:508`, `:511` — `:119`→`:126` (`BANDED_SALES_ENABLED`); `:17` — `:133`→`:140` (`DEMO_TEST_BILLING_ENABLED`); `:67` — `:152`→`:159` (`FIRSTVISIT_EMAIL_STEPS_ENABLED`); `:132`, `:568` — `:160`→`:167` (`NO_SHOW_BAN_ENABLED`); `:352` — `:134`→`:141` (`FREE_CREDITS_REQUIRE_CARD_VALIDATION`); `:363` — `:149`→`:156` (`REVERIFY_ENFORCE`); `:372` — `:141`→`:148` (`COMPANY_RESPONSE_SIGNAL_ENABLED`); `:410` — `:129`→`:136` (`WEB_PUSH_ENABLED`); `:438` — `:137`→`:144` (`COMPANY_CLAIM_ENABLED`); `:446` — `:135`→`:142` (`BYOR_LINK_ENABLED`); `:451` — `:151`→`:158` (`UNMATCHED_DOMAINS_ENABLED`); `:455` — `:136`→`:143` (`SHARE_IMPACT_CARD_ENABLED`); `:532` — `:142`→`:149` (`REFERRER_PREFERENCE_ROUTING_ENABLED`).
- **The rest resolve; §0 inventory is re-pointed by this PR.** Every `deploy-pages.yml:<line>` citation resolves (`deploy-pages.yml` is unchanged since §5.63; 548 occurrences across 157 tracked files), and the `wrangler.jsonc:<line>` scan on `58ea95ce3` returns 1,434 occurrences across 437 tracked files. `docs/plans/FINAL-open-all.md` §0 was re-pointed in this registration PR: line 59 `AI_MODEL=gpt-5.4-mini` → `AI_MODEL=openai/gpt-oss-20b`; line 60 `wrangler.jsonc:144-146` → `:151-153`; line 67 `:127` → `:134`; line 69 `:134` → `:141` and `server/db.ts:6928` → `:7025` (`freeCreditsLockedFor(wallet)`). The rest of §0 resolves (`wrangler.jsonc:96`, `:106`, `server/creditCycles.ts:35`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4`).
- **Off in production and deliberately off — the same sets as §5.63, lines +7 from `:126` down.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`:131`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:137`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:134-139`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 52 commits add no production comment calling an on switch off or dark.
- **Not covered / overlap (D-314).** `FLAGS-stale-line-refs` (2500000), `-2` (6000000), `-3` (7413999999) and `-4` (100000000000) are done; the `FLAGS-stale-comments` rows (1–8) cover state wording only; no row, packet, decision or open PR names these 43 sites. Open PRs touching these files on other lines, none on the cited lines: #7780, #8281 (`docs/plans/FINAL-open-all.md`), #7895, #8221, #8357 (`server/db.ts` lines 192–214, 5290, 5387), #7941 (`server/privateReferralRoutes.ts:1564`), #8274, #8356 (`server/seekerAgentRoutes.ts` lines 23–29, 1188–1206, 5438–5448, 9093–9161). Comment-only fix; rebase over whichever lands first.

## What to build (`owns`)

`.env.example`, `client/src/components/continuity/ReferrerFindNudge.tsx`, `client/src/components/goal/goalBoundary.test.ts`, `client/src/index.css`, `client/src/lib/planFamilyFlag.ts`, `client/src/pages/explore.test.tsx`, `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx`, `client/src/pages/goal/settings/AccountSection.tsx`, `client/src/test/goalPagesBoundary.test.ts`, `server/bandedCheckout.ts`, `server/billingSettings.ts`, `server/db.preferenceRouting.test.ts`, `server/db.ts`, `server/privateReferralRoutes.ts`, `server/referrerAskView.ts`, `server/scheduledJobsContract.test.ts`, `server/seekerAgentRoutes.ts`, `shared/askInvites.ts`, `shared/planFamily.ts`, `shared/privacyErasure.ts`, `shared/reasonsCoach.ts`, `shared/subscriptionManagement.ts`, `docs/plans/FINAL-open-all.md`, this packet and its row file.

- Change each of the 43 `wrangler.jsonc:<line>` numbers above to its current line (pre-insert +7, or `:108`→`:114` for `AI_MODEL` if cited), keeping the switch name beside it. `docs/plans/FINAL-open-all.md` already carries §5.64 and the §0 re-points from registration; verify them unchanged.
- Comment-only: change no runtime code, config, switch value, schema, migration, env key, dependency, price, money, login rule, identity, privacy or legal text, and no ranking order.
- Retained check (spot, or a focused pin inside `owns`): `wrangler.jsonc:<line>` cited in these comments holds the switch named beside it on `58ea95ce3`; keep every existing test green.

**Not in scope:** any switch value, `wrangler.jsonc`, `deploy-pages.yml`, `src/worker.ts`, `server/configContract.test.ts`, dated citations inside `docs/decisions/` and other dated `docs/plans/` packets, any runtime behaviour, copy a user reads, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

No new runtime test is required; the check is a grep that each cited line holds the named switch, which fails on main `58ea95ce3` (the 43 citations point at pre-insert lines) and passes after. `pnpm check` and the existing flag/contract suites stay green.

## 10/10 precheck (D-437)

- **Any session or the owner following a switch citation:** lands on the switch value (`wrangler.jsonc:126` for `BANDED_SALES_ENABLED`, `:134` for `ERASURE_COMPLETION_ENABLED`, ...), not on an unrelated comment.
- **Truth (D-153, D-068):** §5.64 states the range, the 52 commits, the off-switch set, the AI_MODEL/AI_PROVIDER_BASE_URL insert and the 43 stale citations accurately; no switch value changes and no feature is claimed on or off wrongly.
- **No new cost or risk:** comment-only in 22 files plus one markdown section; no runtime behaviour, no schema, no switch, no dependency.
- **Overlap safe:** edits sit on lines no open PR touches; implementer rebases over whichever PR lands first.

## Acceptance

- Red-first check fails on main `58ea95ce3` and passes after: all 27 code-comment lines and 16 `.env.example` lines cite the current `wrangler.jsonc` switch line; `pnpm check` and the existing flag/contract suites stay green; required CI on the exact head passes (D-082).
- `docs/plans/FINAL-open-all.md` carries the §5.64 recount after §5.63 with the same answer and no main line dropped (D-868).
- No runtime change: a diff limited to the 43 comment numbers in 22 files, this packet and its row file; no switch value, config, schema, migration, env key, dependency, price, money, login, identity, privacy or legal text change.

## Sources

- Code and config on origin/main `58ea95ce3`: `wrangler.jsonc:96,106,108-115,126,131,134-139,141-144,148,149,156,158,159,167`; `.env.example:11,17,67,132,352,363,372,410,438,446,451,455,508,511,532,568`; the 21 code files above; `shared/planFamily.ts:115`; `server/db.ts:7025`; `.github/workflows/deploy-pages.yml:180,191` (and the citations listed in §5.63).
- Docs: `docs/plans/FINAL-open-all.md` §5.63 (and §5.11–§5.62 recount list), §0 Inventory lines 59–69; `docs/plans/FLAGS-stale-line-refs.md`, `-2.md`, `-3.md`, `-4.md`; `docs/plans/rows/100000000000-FLAGS-stale-line-refs-4.json` (done); `docs/decisions/D-100000000000.md`.
- Open PRs checked 2 Jan 2027: #7780, #8281, #7895, #8221, #8357, #7941, #8274, #8356 (other lines).
- Decisions and rows: D-4023, D-481, D-100000000000, D-7413999999, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- FLAGS-stale-line-refs-5: todo — registered by CEO review (D-085, D-515 stand-in — the D-481 final-version list: a switched-off feature with no finishing row), 2 Jan 2027, origin/main `58ea95ce3`; packet, decision and row only, no runtime change; §5.64 and the §0 inventory re-points recorded in `docs/plans/FINAL-open-all.md`.

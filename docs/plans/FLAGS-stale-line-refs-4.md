# FLAGS-stale-line-refs-4: the JOBS_CACHE_LOG insertion shifted every later wrangler.jsonc line by 4, so all 26 code-comment wrangler.jsonc:<line> citations now point at the wrong line

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-101000000000.md) · `agent/queue/flags-stale-line-refs-4` · `dependsOn: FLAGS-stale-line-refs-3`. Implementation needs a separate assignment.

**Human:** a session or the owner follows any `wrangler.jsonc:<line>` citation in a code comment to read a switch value and lands on a different line — a comment, or a different switch — because the 4-line `JOBS_CACHE_LOG` block added at `wrangler.jsonc:103-106` on 31 Dec 2026 (`a876260407`) pushed every later line down by 4.

## Evidence (31 Dec 2026; origin/main `0f0ff991d5`; code and config read)

- **The shift.** PR #7511 (`a876260407`) inserted `wrangler.jsonc:103-106` (three comment lines and `"JOBS_CACHE_LOG": "false"`). Every `wrangler.jsonc` line at or after the old `:107` moved down by 4; line numbers above the insertion are unchanged.
- **All 26 code-comment `wrangler.jsonc:<line>` citations now resolve to the wrong line.** A scan of every `.ts`/`.tsx` file on `0f0ff991d5` finds 26 references in 20 files; none points at the switch it names. The sites and the correct lines on `0f0ff991d5`:
  - `BANDED_SALES_ENABLED` → `wrangler.jsonc:119` (now `"true"`): `shared/planFamily.ts:17` (cites `:109`), `shared/planFamily.ts:208` (cites `:109`), `client/src/lib/planFamilyFlag.ts:8` (cites `:115`), `server/bandedCheckout.ts:3` (cites `:115`), `shared/subscriptionManagement.ts:105` (cites `:115`).
  - `ERASURE_COMPLETION_ENABLED` → `wrangler.jsonc:127` (now `"true"`): `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:6,235,335` (cite `:123`), `shared/privacyErasure.ts:10` (cites `:123`), `server/privateReferralRoutes.ts:294` (cites `:117`).
  - `REFERRER_CONTINUITY_ENABLED` → `wrangler.jsonc:131` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` → `wrangler.jsonc:132` (both `"true"`): `client/src/components/continuity/ReferrerFindNudge.tsx:2,39` (cite `:127`), `client/src/components/goal/goalBoundary.test.ts:192` (cites `:127-128`), `client/src/components/goal/goalBoundary.test.ts:206` (cites `:127`), `client/src/pages/goal/settings/AccountSection.tsx:2` (cites `:127`), `client/src/test/goalPagesBoundary.test.ts:160` (cites `:127-128`), `client/src/test/goalPagesBoundary.test.ts:166` (cites `:127`).
  - `AGENT_PAYMENT_GRANTS_ENABLED` → `wrangler.jsonc:128` (now `"true"`): `server/seekerAgentRoutes.ts:12064` (cites `:124`).
  - `REASONS_COACH_ENABLED` → `wrangler.jsonc:130` (now `"true"`): `shared/reasonsCoach.ts:8` (cites `:126`).
  - `FREE_CREDITS_REQUIRE_CARD_VALIDATION` → `wrangler.jsonc:134` (now `"true"`): `server/billingSettings.ts:50` (cites `:130`).
  - `BYOR_LINK_ENABLED` → `wrangler.jsonc:135` (now `"true"`): `shared/askInvites.ts:9` (cites `:131`).
  - `COMPANY_CLAIM_ENABLED` → `wrangler.jsonc:137` (now `"true"`): `client/src/pages/explore.test.tsx:951` (cites `:133`).
  - `REFERRER_PREFERENCE_ROUTING_ENABLED` → `wrangler.jsonc:142` (now `"true"`): `server/db.preferenceRouting.test.ts:2` (cites `:138`), `server/db.ts:6841` (cites `:138`).
  - `FIRSTVISIT_EMAIL_STEPS_ENABLED` → `wrangler.jsonc:152` (now `"true"`): `server/referrerAskView.ts:194` (cites `:148`), `server/scheduledJobsContract.test.ts:81` (cites `:148`).
- **What is not stale.** Every `deploy-pages.yml:<line>` citation (9 sites: `client/src/components/continuity/ReferrerFindNudge.tsx:2,39` → `:192`; `client/src/pages/explore.test.tsx:951` → `:166`; `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:7,235` → `:183`; `server/seekerAgentRoutes.ts:12065` → `:184`; `shared/askInvites.ts:10` → `:162`; `shared/reasonsCoach.ts:9` → `:191`; `vite.config.ts:245` → `:160`) resolves: `deploy-pages.yml` did not grow. The `shared/planFamily.ts` `this file:115` self-reference still resolves to `BANDED_SALES_ON = true` in that file.
- **Open PR #7462 (`FLAGS-stale-line-refs-3`, D-7413999999, row 7413999999, in progress)** corrects three of these sites to lines that were right before the shift and are now wrong too: `shared/planFamily.ts:17,208` to `wrangler.jsonc:115` (now a `BILLING_ENV` comment; right is `:119`) and `server/privateReferralRoutes.ts:294` to `wrangler.jsonc:123` (now the Group Plan comment; right is `:127`). This row re-points all 26 sites including those three. Predecessors `FLAGS-stale-line-refs` (row 2500000) and `-2` (row 6000000) are `done`.
- **Not covered** (31 Dec 2026, origin/main `0f0ff991d5`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files and titles checked): no row, packet, decision or open PR other than PR #7462 names any of these citations; PR #7462 touches only `shared/planFamily.ts` and `server/privateReferralRoutes.ts`.

## What to build (`owns`)

The 20 citing files — `client/src/components/continuity/ReferrerFindNudge.tsx`, `client/src/components/goal/goalBoundary.test.ts`, `client/src/lib/planFamilyFlag.ts`, `client/src/pages/explore.test.tsx`, `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx`, `client/src/pages/goal/settings/AccountSection.tsx`, `client/src/test/goalPagesBoundary.test.ts`, `server/bandedCheckout.ts`, `server/billingSettings.ts`, `server/db.preferenceRouting.test.ts`, `server/db.ts`, `server/privateReferralRoutes.ts`, `server/referrerAskView.ts`, `server/scheduledJobsContract.test.ts`, `server/seekerAgentRoutes.ts`, `shared/askInvites.ts`, `shared/planFamily.ts`, `shared/privacyErasure.ts`, `shared/reasonsCoach.ts`, `shared/subscriptionManagement.ts` — this packet and its row file.

Comment-only: re-point each of the 26 `wrangler.jsonc:<line>` citations to the line on main after `a876260407` as listed above (`:119`, `127`, `128`, `130`, `131`, `132`, `134`, `135`, `137`, `142`, `152`), keeping the switch name beside each. Change no runtime code, switch value, config, `.env.example`, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Acceptance

- All 26 citations resolve to the named switch or comment on the exact head; a scan of every code file finds no other `wrangler.jsonc:<line>` citation pointing at the wrong line.
- Comment-only change: `pnpm check` and the touched files' tests pass; required CI on the exact head is green (D-082).
- No runtime, config, switch, schema, migration, env key, dependency, price, money, login, identity, privacy, legal text or ranking-order change.

## Sources

- Code and config on origin/main `0f0ff991d5`: `wrangler.jsonc:96-160` (`JOBS_CACHE_LOG` `:103-106`; the switches at `:119,124,127-142,152`); the 20 citing files above.
- PRs: #7511 (merged `a876260407`), #7462 (open, the 3 `FLAGS-stale-line-refs-3` sites).
- Decisions and rows: D-101000000000, D-481, D-2500000, D-6000000, D-15000000, D-50000000000, D-7413999999, D-153, D-437, D-434, D-200, D-085, D-515; rows 2500000, 6000000, 7413999999.

## Status

- FLAGS-stale-line-refs-4: todo — registered by CEO review (D-085, D-515 stand-in — the D-481 final-version list: a switched-off feature with no finishing row), 31 Dec 2026, origin/main `0f0ff991d5`.

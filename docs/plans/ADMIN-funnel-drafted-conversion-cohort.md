# ADMIN-funnel-drafted-conversion-cohort: the activation funnel's "Drafted a request" conversion divides non-nested cohorts and can exceed 100%

| Field | Value |
|---|---|
| Task / tier | `ADMIN-funnel-drafted-conversion-cohort` / Tier 2 |
| Lane / branch | `admin-funnel-drafted-conversion-cohort` / `agent/queue/admin-funnel-drafted-conversion-cohort` |
| Depends on | none |
| Tracked issue | none open (D-1530; measured on main `97c2fc153`, 28 Dec 2026) |
| Checked | main `97c2fc153`, D-054, D-1325, D-1423, D-1483, D-1495, D-153 |

**Human:** The admin flow-health "Activation funnel" table says **Last 30 days**, and the D-1423 footnote says "The “Drafted a request” percentage is a share of the “Signed in” count." That percentage can exceed 100%: the numerator counts any real seeker account that saved an ask draft in the window, while the denominator counts people who had a sign-in auth event in the window. A seeker whose 365-day sliding session started before the window can save a draft inside it and be counted on top of a "Signed in" count that does not include them. The operator reads a conversion that is not a conversion.

## Why

- `buildActivationFunnel` (`shared/activationFunnel.ts:350-358`) builds `drafters` as the set of distinct real-seeker accounts (`isDemandEligibleSeeker`, in-window, not sandbox) from the `ask_draft.saved` rows, with no check against the window's sign-in cohort.
- `people` (`:257-288`) collects one key per successful in-window seeker-plane sign-in auth event — `user:<id>` plus `email:`/`masked:`/`anon:` keys for events without an account — and `sign_in` is `people.size` (`:362`). The conversion loop (`:375-378`) computes `Math.round((count / previous) * 100)` for every step except `sign_in`/`request_sent`, and sets `previous = count` after `sign_in`, so `ask_drafted.conversionPct = Math.round(100 * drafters / people.size)`.
- `senders` (`:289-292`) already applies the cohort rule for `requestConversion`: a request counts only when the account has a first observed in-window sign-in at or before the request (`timeOf(createdAt) >= first`). The drafted step has no such rule.
- Sessions slide for 365 days without a new sign-in event: `server/_core/sdk.ts:8-11` (`ACCESS_TTL_MS = 365 * 24 * 60 * 60_000`, `RENEW_AFTER_MS = 24 * 60 * 60_000`) and `server/_core/sessionRenewal.ts:7-12` renew an active session daily; `PUT /api/ask-drafts` (`server/askDraftRoutes.ts:35-45`) requires only a signed-in identity and records `ask_draft.saved` with `actorUserId`. An active seeker whose last auth event is older than the 30-day window is a drafter but not in `people`.
- `activationFunnelStepSchema.conversionPct` has no upper bound (`shared/activationFunnel.ts:79`; only `requestConversion.conversionPct` is `max(100)` at `:105`), so a value above 100 parses and the panel renders it (`GoalAdminFlowHealth.tsx:50-54,135`).
- The panel subtitle says "drafted counts signed-in accounts that saved an ask draft in the window" (`GoalAdminFlowHealth.tsx:120`) and the footnote says the percentage is a share of the "Signed in" count (`:138`).

**Measured, 28 Dec 2026, main `97c2fc153`, temporary vitest on the real `buildActivationFunnel` (deleted after the run), `nowMs = 2026-12-28T12:00:00.000Z`, `windowDays = 30`:**

- One successful seeker `auth.password_sign_in` for account 1 two days ago, plus `ask_draft.saved` rows for accounts 1 and 2 one day ago → `sign_in {"count":1}`, `ask_drafted {"count":2,"conversionPct":200}`.
- A sign-in for account 1 two days ago plus a draft by account 1 five days ago (before its first in-window sign-in) → `ask_drafted {"count":1,"conversionPct":100}` (the pre-sign-in draft is counted).
- A draft one day after the account's in-window sign-in → `ask_drafted {"count":1,"conversionPct":100}` (today's intended case).

**Not covered** (checked 28 Dec 2026, main `97c2fc153`; `docs/plans/rows/` through 1688 and every open pull request's files): no row, packet, decision or open pull request names the drafted step's cohort or a >100% conversion. `ADMIN-funnel-ask-drafted` (D-1325) built the drafted read; `ADMIN-funnel-drafted-share-copy` (D-1423) changed only the footnote text; `ADMIN-activation-funnel-window-caps` (D-1483, merged) pages the auth and draft reads; `ANALYTICS-funnel-visit-window` (D-1495) fixes the visit day boundary; `ADMIN-funnel-seen-referrer` (D-1405) fixes the Seen step; `ADMIN-funnel-drawer-counters` (D-1365, PR #6161) adds the drawer counts and leaves "the seven `steps`, their order and `conversionPct` unchanged" (PR body).

## What to build (`owns`)

`shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, this packet and its row file.

- **`shared/activationFunnel.ts`** — in `buildActivationFunnel` (`:350-358`), apply the same cohort rule `senders` uses (`:289-292`) to `drafters`: count a draft-save row only when `firstSignInByAccount.get(id)` exists and `timeOf(row.createdAt) >= first`. Keep `isDemandEligibleSeeker`, the `inWindow` check, `id === input.sandboxSeekerId` exclusion, one count per account and absent/null draft saves = not measured. `drafters.size` is then a subset of `firstSignInByAccount.size` which is a subset of `people.size`, so `ask_drafted.conversionPct` is always 0-100 and the D-1423 footnote is literally true.
- **Red-first tests in `shared/activationFunnel.test.ts`** (in the D-1325 drafted block, `:540-598`):
  - a draft save by a real, eligible account with no in-window sign-in is not counted in `ask_drafted` — before: probe case `signIn(1)`, drafts for 1 and 2 → count 2, conversionPct 200; after: count 1, conversionPct 100;
  - a draft saved before that account's first in-window sign-in is not counted; a draft saved at or after the first in-window sign-in still counts and one account saving twice counts once;
  - update the existing drafted fixtures at `:571-583` and `:585-598` so the accounts expected to count have an in-window sign-in at or before their save (the sandbox, admin, suspended-user and suspended-person exclusions at `:571-583` stay as they are);
  - every existing funnel and flow-health test stays green.
- **No other change:** no panel copy edit (the caption and footnote already say this), no schema edit (`conversionPct` needs no bound once the numerator is a subset), no change to `sign_in`, `request_sent`, `seen_by_referrer`, `accepted`, `referred`, `requestConversion` or the API shape.

## 10/10 precheck (D-437)

- **Truth (D-153):** the "Drafted a request" count and its percentage describe the same cohort — accounts that signed in within the window and then saved a draft in the window — and the percentage can never exceed 100%.
- **Unchanged meaning:** `sign_in` still counts distinct seeker-plane people from in-window auth events; `requestConversion` and every other step keep their exact rules; absent/null `draftSaves` still reads not measured.
- **Any viewer and admin read:** pure builder and unit tests only; no UI, API shape, route, schema or migration change; 390 and 1280 render the same table with a 0-100% value.
- **No new cost or risk:** no query change, no new dependency, no switch or environment key.
- **Failure stays honest:** a draft read that failed still arrives as absent/null and the step stays not measured; a draft whose account has no in-window sign-in is simply outside the funnel cohort, never shown as a conversion.

## Acceptance

- Red-first tests fail before (the no-in-window-sign-in draft is counted, 200%) and pass after (not counted, 100%); `shared/activationFunnel.test.ts` and all existing funnel/flow-health suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- No schema, migration, route, API shape, panel copy, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `97c2fc153`: `shared/activationFunnel.ts:257-288` (`people`, `firstSignInByAccount`), `:289-292` (`senders` rule), `:350-363` (`drafters`, `ask_drafted`), `:375-380` (conversion loop, `signedInAccounts`), `:79,105` (`conversionPct` bounds); `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:50-54,120,135,138` (rate rendering, subtitle, footnote); `server/_core/sdk.ts:8-11` (365-day sliding sessions); `server/_core/sessionRenewal.ts:7-12`; `server/askDraftRoutes.ts:35-45` (`ask_draft.saved` writer); `shared/activationFunnel.test.ts:540-598` (drafted tests).
- Packets and decisions: `ADMIN-funnel-ask-drafted` (D-1325); `ADMIN-funnel-drafted-share-copy` (D-1423); `ADMIN-activation-funnel-window-caps` (D-1483); `ANALYTICS-funnel-visit-window` (D-1495); `ADMIN-funnel-seen-referrer` (D-1405); `ADMIN-funnel-drawer-counters` (D-1365, PR #6161); D-054, D-937, D-018, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- ADMIN-funnel-drafted-conversion-cohort: done — f71a8dc2a — DeepSeek V4.1 Flash · c22c — 2026-12-28 — branch agent/queue/admin-funnel-drafted-conversion-cohort. Built: `shared/activationFunnel.ts` drafters loop counts a save only when the account's first observed in-window sign-in (`firstSignInByAccount`) is at or before the save (the `senders` rule), so drafters are a subset of Signed in and `ask_drafted.conversionPct` is always 0-100; sandbox/admin/suspended exclusions, one count per account and absent/null = not measured unchanged. Evidence: red-first new test failed before (count 2, conversionPct 200) and passes after (count 1, 100), with before-sign-in exclusion (0) and at/after sign-in fixtures; `shared/activationFunnel.test.ts` + `server/flowHealth.test.ts` + `server/funnelSandboxExclusion.test.ts` 91/91; `pnpm check`, design-token audit, migration lint, deploy trigger check and `pnpm build` pass. Live readback after release unverified.

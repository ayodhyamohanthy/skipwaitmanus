# FIX-red-main-install-bar-shown

**Status:** done — 48ebdfa19 · **Row:** ROADMAP · **Tier:** 2 · **Lane:** fix-red-main-install-bar-shown · **Branch:** `agent/queue/fix-main-95bc74cf` · **Synced to:** D-575

## What broke, which commit

Main `95bc74cf13c127b5ec1465ff1b41d42ce379cfc0` is red in CI run
[50284683329](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50284683329): `unit tests (shard 2/3)` fails
`client/src/components/install/installBar.test.tsx:270` (`Android Add calls the saved browser prompt once and tracks
shown/add/installed`) with `expected vi.fn() to be called with 'install_bar_shown'`, number of calls 0.

The test asserted the event immediately after `findByRole` found the bar, before the component's passive `useEffect` on
`showing` (`client/src/components/install/InstallBar.tsx`) could run. The previous main CI run
[50281549350](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50281549350) on `163136fd4` was green; the
only commits between that green main and `95bc74cf1` are docs-only PR #3254 (`b176493f7`, `653b80630`), so no code commit
turned main red. The test passes locally (17/17, including eight parallel runs); it is a timing flake of the passive-effect
assertion, as the same test already flaked locally under load.

## Fix

`client/src/components/install/installBar.test.tsx` waits for the passive effect
(`await waitFor(() => expect(vi.mocked(trackClarityEvent)).toHaveBeenCalledWith("install_bar_shown"))`) before clicking Add.
No product code changes; no assertion is removed or weakened. Focused test 17/17 and `pnpm check` pass on the lock branch;
the fix and its full required CI live in PR #3261.

## After merging the moved main (8bd500659)

Main moved to `8bd500659` (PR #3242, vouch-storage). Its `drizzle/schema.ts` now carries the
`seekerVerifiedEmployers`, `seekerEmployerVerificationCodes`, `askPastEmployers` and `askEvidenceBriefs` models, so a pull
request whose merge base is `8bd500659` builds the e2e base schema with those four tables and 0173's strict gate fails
(`ERROR 3141`, line 171: the parent-shape refusal selects `JSON_EXTRACT` of invalid text). This is the BUG-2366 rule already
applied to 0162: the four tables join `DEPLOY_OWNED_TABLES` in `scripts/e2e-server.mjs` for 0173 to create them itself, with
the existing `scripts/e2eServerBase.test.ts` pin (its table-name reader now accepts the backticked names 0173 uses) and the
exact drop-order pin in `scripts/migrationGateCleanup.test.ts`. Main's own push stayed green only because its base was the
pre-vouch parent; no product code changes.

The next main moves (`88f9105ac`, PR #3229 alert channels, and `cbd26f1ad`) add 0172's `alertChannelDestinations` and `alertChannelDeliveries` models to the schema as well, so the same PR also lists those two in `DEPLOY_OWNED_TABLES` (deliveries before destinations, BUG-2366), adds `0172_alert_channels.sql` to the e2e base pin and adds the two tables to the exact drop-order pin. No product code changes.

## Owns

`client/src/components/install/installBar.test.tsx`,
`scripts/e2e-server.mjs`, `scripts/e2eServerBase.test.ts`, `scripts/migrationGateCleanup.test.ts`,
`docs/plans/FIX-red-main-install-bar-shown.md`

## Tell the owner

The docs-only merge #3254 is not at fault: main went red on a flaky install-bar test whose event assertion now waits for the
passive effect; PR #3261 makes that test wait, lands as the red-main fix under D-082, and its main CI is watched green.

## Checks

- [x] focused `installBar.test.tsx` 17/17 and `pnpm check` 0 on the lock branch
- [x] queue gate and all required CI green in PR #3261
- [x] merge the fix on red main; watch main CI and both deploys; run the live check from docs/BRIEF.md "How to ship"

## Status

- FIX-red-main-install-bar-shown: done — 48ebdfa19 — verified 2026-12-24 (verification re-sync, D-986) by new-provider-18/deepseekv4.1-flash-1214 · 9785 against main `37ccc2ff8` — [PR #3261](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3261) (head `agent/queue/fix-main-95bc74cf`, merged 2026-12-18T12:46:13Z) is merged as `48ebdfa19`, an ancestor of main `37ccc2ff8` and of live API `21c4f7e71` and live web `21c4f7e71`. All PR #3261 checks passed (queue gate, typecheck, unit tests 1/3-3/3, production build, e2e journeys, Analyze, CodeQL); main CI run [50298183924](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50298183924) on `48ebdfa19` completed success and Deploy Web run 50298183960 completed success. On main `client/src/components/install/installBar.test.tsx:284-285` waits for the passive effect before clicking Add, `scripts/e2e-server.mjs` `DEPLOY_OWNED_TABLES` carries the four vouch tables, the two alert-channel tables and `supplyRewardGrants`, and the `scripts/migrationGateCleanup.test.ts` exact drop-order pin carries the vouch and alert-channel tables PR #3261 added; focused `installBar.test.tsx` and `e2eServerBase.test.ts` pass 35/35 on main. Live: `/api/health` ok and `schemaReconciled: true`; the fix is test-only with no product code change, so the live site is unaffected. Current main CI is red on an unrelated `scripts/migrationGateCleanup.test.ts` pin missing `supplyRewardGrants` (added to `DEPLOY_OWNED_TABLES` later), not this row. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

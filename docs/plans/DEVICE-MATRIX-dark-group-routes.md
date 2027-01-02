# DEVICE-MATRIX-dark-group-routes: the device matrix enumerates the four dark Group Plan routes and fails 4/146 on every device while the Group Plan is off (issue #8191)

**Registration only · 2 Jan 2027 · Tier 2 · ROADMAP.** [Decision](../decisions/D-4005.md) · row `docs/plans/rows/202701020748-DEVICE-MATRIX-dark-group-routes.json` · branch `agent/queue/device-matrix-dark-group-routes`.

Refs issue: #8191

| Field | Value |
|---|---|
| Task / tier | `DEVICE-MATRIX-dark-group-routes` / Tier 2 |
| Lane / branch | `device-matrix-dark-group-routes` / `agent/queue/device-matrix-dark-group-routes` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8191 (`Device matrix failing on real devices`, label `device-matrix`, opened 2027-01-02T05:57:18Z; run comments 05:57:21Z run 53249207161 and 06:37:21Z run 53254875273, both on build `291263d7ac70de72e727ffea19f67186ce4f543d`, scope `routes`, shard `1/1`) |
| Out of scope | the device-start / single BrowserStack-slot contention (live row `BUG-8179`, PR #8194 merged `59aa7c39cb`); the Group Plan switch or `GROUP-release` (`GROUP_PLAN_PAGES_ENABLED` and `VITE_GROUP_PLAN` stay false); adding routes to `expected404`; workflow steps and thresholds; product code or the `/groups` pages; prices, money, login, identity, privacy, legal text, ranking; closing #8191 from this row |
| Checked | origin/main `f696bca15665723f130539a15968bc864775b9de` (2 Jan 2027 07:45 UTC); issue #8191 and run logs 53249207161 and 53254875273; `scripts/deviceMatrixRoutes.mjs`, `scripts/deviceMatrixRoutes.test.ts`, `e2e/devices/matrixExpectations.json`, `e2e/devices/routeMatrix.ts`, `client/src/App.tsx`, `functions/_middleware.ts`, `shared/groupPlanPages.ts`; rows, decisions and all 30 open pull requests |

## Why

The owner direction of 1 Jan 2027 is "Every page should be tested in every device". The full-tier device matrix (`.github/workflows/device-matrix.yml`, scope `routes`) runs after every Deploy Web and enumerates the app's own router (`scripts/deviceMatrixRoutes.mjs`). On 2 Jan 2027, after the small-iPhone resolver fix (`DEVICE-MATRIX-ios-small-fallback`, PR #8141) let the devices start, both route-scope runs failed on the same four paths:

- **Run 53249207161** (04:37:58Z, head `cf56a27785519a2778e1356e019e961c6688812b`): every device loaded 142/146 routes and failed on `Error: ios-small: 4 of 146 route(s) failed on a real device: /groups/claim (HTTP 404); /groups/claim/matrix-unknown-token (HTTP 404); /groups/permissions (HTTP 404); /groups (HTTP 404)` — the same four on ios-large, tablet, `chrome-Samsung Galaxy S23:13.0-browserstack-mobile` and `chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile`.
- **Run 53254875273** (05:34:45Z, head `f6b5800923`): devices were not started by the provider (iOS/tablet `HTTP 404 Invalid Command` / `Timeout 240000ms exceeded`) — the one-slot BrowserStack contention already carried by row `BUG-8179` and PR #8194 (merged `59aa7c39cb` at 07:53:08Z), not this row.

Issue #8191 carries both failure comments (05:57:21Z and 06:37:21Z). No row, packet, decision, branch or open pull request names it or the `/groups` matrix 404s, and `DEVICE-MATRIX-ios-small-fallback` (done) recorded the same four 404s as an "unrelated route finding" without a follow-up row.

## The defect

The four `/groups*` routes are declared unconditionally in the router, while the product refuses them at the edge until the Group Plan is released:

- `client/src/App.tsx:335-346` declares `<Route path="/groups/claim">`, `<Route path="/groups/claim/:token">`, `<Route path="/groups/permissions">` and `<Route path="/groups">`, each rendering `<NotFound />` while `VITE_GROUP_PLAN !== "true"` (`deploy-pages.yml:180` and `ci.yml:675` build with `VITE_GROUP_PLAN: "false"`).
- `functions/_middleware.ts:203` answers them 404: `if (isGroupPlanPagePath(normalized) && !GROUP_PLAN_PAGES_ENABLED) return false;`, with `shared/groupPlanPages.ts:12` `GROUP_PLAN_PAGES_ENABLED = false` (the Group Plan is dark until `GROUP-release`, at owner; D-1240, D-542, D-475).
- `scripts/deviceMatrixRoutes.mjs:39-52` `routerRoutePaths` extracts every `<Route path="...">` literal from `client/src/App.tsx`; `:105-106` `routerRoutes` expands parameters (`:token` → `matrix-unknown-token`); `:124` pushes every one into the `routes` scope. The matrix therefore enumerates 146 routes where the product serves 142, and the four dark routes fail every device.
- `e2e/devices/matrixExpectations.json` states the deliberate rule: `expected404: []` because "a route the router declares and the product refuses is a break (the /groups pages while GROUP_PLAN_PAGES_ENABLED is off), and it stays red until the router stops declaring it."

## What to fix (`owns`)

`scripts/deviceMatrixRoutes.mjs`, `scripts/deviceMatrixRoutes.test.ts`, `e2e/devices/matrixExpectations.json` (comment only), `shared/groupPlanPages.ts` (only if a helper is needed, not the switch value), this packet and `docs/plans/rows/202701020748-DEVICE-MATRIX-dark-group-routes.json`.

1. **Enumerate only pages the product serves under its page switches.** While `GROUP_PLAN_PAGES_ENABLED` is false (`shared/groupPlanPages.ts:12`), drop the Group Plan page paths (`isGroupPlanPagePath`, `shared/groupPlanPages.ts:21`; `GROUP_PLAN_PAGE_ROUTES`, `:15`) from the `routes` scope so `buildMatrixRoutes({ appSource, scope: "routes" })` returns 142 routes and none matching `/groups*`; read the switch from the same shared source the edge reads (`functions/_middleware.ts:203`), so when `GROUP-release` turns it on the four routes return to the matrix with no second edit. Do **not** add the paths to `expected404` — the product genuinely refuses them, but the matrix must not ask the 404 first.
2. **Tests, red first** in `scripts/deviceMatrixRoutes.test.ts`:
   - with the Group Plan switch off (current main), the enumerated route paths contain no path matching `isGroupPlanPagePath` and `expected` is 142 — fails on current main (`146`, four `/groups*` paths present);
   - with the switch read as on, the four expanded paths `/groups`, `/groups/claim`, `/groups/claim/matrix-unknown-token`, `/groups/permissions` are present (so the Group Plan release restores coverage automatically);
   - `e2e/devices/matrixExpectations.json` keeps `expected404: []` (pin it, so the routes are not hidden as expected 404s); the existing enumeration, expansion, shard and representative tests keep their contract.
3. **Verification.** Focused tests and `pnpm check` green on the exact head; after merge, a full-tier route-scope device-matrix run on a commit containing the merge enumerates 142 routes and records `device/matrix` success on the served build when every device starts. The start contention is PR #8194's; if a run still fails on a device that could not start, leave #8191 open naming that failure, not this one. Close #8191 only with a passing route-scope run's id and head in this packet's Status.

**Not in scope:** the workflow steps and thresholds; `expected404` entries; the device-start/slot contention (BUG-8179, PR #8194); the Group Plan switch or `GROUP-release`; the `/groups` pages or any product copy; any code, test, schema, migration, switch, environment key, price, money, login, identity, privacy, legal text or ranking change beyond the enumeration and its pin; closing #8191 from this registration row.

## 10/10 precheck (D-437)

- **Any scope and switch state:** while a page is switched off at the edge, the route matrix does not request it; the day the switch turns on, the same routes are enumerated again; no hand-kept exclusion list.
- **Truth (D-153):** the matrix reports the pages the product actually serves (142 today); a 404 on a served page still fails the run.
- **No new cost or risk:** no workflow, provider, dependency, switch or spend change; matrix minutes are saved by not measuring four pages that always 404.
- **Failure stays honest:** a route that fails on a device still fails the matrix; the four dark routes are not silenced through `expected404`.

## Acceptance

- Red-first pin fails on current main (146 routes, four `/groups*` paths present) and passes after (142 routes, none matching `isGroupPlanPagePath`), plus the switch-on case returning the four expanded paths; `scripts/deviceMatrixRoutes.test.ts`, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- After merge, a full-tier route-scope device-matrix run on a commit containing the merge records `expected=142`, reads every device that starts, and records `device/matrix` success; the run id, head sha and route count go in this packet's Status. #8191 is closed only by a passing route-scope run (or left open naming the remaining failure).
- No change to workflow steps/thresholds, `expected404`, the app router, switches, product code, prices, money, login, identity, privacy, legal text or ranking order.

## Sources

- Issue #8191 (`Device matrix failing on real devices`, label `device-matrix`, opened 2027-01-02T05:57:18Z; comments 05:57:21Z run 53249207161 and 06:37:21Z run 53254875273, build `291263d7ac70de72e727ffea19f67186ce4f543d`). Run 53249207161 head `cf56a27785519a2778e1356e019e961c6688812b`; run 53254875273 head `f6b580092341aa68488e410d505759351d274683`; PR #8194 (`BUG-8179`, slot serialisation, merged `59aa7c39cb` at 07:53:08Z); PR #8199 (`DEVICE-MATRIX-ios-small-fallback` Status record, open); PR #8141 (`793a0d5976`, small-iPhone resolver).
- Code on origin/main `f696bca15665723f130539a15968bc864775b9de`: `scripts/deviceMatrixRoutes.mjs:39-52,105-106,113-124,165`; `scripts/deviceMatrixRoutes.test.ts`; `e2e/devices/matrixExpectations.json`; `e2e/devices/routeMatrix.ts:200-226,237-245`; `client/src/App.tsx:335-346`; `functions/_middleware.ts:64-67,203`; `shared/groupPlanPages.ts:12-23`; `.github/workflows/device-matrix.yml:283-311`.
- Decisions: D-482, D-430, D-437, D-153, D-434, D-200, D-085, D-515, D-1240, D-542, D-475.

## Status

- DEVICE-MATRIX-dark-group-routes: todo — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 2589 — 2027-01-02 — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `f696bca15665723f130539a15968bc864775b9de`, decision D-4005; packet and row only, no runtime change.
- DEVICE-MATRIX-dark-group-routes: in progress — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-02 — branch agent/queue/device-matrix-dark-group-routes.
- DEVICE-MATRIX-dark-group-routes: built — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-02 — `scripts/deviceMatrixRoutes.mjs` now reads `GROUP_PLAN_PAGES_ENABLED` and `isGroupPlanPagePath` from `shared/groupPlanPages.ts` and filters the router enumeration while the switch is off; `scripts/deviceMatrixRoutes.test.ts` red first (`expected 146 to be 142`), then 12/12 pass; CLI `node scripts/deviceMatrixRoutes.mjs --app client/src/App.tsx --scope routes` prints `expected=142 this run=142`; `e2e/devices/matrixExpectations.json` comment updated with `expected404: []` pinned. `pnpm check` exit 0, `pnpm build` exit 0. Required CI and live release recovery (lights 6, 7 red at 291263d7) pending; landing held by D-212.
- DEVICE-MATRIX-dark-group-routes: verification re-sync — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6697 — 2027-01-02 — PR #8249 merged 09:20:23Z as `e6f209921d` (contains `scripts/deviceMatrixRoutes.mjs`, tests, `matrixExpectations.json` comment, packet). Verified on main `02fa90fee4`: CLI prints `device matrix: scope=routes shard=1/1 expected=142 this run=142`, 0 `/groups` paths, `scripts/deviceMatrixRoutes.test.ts` 12/12 pass, `expected404: []` pinned. Live leg NOT verified: live web+API `5b2cb6eabf` (built 09:13:11Z) predates the merge, and no route-scope device-matrix run on a build containing `e6f209921d` exists: runs 53276302008 (`f32ef1c3b5`), 53276963441 (`5453bf38fa`) and 53277709604 (`e6f209921d`) skipped the matrix job after the device-slot lease answered `deferred (slot busy): slot held by run 53274623372`; the last executed matrix run 53266558110 ran on old build `291263d7ac` and failed 4/146, filing open #8256. Remaining leg (verification only, do not rebuild): Deploy API 53278600656 pending for `02fa90fee4` (contains `e6f209921d`) then a full-tier route-scope device-matrix run on the served build records `expected=142` and `device/matrix` success, after which the row goes done and #8256/#8191 close on that run's id and head. Row stays `todo` on fresh carrier `agent/queue/device-matrix-dark-group-routes-20270102`.
- DEVICE-MATRIX-dark-group-routes: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6697 — 2027-01-02 — branch agent/queue/device-matrix-dark-group-routes-20270102 — verification re-sync only, do not rebuild (PR #8249 merged as `e6f209921d`): full-tier route-scope device-matrix run 53279778849 on head `84445c33a7` (contains `e6f209921d`) has its matrix job in progress since 10:13:47Z; record its route count, devices and `device/matrix` result when it finishes.
- DEVICE-MATRIX-dark-group-routes: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7521 — 2027-01-02 — took over on agent/queue/device-matrix-dark-group-routes-20270102 (merged with origin/main `5fb584fcb3`; verification re-sync only, do not rebuild): run 53279778849 ended cancelled at 11:19:09Z with no `device/matrix` success, and per-commit matrix runs now use `scope=focus` while the full `scope=routes` sweep is the 20:30 UTC nightly (manual dispatch is capped at 30 min); on this branch CLI prints `device matrix: scope=routes shard=1/1 expected=142 this run=142`, `scripts/deviceMatrixRoutes.test.ts` 23/23 pass. Waiting for the nightly route-scope run on a served build containing `e6f209921d`, then row done and #8256 (and #8191, reopened while this leg is open) close on that run's id and head.

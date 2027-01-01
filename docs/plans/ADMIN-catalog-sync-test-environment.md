# ADMIN-catalog-sync-test-environment: /admin/catalog-sync cannot target the Chargebee TEST site

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4400.md) · `agent/queue/admin-catalog-sync-test-environment` · no dependencies. Implementation needs a separate assignment.

**Human:** An administrator opens `/admin/catalog-sync` to read the frozen catalog against Chargebee and apply what is missing. The server routes now accept `?environment=test`, because the reviewer demo account sells on the Chargebee TEST site while the production process is live — but the page always calls the plain paths, so an administrator can only ever see and apply the live site. The TEST catalogue the demo checkout needs (issue #5915) still has to be seeded with a hand-written request, and the sandbox payment proof stays blocked.

## Evidence (28 Dec 2026, origin/main `5e68cae51`; code read, server tests read, local Vite dev server probe, mocked API, 1280x900)

- **Issue [#5915](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5915)** (open, 27 Dec 2026 07:00:19Z): the demo checkout path answers `409 not_available_yet` because the Chargebee TEST site (`skipwait-test`) has no item price matching the frozen catalog. The live dry run on 2026-12-27T06:57:32Z reported site `skipwait`, environment `live`, desired 14, correct 14, mismatched 0, blocked 0, toCreate 0. It records the exact objects the apply would create on TEST (7 items, 14 item prices; the two INR plan prices at minimum) and names the blocker: the apply could not target TEST.
- **The server selector is built and on main.** `server/adminCatalogSyncRoutes.ts:5-12,55-96,96-142` (`CATALOG-sync-test-site`, PR #5920, commit `193fc0532`, merged 2026-12-27T07:33:08Z): both `GET /api/admin/billing/catalog-sync` and `POST /api/admin/billing/catalog-sync/apply` read `req.query.environment` (`test` or `live`); a live process may reach the test pair (`CHARGEBEE_SITE` + `CHARGEBEE_API_KEY`) and nothing else; a test-configured process may reach nothing but its own; an unknown value answers `400 invalid_environment`; a refused direction answers `403 environment_not_allowed` before any provider call; the apply still refuses unless `confirmSite` matches the resolved site and records `requestedEnvironment` beside the resolved site and environment. Pinned by `server/adminCatalogSyncRoutes.test.ts:164-215`.
- **The admin page never sends it.** `client/src/pages/goal/admin-money/GoalAdminCatalogSync.tsx:19` `DRY_RUN_PATH = "/api/admin/billing/catalog-sync"`, `:23` `APPLY_PATH = "/api/admin/billing/catalog-sync/apply"`; `:48` `fetch(DRY_RUN_PATH, …)` and `:78` `fetch(APPLY_PATH, { method: "POST", … })` both without a query; the file has no environment state, control or mention. From production (`BILLING_ENV=live`, site `skipwait`) both requests resolve the live site only.
- **Probe** (local Vite dev server from origin/main `f3d3ffd2a`; the two files above are unchanged on `5e68cae51`; Playwright 1280x900; mocked tRPC `auth.me` as an admin; mocked catalog-sync endpoints replying the TEST dry run `{ site: "skipwait-test", environment: "test", … }`): after typing `skipwait-test` into the typed-site confirmation and pressing **Apply the catalog plan**, the page made exactly:
  - `GET /api/admin/billing/catalog-sync` — no `environment` query;
  - `POST /api/admin/billing/catalog-sync/apply` with body `{"planHash":"<64 hex>","confirmSite":"skipwait-test"}` — no `environment` query;
  - against the mocked TEST dry run the page rendered "Apply the 1 object listed below on the test site" and the typed-site input placeholder `skipwait-test`, so the page displays a TEST dry run correctly once the request asks for it. The only controls on the page were the typed-site input and the Apply button; no environment selector exists.
- **Not covered** (28 Dec 2026, origin/main `5e68cae51`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names an environment choice in `GoalAdminCatalogSync.tsx`; PR #5920 changed only the server routes and their tests; no open pull request touches `GoalAdminCatalogSync.tsx` for this.

## What to build (`owns`)

`client/src/pages/goal/admin-money/GoalAdminCatalogSync.tsx`, `client/src/pages/goal/admin-money/adminMoneyFindings.goal.test.tsx`, this packet and its row file.

- Add an environment choice to `/admin/catalog-sync`: the process environment (the default — today's exact request with no query) and the Chargebee TEST site. When TEST is selected, the dry-run GET uses `/api/admin/billing/catalog-sync?environment=test` and the apply POST uses `/api/admin/billing/catalog-sync/apply?environment=test`; with the default selected both URLs stay exactly as today (`/api/admin/billing/catalog-sync`, `/api/admin/billing/catalog-sync/apply`), so a test-configured process and the existing URL pins stay valid.
- Changing the environment discards the current dry run, typed confirmation, apply report and apply error, and reads a fresh dry run for the selected environment. Keep the typed-site confirmation as the guard (`Apply the catalog plan` only enabled when `typedSite === dryRun.site` and no apply before it), and keep the server's `site_mismatch`, `environment_not_allowed`, `invalid_environment` and `502` answers shown in plain words as the page's existing error state with no follow-up apply.
- Red-first tests in `client/src/pages/goal/admin-money/adminMoneyFindings.goal.test.tsx`:
  - selecting the TEST environment fetches `/api/admin/billing/catalog-sync?environment=test` (fails before: no such control, and the request has no query);
  - the apply from a TEST dry run POSTs `/api/admin/billing/catalog-sync/apply?environment=test` with `confirmSite` equal to the TEST site after typing it;
  - switching the environment re-reads and clears the typed site and the previous report;
  - a `403 environment_not_allowed` response shows the server sentence and sends no apply;
  - the existing default-path tests stay green (no environment query on the default).
- Keep the labels, roles, headings and copy style of the page; update the sentence that says "the configured site" only as needed to name the chosen environment truthfully (D-153), and keep "Existing prices are never changed." honest.
- **Not in scope:** no change to the server routes, resolver, catalog planning or apply logic, typed-site confirmation, prices or catalog values, switches, environment keys, dependencies, schema, migration, product copy outside this admin page or ranking order. The actual TEST apply is an operator run after release with an admin session and is not part of this row's build acceptance.

## 10/10 precheck (D-437)

- **The #5915 case:** an admin on `/admin/catalog-sync` chooses the TEST site, reads the `skipwait-test` dry run and can apply the listed objects after typing `skipwait-test`; the request asks for `?environment=test` and the server's audit row records `requestedEnvironment: "test"`.
- **Default unchanged:** with no environment selected the page makes exactly today's two requests with no query, and a test-configured process is unaffected.
- **Error, timeout, refused:** `400 invalid_environment`, `403 environment_not_allowed`, `502` and network failures each show a plain error state with the previous dry run not applied and no silent fallback to the live site; switching environment never applies the previous environment's plan.
- **Truth (D-153):** the page says which site/environment the dry run came from (it already renders `dryRun.site` and `dryRun.environment`) and the typed-site input keeps requiring the resolved site's own name.
- **Accessibility and phone rules:** the new control is a labeled radio/button group with a visible label, keyboard reachable and at least the page's existing control size; the admin page has no phone-only layout change.
- **Privacy, money, security:** no new endpoint, credential, read or query beyond `?environment=test` on the existing admin routes, which the server gate allows in one direction only.

## Acceptance

- Red-first tests in `client/src/pages/goal/admin-money/adminMoneyFindings.goal.test.tsx` fail before and pass after; the existing admin catalog-sync suites stay green.
- `pnpm check`, focused vitest on the touched test files, `pnpm build`, `node scripts/design-token-audit.mjs`, `node scripts/check-deploy-triggers.mjs` and required CI on the exact head pass (D-082).
- Local Vite probe at 1280x900 with a mocked admin session and mocked endpoints shows: default fetch `/api/admin/billing/catalog-sync` (no query); TEST selected fetch `/api/admin/billing/catalog-sync?environment=test`; TEST apply POST `/api/admin/billing/catalog-sync/apply?environment=test` with the typed `skipwait-test`; no apply before the typed site matches.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5915 (open, 27 Dec 2026) with the TEST payload and dry-run counts; PR #5920 / commit `193fc0532` (`CATALOG-sync-test-site`).
- Code on main `5e68cae51`: `server/adminCatalogSyncRoutes.ts:5-12,55-96,96-142`; `server/adminCatalogSyncRoutes.test.ts:164-215`; `client/src/pages/goal/admin-money/GoalAdminCatalogSync.tsx:19,23,48,78,124,144`; `client/src/pages/goal/admin-money/adminMoneyFindings.goal.test.tsx:102-175`; `server/demoTestBilling.ts`; `server/chargebeeEnvironment.ts`.
- Local Vite dev server probe 28 Dec 2026 at 1280x900 on origin/main `f3d3ffd2a` (mocked tRPC `auth.me` admin, mocked catalog-sync dry run and apply).
- D-069, D-393, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-catalog-sync-test-environment: in progress — DeepSeek V4.1 Flash 1214 · ea14 — 2026-12-28 — branch agent/queue/admin-catalog-sync-test-environment
- ADMIN-catalog-sync-test-environment: done — 4eb3b6148 — DeepSeek V4.1 Flash 1214 · 5b73 — 2026-12-28 — verification re-sync (D-986): PR #6611 merged as `04c05b5cb` delivers the environment choice in `client/src/pages/goal/admin-money/GoalAdminCatalogSync.tsx` (radio group with default "This server's site" keeping the exact no-query GET/POST, and "Chargebee TEST site" sending `?environment=test` on both; switching clears the dry run, typed site, report and apply error and re-reads; a 403 `environment_not_allowed` shows the server sentence instead of the non-administrator prompt); red-first tests in `client/src/pages/goal/admin-money/adminMoneyFindings.goal.test.tsx` (TEST GET, TEST apply POST with `confirmSite`, environment switch clears, refused environment) plus `server/adminCatalogSyncRoutes.test.ts` 29/29 pass; `pnpm check`, `node scripts/design-token-audit.mjs`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; 1280x900 Vite probe with a mocked admin session and mocked endpoints shows the default `GET /api/admin/billing/catalog-sync` with no query, the TEST choice fetching `/api/admin/billing/catalog-sync?environment=test`, Apply disabled until the typed site is exactly `skipwait-test`, then `POST /api/admin/billing/catalog-sync/apply?environment=test` with `{"planHash":"<64 hex>","confirmSite":"skipwait-test"}`, 0 horizontal overflow and no page errors. No server, API, schema, migration, switch, environment key, price, money, login, identity, privacy, legal or ranking-order change; the actual TEST apply is an operator run after release and not part of this row's acceptance.

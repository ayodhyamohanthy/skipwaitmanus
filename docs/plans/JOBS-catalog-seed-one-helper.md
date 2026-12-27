# JOBS-catalog-seed-one-helper: the company-jobs catalog seeds job sources through two separate closures, so a source fix must be made twice and only one of them reaches the MCP surface

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1299.md) · `agent/queue/jobs-catalog-seed-one-helper` · no dependencies. Implementation needs a separate assignment.

**Human:** Two public surfaces read the same company-jobs catalog — the site's `/api/companies/:slug/jobs` route and the public MCP tool an assistant calls. Both seed the reviewed job sources on read, but through two separate copies of the same closure in `server/jobCatalogRoutes.ts`. A seed fix made in one copy that still compiles leaves the other surface silently serving the old behaviour — the shape of the Miro bug, one surface repaired while the other returns empty. This row makes both surfaces call one shared helper, so a seed change cannot land in one without the other.

## Evidence (27 Dec 2026; main `c2fea36b0`)

- **Two production wirings, both live, each with its own seed closure.** `server/_core/index.ts:448` registers `registerJobCatalogRoutesWithDrizzle(app, …)` (the Express company-jobs routes) and `:476` registers `registerPublicMcpRoutes(app, { …, companyJobs: createPublicCompanyJobsReader() })` (the public MCP surface). Both build a store whose `getSourceForCompany` is `sourceLookupWithSeed(...)` (`server/jobCatalogRoutes.ts:979`): `createPublicCompanyJobsReader` at `:1019-1058` (seed closure `:1026-1044`, `reconcileSeededJobSources` at `:1029`, conflict report at `:1034`) and `registerJobCatalogRoutesWithDrizzle` at `:1063-1100` (seed closure `:1076-1094`, `reconcileSeededJobSources` at `:1081`, conflict report at `:1084`).
- **The closures are the same code twice.** Each is `async () => { const db = await getDb(); if (!db) return; const reconciled = await reconcileSeededJobSources(db); for (const conflict of reconciled.conflicts) captureServerError(new Error(\`seed and job source disagree for ${conflict.companySlug}\`), { lane: "job-sources-seed-conflict", companySlug, keptProvider, keptBoardToken, seededProvider, seededBoardToken, reason }); }`. The MCP copy's indentation still sits at its pasted-in depth (`:1027-1043`).
- **The duplication already cost a CI cycle and could have cost silence.** PR #5841 (`JOBS-seed-authoritative`, merge `91dc60d58`) changed the seed in one wiring and left the other calling `seedJobSourcesIfMissing`, which failed typecheck with "Cannot find name 'seedJobSourcesIfMissing'" in the second wiring. A change that happened to compile would have left the MCP surface on the old behaviour with green tests (issue #5842, filed from the merge lane 27 Dec 2026 02:32Z).
- **The decision recorded in issue #5842.** One `seedAuthoritative()` helper that both wirings call; the MCP surface seeds on read exactly like the HTTP catalog because it is public in the same way, and the alternative — an agent-facing read serving a source the HTTP surface has already repaired — is a divergence nobody would predict or notice.
- **No test covers the wiring.** `server/jobCatalogRoutes.test.ts:656-700` tests `sourceLookupWithSeed` with local callbacks; `server/publicMcp.test.ts:341-359` tests `createPublicCompanyJobsReader` with an injected `store`, which bypasses the built-in seeded lookup. Nothing asserts that the two wirings share the seed callback.

**Not covered:** the board (1,589 rows on `c2fea36b0`) and open pull requests checked 27 Dec 2026 show no row, pull request or decision for issue #5842 or the duplicated seed closures. `JOBS-seed-authoritative` (PR #5841) introduced the authoritative seed; `JOBS-page-seed-first-load` is the client's first-load seed discard; `JOBS-index-seed-*` are board-discovery lists.

## What to build (`owns`)

`server/jobCatalogRoutes.ts`, `server/jobCatalogRoutes.test.ts`, `server/publicMcp.test.ts`, `docs/plans/JOBS-catalog-seed-one-helper.md`, `docs/plans/tasks/1488-JOBS-catalog-seed-one-helper.json`, `docs/plans/assignments.json`.

- **One shared helper.** In `server/jobCatalogRoutes.ts`, add one named function (for example `seedAuthoritativeJobSources(): Promise<void>`) holding today's closure verbatim: `const db = await getDb(); if (!db) return; const reconciled = await reconcileSeededJobSources(db);` then the same `captureServerError` report for each conflict with lane `job-sources-seed-conflict` and the same six fields. Both `sourceLookupWithSeed(...)` calls (`:1024` and `:1074`) pass that function as their `seed` argument; delete both inline closures. Keep `createSeededSourcePublisher()` and `sourceLookupWithSeed`'s memoization unchanged.
- **No behaviour change.** Both surfaces keep seeding on read; conflict errors keep their lane, message and fields; an absent database still returns without seeding; a throwing seed is still caught by `sourceLookupWithSeed` and reported on lane `job-catalog-seed-on-read`.
- **Red-first test.** Add a pin that fails before the change and passes after: in `server/jobCatalogRoutes.test.ts` (or a small `server/jobCatalogSeedWiring.test.ts` within the same `owns` list if added here), read `server/jobCatalogRoutes.ts` and assert `reconcileSeededJobSources(` appears exactly once outside comments (one call site, the shared helper), both `sourceLookupWithSeed(` calls name the same helper, and `job-sources-seed-conflict` appears once; and/or unit-test the shared helper with a stub database / injected `getDb` seam that it reconciles and reports each conflict with the existing lane and fields. The existing `sourceLookupWithSeed` tests (`server/jobCatalogRoutes.test.ts:656+`) and `createPublicCompanyJobsReader` tests (`server/publicMcp.test.ts:341+`) still pass unchanged.

Not in scope: changing when or what the seed writes, the MCP reader's read-only HTTP comments, the publisher, `server/jobSources/seed.ts`, any route shape, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any agent or person reading jobs:** the MCP tool and the site's company-jobs route seed through the same function, so a source repaired on one is repaired on the other; the two surfaces cannot disagree about which jobs exist.
- **Any device, any network:** server-only change; no UI, route, layout or copy changes.
- **Empty, error, offline:** absent database → no seed attempt (unchanged); a conflicting seed → one `job-sources-seed-conflict` error with the same fields (unchanged); a throwing seed → caught and reported on `job-catalog-seed-on-read` (unchanged).
- **Trust:** a future seed fix cannot compile in one wiring and silently miss the other; the next person sees one definition instead of two look-alike closures.

## Acceptance

- Red-first test fails before the change and passes after; `pnpm vitest run server/jobCatalogRoutes.test.ts server/publicMcp.test.ts` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- On main after merge: `reconcileSeededJobSources(` and `job-sources-seed-conflict` each appear once in `server/jobCatalogRoutes.ts`, both `sourceLookupWithSeed(` call sites pass the named helper, and no inline seed closure remains.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5842 (body and timeline, 27 Dec 2026 02:32Z); PR #5841 (merge `91dc60d58`); `server/_core/index.ts:448,476`; `server/jobCatalogRoutes.ts:979-1010,1019-1058,1063-1100`; `server/jobSources/seed.ts:112`; `server/jobCatalogRoutes.test.ts:656-700`; `server/publicMcp.test.ts:341-359`.
- D-448 (AGENT-PUBLIC-mcp), D-443, D-153, D-434 (D-437), D-200, D-085.

## Status

- JOBS-catalog-seed-one-helper: in progress — Kimi k3.1 pro · 2393 — 2026-12-27 — branch agent/queue/jobs-catalog-seed-one-helper.
- JOBS-catalog-seed-one-helper: done — b7b63c1ec — Kimi k3.1 pro · 2393 — 2026-12-27 — branch agent/queue/jobs-catalog-seed-one-helper. Red-first pin in server/jobCatalogRoutes.test.ts failed (`reconcileSeededJobSources(` twice) and passes with one shared `seedAuthoritativeJobSources()` helper passed to both `sourceLookupWithSeed` calls; focused server/jobCatalogRoutes.test.ts + server/publicMcp.test.ts 142/142; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 33,398 passed / 70 skipped with 3 macOS-host git tests failing alone (scripts/branchHygiene.test.ts, scripts/syncClone.test.ts, scripts/syncTidy.test.ts), 2 load flakes that pass focused (server/publicMcp.test.ts rate-limit, server/seekerAgentOutcomes.test.ts) and decisionIdAssign pending-file failure from main; exact-head CI is the gate. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
- JOBS-catalog-seed-one-helper: done — DeepSeek V4.1 Flash 1214 · 9da4 — 2026-12-27 — takeover to land PR #5922; merged origin/main into branch (c00ba909d), resolved the docs/plans/assignments.json modify/delete conflict by taking main's D-1267 deletion, row file docs/plans/rows/1592-JOBS-catalog-seed-one-helper.json set to done; red-first re-checked (pre-fix source matches `reconcileSeededJobSources(` and `job-sources-seed-conflict` twice each, fixed source once each); focused server/jobCatalogRoutes.test.ts + server/publicMcp.test.ts 142/142; `pnpm check` 0, token audit, migration lint, deploy triggers and row canonical OK; exact-head CI is the gate.

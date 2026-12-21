# SEARCH-discovery-novalue-snak: company discovery fails for any Wikidata entity with a novalue/somevalue claim (Nvidia returns 0 jobs and no company)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-discovery-novalue-snak` / Tier 2 |
| Lane / branch | `search-discovery-novalue-snak` / `agent/queue/search-discovery-novalue-snak` |
| Packet | `docs/plans/SEARCH-discovery-novalue-snak.md` |
| Depends on | none |
| Tracked issue | none open (D-500/D-174 gap, filed with this packet) |
| Checked | main `da1f38fef`, D-999 |

## Why

`GET https://skipwait.me/api/companies/search?q=nvidia` answers `{"companies":[],"discovered":[],"discoveryState":"degraded","discoveryDegradedReason":"unavailable"}`, and `GET https://skipwait.me/api/search?q=nvidia&offset=0` answers `kind: "job-title"`, `total: 0`, `companies: []`, `discovered: []`, `discoveryState: "degraded"` — live 21 Dec 2026 (API `551a1bebf`, main `da1f38fef`). Every other top-employer query tested (google, amazon, microsoft, meta, intel, ey, ola, stripe, openai, tesla, netflix, apple) answers `discoveryState: "ok"`; only `nvidia` is degraded.

Reproduced locally on main `da1f38fef` with the repository's own `discoverCompanies("nvidia")`: it returns `{ degraded: true, reason: "upstream", companies: [] }` after every upstream fetch answered 200. The cause is the strict entity schema in `server/companyDiscoverySources.ts:13,16`: `itemMainsnak` and `textMainsnak` require `datavalue`, but Wikidata entity `Q182477` (Nvidia) has a `P749` (parent organization) claim with `snaktype: "novalue"` and no `datavalue`. `entitiesSchema.parse` throws `Invalid input: expected object, received undefined` at `mainsnak.datavalue`, so `readDiscoveryEntities` (`:58-66`) throws, `addEntities` throws, the Wikipedia fallback returns nothing, and `discoverCompanies` returns the degraded upstream answer. The consumers in `server/companyDiscoveryRanking.ts:42-61,132-137` already read `claim.mainsnak.datavalue?.value` with optional chaining, so only the schema is wrong.

## What to build (`owns`)

- **`server/companyDiscoverySources.ts`**: make `datavalue` optional in `itemMainsnak` (`:13`) and `textMainsnak` (`:16`) (`z.object({ value: ... }).passthrough().optional()`) so a `novalue`/`somevalue` snak on P31/P749/P137/P856/P154 is skipped instead of failing the whole entity batch; keep every other schema rule, the 4 s timeout, the cache, the breaker and the degraded answers unchanged.
- **`server/companyDiscoverySources.test.ts`** (red first): an entity batch with a `P749` `snaktype: "novalue"` claim parses and keeps the other claims; a fixture with a novalue claim on one entity answers `degraded: false` with the company; a 429/5xx still throws and degrades as today.
- **`server/companyDiscovery.test.ts`**: a red-first case where one entity in the batch has a novalue claim and discovery still returns the company (not degraded).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1338-SEARCH-discovery-novalue-snak.json`** and **`docs/plans/assignments.json`**: row state only.

No schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker searching a company:** "nvidia" (and any company whose Wikidata entity carries a novalue/somevalue claim) answers the company and its jobs instead of 0 jobs and a degraded read.
- **Truth:** a real upstream failure still answers `degraded` with its reason; a novalue claim is not an upstream failure.
- **No new cost or risk:** one optional field in two Zod schemas; no new fetch, cache or breaker change.

## Acceptance

- Red-first `server/companyDiscoverySources.test.ts` and `server/companyDiscovery.test.ts`; affected discovery suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, `GET https://skipwait.me/api/companies/search?q=nvidia` answers `discoveryState: "ok"` with `Nvidia` / `nvidia.com`, and `GET https://skipwait.me/api/search?q=nvidia&offset=0` answers `kind: "company-name"` with the company and its jobs.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 21 Dec 2026 (API `551a1bebf`, main `da1f38fef`): `GET https://skipwait.me/api/companies/search?q=nvidia` (`discoveryState: "degraded"`, `discoveryDegradedReason: "unavailable"`), `GET https://skipwait.me/api/search?q=nvidia&offset=0` (`kind: "job-title"`, `total: 0`); controls google/amazon/microsoft/meta/intel/ey/ola/stripe/openai/tesla/netflix/apple `discoveryState: "ok"`.
- Local reproduction on main `da1f38fef`: `discoverCompanies("nvidia")` → `{ degraded: true, reason: "upstream", companies: [] }`; every upstream fetch 200; `readDiscoveryEntities` throws `Invalid input: expected object, received undefined` at `mainsnak.datavalue`; Wikidata `Q182477` `P749` `snaktype: "novalue"`; with `datavalue` optional, `discoverCompanies("nvidia")` → `{ degraded: false, companies: [{ name: "Nvidia", domain: "nvidia.com" }] }`.
- Code: `server/companyDiscoverySources.ts:13,16,58-66`; `server/companyDiscoveryRanking.ts:42-61,132-137`; `server/companyDiscovery.ts:260-330`.
- D-500, D-174, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-discovery-novalue-snak: done — cfbb46a88 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · b3f2 — 2026-12-21 — branch agent/queue/search-discovery-novalue-snak. `server/companyDiscoverySources.ts` makes `datavalue` optional in `itemMainsnak` and `textMainsnak` so a novalue/somevalue snak on P31/P749/P137/P856/P154 is skipped and every present datavalue keeps its strict shape. Red-first `server/companyDiscoverySources.test.ts` and `server/companyDiscovery.test.ts` failed 4 on `mainsnak.datavalue` before the fix and pass 68/68 after; full vitest 29,076 passed with only the 3 known macOS script failures (`branchHygiene`, `syncClone`, `syncTidy`) and one parallel-env flake (`publicMcp` 21/21 alone); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; real-source `discoverCompanies("nvidia")` returns `{ name: "Nvidia", domain: "nvidia.com" }` with `degraded: false`. PR open; landing held while live release 52855520 has red light 7 (D-212), live readback pending.

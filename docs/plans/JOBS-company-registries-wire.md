# JOBS-company-registries-wire: the built company-registry lookup never runs

| Field | Value |
|---|---|
| Task / tier | `JOBS-company-registries-wire` / Tier 2 |
| Lane / branch | `jobs-company-registries-wire` / `agent/queue/jobs-company-registries-wire` |
| Packet | `docs/plans/JOBS-company-registries-wire.md` |
| Checked | main `8cbd28744`, D-999 |
| Depends on | none (`JOBS-company-registries` is done) |

## Why

`JOBS-company-registries` (D-609, PR merged 2026-12-19, row `done`) built the open company-registry
lookup — GLEIF LEI (CC0), SEC EDGAR and UK Companies House — "as sources of legal names, countries
and official domains for directory companies and discovery candidates; never a source of jobs"
(`docs/plans/JOBS-engine.md` §3.18). The lookup is never called and its key is not wired:

- **Nothing calls the lookup.** `server/companyRegistries.ts:24` exports
  `REGISTRY_SOURCES = ["gleif", "sec-edgar", "companies-house"]`, `:286` `rankRegistryCompanies` and
  `:329` `lookupCompanyRegistries`, but `grep -rn "lookupCompanyRegistries|rankRegistryCompanies|companyRegistries"`
  matches only the module and `server/companyRegistries.test.ts`. No directory, discovery, admin
  import or sync path calls it.
- **The Companies House key is not declared or forwarded.** The packet §3.18 names the runtime
  secret `COMPANIES_HOUSE_API_KEY` ("declared and forwarded like `USAJOBS_API_KEY`"), but
  `.env.example`, `src/worker.ts` and `server/configContract.test.ts` do not mention
  `COMPANIES_HOUSE_API_KEY` (nor `USAJOBS_API_KEY`); the owner's key on the cloud environment
  cannot reach the container.
- **The packet's own status records no wiring.** `docs/plans/JOBS-engine.md:321` reports the
  module, its tests and a live probe only; no row or pull request has picked up the wiring.

No open row or pull request covers it: `JOBS-company-registries` is done, `JOBS-official-feeds-wire`
(D-999) is the separate JobTech feed wiring, `COMPANY-directory-create-path` (D-573) is the admin
bulk import, and open PRs checked 21 Dec 2026 have no registry wiring.

## What to build (`owns`)

- **`server/companyRegistries.ts`** (only if a contract fix is needed) and its caller: wire
  `lookupCompanyRegistries` / `rankRegistryCompanies` into the company directory/discovery path the
  packet §3.18 names — a company-name lookup that returns legal name, country, official domain,
  status and record URL for directory companies and discovery candidates, never jobs. Use the
  existing `COMPANIES_HOUSE_API_KEY` env name and `REGISTRY_USER_AGENT`; keep the 5-second timeout,
  Zod validation, per-source failure isolation and `no_key` behaviour.
- **`.env.example`, `src/worker.ts`, `server/configContract.test.ts`**: declare
  `COMPANIES_HOUSE_API_KEY` (blank, secret, server-only) and forward it in the container
  allowlist, pinned by the config-contract test; add `USAJOBS_API_KEY`/`USAJOBS_USER_AGENT` only if
  the same change needs them (they stay unused while USAJOBS is not cleared).
- **The caller surface**: the admin company import (`server/companyDirectoryImport.ts`) or the
  company discovery/directory read that the packet names — show the registry match beside the
  typed name/domain so an admin or the discovery sweep can confirm the legal name, country and
  official domain before a company is created; never auto-create a company from a registry answer
  alone.
- **Red-first tests**: `server/companyRegistries.test.ts` (existing), the caller's test (a lookup
  returns the ranked registry companies and the caller uses them; a failed source degrades; no key
  makes Companies House `no_key`), `server/configContract.test.ts` (the key is declared and
  forwarded), and the admin/discovery surface test.
- **Docs**: update `docs/plans/JOBS-engine.md` §3.18 Status (wiring done) and this packet's Status.
- **Proof**: focused Vitest files, `pnpm check`, design-token audit, migration lint, deploy-trigger
  check, `pnpm build`, and a live readback after deploy (the caller shows a registry match for a
  known company; Companies House stays `no_key` until the owner's key is set).

## Never

- Read a job board from a registry (the registries are never a source of jobs).
- Auto-create or overwrite a company from a registry answer alone; keep the D-573 import rules
  (unresolvable domain rejected, taken domain/slug skipped).
- Add a schema, migration, switch, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

Shares `server/companyDirectoryImport.ts`, `server/companyDirectoryRoutes.ts` and
`server/companyDiscovery.ts` with the open company rows; whoever lands second merges current main
and keeps both changes.

## Status

- `JOBS-company-registries-wire`: in progress — new-provider-19/deepseekv4.1-flash-1214 · d964 — 2026-12-21 — branch agent/queue/jobs-company-registries-wire — [PR #4324](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4324) open at `eba26d29f` (merged origin/main): `server/companyDirectoryImport.ts` asks `lookupCompanyRegistries` for each row the plan would add and carries `registryMatches` (ranked legal name, country, official domain, status, record URL), `registryDegraded` and `registrySources` beside the typed name and domain; a failed source or a missing key degrades honestly, a lookup that throws never changes the decision, and a registry answer never creates a company. `COMPANIES_HOUSE_API_KEY` is declared blank in `.env.example`, forwarded in `src/worker.ts` and pinned in `server/configContract.test.ts`. Focused tests 81/81 (9 red first), `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` clean; PR required CI green. Landing is held by the red live release (D-212/D-520 (5), incident #4262); deploy and live readback pending release.
- `JOBS-company-registries-wire`: todo — verification re-sync (D-986) — new-provider-18/deepseekv4.1-flash-1214 · 2204 — 2026-12-24 — [PR #4324](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4324) (head `451b6171d`, merged as `ef8715fd9` on 21 Dec 2026) is an ancestor of main `5b8095b50` and of the live web/API SHA `21c4f7e71` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`). Passed: code read on main — `server/companyDirectoryImport.ts:20,99` calls `lookupCompanyRegistries` and each plan row carries `registryMatches`, `registryDegraded` and `registrySources` (`:41-45,55-79`); `COMPANIES_HOUSE_API_KEY` is declared blank in `.env.example:493`, forwarded in `src/worker.ts:24` and pinned in `server/configContract.test.ts:656-663`; `docs/plans/JOBS-engine.md` §3.18 Status records the wiring. Focused tests on main: `server/companyRegistries.test.ts` 18/18, `server/companyDirectoryImport.test.ts` 17/17, `server/configContract.test.ts` 53/53 (including the two `COMPANIES_HOUSE_API_KEY` tests; the main checkout's untracked `.mimosa/` hook-state files made its tree walk flake with ENOENT, so the 53/53 ran in the clean task worktree). Live signed-out `POST https://skipwait.me/api/admin/companies/import` answers 401 `{"error":"Sign in to continue"}` (admin-gated). Remaining leg NOT met: the live readback after deploy (the caller shows a registry match for a known company; Companies House stays `no_key` until the owner's key is set) needs a signed-in administrator session on production — the route calls `requireAdmin`, the owner holds the admin login, no live QA mode calls `/api/admin/companies/import`, and the admin demo password is a repository secret no session holds (D-373 (3)). Row stays `todo` with `needsAccess: "admin-session"` (D-1028). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- `JOBS-company-registries-wire`: todo — D-1200000000 (CEO review, D-085, D-515 stand-in — board's red, blocked and re-sync rows) — 2026-12-31 — `needsAccess: "admin-session"` removed and `dependsOn: ["QA-admin-jobs-readback"]` added: the fixed QA admin demo (`admin@reviewer.skipwait.me`, D-542) signs in with the admin role in the manual-dispatch Live QA modes `admin-ops` and `admin-flow-health` (done 25 Dec 2026; live dispatch `51752213113` passed) and `POST /api/admin/companies/import` gates on `role === "admin"` (`server/companyDirectoryRoutes.ts:155`); the live import-preview readback is owned by `QA-admin-jobs-readback`. No runtime change.
- `JOBS-company-registries-wire`: todo — verification re-sync (D-986) — DeepSeek · 54bf — 2026-12-31 — branch `agent/architect/jobs-company-registries-wire` on main `2d8928c826`; live API/web `b6953ef314b6c9b04ab7c4751bc0c89ddba584a1` (GET /api/health/ready commitSha and home meta git-commit). **Passed:** PR #4324 merge `ef8715fd9` is an ancestor of main and of live `b6953ef314`; code read on main — `server/companyDirectoryImport.ts:20,41-79` calls `lookupCompanyRegistries` and each plan row carries `registryMatches`, `registryDegraded` and `registrySources`; `COMPANIES_HOUSE_API_KEY` is declared blank at `.env.example:524`, forwarded at `src/worker.ts:27` and pinned at `server/configContract.test.ts:717-723`; focused tests on this branch: `server/companyRegistries.test.ts` 18/18 and `server/companyDirectoryImport.test.ts` 17/17 (35/35); live signed-out `POST https://skipwait.me/api/admin/companies/import` answers 401 `{"error":"Sign in to continue"}` (admin-gated). **Not passed:** the live signed-in admin preview readback (a known company's plan row shows a registry match; Companies House stays `no_key` until the owner's key is set) still needs an administrator session; under D-1200000000 that leg is owned by `QA-admin-jobs-readback` (`dependsOn`, not done). Row stays `todo`; per D-1209 the branch moves to the fresh carrier `agent/queue/jobs-company-registries-wire-20261231`. No runtime change.
- JOBS-company-registries-wire: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 0fd8 — 2026-12-31 — branch agent/queue/jobs-company-registries-wire-20261231 (build-ahead of QA-admin-jobs-readback, D-315) — the code is already on main (PR #4324 merge `ef8715fd9`, ancestor of main `941c84a3d0` and of live API/web `699d81f35d`, builtAt 2026-12-31T04:55:22.351Z): `server/companyDirectoryImport.ts:20,99` calls `lookupCompanyRegistries` and plan rows carry `registryMatches`/`registryDegraded`/`registrySources`; `COMPANIES_HOUSE_API_KEY` is blank at `.env.example:524`, forwarded at `src/worker.ts:27`, pinned at `server/configContract.test.ts:717-724`. Focused tests on this branch: `server/companyRegistries.test.ts` 18/18, `server/companyDirectoryImport.test.ts` 17/17, `server/companyDiscovery.test.ts` and `server/configContract.test.ts` — 141/141 across the 4 files; signed-out `POST https://skipwait.me/api/admin/companies/import` answers 401 `{"error":"Sign in to continue"}`. Nothing further is buildable inside this row's owns: the remaining live signed-in admin preview readback (a known company's plan row shows a registry match; Companies House stays `no_key` until the owner's key is set) needs the admin-session Live QA mode owned by `QA-admin-jobs-readback` (row 1200000000, `todo`; owns `.github/workflows/live-qa.yml` and `scripts/live-qa-admin-jobs.mjs`), so this build-ahead stops here: row stays `todo`, draft PR holds this status note only, nothing landed or marked done.
- `JOBS-company-registries-wire`: done — DeepSeek · 38fb (takeover) — 2026-12-31 — branch `agent/queue/jobs-company-registries-wire-20261231`. Live readback MET by the manual-dispatch Live QA run [52916190180](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52916190180) (`workflow_dispatch` mode `admin-jobs-readback`, job `admin-jobs-readback` success, started 2026-12-31T06:29:56Z on main `d16223a75f`, release api/web `922c9f57b871e6dae5a59dc2ab6874b64129dac2`; redacted artifact `live-qa-admin-jobs-readback-922c9f57b871e6dae5a59dc2ab6874b64129dac2`): signed in as the fixed QA admin demo (signIn ok, `identityVerified: true`); `POST /api/admin/companies/import` with the known company `Nike` / `nike.com` and `apply: false` answered 200, decision `add`, `registryMatches` 8, `registryDegraded` false, `registrySources` gleif ok / sec-edgar ok / companies-house ok (the owner's key is set in production, so `no_key` was not observed), `problems: []`. PR #4324 merge `ef8715fd9` and `922c9f57` are ancestors of main; the code read on main (`server/companyDirectoryImport.ts:20,99`, `.env.example:524`, `src/worker.ts:27`, `server/configContract.test.ts:717-724`) and the focused tests stand as recorded above. Row `done`; takeover noted; no runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

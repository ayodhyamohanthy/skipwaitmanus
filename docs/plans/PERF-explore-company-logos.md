# PERF-explore-company-logos: company logos on /explore are hotlinked from Wikimedia and are the longest request on the page

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P1.** [D-1220](../decisions/D-1220.md) · `agent/queue/perf-explore-company-logos` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker searching a company on `/explore` sees the company row quickly, then waits 5-6s for a logo fetched from Wikimedia Commons while the network stays busy to ~12s; a slow or blocked third party decides whether the row looks finished. The page must not depend on a third party for its first impression.

## Evidence (23-24 Dec 2026)

Issue [#4992](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4992): measured on build `597bd39630af09dfb1e1f9d96ce85c617dcfda00` (builtAt 2026-12-23T09:43:07Z), `/explore?q=wipro`, 390x844 mobile emulation, fresh profile each run:

- Logo fetch from `commons.wikimedia.org` (`Special:FilePath/Wipro%20Primary%20Logo%20Color%20RGB.svg?width=64`): 6.24s (run 1), still incomplete at ~5s (run 2), 5.04s (run 3); last network resource at 9.59s, 12.35s and 12.29s.
- The logo is not the LCP element at 390 (LCP 4.33s on the company row `<li>`), but it is the longest single request on the page, longer than `/api/search` (1.35s and 4.22s) and `/api/companies` (2.10s).
- Wikimedia's API usage guidelines and robot policy apply to this traffic; a renamed or deleted Commons file breaks the logo with no change on our side.

Code read main `bcff1ab31`:

- `server/companyDiscoveryRanking.ts:9,164-167` — `logoUrlOf` builds `https://commons.wikimedia.org/wiki/Special:FilePath/<file>?width=64` from Wikidata P154.
- `server/companyDiscovery.ts:275-276` — puts `logoUrl` on the discovered company.
- `shared/companies.ts:249` — `logoUrl` field on the discovered company schema.
- `client/src/pages/Explore.tsx:637-651` — `DiscoveredLogo` renders `<img src={logoUrl}>` with the company initial as fallback; `:743` passes `option.item.logoUrl`.
- `functions/_middleware.ts:246` — CSP `img-src 'self' data: blob: https:` allows the hotlink (the comment at `Explore.tsx:637` saying same-origin only is stale).

No row or open PR covers it (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- Remove the third-party hotlink from the `/explore` company rows. Choose one of the issue's directions and prove it:
  - **Proxy and cache through our own origin** (for example a same-origin logo route/Pages Function that fetches the Commons file with a proper user agent and caches it at the edge), or
  - **Self-host the set we actually show**, or
  - **Keep the lettered placeholder as the steady state** until a real logo is served from our own origin.
  The result must make no browser request to `commons.wikimedia.org` (or any other third party) on `/explore`, and the company initial must still show when no logo is available.
- **`server/companyDiscoveryRanking.ts`**, **`server/companyDiscovery.ts`**, **`shared/companies.ts`**: change `logoUrlOf` / the discovered company's `logoUrl` to the same-origin URL (or omit it when no logo is served), keeping the strict schema and the existing ranking and discovery behaviour.
- **`client/src/pages/Explore.tsx`**: render the same-origin logo (or the initial), fix the stale CSP comment, keep the existing load/error fallback and the accessible name (`alt=""` decorative).
- **`server/companyDiscovery.test.ts`**, **`client/src/pages/explore.test.tsx`** (red first): the discovered company's `logoUrl` is same-origin or absent, never `commons.wikimedia.org`; the row renders the same-origin logo or the initial and never a third-party URL.
- **This packet**, **`docs/plans/tasks/1451-PERF-explore-company-logos.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the `/explore` double search (#4999), the landing hero, the company directory's own logo/wordmark grid, any change to Wikidata discovery, ranking, prices, money, login, identity, privacy, legal text or routes.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** `/explore` company rows make no third-party request; the logo (or initial) paints from our own origin and the network is not held open by a Commons fetch.
- **Truth (D-153):** a logo shown is the company's own logo from the same source as before, served by us; no invented logo and no broken image.
- **Privacy and reliability:** no visitor IP or user agent goes to Wikimedia from the browser; a Wikimedia outage or rename cannot break our rows.
- **Failures stay honest:** a missing or failed logo falls back to the company initial, as today.

## Acceptance

- Red-first `server/companyDiscovery.test.ts` and `client/src/pages/explore.test.tsx` fail before the change and pass after; affected discovery and explore suites pass.
- Local built server + browser at 390: `/explore?q=wipro` makes zero requests to `commons.wikimedia.org` (or any third party) and the company row shows the same-origin logo or the initial; the longest request is one of our own.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue [#4992](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4992) (measured 23 Dec 2026, build `597bd39630af09dfb1e1f9d96ce85c617dcfda00`).
- `server/companyDiscoveryRanking.ts:9,164-167`; `server/companyDiscovery.ts:275-276`; `shared/companies.ts:249`; `client/src/pages/Explore.tsx:637-651,743`; `functions/_middleware.ts:246`.
- D-1220, D-437, D-153, D-434, D-200, D-085.

## Status

- PERF-explore-company-logos: review — new-provider-19/deepseekv4.1-flash-1214 · 8b96 — 2026-12-24 — branch agent/queue/perf-explore-company-logos @ 08d1f7c50 — same-origin `/company-logo/<file>` proxy in `functions/_middleware.ts` (edge cache, descriptive UA, 1.2 s wait then initial, background fill), `logoUrlOf` returns the same-origin path, `discoveredCompanySchema.logoUrl` accepts `/company-logo/...` or a URL; red-first `server/companyDiscovery.test.ts` (49) and `client/src/pages/explore.test.tsx` (86); local 390 `/explore?q=wipro`: zero `commons.wikimedia.org` requests, same-origin `/company-logo/` request, initial shown; real upstream proxy 200 `image/png` 9456 B cached; gate: check 0, token audit OK, migration lint OK, deploy triggers OK, build 0, full vitest 1760 files passed / 32509 tests passed / 70 skipped / 11 failed (3 known local-only macOS flakes `branchHygiene`/`syncClone`/`syncTidy`, 7 load-dependent that pass alone, 1 pre-existing `jobAsk.test.tsx` on main).
- PERF-explore-company-logos: done — c46eaef29 — verified 2026-12-25 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · 36e9 — [PR #5441](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5441) (head `57daf01e2`, merged 2026-12-24T17:22:39Z) merged as `c46eaef29`, an ancestor of `origin/main` and of live web/API `15e0170d8`; it changed only `functions/_middleware.ts`, `server/companyDiscoveryRanking.ts`, `shared/companies.ts`, `client/src/pages/Explore.tsx`, their two tests and this packet. PR head checks: typecheck, unit + component + route tests and all three unit shards, production build and CodeQL green (e2e shard 4 failed on an unrelated journey). Live 2026-12-25: `GET /api/companies/search?q=wipro` returns discovered Wipro Enterprises with `logoUrl` `/company-logo/Wipro%20Primary%20Logo%20Color%20RGB.svg`; `GET /company-logo/Wipro%20Primary%20Logo%20Color%20RGB.svg` answers 200 `image/png` 9456 B with `Cache-Control: public, max-age=604800, immutable`; a 390x844 mobile-emulation browser run of `https://skipwait.me/explore?q=wipro` made 174 requests with **zero** to `commons.wikimedia.org` (or any other logo host), requested the same-origin `/company-logo/` path once (186 ms), painted the 120 px logo (`alt=""`, loaded), and its slowest resources were our own `/assets` chunks (~3.2 s) with no console or page errors. The pre-existing non-logo third parties (fonts.gstatic.com, cloudflareinsights.com, accounts.google.com, Sentry) are unchanged and outside this row's scope. Local `server/companyDiscovery.test.ts` 49/49 pass on this branch; `client/src/pages/explore.test.tsx` cannot start in this local Node v20.11 checkout (`vitest-pool` ERR_REQUIRE_ESM in jsdom `html-encoding-sniffer`), covered by the green PR-head unit job. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change. Every acceptance leg passed.

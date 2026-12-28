# P0-company-seo-resolver-cpu: the company SEO identity resolver rebuilds the directory index on every request

| Field | Value |
|---|---|
| Task / tier | `P0-company-seo-resolver-cpu` / Tier 2 |
| Lane / branch | `p0-company-seo-resolver-cpu` / `agent/queue/p0-company-seo-resolver-cpu` |
| Packet | `docs/plans/P0-company-seo-resolver-cpu.md` |
| Checked | main `a4f3ebfaa`, D-1128 |
| Depends on | none |

## Why

`server/companySeoService.ts` resolves identity with `resolveCompanySeoIdentity`, which
validates the whole directory and builds its slug and domain maps per call; the refresh
recheck does the same. The 60-second directory cache in `server/companySeoRoutes.ts` caches
the rows, not the indexes, so every distinct company page pays the build again.

Measured locally on the repository resolver, 875 synthetic directory records and 316
distinct lookups: 1,227.5 ms median total rebuilding each time, 5.8 ms with one resolver per
view, identical results. This is serial CPU on the container that also serves the API and
the cron. The benchmark is synthetic and does not by itself explain any production 503.

A local patch exists on branch `local/company-seo-directory-resolver` (reuse the resolver
while the directory view is unchanged, rebuild on replacement) and is the intended starting
point; it has not been merged or pushed.

## What to build

- Reuse one validated resolver while a directory view is unchanged, in lookup, refresh
  recheck and publication; rebuild when the view is replaced.
- Keep live presence, demand and snapshot freshness uncached.
- A regression test proving a replacement view enforces a newly hidden slug and alias.

## Done when

The benchmark gap is gone in a test that fails before the change, and the company SEO,
directory and edge suites stay green.

## Status

- P0-company-seo-resolver-cpu: done — a97f1e7fe — DeepSeek V4.1 Flash 1214 · 9291 — 2026-12-23 — branch agent/queue/p0-company-seo-resolver-cpu.
- Implementation: `createCompanySeoResolverCache()` in `shared/companySeo.ts` keeps one validated resolver per directory records array (a WeakMap, so a replaced view releases its resolver); `server/companySeoService.ts` uses it in lookup (cached and fresh views), the refresh recheck (`stillCurrent`) and publication pages. Presence, demand and snapshot freshness stay uncached.
- Red-first tests: `shared/companySeo.test.ts` (cache reuses one resolver while the array is unchanged; a replacement array hides a slug or alias) and `server/companySeoService.test.ts` (repeated lookups/publications against one view validate once; a replacement view enforces a newly hidden slug and alias) fail 3/3 before the change and pass after; the 11 company SEO, directory, edge and sitemap suites pass 394/394.
- Benchmark (875 records, 316 distinct lookups, 5 runs): 940.2 ms median rebuilding per lookup vs 0.6 ms with one resolver per view, identical results.
- Gate: `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

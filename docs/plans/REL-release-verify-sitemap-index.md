# REL-release-verify-sitemap-index: release smoke accepts the sitemap index instead of failing "no <urlset>"

| Field | Value |
|---|---|
| Task / tier | `REL-release-verify-sitemap-index` / Tier 2 (release verification truth) |
| Lane / branch | `rel-release-verify-sitemap-index` / `agent/queue/rel-release-verify-sitemap-index` |
| Depends on | none |
| Tracked issue | [#3348](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3348) |
| Checked | origin/main `e13ee6dff`, live API `ccdd7b18f`, live web `b575df0a3`, D-598 |

## Why

After every deploy `scripts/release-smoke.mjs` verifies the live release and opens one
"Release not verified" incident on failure (`REL-release-verify`, D-212). Since the sitemap was split into an
index (D-545), its `/sitemap.xml` check fails every time it reads the live answer:

- Live `GET https://skipwait.me/sitemap.xml` (18 Dec 2026, 17:36 UTC) answers `200
  application/xml; charset=utf-8`, `cache-control: public, max-age=3600`, with a
  `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` listing
  `https://skipwait.me/sitemap-pages.xml` and `https://skipwait.me/sitemap-jobs.xml`; there is no
  `<urlset>` in the body.
- Both children answer `200` with a real `<urlset>`: `/sitemap-pages.xml` is 38,733 bytes with 226
  `<url>` entries; `/sitemap-jobs.xml` is 3,940,837 bytes with 19,916 `<url>` entries.
- `scripts/releaseSmokeCore.mjs:132` `checkSitemap(response)` fails with `no <urlset>` whenever
  `/<urlset[\s>]/` does not match the `/sitemap.xml` body; `scripts/release-smoke.mjs:96,106` fetches
  only `${base}/sitemap.xml` and passes it to `checkSitemap`. `scripts/releaseSmoke.test.ts:83-85` pins
  only `<urlset>` 200 as a pass, HTML 200 and 500 as failures.
- `SEARCH-job-pages-pages` (D-545) merged as PR #2939 (`d6ec58745`) at 15:38:42 UTC on 18 Dec:
  `server/sitemapRoutes.ts:252-255` answers the index with `/sitemap-pages.xml` and
  `/sitemap-jobs.xml`, `:258-259` serves those two children from the API container, and
  `src/worker.ts:98` plus the `skipwait.me/sitemap*.xml` routes in `wrangler.jsonc` send all three
  paths to the container.
- `deploy-api.yml` run 50343618842 for API `ccdd7b18f` completed at 17:21:40 UTC. Release verify run
  50348598275 at 17:22:33 UTC still passed while the edge cache (`max-age=3600`) held the old
  `<urlset>`; run 50349048050 at 17:24:54 UTC (deployed `b575df0a3`) and run 50349767274 at
  17:28:46 UTC then failed, each with exactly one check red:
  `FAIL  /sitemap.xml answers — no <urlset>` (every other check passed: home serves the web
  release, `/api/health` serves the API release, ready, latency, catalog 9 keys, signed-out 401,
  administrator redirect 302, and all ten public pages load clean).
- Issue #3348 "Release not verified: b575df0a" (labels `incident`, opened 17:26:30 UTC, one comment
  with the second failure) is open and nothing in the queue or open pull requests covers it:
  `REL-release-verify-settle` (D-551, todo) is about verifying the settled release; `P0-2835-sitemap-scan`
  (done) was the sitemap round-trip cost; the deploy-window 404 chunks are `QA-live-deploy-settle`.

Nothing a visitor sees is broken: the index and both children answer correctly. The defect is that the
release verifier no longer recognises a valid sitemap answer, so every release verify after a cache
turnover is red, each deploy opens another "Release not verified" incident, and the release-verified
lights (D-212) cannot stay green.

## What to build (`owns`)

- **`scripts/releaseSmokeCore.mjs`** `checkSitemap`: keep `<urlset …>` 200 as a pass, and also pass a
  `<sitemapindex …>` 200 whose body lists at least one same-origin child sitemap (`<loc>` starting with
  `http://` or `https://` and ending in `.xml`, never a foreign-origin host or a non-XML file). Fail an
  index with no child `<loc>` (`no child sitemap`) and an index with a child on another host
  (`foreign sitemap child`). Keep transport-failure and non-200 handling and the check name
  `/sitemap.xml answers` unchanged, so the incident body and existing pins keep their meaning.
- **`scripts/releaseSmoke.test.ts`**: red-first pins — existing `<urlset>` 200 passes; a
  `<sitemapindex>` 200 naming `/sitemap-pages.xml` and `/sitemap-jobs.xml` passes; an index with no
  `<loc>` fails; an index naming only a foreign-origin child fails; HTML 200 and 500 fail as today.
- **This packet**: Status line and evidence.

The release smoke still fetches only `/sitemap.xml` (one request; the 3.9 MB jobs sitemap is not
fetched on every verify run). No other file changes.

## 10/10 precheck (D-437)

- **Truth:** the check passes exactly the sitemap answers the live site serves — a single urlset or
  the two-child index that names only this host — and still fails a missing, foreign or malformed one.
- **Any release:** the operator reads one green `/sitemap.xml answers` line in the release-verify
  output, and a real sitemap break still turns it red.
- **No cost or block risk:** one pure predicate, no new request, table, route, switch or dependency;
  the release-verify workflow and its settle wait are unchanged.
- **Privacy:** only the public sitemap body is read.

## Acceptance

- Red-first `scripts/releaseSmoke.test.ts` passes; `pnpm check`, `git diff --check`,
  `queueJsonCanonical --check` and `decision-id-check` pass; required CI green on the exact head.
- After merge, the next release verify passes on the live release and issue #3348 closes on its own
  when a later matching live verify passes (D-409, D-547); the incident body's failing line turns
  green.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- Live reads on 2026-12-18: `https://skipwait.me/sitemap.xml` (200, `<sitemapindex>`),
  `/sitemap-pages.xml` (200, `<urlset>`, 226 urls), `/sitemap-jobs.xml` (200, `<urlset>`, 19,916
  urls), `/api/health/ready` (`ccdd7b18f`).
- Actions: release-verify runs 50349048050 and 50349767274 (fail `no <urlset>`), 50348598275
  (pass), deploy-api run 50343618842 (`ccdd7b18f`, completed 17:21:40 UTC), PR #2939
  (`d6ec58745`, merged 15:38:42 UTC).
- Issue #3348; `scripts/releaseSmokeCore.mjs:132`, `scripts/release-smoke.mjs:96,106`,
  `scripts/releaseSmoke.test.ts:83-85`, `server/sitemapRoutes.ts:252-259`, `src/worker.ts:98`,
  `wrangler.jsonc` sitemap routes.
- D-212, D-240, D-545, D-547, D-409, D-551, D-434, D-437.

## Status

- REL-release-verify-sitemap-index: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-18 — branch
  agent/queue/rel-release-verify-sitemap-index.
- Evidence: red-first `scripts/releaseSmoke.test.ts` failed on the new index pins (`no <urlset>` for a
  valid index and for an empty index); `checkSitemap` now accepts a `<urlset>` 200 or a
  `<sitemapindex>` 200 whose every `<loc>` is an absolute `http(s)` `.xml` URL on the expected host
  (`SITEMAP_ORIGIN` = `https://skipwait.me`, optional second argument), failing `no child sitemap`,
  `foreign sitemap child`, `invalid sitemap child` and `non-XML sitemap child`; focused
  `scripts/releaseSmoke.test.ts` 58/58 pass, and the live index body formats as
  `PASS  /sitemap.xml answers — status 200, sitemap index (2 children)`.

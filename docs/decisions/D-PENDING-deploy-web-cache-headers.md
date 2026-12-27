---
id: D-PENDING
date: 2026-12-27
status: active
affects: DEPLOY-web-cache-headers
---
**Register `DEPLOY-web-cache-headers`: `/sw.js`, `/sw-prefetch.js` and hashed `/assets/*` are served by Cloudflare Pages' default `cache-control: public, max-age=14400, must-revalidate` because `client/public/_headers` carries no rules for them — a browser can keep an old service-worker script for up to four hours and hashed assets revalidate every four hours instead of caching immutable for a year; add the three `_headers` rules and leave the owner's web-target policy untouched (#5774; changeable; rated 7/10).**

CEO review under D-085, D-153, D-437, D-434 and D-200. Registers [DEPLOY-web-cache-headers](../plans/DEPLOY-web-cache-headers.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `f65fbc957`; live web `91dc60d58`)

- Issue [#5774](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5774) ("A client-only fix does not go live until the API deploys: the web target is the API's release sha", filed 26 Dec 2026 11:34Z) names its main fix direction as a release-pipeline decision and lists the separately fixable parts: `/sw.js` is served `cache-control: public, max-age=14400`, a stale cache name cannot distinguish the halves, and job-page HTML is `max-age=300`. The target policy (the web follows the live API's commit) is the owner's `REL-web-follows-api` decision (21 Dec 2026; recorded in D-1085/D-1119) and is **not** reopened here.
- **Live headers, 27 Dec 2026 (web `91dc60d58`):** `curl -sSI https://skipwait.me/sw.js` → `HTTP/2 200`, `cache-control: public, max-age=14400, must-revalidate`, `etag: "5ea822aa5dcb970bd4c38cb25d585497"`, `cf-cache-status: EXPIRED`. `curl -sSI https://skipwait.me/sw-prefetch.js` → the same `cache-control: public, max-age=14400, must-revalidate`. A hashed asset from the live home page, `/assets/index-BQY039o_.js`, → the same `cache-control: public, max-age=14400, must-revalidate`.
- **The audit already marks hashed-asset caching as failing:** `docs/DESIGN-BENCHMARK-AUDIT.md:146` — Static asset caching: published bar "hashed assets cached for a year, immutable"; our number `/assets/*` sends `max-age=14400` (4 hours) with `must-revalidate`; verdict "**fails**: a hashed file can be cached for a year".
- **No `_headers` rule sets any of them.** `client/public/_headers` holds only `/.well-known/*` (`Content-Type: application/json`, `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=300`) and `/.well-known/security.txt`. Vite copies `client/public` (`publicDir`, `vite.config.ts:243`) into `dist/public` (`outDir`, `vite.config.ts:246`), and `deploy-pages.yml:264,348` publishes `dist/public` with `wrangler pages deploy`; `_headers` at the published root is Cloudflare Pages' supported way to set response headers for static assets. These three paths are static assets (live responses carry the Pages static `cache-control` and `etag`), not Functions responses.
- **What the stale worker costs:** while `/sw.js` carries `max-age=14400`, a browser that already holds the old worker does not have to revalidate it for up to four hours, so a new worker and its update prompt can arrive hours after the deploy that shipped them. Hashed `/assets/*` files do not change content under the same URL, so revalidating them every four hours is pure traffic against the published immutable-cache bar.
- **Not already covered:** no row, decision file or open pull request names `/sw.js` cache headers, `/assets/*` cache headers or a `_headers` rule (checked 27 Dec 2026 against `docs/plans/tasks/`, `docs/decisions/`, `docs/plans/assignments.json` and open pull requests on `f65fbc957`). `P0-sw-cached-404` (done) changed the worker's cached-404 fetch logic (`docs/decisions/D-1117.md`), not response caching; `PERF-landing-perf`, `PERF-phone-budget-2500-next` and the other `PERF-*` rows are payload/LCP work; `DEPLOY-web-catch-up-no-retry` is catch-up scheduling; `REL-web-target-verify` (D-1085) is release verification of the deployed target.

## (2) Ruling

Register Tier 2 row `DEPLOY-web-cache-headers` (row `ROADMAP`, lane `deploy-web-cache-headers`, branch `agent/queue/deploy-web-cache-headers`, packet `docs/plans/DEPLOY-web-cache-headers.md`, task row `docs/plans/tasks/1487-DEPLOY-web-cache-headers.json`, `syncedTo: D-1295`, dependsOn none) owning `client/public/_headers`, `scripts/pagesCacheHeaders.test.ts`, the packet, its task row file and `docs/plans/assignments.json`:

- **`client/public/_headers`:** keep the two `/.well-known/*` rules unchanged and add:
  - `/sw.js` → `Cache-Control: public, max-age=0, must-revalidate`
  - `/sw-prefetch.js` → `Cache-Control: public, max-age=0, must-revalidate`
  - `/assets/*` → `Cache-Control: public, max-age=31536000, immutable`
- **`scripts/pagesCacheHeaders.test.ts`** (new, red first): parse `client/public/_headers` and assert the three rules' exact `Cache-Control` values, that the existing `/.well-known/*` and `/.well-known/security.txt` rules remain, and that no rule weakens HTML/document routes (no `/*` or `/*.html` cache rule).
- **Not changed:** the owner's `REL-web-follows-api` target policy (the Pages deploy still builds the commit the live API serves), the `/sw.js` build-stamp plugin and `VERSION` cache-deletion logic, job-page HTML `max-age=300`, and every workflow, switch, environment key, dependency, price, money, login, identity, privacy, legal-text and ranking-order rule. No schema or migration.

## (3) Why 7/10, and the case against

Both effects are live and measured above: `/sw.js` can be held un-revalidated for four hours, delaying a new worker/update prompt, and `/assets/*` fails the documented immutable-cache bar by revalidating hashed files every four hours. The fix is three header rules plus a focused test, with no runtime code and a direct live readback. It is rated 7 not higher because the issue's headline complaint (a client-only fix waits for an API deploy) is the owner's `REL-web-follows-api` decision and is not reopened here, and `_headers` shortens cache lifetime after a deploy rather than changing what the deploy target is.

**Strongest counterargument:** `must-revalidate` already forces a check once the four hours end and the service worker registers on every page load, so the delay is bounded and maybe not worth a change. Answer: four hours is the difference between a fix reaching a returning user on their next visit and on a later day; the issue itself names the `/sw.js` four-hour cache as a reason a merged fix is not picked up promptly, and for hashed assets the same header is an explicit audit failure against a published bar.

## (4) Unchanged

No product surface, schema, migration, switch, environment key, dependency, workflow, price, money, login, identity, privacy, legal-text or ranking-order change. No report is rewritten; no block is lifted.

Affects tasks: DEPLOY-web-cache-headers

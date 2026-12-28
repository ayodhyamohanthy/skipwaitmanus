---
id: D-PENDING
date: 2026-12-28
status: active
affects: DEPLOY-sw-cache-header-middleware
---
**`DEPLOY-sw-cache-header-middleware` unblock: the block is confirmed — the middleware fix is merged and in live web/API `6531094e7`, the production Pages deployment URL for that commit serves `/sw.js` and `/sw-prefetch.js` with `cache-control: public, max-age=0, must-revalidate`, but canonical `skipwait.me` still answers `public, max-age=14400, must-revalidate` (`cf-cache-status: MISS`) because the Cloudflare zone's Browser Cache TTL setting overrides the origin header for those cacheable responses; the remaining live leg needs the owner's Cloudflare dashboard setting (D-434 (3)), so the row moves to `owner` with that exact release condition and no rebuild.**

Unblock ruling under D-200 and D-378. The picker handed this session `UNBLOCK DEPLOY-sw-cache-header-middleware` (28 Dec 2026); this session neither raised the block nor holds the row.

## (1) The block

`DeepSeek V4.1 Flash 1214 · 7857` (and earlier `· e3ce`) reported it blocked: live web/API contains `dbfe7d307`; canonical `/sw.js` and `/sw-prefetch.js` still answer `cache-control: public, max-age=14400, must-revalidate` (`cf-cache-status: MISS`) while `/assets/*` keeps `immutable`; the production deployment URL serves `max-age=0`; the canonical 4-hour value is the Cloudflare zone Browser Cache TTL override (owner setting, D-434 (3)); no rebuild; owner action: set the skipwait.me zone Browser Cache TTL to Respect Existing Headers.

## (2) Evidence checked (28 Dec 2026, ~16:45–16:50 UTC; main `6531094e7`; live web/API `6531094e7`)

- **The fix is in live web and API.** `GET https://skipwait.me/api/health` returns `commitSha: 6531094e7dba3c5749c0075d08e690608b68a8c4` (`ok: true`), and `GET https://skipwait.me/` `<meta name="git-commit">` is the same sha; `git merge-base --is-ancestor dbfe7d307 6531094e7` exits 0. `functions/_middleware.ts:481` sets `Cache-Control: public, max-age=0, must-revalidate` for `/sw.js` and `/sw-prefetch.js`; `scripts/pagesSecurityHeaders.test.ts` 12/12 pass on main `6531094e7`.
- **At the origin deployment the two scripts answer `max-age=0`.** Deploy Web run `52336190494` published the preview-tested output for `6531094e7` to production as `https://f67324e2.skipwait.pages.dev` (16:41:46Z); query-busted `curl -sSI` on `https://f67324e2.skipwait.pages.dev/sw.js` and `/sw-prefetch.js` answers `HTTP/2 200`, `cache-control: public, max-age=0, must-revalidate` (the `/sw.js` ETag `e0d06f005ac964a1b0db21270a6b75de` matches canonical's ETag). The earlier production deployment `https://9787dd26.skipwait.pages.dev` answers the same.
- **Canonical still answers 4 hours.** Query-busted `curl -sSI` on `https://skipwait.me/sw.js` → `HTTP/2 200`, `cache-control: public, max-age=14400, must-revalidate`, `cf-cache-status: MISS`, ETag `e0d06f005ac964a1b0db21270a6b75de`; `/sw-prefetch.js` → `cache-control: public, max-age=14400, must-revalidate`, `cf-cache-status: MISS`. Canonical serves the same origin content (same ETag) with a 14400 s (4 h) browser-cache TTL added at the zone.
- **Other paths keep their own headers.** Live `/assets/index-DO2dXO5H.js` → `cache-control: public, max-age=31536000, immutable`; `/manifest.webmanifest` → `cache-control: public, max-age=0, must-revalidate`, `cf-cache-status: DYNAMIC`. That matches Cloudflare's zone-level Browser Cache TTL applying its default 4-hour value to cacheable responses while respecting a longer origin `max-age` and not touching DYNAMIC responses; the deployment URL above proves the origin header for the two worker scripts is `max-age=0`.
- **Stated limit:** the zone's Browser Cache TTL value was read from the served headers and Cloudflare's documented default (4 hours = 14400 s), not from the Cloudflare dashboard (no account access in this session); the deployment-URL vs canonical comparison is the direct evidence.

## (3) Ruling

- **The block is valid and confirmed.** The code work is merged (`dbfe7d307`) and live in web and API `6531094e7`; there is nothing to rebuild. The only remaining acceptance leg (live `curl -sSI` canonical `/sw.js` and `/sw-prefetch.js` answering `public, max-age=0, must-revalidate`) cannot pass while the Cloudflare zone's Browser Cache TTL overrides the origin header.
- **Row `DEPLOY-sw-cache-header-middleware` status `todo` → `owner`** in `docs/plans/rows/2300-DEPLOY-sw-cache-header-middleware.json` (other fields preserved). Release condition: the owner sets the `skipwait.me` zone's **Browser Cache TTL** to **Respect Existing Headers** (Cloudflare dashboard → skipwait.me → Caching → Configuration → Browser Cache TTL), a provider-dashboard setting that stays with the owner (D-434 (3)); the row then returns to `todo`, the live readback re-runs (`curl -sSI https://skipwait.me/sw.js` and `/sw-prefetch.js` expect `cache-control: public, max-age=0, must-revalidate`, with `/assets/*` immutable and `/manifest.webmanifest` unchanged) and the row closes; issue #5774's remaining web-target half is the owner's `REL-web-follows-api` (D-1085/D-1119) and is not part of this row.
- **No code, workflow, header source, config, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.** The block is cleared by this ruling's `review` report from the unblock lock `agent/architect/deploy-sw-cache-header-middleware-20261228` (D-200, D-378).

**Rating: 8/10.** The block's evidence reproduces exactly, the origin/deployment contrast isolates the zone setting, and the row now names one exact owner click instead of re-verifying or rebuilding; not a 10 because the zone setting itself was inferred from the served headers rather than read from the Cloudflare dashboard, and the live leg stays open until the owner sets it.

**Strongest counterargument:** the row could stay `todo` and keep handing a live re-read each session. Answer: every such session would read the same 14400 header and report blocked until the zone setting changes, so `owner` with the exact click is the honest state (D-321 rules 1-2) and the next session verifies the live headers once it changes.

Affects tasks: DEPLOY-sw-cache-header-middleware

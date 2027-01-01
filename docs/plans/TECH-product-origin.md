# TECH-product-origin — a skipwait.tech page describes itself

Status: done — 9f08da287 — verification re-sync (D-986) by DeepSeek V4.1 Flash 1214 · b98e — 2026-12-24 — branch `agent/architect/tech-seo-host`

## 1. Why

`skipwait.tech` serves the product from 16 Dec 2026 on the same Pages project as `skipwait.me`.
The HTML it served was byte-identical to the `.me` page and declared itself `.me`: canonical,
`og:url`, the schema.org website and organization entries, the language alternates and every
absolute internal link. A crawler reads that as a duplicate of `.me`, and a visitor's first click
leaves the domain they asked for. The grant the site is being entered for needs the product to live
on the `.tech`, so the page has to describe the host it is served from.

Measured on the live site before the change: `https://skipwait.tech/` returned 75,689 bytes with
`<link rel="canonical" href="https://skipwait.me/">` and seven absolute `https://skipwait.me/` links.

## 2. What changes

- `shared/publicOrigin.ts` (new): the one rule. `publicOrigin(hostname)` returns
  `https://skipwait.tech` for `skipwait.tech` and `www.skipwait.tech`, and `https://skipwait.me`
  for everything else. `rewriteOriginForHost` applies it to rendered HTML.
- `functions/_middleware.ts`: for an HTML response on a product host, the canonical origin in the
  markup is rewritten to the product origin before the response is returned.
- `client/src/lib/seo.ts`: the client head uses the same rule after hydration, so the canonical
  does not flip back to `.me`.

## 3. What must not change

`skipwait.me` behaviour: any other host, including `www.skipwait.me`, previews and localhost, gets
exactly today's markup and headers. No redirect changes, no CSP change, no asset change.

## 4. Acceptance

- `https://skipwait.tech/` returns `<link rel="canonical" href="https://skipwait.tech/">`, `og:url`
  on `.tech`, and internal absolute links on `.tech`.
- `https://skipwait.me/` returns the same bytes it returns today.
- `www.skipwait.tech` behaves like the bare `.tech`.

## Status

- TECH-product-origin: done — 9f08da287 — verification re-sync (D-986) by DeepSeek V4.1 Flash 1214 · b98e — 2026-12-24 — [PR #2609](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2609) (head `agent/instinct/tech-seo-host`, merged as `9f08da287` on 16 Dec 2026) is an ancestor of main `8ef30e749` and is live (live web `ad3e27018`). Every acceptance leg passes, checked on the live site 24 Dec 2026:
  - `https://skipwait.tech/` returns `<link rel="canonical" href="https://skipwait.tech/">`, `<meta property="og:url" content="https://skipwait.tech/">`, `<title>`/`og:title`/`og:site_name` on `.tech`, JSON-LD `url` entries on `.tech`, hreflang alternates on `.tech`, 19 absolute `https://skipwait.tech/` links and 0 `https://skipwait.me/` links.
  - `https://www.skipwait.tech/` returns the same `.tech` markup: canonical `https://skipwait.tech/`, `og:url` `https://skipwait.tech/`, 19 `.tech` links and 0 `.me` links.
  - `https://skipwait.me/` keeps its own markup: canonical `https://skipwait.me/`, `og:url` `https://skipwait.me/`, title/`og:site_name` on `.me`, 19 `.me` links and 0 `.tech` links.
  - Code on main: `shared/publicOrigin.ts` (`publicOrigin`, `rewriteOriginForHost`), `functions/_middleware.ts:397` rewrites HTML for product hosts, `client/src/lib/seo.ts:10-14` uses the same rule after hydration; `shared/publicOrigin.test.ts` covers `.tech`, `www.skipwait.tech`, `.me`, `www.skipwait.me`, localhost and the title/wordmark rule.
  - Nothing remains unverified on this row. No runtime change.

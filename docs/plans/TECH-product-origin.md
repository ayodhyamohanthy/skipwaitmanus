# TECH-product-origin — a skipwait.tech page describes itself

Status: todo · lane `tech-product-origin` · branch `agent/instinct/tech-seo-host`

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

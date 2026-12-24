# TECH-public-api-hosts — the API answers on skipwait.tech as well as skipwait.me

Status: todo · lane `tech-public-api-hosts` · branch `agent/instinct/tech-api-host`

## 1. Why

On 16 Dec 2026 the owner pointed `skipwait.tech` at the product and asked for the app to live there.
The site is a Pages custom domain on the same project that serves `skipwait.me`, so the HTML and the
assets are fine. The API is not: `src/worker.ts` refuses every request whose hostname is not
`skipwait.me`, on purpose, and returns a bare 404. A visitor on `skipwait.tech` therefore gets the app
shell and then fails every call it makes: search, job detail, sign-in start and checkout.

Observed on the live zone before the change:
`GET https://skipwait.tech/api/health/ready` returned `404 Not Found`, while the same path on
`https://skipwait.me` returned `200`.

## 2. What changes

- `src/worker.ts`: the host guard becomes a fixed allowlist, `PUBLIC_API_HOSTS` (skipwait.me,
  www.skipwait.me, skipwait.tech, www.skipwait.tech). The path guard (`/api/*` or `/sitemap.xml`) and
  the https requirement are unchanged, and the list is still source text, never a request header.
- `wrangler.jsonc`: register `skipwait.tech/api/*`, `www.skipwait.tech/api/*` and
  `skipwait.tech/sitemap.xml` so a deploy keeps them.
- `server/cloudflareOriginBoundary.test.ts`: assert the allowlist and the routes rather than the old
  single-host literal, plus that no request header can widen the list.

## 3. What must not change

`skipwait.me` behaves exactly as before: same host, same routes, same container, same path guard.
WorkOS keeps its existing `skipwait.me` redirect URI; the `skipwait.tech` and `www.skipwait.tech`
callback URIs are added alongside it, never in place of it.

## 4. Acceptance

- `https://skipwait.tech/api/health/ready` answers 200 with `state: ready`.
- `https://skipwait.me/api/health/ready` answers 200 as before.
- A host that is not on the list still gets 404, and a non-`/api/` path still gets 404.

## Status

- TECH-public-api-hosts: done — `af579e862` — Claude Code · db76 — 2026-12-24 — D-986 re-sync on main. Live: `https://skipwait.tech/api/health/ready` and `https://www.skipwait.tech/api/health/ready` answer 200 `ready`, and `https://skipwait.me/api/health/ready` answers 200 `ready` as before. A non-`/api/` path on `skipwait.tech` answers 404. Unlisted hosts (`staging.` and `api.skipwait.tech`) do not resolve, so nothing outside `PUBLIC_API_HOSTS` reaches the Worker. The allowlist itself, its routes and the header-cannot-widen rule are pinned by `server/cloudflareOriginBoundary.test.ts` (5 pass). WorkOS callback URIs are owner-dashboard state and were not changed here.

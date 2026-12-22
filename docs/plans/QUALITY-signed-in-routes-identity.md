# QUALITY-signed-in-routes-identity: the remaining signed-in routes serve the home shell metadata

| Field | Value |
|---|---|
| Task / tier | `QUALITY-signed-in-routes-identity` / Tier 2 |
| Lane / branch | `quality-signed-in-routes-identity` / `agent/queue/quality-signed-in-routes-identity` |
| Packet | `docs/plans/QUALITY-signed-in-routes-identity.md` |
| Checked | main `17694c748` (live web `d4bf1111f`, API `62eec4c47`), D-1082 |
| Depends on | none |

## Why

`QUALITY-public-agent-read` (D-528, D-443) gave 15 public and entry routes their own plain HTML, and
`QUALITY-newer-routes-identity` (D-1054) added `/company/claim`, `/circles`, `/referrer/find-candidates`
and `/referrer/wall-link`. `QUALITY-referrer-routes-identity` (open PR #4560) covers `/queue`,
`/referrer-home` and `/referrer-setup`. Every other signed-in route still serves the home shell on a
plain HTTP fetch (no JavaScript): the landing `<title>`, description, `<link rel="canonical"
href="https://skipwait.me/" />`, `og:title`, `og:url` and the home JSON-LD, with no `noindex`.

Measured 22 Dec 2026 (live web `d4bf1111f`): `curl -s https://skipwait.me/requests`, `/billing`,
`/settings`, `/inbox`, `/skippy`, `/verified-history`, `/ask`, `/start`, `/landed`, `/share`, `/groups`,
`/review`, `/post-opportunity`, `/drives`, `/referrer/impact` each return
`<title>Get referred by a verified employee — skipwait.me</title>`, the landing description,
`<link rel="canonical" href="https://skipwait.me/" />` and no `robots` meta. The dynamic token routes
(`/conversation/:requestId`, `/email-review/:linkToken`, `/company/dashboard/:slug`, `/r/:token`,
`/request-share/:token`, `/share-card/:token`, `/w/:token`, `/proof/:token`, `/history/:token`,
`/appeal/:token`, `/refer/:companySlug/:vanityAlias`, `/fast/:linkCode`, `/circles/join/:code`,
`/groups/claim/:token`, `/jobs/:jobPath`, `/p/:handle`, `/explore/:slug`, `/companies/:domain`,
`/admin/approvals/:kind/:id`, `/admin/users/:id/support`, `/thread/:requestId`, `/drive/:driveSlug`)
answer the same shell; only `/request-share/` and `/proof/` carry `X-Robots-Tag: noindex` in
`functions/_middleware.ts:351-354`.

Impact: a crawler or LLM fetching any of these routes without JavaScript gets the home page title,
description, canonical `https://skipwait.me/` and home JSON-LD, so the pages are indistinguishable from
the home page and the canonical points at `/`; the private pages are indexable. The hydrated tab title
is right for most pages (`useGoalPageTitle`/`GoalAppShell pageTitle`), but `applyPageTitle`
(`client/src/lib/seo.ts:101`) sets only title and `og:title`, so the canonical and description stay the
landing ones after hydration too.

## What to build (`owns`)

- **`shared/publicRoutes.ts`**: add the static signed-in routes to `ENTRY_ROUTES` (noindex, not in the
  sitemap) with truthful titles, descriptions (≤160 characters) and canonicals: `/requests`, `/billing`,
  `/settings`, `/inbox`, `/skippy`, `/verified-history`, `/ask`, `/start`, `/landed`, `/share`, `/groups`,
  `/review`, `/post-opportunity`, `/drives`, `/referrer/impact`, `/messages`, `/notifications`,
  `/onboarding`, `/profile`, `/radar`, `/warm-paths`, `/work`, `/wallet`, `/request`, `/thread`, `/invite`,
  `/admin-review`, `/approve`, `/assistants`, `/agents`, `/connect-assistant`, `/developer-console`,
  `/alerts`, `/referral-proof`, `/share-target`, `/groups/claim`, `/groups/permissions`, `/drives/new`,
  `/employer/billing`, `/employer/opportunities`, `/employer/talent`. Keep the existing routes and the
  sitemap unchanged; do not add the DEV-only `/components` showcase.
- **`scripts/prerender-public-pages.tsx`**: add `entrySnapshots()` entries for those routes with truthful
  h1/facts markup matching the visible page copy (no invented facts, no counts the product does not
  produce, no personal data).
- **`functions/_middleware.ts`**: for every known route that is not in `PUBLIC_ROUTES` or `ENTRY_ROUTES`
  (the dynamic token routes and the `/admin/*` pages), set `X-Robots-Tag: noindex, follow` so they never
  claim the home canonical to a crawler; keep `/request-share/` and `/proof/` as they are.
- **`scripts/agentReadPublicPages.test.ts`**: extend `ENTRY` with the static routes and add the
  plain-fetch assertions (own title, canonical, h1, facts, matching JSON-LD, `noindex, follow`, absent
  from the sitemap); keep the existing assertions green.
- **`scripts/seoRouteCoverage.test.ts`**: keep the route-pattern coverage green.
- **This packet**, **`docs/plans/tasks/1369-QUALITY-signed-in-routes-identity.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **A signed-in person** opening any signed-in route sees the right tab title after hydration (already
  true) and the page never claims the home canonical; a crawler or LLM fetching any static signed-in
  route without JavaScript reads the page it asked for (own title, description, canonical, h1, facts,
  JSON-LD) with `noindex, follow`, and the dynamic routes carry `X-Robots-Tag: noindex, follow`.
- **Any entry path and audience:** signed-in seeker, referrer and employer routes, 1280/390, plain HTTP
  fetch and hydrated browser; no dead end, no untrue sentence.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; the snapshots state
  only what the pages already say; no personal data, no counts the product does not produce.
- **Failure stays honest:** the existing page states (signed-out, signed-in, loading/error, flag off)
  stay unchanged.
- **No new cost or risk:** metadata and snapshots only; no schema, migration, route, switch, key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first `scripts/agentReadPublicPages.test.ts` extended with the static routes fails before and
  passes after; existing agent-read, prerender, sitemap and middleware tests stay green; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head (D-082).
- Plain HTTP fetch of each static signed-in route on the deployed exact head returns its own
  `<title>`, description, canonical, h1, facts and matching JSON-LD with `noindex, follow` and absent
  from `sitemap.xml`; a dynamic route carries `X-Robots-Tag: noindex, follow`.
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528); live check
  after deploy (D-547).

## Never

- Do not add a count, price, outcome or claim the page does not already show; do not index the signed-in
  pages; do not change the page copy, API calls, sign-in flow or any feature flag.

## Sources

- Live 22 Dec 2026 (live web `d4bf1111f`, API `62eec4c47`): `curl -s https://skipwait.me/requests`,
  `/billing`, `/settings`, `/inbox`, `/skippy`, `/verified-history`, `/ask`, `/start`, `/landed`,
  `/share`, `/groups`, `/review`, `/post-opportunity`, `/drives`, `/referrer/impact` each return
  `<title>Get referred by a verified employee — skipwait.me</title>`, the landing description,
  `<link rel="canonical" href="https://skipwait.me/" />` and no `robots` meta.
- Code read 22 Dec 2026 (main `6bc9aa234`): `shared/publicRoutes.ts` `PUBLIC_ROUTES`/`ENTRY_ROUTES`;
  `scripts/prerender-public-pages.tsx` `entrySnapshots()`; `functions/_middleware.ts:351-354`;
  `client/src/lib/seo.ts:101` `applyPageTitle`; `client/src/pages/goal/pageTitle.ts`;
  `scripts/agentReadPublicPages.test.ts` `INFO`/`ENTRY`/`NEWER_ENTRY`.
- `docs/plans/QUALITY-ten.md` (`QUALITY-public-agent-read`), `docs/plans/QUALITY-newer-routes-identity.md`,
  D-528, D-443, D-430, D-153, D-437, D-434, D-200, D-085.

## Re-sync (D-1082)

Re-synced 22 Dec 2026 against main `17694c748`, D-1082 (D-202). Newer decisions read in full:

- **D-1079 (`QUALITY-referrer-routes-identity`)** assigns `/queue`, `/referrer-home` and
  `/referrer-setup` to the sibling row (PR #4560). This packet's route list excludes those three, so
  the two rows do not overlap and this packet's list and fix are unchanged.
- **D-1080 (`AGENT-ACT-quote`)** is the agent banded-quote read route; it does not touch the route
  metadata, prerender snapshots, middleware or tests this packet owns. Unaffected.
- **D-1081 (`REFER-password-reset-intent`)** is the referrer password-reset intent; it does not touch
  the route metadata, prerender snapshots, middleware or tests this packet owns. Unaffected.
- **D-1082** is this row's registration decision; its route list and fix match this packet. No change.

No code, scope, owns or acceptance change; `syncedTo` set to `D-1082`.

## Status

- QUALITY-signed-in-routes-identity: done — 4ae59d5b2 — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/quality-signed-in-routes-identity. Added 39 static signed-in routes to `ENTRY_ROUTES` and `entrySnapshots` (all except `/review` and `/drives`, which are not routed screens: 404 on live, absent from `App.tsx` and `KNOWN_ROUTE_PATTERNS`); middleware sets `X-Robots-Tag: noindex, follow` on the private dynamic routes and `/admin/*` while public dynamic pages (`/explore/:slug`, `/companies/:domain`, `/jobs/:jobPath`, `/p/:handle`, `/drive/:driveSlug`) keep their own indexability and `/request-share/`, `/proof/` and the invite/share functions keep their stricter headers; tests extended in `agentReadPublicPages.test.ts`, `seoRouteCoverage.test.ts` and `prerenderOutput.test.ts`.

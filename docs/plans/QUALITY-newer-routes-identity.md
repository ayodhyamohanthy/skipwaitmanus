# QUALITY-newer-routes-identity: four released routes serve the home shell title, description and canonical

| Field | Value |
|---|---|
| Task / tier | `QUALITY-newer-routes-identity` / Tier 2 |
| Lane / branch | `quality-newer-routes-identity` / `agent/queue/quality-newer-routes-identity` |
| Packet | `docs/plans/QUALITY-newer-routes-identity.md` |
| Checked | main `cb809797e` (live `2b5aa0659`), D-1059 (see Re-sync) |
| Depends on | none |

## Why

`QUALITY-public-agent-read` (D-528, D-443) gave the 15 public and entry routes that served the home shell
their own plain HTML — title, description, canonical, h1, facts and matching JSON-LD — and pinned them in
`scripts/agentReadPublicPages.test.ts`. Four released routes added later are not in that registry, so a
plain HTTP fetch of each still returns the home shell metadata:

- `GET https://skipwait.me/company/claim` (Company claim, live since `COMPANY-claim-release`, D-107/D-481)
  returns `<title>Get referred by a verified employee — skipwait.me</title>`, the landing description,
  `<link rel="canonical" href="https://skipwait.me/" />` and the landing `og:title`. After hydration the
  browser tab still shows the landing title: `client/src/pages/CompanyClaim.tsx` never calls `applySeo`.
- `GET https://skipwait.me/circles` (Trusted Referral Circles, live since `CIRCLE-release`, D-565) returns
  the same home shell title, description, canonical and `og:title`; the client sets "Circles · skipwait.me"
  only after hydration.
- `GET https://skipwait.me/referrer/find-candidates` (Referrer candidate search, live since
  `RSEARCH-release`, D-526) returns the same home shell metadata; the client sets "Find candidates ·
  skipwait.me" only after hydration.
- `GET https://skipwait.me/referrer/wall-link` (Public referrals link, live since `WALL-referrer-link`,
  D-568) returns the same home shell metadata; the client sets "Public link · skipwait.me" only after
  hydration.

Code read 22 Dec 2026 (main `cb809797e`): `shared/publicRoutes.ts` `PUBLIC_ROUTES` and `ENTRY_ROUTES`
have no entry for the four routes; `scripts/prerender-public-pages.tsx` `entrySnapshots()` has six routes;
`scripts/agentReadPublicPages.test.ts` `INFO`/`ENTRY` cover 15 routes; `client/src/pages/CompanyClaim.tsx`
renders both `/company/claim` and `/company/dashboard/:slug` and never calls `applySeo`.

Impact: a company owner opening `/company/claim` from a company page or `/for-companies` sees a tab and
share card for the seeker landing; a crawler or LLM fetching any of the four routes without JavaScript
reads the home page title, description, canonical `https://skipwait.me/` and home JSON-LD, so the pages
are indistinguishable from the home page and the canonical points at `/` (D-443 agent read, D-430 SEO,
D-153 truth, D-437 10/10). No open row or pull request covers it (board and open PRs checked 22 Dec 2026).

## What to build (`owns`)

- **`shared/publicRoutes.ts`**: add `/company/claim`, `/circles`, `/referrer/find-candidates` and
  `/referrer/wall-link` to `ENTRY_ROUTES` (noindex, not in the sitemap) with truthful titles, descriptions
  (≤160 characters) and canonicals. Update the `ENTRY_ROUTES` comment to name the newer signed-in entry
  pages. Keep the existing 15 routes and the sitemap unchanged.
- **`scripts/prerender-public-pages.tsx`**: add `entrySnapshots()` entries for the four routes with
  truthful h1/facts markup matching the visible page copy (no invented facts, no counts the product does
  not produce, no personal data). The build writes each route's own title, description, canonical,
  WebPage/breadcrumb JSON-LD and `noindex, follow`.
- **`client/src/pages/CompanyClaim.tsx`**: call `applySeo` for `/company/claim` (title, description and
  path from `publicRoute("/company/claim")`) so the browser title, description, canonical, `og:title` and
  `og:url` are right after hydration; for `/company/dashboard/:slug` set a title and `noindex` with
  `canonicalUrl: null` (or `applyPageTitle`) so the signed-in dashboard never claims the home canonical.
  Keep the page's copy, API calls, sign-in and claim flow unchanged.
- **`scripts/agentReadPublicPages.test.ts`**: extend `ENTRY` with the four routes and add the plain-fetch
  assertions (own title, canonical, h1, facts, matching JSON-LD, `noindex, follow`, absent from the
  sitemap); keep the existing 15-route assertions green.
- **`scripts/prerenderOutput.test.ts`**: list nested prerendered HTML files (a directory walk, so the
  new nested entry pages `/company/claim`, `/referrer/find-candidates` and `/referrer/wall-link` count);
  keep the shell-file exclusions and every other assertion unchanged.
- **`client/src/pages/CompanyClaim.test.tsx`** (red first): rendering `/company/claim` sets
  `document.title` to "Claim your company · skipwait.me" and the canonical to
  `https://skipwait.me/company/claim`; the dashboard route sets its own title and noindex, not the home
  canonical.
- **This packet**, **`docs/plans/tasks/1363-QUALITY-newer-routes-identity.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.
- **MAKE GREEN (22 Dec 2026, D-082)**: the 60s company SEO directory cache answered a cached miss as
  `not_found` for a company added after the cache was read, which failed `e2e/referral-title.e2e.ts` at 390
  on main and on this branch. **`server/companySeoRoutes.ts`** now exposes `fresh()` on the directory cache
  and passes it as `loadDirectoryFresh`; **`server/companySeoService.ts`** confirms a lookup miss against
  one fresh directory read before answering `not_found`, so a just-added listed company is never told
  "This door doesn't lead anywhere". Pinned red-first in **`server/companySeoService.test.ts`** (a cached
  miss for a newly added slug resolves; an unknown slug still 404s after one fresh read) and
  **`server/companySeoRoutes.test.ts`** (`fresh()` bypasses the TTL and seeds the cache). It moves only
  on a cache miss; no response shape, route, API or verdict changes.

No other files are owned. No server (beyond the MAKE GREEN fresh-read confirmation), API shape, schema,
migration, route, switch, environment key, dependency, price, money, login, identity, privacy, legal-text
or ranking-order change.

## 10/10 precheck (D-437)

- **A company owner** opening `/company/claim` from a company page or `/for-companies` sees a tab and share
  card titled "Claim your company · skipwait.me", not the seeker landing title; a crawler or LLM fetching
  any of the four routes without JavaScript reads the page it asked for (own title, description, canonical,
  h1, facts, JSON-LD), and the three signed-in pages carry `noindex, follow` and stay out of the sitemap.
- **Any entry path and audience:** `/company/claim` (public employer entry), `/circles`,
  `/referrer/find-candidates`, `/referrer/wall-link` (signed-in pages), 1280/390, plain HTTP fetch and
  hydrated browser; no dead end, no untrue sentence.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; the snapshots state
  only what the pages already say; no personal data, no counts the product does not produce.
- **Failure stays honest:** the existing page states (signed-out, signed-in, dashboard loading/error, flag
  off) stay unchanged.
- **No new cost or risk:** metadata and snapshots only; no schema, migration, route, switch, key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first `client/src/pages/CompanyClaim.test.tsx` fails before the fix (document title is the home shell
  title, canonical is `https://skipwait.me/`) and passes after; `scripts/agentReadPublicPages.test.ts`
  extended with the four routes fails before and passes after; existing agent-read, prerender, sitemap and
  CompanyClaim tests stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- Plain HTTP fetch of `/company/claim`, `/circles`, `/referrer/find-candidates` and
  `/referrer/wall-link` on the deployed exact head returns each route's own `<title>`, description,
  canonical, h1, facts and matching JSON-LD; the three signed-in pages carry `noindex, follow` and are
  absent from `sitemap.xml`; `/company/claim` in a browser shows the right tab title and share card.
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528); live check
  after deploy (D-547).

## Never

- Do not add a count, price, outcome or claim the page does not already show; do not index the signed-in
  pages; do not change the page copy, API calls, sign-in flow or the company-claim flag.


## Re-sync (D-202), 22 Dec 2026

The packet's stamp trailed later decisions (`syncedTo` D-1051 → D-1059). Read D-1052 to D-1059 against
this packet and the code paths it names:

- **D-1054** registers this exact row (`QUALITY-newer-routes-identity`, lane
  `quality-newer-routes-identity`, branch `agent/queue/quality-newer-routes-identity`) and is its
  governing ruling: give `/company/claim`, `/circles`, `/referrer/find-candidates` and
  `/referrer/wall-link` their own truthful HTML metadata (title, description, canonical, og, facts,
  JSON-LD) in `shared/publicRoutes.ts` and `scripts/prerender-public-pages.tsx`, make
  `CompanyClaim.tsx` call `applySeo` so the hydrated tab keeps its own title, and pin the four routes
  in `scripts/agentReadPublicPages.test.ts` and `CompanyClaim.test.tsx`. The packet's Why, Cause,
  owns, precheck and acceptance already match D-1054 and are unchanged.
- **D-1052 and D-1055** register `ASK-drawer-waiting-heading` (D-064/D-439/D-153); **D-1053**
  registers `REFER-signin-dialog-close-label`; **D-1056** is the owner instruction on provider-event
  receipts and subscription cancellation (`server/db.ts`, `drizzle/deploy/`, `server/bandedWebhookGrants*`,
  no task registered); **D-1057** registers `SEARCH-saved-location-phrases` (`server/search.ts`,
  `server/search.test.ts`); **D-1058** registers `AGENT-ACT-safety-reports`
  (`server/seekerAgentRoutes.ts`, `shared/seekerAgents.ts`, `server/seekerAgentDeps.ts`,
  `client/public/llms.txt`, `scripts/llmsTxt.test.ts`); **D-1059** is the career-board paging rule
  (`server/jobSources/successFactors.ts`, no task registered). None changes a rule, file, test or
  acceptance of this packet; they are unaffected.

`syncedTo` is D-1059 in `docs/plans/assignments.json` and
`docs/plans/tasks/1363-QUALITY-newer-routes-identity.json`; the Checked row above carries D-1059 as well.

No code, behaviour, owns, price, money, login, identity, privacy or legal-text change in this
re-sync; it is a docs-only packet and stamp update.

## Sources

- Live 22 Dec 2026 (live API/web `2b5aa0659`): `curl -s https://skipwait.me/company/claim`, `/circles`,
  `/referrer/find-candidates`, `/referrer/wall-link` each return
  `<title>Get referred by a verified employee — skipwait.me</title>`, the landing description,
  `<link rel="canonical" href="https://skipwait.me/" />` and the landing `og:title`; the hydrated
  `/company/claim` tab title stays the landing title, while `/circles`, `/referrer/find-candidates` and
  `/referrer/wall-link` set their own titles after hydration.
- Code read 22 Dec 2026 (main `cb809797e`): `shared/publicRoutes.ts` `PUBLIC_ROUTES`/`ENTRY_ROUTES`;
  `scripts/prerender-public-pages.tsx` `entrySnapshots()`; `client/src/pages/CompanyClaim.tsx`;
  `client/src/lib/seo.ts` `applySeo`; `scripts/agentReadPublicPages.test.ts` `INFO`/`ENTRY`.
- `docs/plans/QUALITY-ten.md` (`QUALITY-public-agent-read`), D-528, D-443, D-430, D-153, D-437, D-434,
  D-200, D-085.

## Status

- QUALITY-newer-routes-identity: done — 5725a1b26 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 81e0 — 2026-12-22 — branch agent/queue/quality-newer-routes-identity. `shared/publicRoutes.ts` `ENTRY_ROUTES` now declares `/company/claim`, `/circles`, `/referrer/find-candidates` and `/referrer/wall-link` (truthful titles, descriptions 125-159 chars); `scripts/prerender-public-pages.tsx` `entrySnapshots()` writes each route's own h1, facts, title, description, canonical, WebPage/breadcrumb JSON-LD and `noindex, follow`; `client/src/pages/CompanyClaim.tsx` calls `applySeo` for `/company/claim` (title, description, canonical, `noindex, follow`) and for `/company/dashboard/:slug` (own title, `noindex, nofollow`, `canonicalUrl: null`). Red-first: the four new snapshot tests and both `CompanyClaim.test.tsx` SEO tests failed before (6 failures, 28 pass), and pass after (34/34); focused `agentReadPublicPages` + `CompanyClaim` + `prerenderPublicPages` + `seoRouteCoverage` 83/83, `prerenderOutput` 48/48; `pnpm check`, design-token audit, migration lint, deploy triggers, queueJsonCanonical, taskRows and `pnpm build` pass; built `dist/public/company/claim.html`, `circles.html`, `referrer/find-candidates.html` and `referrer/wall-link.html` each carry their own title, canonical and `noindex, follow`. Live plain-HTTP readback after deploy remains. MAKE GREEN (22 Dec 2026): `server/companySeoRoutes.ts` exposes the directory cache's `fresh()` and `server/companySeoService.ts` confirms a cached miss with one fresh read before `not_found` (red-first `server/companySeoService.test.ts` 404 then pass; `companySeoService` + `companySeoRoutes` 48/48; `pnpm check` green); no response shape change.

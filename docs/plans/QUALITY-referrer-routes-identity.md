# QUALITY-referrer-routes-identity: the referrer's queue, home and setup serve the home shell title, description and canonical

| Field | Value |
|---|---|
| Task / tier | `QUALITY-referrer-routes-identity` / Tier 2 |
| Lane / branch | `quality-referrer-routes-identity` / `agent/queue/quality-referrer-routes-identity` |
| Packet | `docs/plans/QUALITY-referrer-routes-identity.md` |
| Checked | main `3d4472641`, D-PENDING |
| Depends on | none |

## Why

`QUALITY-public-agent-read` (D-528, D-443) and `QUALITY-newer-routes-identity` (D-1054/D-1059) gave the
public and entry routes their own plain HTML — title, description, canonical, h1, facts and matching
JSON-LD — and pinned them in `scripts/agentReadPublicPages.test.ts`. Three released referrer-journey
routes are not in that registry, so a plain HTTP fetch of each still returns the home shell metadata:

- `GET https://skipwait.me/queue` (Referral queue, the referrer's review page) returns
  `<title>Get referred by a verified employee — skipwait.me</title>`, the landing description
  (`Referred candidates are far more likely to get an interview. skipwait.me is a job referral platform
  where verified employees refer candidates.`), `<link rel="canonical" href="https://skipwait.me/" />`,
  `og:title`/`og:url` for the home page and the home FAQPage/WebPage JSON-LD.
- `GET https://skipwait.me/referrer-home` (Referrer home) returns the same home shell title,
  description, canonical `https://skipwait.me/`, `og:title` and home JSON-LD.
- `GET https://skipwait.me/referrer-setup` (Referrer setup) returns the same home shell title,
  description, canonical `https://skipwait.me/`, `og:title` and home JSON-LD.

After hydration the browser tab gets the right short title (`GoalAppShell active="queue"
pageTitle="Referral queue"` → `applyShellTitle` at `client/src/components/goal/GoalShell.tsx:211`;
`useGoalPageTitle("referrerHome")` at `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:200`;
`useGoalPageTitle("referrerSetup")` at `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:174`),
but `applyPageTitle` (`client/src/lib/seo.ts:101`) sets only the title and `og:title`: the canonical
stays `https://skipwait.me/`, the description stays the landing description and the home JSON-LD stays
in the head. A referrer who opens `/queue` or `/referrer-home` from an email or a bookmark shares a card
that claims the seeker landing, and a crawler or LLM fetching any of the three routes without JavaScript
reads the home page instead of the referrer page (D-443 agent read, D-430 SEO, D-153 truth, D-437 10/10).

Code read 22 Dec 2026 (main `3d4472641`): `shared/publicRoutes.ts` `ENTRY_ROUTES` (`:107`) has no entry
for `/queue`, `/referrer-home` or `/referrer-setup`; `scripts/prerender-public-pages.tsx`
`entrySnapshots()` (`:410`) has no snapshot for them; `scripts/agentReadPublicPages.test.ts` `ENTRY`
(`:32`) and `NEWER_ENTRY` (`:34`) do not list them. No open row or pull request covers them (board and
open PRs checked 22 Dec 2026): `QUALITY-newer-routes-identity` (D-1054/D-1059, done) covered
`/company/claim`, `/circles`, `/referrer/find-candidates` and `/referrer/wall-link` only.

## What to build (`owns`)

- **`shared/publicRoutes.ts`**: add `/queue`, `/referrer-home` and `/referrer-setup` to `ENTRY_ROUTES`
  (noindex, not in the sitemap) with truthful titles, descriptions (≤160 characters) and canonicals.
  Update the `ENTRY_ROUTES` comment to name the referrer-journey pages. Keep the existing routes and the
  sitemap unchanged.
- **`scripts/prerender-public-pages.tsx`**: add `entrySnapshots()` entries for the three routes with
  truthful h1/facts markup matching the visible page copy (no invented facts, no counts the product does
  not produce, no personal data). The build writes each route's own title, description, canonical,
  WebPage/breadcrumb JSON-LD and `noindex, follow`.
- **`client/src/pages/MyCompanyInbox.tsx`**, **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`**
  and **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`**: call `applySeo` for each route
  (title, description and path from `publicRoute(...)`) so the browser title, description, canonical,
  `og:title` and `og:url` are right after hydration. Keep the page copy, API calls, sign-in and decision
  flows unchanged.
- **`scripts/agentReadPublicPages.test.ts`**: extend `NEWER_ENTRY` (or a sibling list) with the three
  routes and add the plain-fetch assertions (own title, canonical, h1, facts, matching JSON-LD,
  `noindex, follow`, absent from the sitemap); keep the existing route assertions green.
- **`scripts/prerenderOutput.test.ts`**: list the new prerendered HTML files (`queue.html`,
  `referrer-home.html`, `referrer-setup.html`); keep the shell-file exclusions and every other assertion
  unchanged.
- **A focused client test** (red first): rendering `/queue`, `/referrer-home` and `/referrer-setup` sets
  `document.title` to the route's own title and the canonical to `https://skipwait.me/<route>`, not the
  home canonical.
- **This packet**, **`docs/plans/tasks/1369-QUALITY-referrer-routes-identity.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **A referrer** opening `/queue`, `/referrer-home` or `/referrer-setup` from an email, bookmark or the
  workspace nav sees a tab and share card titled for the page they opened, not the seeker landing; a
  crawler or LLM fetching any of the three routes without JavaScript reads the page it asked for (own
  title, description, canonical, h1, facts, JSON-LD), and the signed-in pages carry `noindex, follow`
  and stay out of the sitemap.
- **Any entry path and audience:** `/queue` (review), `/referrer-home` (overview), `/referrer-setup`
  (preferences), signed in and signed out, desktop and phone (1280, 390, 320); keyboard and screen-reader
  names stay on every control; loading, error, offline and empty states still work.
- **Truth and privacy:** the HTML facts match the visible page copy; no count, price or claim the page
  does not show; no personal data, no seeker or referrer name; no price, money, login, identity or
  legal-text change.
- **No new cost or risk:** metadata and prerender entries only; no schema, migration, route, filter,
  ranking-order, switch, key, dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests fail before the fix and pass after; affected agent-read, prerender, route-identity and
  referrer suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- Live check on desktop and phone after deploy: a plain `curl` of `/queue`, `/referrer-home` and
  `/referrer-setup` returns each route's own title, description, canonical and JSON-LD with
  `noindex, follow`, and the hydrated tab shows the route's own title (D-547).
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528).

## Sources

- Live 22 Dec 2026 (web `d4bf1111f`): `GET https://skipwait.me/queue`, `/referrer-home` and
  `/referrer-setup` each 200 with `<title>Get referred by a verified employee — skipwait.me</title>`,
  the landing description, `<link rel="canonical" href="https://skipwait.me/" />`, home `og:title`/
  `og:url` and the home FAQPage/WebPage JSON-LD.
- Code read 22 Dec 2026 (main `3d4472641`): `shared/publicRoutes.ts:107`; `scripts/prerender-public-pages.tsx:410`;
  `scripts/agentReadPublicPages.test.ts:32,34`; `client/src/pages/MyCompanyInbox.tsx:307`;
  `client/src/components/goal/GoalShell.tsx:211`; `client/src/lib/seo.ts:101,114`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:200`;
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:174`.
- D-443, D-528, D-430, D-153, D-437, D-434, D-200, D-085; `docs/plans/QUALITY-newer-routes-identity.md`.

## Status

- QUALITY-referrer-routes-identity: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/quality-referrer-routes-identity.
